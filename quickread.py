"""Parse locally supplied files in memory. Nothing here writes reviews."""
import base64
import csv
from datetime import date
import io
import json
import logging
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import zipfile

from fastapi import HTTPException
from engine import clean
from ingest import require, ui_line, menu, compact, RATING
from wording import SHOP

ROOT = Path(__file__).resolve().parent
if (ROOT/"_excel_lib").is_dir():
    sys.path.insert(0,str(ROOT/"_excel_lib"))
if (ROOT/"_ocr_lib").is_dir():
    sys.path.append(str(ROOT/"_ocr_lib"))

CHROME = re.compile(r"^(?:评价管理|评价列表|顾客评价|全部评价|我的评价|订单评价|用户评价|筛选|全部|有图|展开|收起|好评|中评|差评|已回复|待回复|未回复|评价详情|外卖评价|商家中心|回复|立即回复|匿名用户|匿名顾客|投诉|举报|查看详情|联系顾客|美团外卖|饿了么|京东外卖|综合评分|门店评分)(?:[（(]?\d+[）)]?)?$")
META = re.compile(r"^(?:商家回复|商户回复|店家回复|本店回复|商家已回复|回复顾客|商家解释|订单编号|订单号|商家回评|配送评分|用户昵称|顾客昵称|评价时间|下单时间|展开更多|取餐号|门店名称|订单详情|餐品评分|商品明细|商家名称|评价编号|评价ID|评分[:：]|匿名用户|好评率|餐品口味|口味[:：]|包装[:：]|配送[:：])")
STAMP = re.compile(r"^(?:\d{4}[-./年]\d{1,2}[-./月]\d{1,2}日?|[昨今]天|\d{1,2}[:：]\d{2}|\d+[分小天秒].*前)")
# A mirrored phone often puts several controls on one OCR line. Match whole
# control rows only, so a review such as “好评给骑手，差评给店家” survives.
PHONE_NAV = re.compile(
    r"(?:(?:[全金釒]部(?:评价)?|好评|中评|差评|有图|待回复|已回复|未回复|"
    r"最新(?:排序)?|按时间排序|综合排序|回复|申诉|举报|联系顾客|查看订单|筛选)\d*\+?){2,}"
    r"|(?:外|夕卜)卖(?:评价|讠.{0,2}介|介)|淘宝闪购|已[全金釒]部加载|没有更多(?:了|评价)?"
    r"|顾客评价管理|评价中心|我的门店|按时间排序|最新排序|查看订单|申诉|(?:点[菜餐采莱].{0,4})?评价\d*商家"
    r"|美团外卖鼓.真实[,、]?有帮助的评价"
    r"|[QqO0]?请输入(?:商品名(?:称)?|搜索内容|关键词)[0-9]?"
)
PHONE_OVERLAY = re.compile(r"通知中心|屏幕镜像|收到一条消息|收到一条新消息|新微信消息|轻扫以解锁")
REVIEW_PAGE = re.compile(r"^(?:外卖评价|评价管理|评价列表|顾客评价|全部评价|用户评价|订单评价|评价详情|待回复|未回复|暂无评价|没有更多评价)\d*\+?$")
REPLY = re.compile(r"(?:商[家户冢]|店[家主铺]|本店|卖家)(?:已|的)?(?:回[复覆评]|解释)|回复顾客")
REPLY_BODY = re.compile(
    r"^(?:尊敬的(?:顾客|客户|用户)|(?:非常|真的)?(?:感谢|谢谢)您(?:的|对|选择|给予|支持|反馈|喜欢|提出|指出)"
    r"|(?:非常|十分|真的|很)?抱歉(?:您|给您|让您)|我们(?:一定|会|将)(?:加强|认真|仔细|改进|核对|核实|注意)"
    r"|欢迎您?下次光临)"
)
REVIEW_START = re.compile(r"^(?:顾客评价|用户评价|评价内容|评价|评论内容|食客评价)[:：]")

