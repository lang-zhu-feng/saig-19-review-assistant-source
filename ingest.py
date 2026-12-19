"""Only import the selected merchant's review columns, never customer fields."""
import csv
import re
import unicodedata
from datetime import date,datetime
import io
from fastapi import HTTPException
from wording import SHOP
from pydantic import BaseModel, Field

SAMPLE="赛题样本"
PLATFORMS=("美团外卖","饿了么","京东外卖","其他来源")
class Entry(BaseModel):
    text:str=Field(max_length=1000,min_length=1)
    stars:int=Field(default=0,ge=0,le=5)
    packaging_stars:int=Field(default=0,ge=0,le=5)
    day:date|None=None
    ref:str=Field(default="",max_length=120)

class Batch(BaseModel):
    platform:str="其他来源"
    shop:str=SHOP
    items:list[Entry]=Field(default_factory=list,max_length=200)
    raw:str=Field(default="",max_length=250000)
    table:bool=False
    recover:int|None=None

# Match whole platform controls, never substrings of a customer sentence.
RATING=re.compile(r"(?:(?:商品|包装|餐品|配送|口味)[:：]?[1-5]星)+(?:20\d\d[.,年/-]\d\d?[.,月/-]\d\d?日?)?")
SUMMARY=re.compile(r"(?:全部|最新|有图/?视频|有图|好评|中评|差评|回头客|当地人评价|追评|低分|高分|商家回复)(?:[0-9Oo]+[+万]?)?")
def compact(value):
    return re.sub(r"[\s()|·•丨]","",unicodedata.normalize("NFKC",value)).strip("。,.<>《》↓∨")
def menu(value):
    t=compact(value)
    return bool(re.search(r"[0-9]",t) and SUMMARY.sub("",t)=="" and
                (len(SUMMARY.findall(t))>=2 or t.startswith(("全部","回头客","当地人评价","有图"))))
def ui_line(value):
    t=compact(value)
    return bool(menu(t) or RATING.fullmatch(t) or re.fullmatch(
        r"(?:[一-]?满?\d+减\d+|免配送费|大众点评高分店(?:5G《?0)?|全部[vV]?|\d*商家|"
        r"\d+条(?:线下)?真实评价|大众点评评价|[囤图]?有图/?视频\d*|@?美团外卖鼓励真实[,、]?有帮助的评价|"
        r"买过\d+次|(?:白金|黑金|黄金|钻石|白银|铂金)会员|(?:该)?用户没有填写(?:评价)?内容|"
        r"(?:好评|差评)商品:.*|[凸]?有用\d*|[0O]{2,})",t))

def require(cond,msg):
    if not cond: raise HTTPException(400,msg)

def parse_day(value,idx):
    try:
        d=datetime.fromisoformat(value.strip().replace("/","-")).date()
        require(d<=date.today(),f"第 {idx} 行日期晚于今天")
        return d
    except ValueError:
        raise HTTPException(400,f"第 {idx} 行日期格式应为 YYYY-MM-DD")

def lines(raw):
    data=raw.lstrip("\ufeff").strip("\r\n")
    try:
        return [r for r in csv.reader(io.StringIO(data),delimiter="\t" if "\t" in data.partition("\n")[0] else ",",strict=True) if any(s.strip() for s in r)]
    except csv.Error:
        raise HTTPException(400,"表格格式错误，请使用导入模板")

def entries(batch):
    require(batch.platform in PLATFORMS and batch.shop==SHOP,"请选择陶仙居鱼籽炸酱面的评价来源")
    items=list(batch.items)
    if batch.raw:
        rows=lines(batch.raw)
        require(rows,"没有读到内容")
        headers=[s.strip() for s in rows[0]]
        if batch.table or any(s in headers for s in ("评价内容","评价","评论内容","评价正文")):
            def get(row,*names):
                return next((row[headers.index(k)].strip() for k in names if k in headers),"")
            names=("评价内容","评价","评论内容","评价正文")
            require(get(headers,*names),"缺少「评价内容」列，请按模板整理")
            require(len(set(headers))==len(headers),"列名重复")
            for i,r in enumerate(rows[1:],2):
                require(len(r)==len(headers),f"第 {i} 行列数不一致")
                shop=get(r,"门店","门店名称","店铺名称","商铺")
                plat=get(r,"平台","来源平台")
                require(not shop or shop==SHOP,f"第 {i} 行门店不符，请单独导入本店评价")
                require(not plat or plat==batch.platform,f"第 {i} 行平台与所选来源不符")
                day=get(r,"日期","评价时间","评价日期")
                stars=get(r,"星级","评分","评价星级").removesuffix("星").removesuffix(".0") or "0"
                text=get(r,*names)
                ref=get(r,"评价编号","评价ID","评论ID")
                require(stars in list("012345") and 0<len(text)<=1000 and len(ref)<=120,f"第 {i} 行请检查星级、评价内容和编号")
                items.append(Entry(text=text,stars=int(stars),day=parse_day(day,i) if day else None,ref=ref))
        else:
            for i,s in enumerate(batch.raw.splitlines(),1):
                if not s.strip(): continue
                n,sep,t=s.partition("\t")
                require(not sep or (n.strip() in list("12345") and "\t" not in t),f"第 {i} 行请使用模板表头或每行一条评价")
                text=(t if sep else n).strip()
                require(0<len(text)<=1000,f"第 {i} 行请填写 1 至 1000 字")
                items.append(Entry(text=text,stars=int(n) if sep else 0))
    require(0<len(items)<=200,"每次导入 1 至 200 条")
    require(all(not r.day or r.day<=date.today() for r in items),"评价日期晚于今天")
    result=[i for i in items if not ui_line(i.text)]
    require(result,"只读到了平台标签或评分，请选择顾客评价正文")
    return result
