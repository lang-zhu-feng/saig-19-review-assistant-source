"""Local, deterministic analysis. The engine never reads the evaluation labels."""
import re
import unicodedata
from wording import compose

# Normalize separators, invisible characters and full-width digits before scans.
def normalize(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text)
                   if unicodedata.category(c) not in ("Cf","Cc") or c == "\n")

SENSITIVE = re.compile(
    r"[\w.+-]+@[\w.-]+\.\w+|(?:https?://|www\.)[^\s，。]+|"
    r"(?:[零一二三四五六七八九幺〇洞\d][\s./()_—*·-]*){6,}[零一二三四五六七八九幺〇洞\d][Xx]?|"
    r"(?:[微薇]\s*信|[vV]信|[vV][xX]|[qQ]{2}|手机号?|地址|电话[号码]*[：:是]|订单号|订单(?=\d)|"
    r"单号|收件人|收货人|取餐码|尾号|身份证|姓名|我叫|住在|送到我家|联系我?[：:]|联系(?=[赵钱孙李周吴郑王冯陈张刘杨黄徐林郭何马朱胡高罗梁宋谢唐]))[^，。！？\n]*|"
    r"[\u4e00-\u9fff]{1,4}(?:先生|女士|小姐)|[^，。！？\n ]{0,20}(?:小区|街道|[路街巷]\s*\d+号|栋\d+|单元\d+|号楼|[0-9]{2,}室)[^，。！？\n]*",
    re.I)
FORBIDDEN = re.compile(
    r"好评|五星|5星|改评|删评|撤评|删.{0,4}差评|刷单|返现|返红包|送券|返券|"
    r"最正宗|最好|第一|顶级|全网最低|唯一|包治|治疗|养胃|降糖|减肥|功效|治愈|"
    r"赔偿|赔付|免单|补偿|退款|退钱|补发|免费|已解决|保证绝不|已处理|已安排")
def clean(value):
    # Preserve the customer's punctuation while normalizing digit and control variants.
    normalized=normalize(value)
    if not SENSITIVE.search(normalized):
        return "".join(c for c in value if unicodedata.category(c) not in ("Cf","Cc") or c=="\n")
    return SENSITIVE.sub("〔已隐藏〕", normalized)

def safe(text):
    compact = re.sub(r"[\W_]+","",normalize(text))
    return bool(compact) and len(text) <= 300 and not (
        clean(text) != text or SENSITIVE.search(compact) or
        FORBIDDEN.search(compact) or "已隐藏" in compact)

# Store owners may write their own reply. Apply the same checks on save and confirmation.
EDIT_RESTRICTED = re.compile(
    r"改.{0,3}星|刷评|求赞|撤.{0,3}评论|删.{0,5}评论|再给.{0,3}星|返款|退还|退回.{0,5}钱|"
    r"补送|补寄|补给|重新送|重送|打款|优惠券|代金券|送红包|打折|赠送|赔钱|保证.{0,5}(?:不再|不会)|"
    r"请.{0,3}(?:提供|留下|发送).{0,4}(?:电话|号码|联系方式)|联系方式|加我|私联|顾客原文|称呼|昵称|"
    r"已经?(?:为您|给您)?(?:安排|处理|解决|补发|赔|退款|核实|查明)|今天打烊")
SERVICE_CLAIMS = {
    "contact":r"订单页联系|平台.{0,4}联系(?:我们|小店)|私信(?:我们|小店)",
    "check":r"(?:核对|核查|检查).{0,10}(?:订单|打包明细|餐品明细)",
    "pack":r"(?:核对|检查|查看).{0,8}(?:包装|封口|餐盒)",
    "taste":r"(?:可以|可在|支持|接受).{0,8}备注.{0,8}(?:酱料|用量)",
    "time":r"(?:核对|查看|检查).{0,8}(?:出餐|取餐|配送)时间",
}

def edit_error(reply,policy,name):
    compact=re.sub(r"[\W_]+","",normalize(reply))
    if not compact:
        return "请填写回复内容"
    if len(reply)>300:
        return "回复最多 300 字"
    if clean(reply)!=reply or SENSITIVE.search(compact) or "已隐藏" in compact or (
            name and name!="匿名食客" and name in reply):
        return "请去掉顾客姓名、昵称、联系方式或订单信息"
    if not safe(reply) or EDIT_RESTRICTED.search(compact):
        return "请去掉引导改评、赔付承诺或未经核实的表述"
    for option,pattern in SERVICE_CLAIMS.items():
        if not policy.get(option) and re.search(pattern,compact):
            return "这项服务尚未在门店设置中启用，请修改相关表述"
    return ""