def phone_control(text):
    t=compact(text)
    return (t==SHOP or PHONE_NAV.fullmatch(t) or
            PHONE_OVERLAY.search(t) or
            re.match(r"^匿[名芒](?:用户|顾客|食客|买家)",t))

def review_rows(rows):
    """A full storefront capture has a header before the first product rating."""
    ratings={i for i,r in enumerate(rows) if RATING.fullmatch(compact(r["text"]))}
    start=0
    if ratings and any(menu(r["text"]) for r in rows[:min(ratings)]):
        start=min(ratings)
    for i in range(start,len(rows)):
        row=rows[i]
        # A short profile name between a product list and the next rating.
        if (i>0 and i+1 in ratings and len(row["text"])<=14 and
                re.match(r"(?:好评|差评)商品:",compact(rows[i-1]["text"]))):
            continue
        yield row

def recovery_lines(rows):
    # Old captures lack bounding boxes. Keep line breaks visible as spaces
    # and let the owner check and edit the proposed grouping before import.
    result=[]
    group=[]
    for r in review_rows(rows):
        t=r["text"]
        if ui_line(t) or CHROME.fullmatch(t) or META.match(t) or STAMP.match(t):
            if group:result.append(" ".join(group))
            group=[]
        else:
            group.append(t)
    if group:result.append(" ".join(group))
    return result

CARD_DATE = re.compile(r"(20\d\d)(?:[.,年/-](\d\d?)[.,月/-](\d\d?)|(\d\d)(\d\d))日?$")
CARD_RATING = re.compile(r"(商品|包装|餐品|配送|口味):?([1-5])星")
# With a date, an imperfect label can still mark a card boundary. Only
# CARD_RATING above may supply scores, so damaged digits never become stars.
RATING_SHAPE = re.compile(r"(?:[\W0-9A-Za-z]{0,3}(?:商[品晶]|高品|包装|餐品|配送|口味):?\d[星是显品]){1,4}")
CARD_PROFILE = re.compile(r".{0,30}(?:[白黑黄金铂钻石银]{1,2}会员|买过.?\d+次)(?:买过.?\d+次)?$")
CARD_FOOTER = re.compile(r"^(?:[0O凸点赞心]?有用\d*|(?:好评|差评)商[品晶][:：].*)$")
ANON_HEADER = re.compile(r"^匿[名芒](?:用户|顾客|食客|买家)")
EMPTY_BODY = re.compile(r"^(?:该)?用[户尸](?:没[有冇]?|未)(?:填?写|留下)(?:评价)?内容[。.]?$")
PRIVATE_OR_UI = re.compile(
    r"〔已隐藏〕|https?:|www\.|@|[a-z0-9_-]{10,}|\d{5,}|密码|验证码|账号|帐号|密钥|个人资料|地址|"
    r"订单编号|手机号|顾客姓名|收件人|登录|通知中心|屏幕镜像|收到一条消息|买过.?\d+次|昵称|"
    r"会员|[li1]v\d|^[^，。！？]{1,18}[:：]|^.{1,20}20\d\d[./-]\d\d?[./-]\d\d?$|"
    r"^(?:点[菜餐].{0,6}评|该店大众|全店立减|外卖评|回头客\d|"
    r"当地人评|评分[\d.:]|月售\d|全部\d|有图.?视频|满\d+减|暂无评价|没有更多|加载中|商品详情|推荐菜|"
    r"立即回复|查看全部|好评商品|差评商品|[推睢]荐[:：]|该用户|美团外卖鼓励|评价管理)",re.I)