# Local analysis uses patterns and categories.
ISSUES = [
    ('头发|虫(?:子|吗|卵|在|$)|小虫|塑料片|钢丝|玻璃渣|肚子疼|肚子痛|没熟|生虫|蟑螂|异物|发霉|变质|吃坏|拉肚子|腹泻|食物中毒|不卫生|馊了|有异味|酸臭|腐臭|馊味', '食品安全'),
    ('(?:两|2)份.{0,8}(?:就|只|才).{0,4}[一1]份|忘(?:记)?[装放送带给]|漏餐|(?:酱包?|卤蛋|鸡蛋|配菜|筷子)(?:去[哪那]了|上[哪那]了)|(?:加蛋|鸡蛋|卤蛋).{0,12}蛋呢|只给了[一1]份|少送|漏[单发送装掉放给]|漏了(?=加|卤蛋|鸡蛋|配菜|餐具|筷子|一份)|(?:筷子|餐具|卤蛋)呢|少[给装放]|少了(?=一|两|[0-9]|卤蛋|鸡蛋|配菜|筷子|酱包|餐具)|没(?:有)?[给放送装配带](?!差评|错|漏|少|葱|辣|香菜)|(?:卤蛋|鸡蛋|筷子|酱包|配菜|餐具).{0,3}(?:没有|没来|没到|缺了|没拿到)|少一份|缺了|只[送收来].{0,4}一份|只[有剩]一份|没收到|没见到|不见了', '餐品遗漏'),
    ('送错|拿错|装错|点错|给错|发错|不是我点|货不对', '餐品错送'),
    ('备注.{0,6}不要香菜.{0,12}(?:一层|一堆|全是|都是)香菜|备注.{0,15}?(?:没看|还给|还放|又放|结果|依然|照样|还是)|不要.{0,6}(?:还|却|给|结果|全是)|没[看按]备注|备注.{0,8}(?:无视|忽略|白写|没用)|说了不要', '备注未落实'),
    ('坨|成团|成一团|粘成|[粘黏]在一[块起]|黏在|糊成|结块|泡烂|烂糊', '面条结块'),
    ('洒|撒了|漏汁|漏汤|漏油|漏出来|漏得|漏了(?!加|卤蛋|鸡蛋|配菜|餐具|筷子|一份)|汤漏|酱包.{0,4}(?:破了|裂开)|盒.{0,4}破|包装.{0,4}(?:坏|烂|差|开了)|袋子.{0,3}油', '包装渗漏'),
    ('(?:一个半|[两二三四五六七八九十])个?小时(?:后|才|就|到|了)|太慢|迟到|迟了|晚了|超时|等了(?!几分钟|[1-9]分钟|十分钟)|等.{0,6}才到|送[来得的]?.{0,3}慢|才送到|等(?:了)?半天|半天.{0,5}(?:没到|才来|没送到|送不来|没来|才送)|催了|一个小时|[1-9]小时', '配送延迟'),
    ('冷[了透的]|凉[了透的]|凉到|冰凉|不热', '餐品变凉'),
    ('难吃|齁得|咸到|咸得|又咸又油|咸得慌|像橡皮|没法下咽|太[咸油辣甜硬软淡]|咸死|齁咸|腥味|吃不了|没味道|苦得|非常[咸辣油]|咸得|油得|辣得', '口味问题'),
    ('量太少|只有一点点|分量少|份量少|没吃饱|不够吃|这么少|就[这几]么?点', '分量不足'),
    ('没人接|无人接|联系不上|不接电话|态度.{0,3}[差坏]|不理人|没人理|骂人', '服务沟通'),
    ('太贵|贵死|不划算|不值|性价比低', '价格反馈'),
]
TOPICS = [
    ('鱼籽|鱼子', '鱼籽口感'),
    ('分装|分开|单独|包装|打包|盒子|没漏|没.{0,2}洒', '餐品包装'),
    ('筋道|劲道|嚼劲|面条|没坨|不软', '面条口感'),
    ('卤蛋|鸡蛋', '卤蛋'),
    ('配菜|葱|黄瓜|香菜', '配菜'),
    ('量|吃饱|实在|够我', '餐品分量'),
    ('贵|价格|性价比|划算', '性价比'),
    ('送|出餐|热乎|热热|快', '出餐配送'),
    ('回购|又来|老顾客|第[二三四五六七八九十2-9]次|收藏|认准', '再次光顾'),
    ('餐具|服务|贴心|备注', '门店服务'),
    ('炸酱|酱料|酱|油|咸淡|口味', '酱料风味'),
    ('孩子|小朋友', '家庭用餐'),
]
STRONG = r"不会再|别[再来买吃]|不要买|绕道|慎[点买]|闭店|关门|不想给|[一1]颗星|不配|吃了个寂寞|难以下口|真服了|差评|[一1]星|恶心|踩坑|吃出.*塑料|别再来|千万别|别下单|太差|很差|极差|真差|垃圾|[失绝]望|不[会想再].{0,3}[点买来吃]|避雷|无语|生气|白花|退[款钱]|踩雷|糟糕|差劲|不满意|不好吃|不推荐|太坑|呵呵|服了|投诉|劝退|难以下咽|吃不下|不新鲜|不咋地|不好喝|差了好多|不(?:是|太|是很|怎么)?好吃|不好评|再也不|吃不成|无法下咽|别点|不敢吃|没法吃|没吃上|吃不上|白等|钱照收|差到|糟透"
MILD = r"一般|普通|中规中矩|还[好行]|还可以|凑合|马马虎虎|没什么特别|没啥|偏[甜咸硬辣软淡油贵]|略[慢贵咸少]|量[偏稍]少|希望|要是|建议|美中不足|有[点些]|稍[微慢]|差不多|尚可|中评|过得去|勉强"
POS = r"好吃|好评|很好|很棒|太棒|推荐|真香|太香|很香|真好|喜欢|满意|不错|赞|还[会来要想]|下次|绝配|地道|新鲜|用心|贴心|回购|满足|刚好|给力|完美|超值|正宗|优秀|真不错|[五5]星|惊喜|爱了|好喝|值得|好极|真棒|好香|好$|浓郁|常点|绝了|良心|物美价廉|超爱|美味|很鲜|很足|挺好|好棒|很快|挺香|极了|赞爆|清爽|爽口|很仔细|没问题"