def mirror_candidates(lines,card_lines):
    """Only anonymous text. An unlabelled crop must still look like a sentence."""
    anchored=set(card_lines)
    result=[]
    for i,text in enumerate(lines):
        if not 2<=len(text)<=1000 or text in result or clean(text)!=text:continue
        plain=re.sub(r"\s+","",text)
        if (clean(plain)!=plain or PRIVATE_OR_UI.search(plain) or phone_control(plain) or ui_line(plain) or
                REPLY.match(plain) or REPLY_BODY.match(plain) or META.match(plain) or
                EMPTY_BODY.fullmatch(plain) or CARD_FOOTER.fullmatch(plain)):
            continue
        if i not in anchored and not (
                re.search(r"好吃|难吃|面条|味道|口感|口味|份量|分量|漏送|太贵|没给|很好喝|太咸|好评|差评|回购|餐具|骑手|外卖|送错|不新鲜|异物|不好吃|太辣|满意|失望|推荐|还行|不行|不错|再来|吃了|没熟|拉肚子",text)
                or (len(text)>=8 and re.search(r"[\u4e00-\u9fff]{3}[，。！？、,.!?]",text))
                or re.search(r"[\u4e00-\u9fff]{12}",text)):
            continue
        if re.search(r"[\u4e00-\u9fff]{2}",text):result.append(text)
    return result


def physical_rows(items):
    # Windows may return all left-column lines before the right column. The
    # first word can also be punctuation and much shorter than the whole line.
    ordered=[]
    for item in items:
        text=re.sub(r"\s+","",item["text"]).strip("·|丨•")
        if not text: continue
        top=item.get("top",item["y"])
        bottom=item.get("bottom",item["y"]+item["h"])
        ordered.append(dict(text=text, x=item["x"], end=item["end"], y=(top+bottom)/2,
                            h=max(1,bottom-top), parts=[item]))
    rows=[]
    for item in sorted(ordered,key=lambda r:r["y"]):
        if rows and item["y"]-rows[-1]["y"] < .52*min(rows[-1]["h"],item["h"]):
            row=rows[-1]
            row["parts"].extend(item["parts"])
            row["x"]=min(row["x"],item["x"])
            row["end"]=max(row["end"],item["end"])
            row["h"]=max(row["h"],item["h"])
        else:
            rows.append(item)
    for row in rows:
        if len(row["parts"])>1:
            row["parts"].sort(key=lambda p:p["x"])
            row["text"]="".join(re.sub(r"\s+","",p["text"]).strip("·|丨•") for p in row["parts"])
    return rows


def card_headers(rows,width):
    # A right-aligned date is useful if Windows missed the pale star labels.
    # Do not treat a date at the start of ordinary body text as a new card.
    result={}
    for i,row in enumerate(rows):
        t=compact(row["text"])
        stamp=CARD_DATE.search(t)
        ratings=t[:stamp.start()] if stamp else t
        values=CARD_RATING.findall(ratings)
        # The small star icon can be read as a punctuation mark, a single
        # Latin character or an emoji. Never strip these from actual reviews.
        labels=ratings.replace("〔表情〕","")
        noise=CARD_RATING.sub("",labels)
        if stamp and RATING_SHAPE.fullmatch(labels):
            pass
        elif values:
            if not re.fullmatch(r"[\W0-9A-Za-z]{0,5}",noise):continue
        elif not (stamp and not ratings and width and row["x"]>.56*width):
            continue
        fields={}
        for key,kinds in (("stars",("商品","餐品")),("packaging_stars",("包装",))):
            scores={int(s) for k,s in values if k in kinds}
            if len(scores)==1:fields[key]=scores.pop()
        if stamp:
            year,m,d,mm,dd=stamp.groups()
            try:
                day=date(int(year),int(m or mm),int(d or dd))
            except ValueError:
                pass
            else:
                if day<=date.today():fields["day"]=day.isoformat()
        result[i]=fields
    return result