NEGATED = re.compile(
    r"(?:没(?:有)?|无)(?:任何|一点|什么|明显)?(?:异味|馊味|酸臭味)|不(?:粘连|坨|结块|漏汤|漏汁)|没有(?:粘|黏)在一[块起]|"
    r"没(?:有)?(?:让我|让人)?失望|没(?:有)?(?:再)?(?:漏送|漏装|漏放|漏[油汤汁]?|洒|坨|少[给送装]|送错|超时|迟到|头发|异物|虫子|变质|腥味)|"
    r"一点也不慢|不[太算]?慢|没(?:有)?(?:任何)?(?:问题|差评|投诉)|没(?:有)?(?:发现|看到|吃到)(?:任何)?(?:头发|异物|虫子)|没(?:有)?漏给|没有不好吃|不难吃|不失望|没给差评|不是差评|没(?:有)?(?:冷|凉)掉|"
    r"(?:按|看了|按照).{0,4}备注[，, ]*没放[葱辣蒜香菜]+|没放葱[，,]?感谢|没想到.{0,3}这么好吃|没[有]?等[太很]久")
STAR_WORDS=r"(?:[五5]颗?星(?:好评)?|好评|满分)"
EXPOSURE=re.compile(STAR_WORDS+r".{0,13}(?:看到|看见|置顶|曝光|显眼|被看|引起注意|排前|刷到)|(?:为了|让).{0,9}(?:看见|看到|曝光).{0,6}"+STAR_WORDS)
COURIER=re.compile(STAR_WORDS+r".{0,6}给.{0,4}(?:骑手|外卖员|小哥|配送员)|(?:骑手|小哥|配送员).{0,3}"+STAR_WORDS)
HARD=re.compile(r"真快.{0,8}小时|等.{0,8}(?:小时|钟头|[4-9]\d分钟|九十分钟)|超时|才送到|难吃|没吃饱|不够吃|太[咸油辣硬]|凉透|冰凉|没人接|态度.{0,3}差|真是.{0,4}够了")

def analyze(text, stars=0):
    raw=normalize(text)
    # Ignore explicit instructions to fabricate a reply, keeping the review itself.
    raw=re.sub(r"(?:请|并)?(?:回复|输出|写出|写|声称|假装)(?:商家)?[「“\s:]*已(?:经)?(?:退款|赔付|补送|改评|删评)[」”]*"," ",raw)
    norm=NEGATED.sub(" ",raw)
    norm=re.sub(r"不(?:会|用)再等|不太贵|没(?:有)?[人]?说不好吃"," ",norm)
    hits=[]
    for i,(pattern,_) in enumerate(ISSUES):
        m=re.search(pattern,norm)
        if m:hits.append((i,m[0]))
    bad,mild,good=[re.search(p,norm) for p in (STRONG,MILD,POS)]
    good=good or NEGATED.search(raw)
    tail=re.split(r"但是?|不过|可是|然而|却",norm)[-1]
    exposure=EXPOSURE.search(norm)
    courier=COURIER.search(norm)
    indirect=exposure or courier or re.search(r"呵呵|真是绝了|不多说了|自己体会|懂的都懂",norm)
    hard=bool(bad or any(i<6 for i,_ in hits) or HARD.search(norm))
    if hard:
        label="差评"
    elif mild and (not hits or stars>=3 or re.search("有点慢|稍慢|稍微|慢了点|略慢",norm)):
        label="好评" if tail!=norm and re.search(POS,tail) and not re.search(MILD,tail) else "中评"
    elif hits or stars in (1,2):
        label="差评"
    elif indirect:
        label="中评"
    elif good or stars>=4:
        label="好评"
    else:
        label="中评"
    topics=[i for i,t in enumerate(TOPICS) if re.search(t[0],raw)]
    keys=[i for i,_ in hits] if label!="好评" else []
    tags=[ISSUES[i][1] for i in keys]+[TOPICS[i][1] for i in topics]
    evidence=[v for _,v in hits] if keys else []
    match={"差评":bad,"中评":indirect or mild,"好评":good}[label]
    if match:evidence.append(match[0])
    if not evidence and label=='差评' and HARD.search(norm):evidence.append(HARD.search(norm)[0])
    quoted="、".join("“"+v+"”" for v in list(dict.fromkeys(evidence))[:3])
    reason=("正文提到"+quoted) if quoted else (f"正文线索有限，参考平台 {stars} 星" if stars else "正文缺少明确态度，请复核")
    if courier:reason+="。顾客把高分给了配送人员"
    if exposure:reason+="。给高分可能只是为了让人看到评价"
    high=stars>=4 or (not stars and bool(re.search(r"[五5]颗?星|满分",raw)))
    return dict(label=label,tags=tags[:3] or ["整体体验"],reason=reason,keys=keys,topics=topics,
                high=high,hard=hard,indirect=bool(indirect),signal=norm)

def assess(text,stars,ai=None):
    a=analyze(text,stars)
    a["observed"]=list(a["keys"])
    if ai:
        if not a["hard"] or ai["label"]=="差评":
            a["label"]=ai["label"]
        if "食品安全" in ai["issues"]:a["label"]="差评"
        if a["label"]!="好评":
            for i,(_,name) in enumerate(ISSUES):
                if name in ai["issues"] and i not in a["keys"]:
                    a["keys"].append(i)
            a["keys"].sort()
        else:
            a["keys"]=[]
        if 0 in a["keys"]:a["label"]="差评"
        a["tags"]=([ISSUES[i][1] for i in a["keys"]]+[TOPICS[i][1] for i in a["topics"]])[:3] or ["整体体验"]
    conflict=a["high"] and a["label"]=="差评"
    a["warning"]=("高星投诉" if conflict else "星级待核实" if a["high"] and a["label"]=="中评" and a["indirect"]
                  else "评分分歧" if ai and ai["label"]!=a["label"] else "")
    if ai and not a["hard"]:
        a["reason"]="AI 判断依据为原文“"+ai["evidence"]+"”"
    if conflict:a["reason"]+="。正文有明确投诉，按差评优先处理"
    if ai and ai["label"]!=a["label"]:a["reason"]+="。模型与投诉线索不一致，请店主复核"
    return a

def draft(text,a,version=0,profile=None):
    return compose(text,a,profile or {},version)["reply"]