def extract(items,regions=None,*,width=None,card_lines=None,metadata=None):
    rows=physical_rows(items)
    headers=card_headers(rows,width)
    if width is None and headers and any(menu(r["text"]) for r in rows[:min(headers)]):
        start=min(headers)
    else:
        start=0
    candidates=[]
    groups=[]
    anchored={}
    previous=None
    reply_row=None
    for i,row in enumerate(rows):
        if i<start:continue
        text=row["text"]
        h=max(row["h"],1)
        t=compact(text)
        # A profile sits above the star row, often in the same row as badges.
        profile=(i+1 in headers and len(t)<=32 and
                 ((i>0 and CARD_FOOTER.fullmatch(compact(rows[i-1]["text"]))) or
                  (width and row["x"]>.10*width and rows[i+1]["y"]-row["y"]<2.5*h)))
        if (i in headers or profile or CARD_PROFILE.fullmatch(t) or
                CARD_FOOTER.fullmatch(t) or EMPTY_BODY.fullmatch(t)):
            previous=reply_row=None
            continue
        # The top of a scrolled list can begin inside a merchant response.
        if REPLY.match(text) or REPLY_BODY.match(text):
            reply_row=row
            previous=None
            continue
        after_header=i-1 in headers or (i>0 and ANON_HEADER.match(compact(rows[i-1]["text"])))
        body=REVIEW_START.match(text) or (after_header and
                .65*h<row["y"]-rows[i-1]["y"]<3.6*max(h,rows[i-1]["h"]))
        stamp=STAMP.match(text)
        time_label=stamp and not re.search(r"[\u4e00-\u9fff]{3}",text[stamp.end():])
        if phone_control(text) or ui_line(text) or META.match(text) or (CHROME.fullmatch(text) and text not in ("好评","中评","差评")) or time_label or re.match(r"^(?:\S{0,6}\*+\S{0,6}|[★☆⭐]+|[1-5][星分])(?:20\d\d.*)?$",text):
            reply_row=None
            previous=None
            continue
        # A reply heading may use a different font size and sit above a
        # multi-line speech bubble. A labelled customer comment starts anew.
        if REVIEW_START.match(text):
            previous=None
        elif reply_row and row["y"]-reply_row["y"]<2.45*max(h,reply_row["h"]):
            reply_row=row
            continue
        reply_row=None
        text=re.sub(r"^(?:顾客评价|用户评价|评价内容|评价|评论内容|食客评价)[:：]?", "",text)
        inline=REPLY.search(text)
        if inline and (text[inline.end():].startswith(("：",":")) or REPLY_BODY.match(text[inline.end():])):
            text=text[:inline.start()]
            reply_row=row
        text=text.strip()
        if not text or ui_line(text):
            previous=None
            continue
        # A wrapped line starts close to the same left margin. Use both full
        # line heights instead of the first glyph of the second line.
        wrap=False
        if previous:
            step=(previous["h"]+h)/2
            in_card=len(candidates)-1 in anchored
            wide=previous["end"]-previous["x"]>9*step
            near_edge=width and previous["end"]>.80*width
            wrap=(.66*step<row["y"]-previous["y"]<2.22*step
                  and abs(previous["x"]-row["x"])<1.35*step
                  and (wide or (in_card and near_edge))
                  and (in_card or near_edge or not re.search(r"[。！？!?]$",previous["text"])))
        if wrap:
            candidates[-1]+=text
            groups[-1].extend(row["parts"])
        else:
            if len(text)<2 or not re.search(r"[\u4e00-\u9fffA-Za-z]",text):
                previous=None
                continue
            if body:anchored[len(candidates)]=headers.get(i-1,{})
            candidates.append(text)
            groups.append(row["parts"].copy())
        previous=row
    result=[]
    for i,(text,parts) in enumerate(zip(candidates,groups)):
        # Redact after joining as well, including a number split across lines.
        text=clean(text)
        if len(text.replace("〔已隐藏〕","").strip())<2 or ui_line(text):continue
        if regions is not None:regions.append(parts)
        if card_lines is not None and i in anchored:card_lines.append(len(result))
        if metadata is not None:metadata.append(anchored.get(i,{}))
        result.append(text)
        if len(result)==200:break
    return result

def mirror_result(items,width,height,reader):
    cards,metadata,groups=[],[],[]
    lines=extract(items,groups,width=width,card_lines=cards,metadata=metadata)
    partial=False
    if lines:
        # A full-width line close to the bottom may have a continuation below
        # the selected rectangle. Wait for the next frame before screening it.
        tail=physical_rows(groups[-1])[-1]
        margin=height-tail["y"]-tail["h"]/2
        near_edge=margin<1.7*tail["h"] and tail["end"]>.86*width
        if near_edge or margin<.12*tail["h"]:
            below=any(item["y"]>tail["y"]+.5*tail["h"] and
                      re.search(r"[\u4e00-\u9fffA-Za-z]",item["text"]) for item in items)
            if not below:
                partial=True
                lines.pop()
                metadata.pop()
                if cards and cards[-1]==len(lines):cards.pop()
    if reader=="PP-OCR":
        # Windows inserts separators between individual Chinese glyphs. The
        # local reader uses visible gaps. Restore these only on unchanged text,
        # never on a redacted line or a row with an inline merchant reply.
        for i,line in enumerate(lines):
            spaced="".join(p["text"].strip("·|丨•") for p in groups[i]).strip()
            if spaced.replace(" ","")==line and clean(spaced)==spaced:
                lines[i]=spaced
    # Full-screen checks can run after the owner accidentally switches apps.
    # Require visible review context before forwarding any candidates.
    labels=[compact(item["text"]) for item in items]
    review_page=bool(cards) or any(
        REVIEW_PAGE.fullmatch(t) or RATING.fullmatch(t) or menu(t) or
        ANON_HEADER.match(t) or REVIEW_START.match(t) or
        (PHONE_NAV.fullmatch(t) and ("评价" in t or "好评" in t or "待回复" in t))
        for t in labels)
    overlay=any(PHONE_OVERLAY.search(t) for t in labels)
    return {"lines":lines,"cardLines":cards,"metadata":metadata,"partial":partial,"reader":reader,
            "reviewPage":review_page,"overlay":overlay}

def recognize(data,regions=None,*,mirror=False):
    require(len(data)>24 and data[:8]==b"\x89PNG\r\n\x1a\n" and data[12:16]==b"IHDR","请重新选择截图")
    w,h=struct.unpack(">II",data[16:24])
    require(0<w<=9000 and 0<h<=9000 and w*h<=15000000,"图片过大，请分段截取")
    if mirror:
        try:
            from mirror_ocr import read
            items=read(data)
        except Exception as exc:
            # Some Windows installations only have the built-in Chinese OCR.
            # Never log OCR content or send the frame to a remote fallback.
            logging.getLogger(__name__).warning("Local mirror OCR unavailable (%s)",type(exc).__name__)
        else:
            if items:
                return mirror_result(items,w,h,"PP-OCR")
    shell=Path(os.environ.get("SystemRoot","C:/Windows"))/"System32/WindowsPowerShell/v1.0/powershell.exe"
    require(shell.is_file(),"截图识别需要 Windows 中文 OCR 组件")
    try:
        proc=subprocess.run([str(shell),"-NoProfile","-NonInteractive","-File",str(ROOT/"read_image.ps1")],
             input=base64.b64encode(data),capture_output=True,timeout=30,
             creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if proc.returncode:
            if b"NO_ZH_OCR" in proc.stderr: raise HTTPException(400,"请安装 Windows 简体中文光学字符识别组件")
            raise HTTPException(400,"本机文字识别无法启动，请检查 Windows 中文 OCR 组件和脚本权限")
        items=json.loads(proc.stdout.decode("utf-8-sig"))
        if mirror:
            return mirror_result(items,w,h,"Windows")
        return {"lines":extract(items,regions)}
    except (OSError,ValueError,subprocess.TimeoutExpired):
        raise HTTPException(400,"读取图片失败，请缩小截图范围再试")

def excel(data):
    try:
        from openpyxl import load_workbook
        import defusedxml
    except ImportError:
        raise HTTPException(400,"请用启动工作台.cmd 安装表格组件后重试")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            require(len(z.infolist())<1500 and sum(f.file_size for f in z.infolist())<30_000_000,"请精简表格后再导入")
        book=load_workbook(io.BytesIO(data),read_only=True,data_only=True,keep_links=False)
        try:
            fields={"平台","来源平台","门店","门店名称","店铺名称","商铺","评价编号","评价ID","评论ID","日期","评价时间","评价日期","星级","评分","评价星级","评价内容","评价","评论内容","评价正文"}
            for sheet in book.worksheets[:10]:
                out=io.StringIO()
                writer=csv.writer(out)
                cols=[]
                count=0
                for idx,row in enumerate(sheet.iter_rows(max_row=500,max_col=80,values_only=True)):
                    if not cols and idx>=20: break
                    values=[str(v).strip() if v is not None else "" for v in row]
                    if not cols:
                        if not set(values).intersection({"评价内容","评价","评论内容","评价正文"}): continue
                        cols=[i for i,v in enumerate(values) if v in fields]
                        writer.writerow([values[i] for i in cols])
                        continue
                    if not any(values[i] for i in cols): continue
                    count+=1
                    require(count<=200,"每批最多 200 条，请拆分表格")
                    writer.writerow([values[i] for i in cols])
                if count:
                    require((sheet.max_row or 0)<=500,"请先移除表格中多余的空行或拆分表格")
                    return {"raw":out.getvalue(),"count":count}
        finally:
            book.close()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400,"无法读取此工作簿，请选择未加密的 .xlsx 文件")
    raise HTTPException(400,"未找到评价，请检查表头是否包含「评价内容」")


# Only send isolated text strips. Re-encoding drops source metadata and unused pixels.
def review_strip(image,text,parts):
    from PIL import Image
    plain=compact("".join(p["text"] for p in parts))
    if plain!=compact(text) or clean(plain)!=plain or "〔已隐藏〕" in text:
        return
    if re.search(r"[\d０-９]{4}|[\w.-]+@|https?|www\.|[a-zA-Z]{4}|昵称|账号|密码|地址|号码|订单号|电话[:：]|[lL1I]v\d|用户|头像|会员|点评星级|商家回复|推荐[:：]|回复时间|平台|登录|切换门店|^.{1,15}[:：]",plain,re.I):
        return
    if len(plain)>500 or not re.search(r"吃|喝|面条|面[汤里太很有糊坨没煮不还]|味道|口感|口味|分量|份量|饭|难闻|肉|香|咸|辣|太[甜淡油硬软冷凉烫贵]|鲜|汤|炸酱|餐具|骑手|配送|态度|包装|少[送了给]|漏|没[给放送带]|送错|超时|等了|头发|虫|异物|拉肚子|变质|不[错行]|满意|失望|回购|好评|差评|服务|性价比|再来|推荐|嚼不动|咬不动|不建议|不会再|再也不|还行|一般般|卤蛋|酱包|没熟|差劲",plain):
        return
    if re.match(r"^(?:全店立减|外卖评价|免配送|评分|当地人评价|全部\d|打卡后|该店大众|月售|好评\d|差评\d|中评\d|评价管理|综合排序)",plain):
        return
    strips=[]
    for p in parts:
        x=max(0,int(p["x"])-1)
        y=max(0,int(p["top"])-1)
        right=min(image.width,int(p["end"])+2)
        bottom=min(image.height,int(p["bottom"])+2)
        height=bottom-y
        if height<8 or height>200 or right<=x or right-x>height*(2+len(compact(p["text"]))*1.8):
            return
        strips.append(image.crop((x,y,right,bottom)))
    width=max(s.width for s in strips)+12
    height=sum(s.height+6 for s in strips)+6
    if max(width,height)>4096 or width*height>1500000:return
    card=Image.new("RGB",(width,height),"white")
    y=6
    for strip in strips:
        card.paste(strip,(6,y))
        y+=strip.height+6
    return card

def vision_cards(data,lines,groups):
    from PIL import Image
    with Image.open(io.BytesIO(data),formats=["PNG"]) as source:
        source.load()
        cards=[]
        pixels=0
        for i,(text,parts) in enumerate(zip(lines,groups)):
            card=review_strip(source,text,parts)
            if card is None:continue
            pixels+=card.width*card.height
            if len(cards)>=20 or pixels>4000000:
                raise HTTPException(400,"评价过多，请分段识别")
            out=io.BytesIO()
            card.save(out,"PNG")
            cards.append((i,base64.b64encode(out.getvalue()).decode("ascii")))
    return cards
