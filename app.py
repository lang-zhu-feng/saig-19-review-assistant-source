import asyncio
from airplay import receiver
from quickread import excel, recognize, recovery_lines, vision_cards, mirror_candidates
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request, APIRouter
from phone import PhoneShare, phone_db, phone_synced, protect, practice
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from datetime import date, datetime
from engine import ISSUES, analyze, clean, safe, assess, edit_error
import scoring
import threading
from wording import SHOP, OPTIONS, compose, permitted
from ingest import SAMPLE, PLATFORMS, Entry, Batch, entries, require, ui_line, menu, RATING, compact

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get("TAO_DB", ROOT/"reviews.sqlite"))
KEY = secrets.token_bytes(32)
SAMPLES = [(int(s),n,t) for s,n,t in (line.split("\t") for line in
    (ROOT/"samples.tsv").read_text("utf8").splitlines())]

# Fixed competition fixtures. No live store query or cloud request is needed for replay.
SIMULATED=(
    (5,"五星给骑手，雨这么大还提前到了。可我把袋子翻了两遍，酱包没给，这面怎么拌呀？"),
    (2,"一提袋子底下就在滴，打开一看酱汁洒了大半，剩下那点只够拌半碗。"),
    (3,"炸酱闻着挺香，就是拌完有点咸，吃两口就得喝口水。"),
    (4,"黄瓜丝拌着挺清爽的，就是两筷子就夹完了，希望能多给点黄瓜丝。"),
    (5,"面和酱分开装的，开完会才顾上吃，面没坨，拌两下就散开了，很满意。"),
    (5,"鱼籽一咬就爆开了，拌在面里也没有腥味，吃到最后还在拿筷子挑碗底那几粒，真好吃。")
)
def db_path():
    path=Path(phone_db.get() or DB)
    return path.with_name(path.name+".practice") if practice.get() else path

@contextmanager
def connect(write=False):
    db = sqlite3.connect(db_path(),timeout=6)
    db.row_factory = sqlite3.Row
    try:
        with db:
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
    finally:
        db.close()

def profile(db):
    return json.loads(db.execute("SELECT options FROM store").fetchone()[0])

def analysis(row):
    ai=json.loads(row["ai"]) if "ai" in row.keys() and row["ai"] else None
    return assess(row["text"],row["stars"],ai)

def plan(row,policy,version=0,label=None):
    a=analysis(row)
    a["label"]=label or row["label"]
    local=compose(row["text"],a,policy,version)
    ai=json.loads(row["ai"]) if "ai" in row.keys() and row["ai"] else None
    if not ai or ai.get("draft_label",ai["label"])!=a["label"] or (a["indirect"] and not a["observed"] and a["label"]=="中评"):
        return local
    drafts=scoring.approved_drafts(row["text"],a["label"],ai.get("drafts"))
    if not drafts or (0 in a["keys"] and 0 not in a["observed"]):
        return local
    # Keep service wording and food safety guidance outside the model's control.
    suffix=local["groups"][2]
    if 0 in a["keys"]:
        drafts=[d+local["groups"][1][0] for d in drafts]
    choices=list(drafts)
    if len(choices)==1 and not local["clarify"]:
        alternative="".join(local["parts"][:2])
        if alternative and alternative not in choices:
            choices.append(alternative)
    parts=["",choices[version%len(choices)],suffix[0]]
    return dict(reply="".join(parts),parts=parts,groups=[[""],choices,suffix],
                subject="原文“"+ai["evidence"]+"”",clarify=False,basis=local["basis"],generated=drafts)

def insert(db,text,stars=0,name="匿名食客",age=0,platform=SAMPLE,day=None,ref="",packaging_stars=0):
    text=clean(text.strip())
    if not text.replace("〔已隐藏〕","").strip(): return None
    a=analyze(text,stars)
    created=time.time()-age
    day=str(day or datetime.fromtimestamp(created).date())
    signature=json.dumps([platform,SHOP,["ref",ref] if ref else [day,text,stars]])
    key=hashlib.sha256(signature.encode()).hexdigest()
    if platform!=SAMPLE and db.execute("SELECT 1 FROM reviews WHERE unique_key=? AND capture IS NOT NULL",(key,)).fetchone():
        key="verified-"+key
    reply=compose(text,a,profile(db))["reply"]
    cur=db.execute("""INSERT OR IGNORE INTO reviews
        (name,text,stars,created,label,reply,platform,day,unique_key,packaging_stars)
        VALUES (?,?,?,?,?,?,?,?,?,?)""",(name,text,stars,created,a["label"],reply,platform,day,key,packaging_stars))
    return cur.lastrowid if cur.rowcount else None

def sample_offset(index):
    return sum(index>=n for n in (9,15,22,27,37,45))

def add_examples(db):
    # Reuse only verified cloud results for these fictional reviews. Never score on startup.
    examples=json.loads((ROOT/"ai_examples.json").read_text("utf8"))
    for i,item in enumerate(examples):
        if db.execute("SELECT 1 FROM reviews WHERE platform=? AND text=? AND stars=?",
                      (SAMPLE,item["text"],item["stars"])).fetchone():
            continue
        rid=insert(db,item["text"],item["stars"],item["name"],age=480+i*10,ref=item["ref"])
        if rid is None:
            continue
        row=dict(db.execute("SELECT * FROM reviews WHERE id=?",(rid,)).fetchone())
        ai=item["ai"]
        if not ai["evidence"] or ai["evidence"] not in row["text"] or ai["label"]!=scoring.score_label(ai["score"]):
            continue
        row["ai"]=json.dumps(ai,ensure_ascii=False)
        row["label"]=analysis(row)["label"]
        p=plan(row,profile(db))
        if p.get("generated"):
            db.execute("UPDATE reviews SET ai=?,label=?,reply=? WHERE id=?",
                       (row["ai"],row["label"],p["reply"],rid))

def isolate_old_captures(db):
    if "capture" in {r[1] for r in db.execute("PRAGMA table_info(reviews)")}:
        return
    db.execute("ALTER TABLE reviews ADD COLUMN capture INTEGER")
    groups=[]
    for row in db.execute("""SELECT * FROM reviews WHERE platform!=? AND stars=0 AND sent IS NULL
                             AND NOT manual AND NOT edited AND version<=2 ORDER BY id""",(SAMPLE,)):
        prev=groups[-1][-1] if groups else None
        if not prev or row["id"]!=prev["id"]+1 or row["platform"]!=prev["platform"] or not 0<=row["created"]-prev["created"]<.05:
            groups.append([])
        groups[-1].append(row)
    for group in groups:
        # Recover only batches with both storefront tabs and product ratings.
        full=any(menu(r["text"]) for r in group) and any(RATING.fullmatch(compact(r["text"])) for r in group)
        for r in group:
            if full or ui_line(r["text"]):
                # Positive = pending, zero = archived, NULL = active.
                db.execute("UPDATE reviews SET capture=?,version=version+1 WHERE id=?",
                           (group[0]["id"] if full else 0,r["id"]))
    db.execute("UPDATE store SET revision=revision+1")

def captures(db):
    groups={}
    for row in db.execute("SELECT * FROM reviews WHERE capture>0 ORDER BY id"):
        groups.setdefault(row["capture"],[]).append(row)
    return [dict(id=k,platform=rows[0]["platform"],lines=recovery_lines(rows)) for k,rows in groups.items()]

def init():
    with connect(True) as db:
        db.execute("CREATE TABLE IF NOT EXISTS store (options TEXT, revision INTEGER)")
        if not db.execute("SELECT 1 FROM store").fetchone():
            db.execute("INSERT INTO store VALUES ('{}',1)")
        columns={r[1] for r in db.execute("PRAGMA table_info(reviews)")}
        legacy=columns and "platform" not in columns
        if legacy:
            db.execute("ALTER TABLE reviews RENAME TO reviews_v1")
        db.execute("""CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY, name TEXT, text TEXT, stars INTEGER, created REAL,
            label TEXT, reply TEXT, version INTEGER DEFAULT 1, manual INTEGER DEFAULT 0,
            sent REAL, receipt TEXT UNIQUE, platform TEXT,day TEXT,unique_key TEXT UNIQUE)""")
        if legacy:
            for old in db.execute("SELECT * FROM reviews_v1 ORDER BY id"):
                text=clean(old["text"])
                key=hashlib.sha256(str(old["id"]).encode()).hexdigest()
                reply=old["reply"] if old["sent"] else plan(dict(old)|{"text":text},{})["reply"]
                offset=sample_offset(old["id"]-1) if old["id"]<=len(SAMPLES) else 0
                stamp=old["created"]-offset*86400
                db.execute("INSERT INTO reviews VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (old["id"],old["name"],text,old["stars"],stamp,old["label"],reply,
                   old["version"]+1,old["manual"],old["sent"],old["receipt"],SAMPLE,
                   str(datetime.fromtimestamp(stamp).date()),key))
            db.execute("DROP TABLE reviews_v1")
        if "ai" not in {r[1] for r in db.execute("PRAGMA table_info(reviews)")}:
            db.execute("ALTER TABLE reviews ADD COLUMN ai TEXT")
            policy=profile(db)
            for row in db.execute("SELECT * FROM reviews WHERE sent IS NULL").fetchall():
                a=analysis(row)
                label=row["label"] if row["manual"] and 0 not in a["keys"] else a["label"]
                p=plan(row,policy,label=label)
                if label!=row["label"] or not permitted(row["reply"],p):
                    db.execute("UPDATE reviews SET label=?,reply=?,version=version+1 WHERE id=?",
                               (label,p["reply"],row["id"]))
        if "edited" not in {r[1] for r in db.execute("PRAGMA table_info(reviews)")}:
            db.execute("ALTER TABLE reviews ADD COLUMN edited INTEGER NOT NULL DEFAULT 0")
        isolate_old_captures(db)
        if "packaging_stars" not in {r[1] for r in db.execute("PRAGMA table_info(reviews)")}:
            db.execute("ALTER TABLE reviews ADD COLUMN packaging_stars INTEGER NOT NULL DEFAULT 0")
        if practice.get():
            db.execute("CREATE TABLE IF NOT EXISTS replay (started REAL, delivered INTEGER, base INTEGER)")
            return
        if not db.execute("SELECT 1 FROM reviews LIMIT 1").fetchone():
            for i,(s,n,t) in enumerate(SAMPLES):
                insert(db,t,s,n,120+i*315+sample_offset(i)*86400)
        add_examples(db)
        for n,(stars,text) in enumerate(SIMULATED,1):
            if not db.execute("SELECT 1 FROM reviews WHERE platform=? AND text=?",(SAMPLE,text)).fetchone():
                insert(db,text,stars,f"模拟评价 {n:02d}",age=540+n,ref=f"tao19-sim-20261218-{n}")

@asynccontextmanager
async def lifespan(app):
    init()
    try:
        yield
    finally:
        await asyncio.gather(asyncio.to_thread(share.stop),asyncio.to_thread(manager.stop),asyncio.to_thread(receiver.stop))

app = FastAPI(lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=["127.0.0.1","localhost","testserver"])

app.middleware("http")(protect)

def public(row,policy):
    a=analysis(row)
    result=dict(row)
    result["ai"]=json.loads(row["ai"]) if row["ai"] else None
    result.pop("unique_key")
    result.pop("capture",None)
    p=plan(row,policy)
    result.update(generated=p.get("generated",[]),choices=len(p["groups"][1]),issues=[ISSUES[i][1] for i in a["keys"]],
        warning=a["warning"],clarify=p["clarify"],safety=0 in a["keys"],
        reason=("店主手动修正。"+a["reason"]) if row["manual"] else a["reason"],
        tags=a["tags"],subject=p["subject"],basis=p["basis"])
    return result

def revision(db):
    return db.execute("SELECT COALESCE(sum(version),0)+(SELECT revision FROM store) FROM reviews").fetchone()[0]

@app.get("/api/health")
def health():
    return {"service":"tao-merchant-19","mirror":4}

routes=APIRouter()
app.state.read_limit=asyncio.Semaphore(2)

@routes.post("/api/live/start")
def start_live(restart:bool=False):
    require(practice.get(),"请在模拟接收页面开始")
    init()
    with connect(True) as db:
        # Paired devices join the same rehearsal. A second tab must not erase edits.
        if not restart and (phone_synced.get() or (not phone_db.get() and manager.current and manager.current.valid())):
            replay=db.execute("SELECT started FROM replay").fetchone()
            if replay and time.time()-replay["started"]<1800:
                return {"count":len(SIMULATED)}
        # This database contains only the temporary rehearsal. Keep versions
        # monotone so that tabs from a previous run cannot confirm new drafts.
        rev=revision(db)+1
        base=db.execute("SELECT COALESCE(MAX(id),0) FROM reviews").fetchone()[0]
        db.execute("DELETE FROM reviews")
        db.execute("DELETE FROM replay")
        db.execute("UPDATE store SET revision=?, options='{}'",(rev,))
        db.execute("INSERT INTO replay VALUES (?,?,?)",(time.time()+2,0,base))
    return {"count":len(SIMULATED)}

def deliver_due(now):
    if not practice.get():return
    with connect() as db:
        info=db.execute("SELECT * FROM replay").fetchone()
        if not info or info["delivered"]>=len(SIMULATED) or now<info["started"]+info["delivered"]*5:return
    with connect(True) as db:
        info=db.execute("SELECT * FROM replay").fetchone()
        if not info:return
        index=info["delivered"]
        # Make delayed reconnections catch up in order. Concurrent listeners
        # share this cursor and do not duplicate arrivals.
        while index<len(SIMULATED) and now>=info["started"]+index*5:
            n=(1,5,3,2,6,4)[index]
            stars,text=SIMULATED[n-1]
            rid=insert(db,text,stars,f"模拟评价 {n:02d}",ref=f"demo-{n}")
            if rid is not None and info["base"]:
                db.execute("UPDATE reviews SET id=? WHERE id=?",(info["base"]+index+1,rid))
            index+=1
        db.execute("UPDATE replay SET delivered=?",(index,))


async def read_mirror(request,data):
    if (request.app is not app or not request.client or
            request.client.host not in {"127.0.0.1","::1"} or phone_db.get()):
        raise HTTPException(403,"请从本机工作台选择投屏窗口")
    local=await asyncio.to_thread(recognize,data,mirror=True)
    full=request.headers.get("x-tao-mirror-area")=="full"
    if local.get("overlay") or (full and not local.get("reviewPage")):
        return {"reader":local["reader"],"lines":[],"cardLines":[],"metadata":[],
                "blocked":"请关闭手机通知或遮挡" if local.get("overlay") else "请在手机上显示评价列表"}
    if request.headers.get("x-tao-mirror")!="ai":return local
    candidates=mirror_candidates(local["lines"],local["cardLines"])
    # Only text is sent for screening. Keep the first occurrence's card data
    # locally, even when the model drops earlier lines or we skip a seen page.
    by_text={}
    for text,meta in zip(local["lines"],local.get("metadata",[])):
        by_text.setdefault(text,meta)
    seen=set(request.headers.get("x-seen-lines","")[:6500].split(","))
    hashes=[hashlib.sha256((by_text.get(t,{}).get("day","")+"|"+compact(t)).encode()).hexdigest()[:20]
            for t in candidates]
    info={"reader":local["reader"],"partial":local.get("partial",False),"hashes":hashes}
    fresh=[t for t,h in zip(candidates,hashes) if h not in seen]
    if await request.is_disconnected():raise HTTPException(400,"已停止读取")
    if not fresh:
        return {**info,"lines":[],"metadata":[],"unchanged":bool(candidates)}
    cfg=scoring.settings()
    if not cfg.get("key"):return {**local,"fallback":"DeepSeek 尚未配置"}
    if len(fresh)>40 or sum(map(len,fresh))>6000:
        raise HTTPException(400,"本屏评价过多，请缩小选区")
    if not scoring.LIMIT.acquire(False):
        raise HTTPException(429,"当前 AI 任务较多，请稍后重试")
    try:
        selected=await asyncio.to_thread(scoring.screen_reviews,cfg,fresh)
    except HTTPException as error:
        return {**local,"fallback":error.detail}
    finally:
        scoring.LIMIT.release()
    return {**info,"lines":selected,"metadata":[by_text.get(t,{}) for t in selected],"aiFiltered":True}


@routes.post("/api/read/{kind}")
async def read_input(kind:str, request:Request):
    require(not practice.get(),"模拟接收只使用内置样本")
    require(kind in ("image","vision","excel"),"不支持的文件")
    data=bytearray()
    async for part in request.stream():
        require(len(data)+len(part)<=12_000_000,"文件超过 12 MB")
        data.extend(part)
    async with request.app.state.read_limit:
        if kind=="image" and request.headers.get("x-tao-mirror") in ("1","ai"):
            return await read_mirror(request,bytes(data))
        if kind!="vision":
            return await asyncio.to_thread(recognize if kind=="image" else excel,bytes(data))
        cfg=scoring.settings()
        mobile=bool(phone_db.get())
        if not cfg.get("key") or cfg.get("model")!="deepseek-flash" or (mobile and cfg.get("mobile") is not True):
            raise HTTPException(403,"请在电脑端配置 DeepSeek Flash 并授权识图")
        groups=[]
        local=await asyncio.to_thread(recognize,bytes(data),groups)
        if await request.is_disconnected():raise HTTPException(400,"已停止识图")
        # A changing clock, pointer or window border must not trigger another paid read.
        seen=set(request.headers.get("x-seen-lines","")[:6500].split(","))
        hashes=[hashlib.sha256(compact(t).encode()).hexdigest()[:20] for t in local["lines"]]
        fresh=[i for i,h in enumerate(hashes) if h not in seen]
        if not fresh and hashes:return {"lines":[],"unchanged":True}
        lines=[local["lines"][i] for i in fresh]
        cards=await asyncio.to_thread(vision_cards,bytes(data),lines,[groups[i] for i in fresh])
        if not cards:return {"lines":[],"vision":False,"uncertain":True,"hashes":hashes}
        with score_lock:
            if mobile and getattr(request.app.state,"calls",0)>=50:
                raise HTTPException(429,"本次扫码的 50 次 AI 额度已用完")
            if not scoring.LIMIT.acquire(False):
                raise HTTPException(429,"当前识别任务较多，请稍后重试")
            if mobile:request.app.state.calls=getattr(request.app.state,"calls",0)+1
        try:
            result=await asyncio.to_thread(scoring.read_cards,cfg,cards,lines)
            return {**result,"hashes":hashes}
        finally:
            scoring.LIMIT.release()

@routes.get("/api/reviews")
def reviews():
    with connect() as db:
        db.execute("BEGIN")
        policy=profile(db)
        return {"synced":phone_synced.get(),"cloud":scoring.info(bool(phone_db.get())),"rev":revision(db),"policy":policy,"features":OPTIONS,"shop":SHOP,"platforms":PLATFORMS,
            "today":str(date.today()),"captures":captures(db),
            "rows":[public(r,policy) for r in db.execute("SELECT * FROM reviews WHERE capture IS NULL ORDER BY created DESC, id DESC")]}

class Policy(BaseModel):
    enabled:list[str]
    rev:int

@routes.post("/api/policy")
def set_policy(policy:Policy):
    require(set(policy.enabled)<=set(OPTIONS),"未知门店选项")
    with connect(True) as db:
        require(revision(db)==policy.rev,"门店有新数据，请重新打开设置")
        data={k:True for k in policy.enabled}
        db.execute("UPDATE store SET options=?,revision=revision+1",(json.dumps(data),))
        for row in db.execute("SELECT * FROM reviews WHERE sent IS NULL AND capture IS NULL").fetchall():
            reply=row["reply"] if row["edited"] else plan(row,data)["reply"]
            db.execute("UPDATE reviews SET reply=?,version=version+1 WHERE id=?",(reply,row["id"]))
    return {"ok":True}

@routes.get("/api/events")
async def events(request: Request):
    async def stream():
        last = -1
        ticks = 0
        while not await request.is_disconnected():
            if phone_db.get() and not request.app.state.valid():
                break
            if practice.get():
                await asyncio.to_thread(deliver_due,time.time())
            with connect() as db:
                value = revision(db)
            if value != last:
                yield f"data: {value}\n\n"
                last = value
            elif not ticks % 15:
                yield ": heartbeat\n\n"
            await asyncio.sleep(.35 if practice.get() else .6)
            ticks += 1
    return StreamingResponse(stream(),media_type="text/event-stream")

@routes.post("/api/reviews")
def create(batch:Batch):
    require(not practice.get(),"模拟接收只使用内置样本")
    items=entries(batch)
    with connect(True) as db:
        day=None
        if batch.recover is not None:
            require(not batch.items or len(items)==len(batch.items),"请移除平台标签，只保留评价正文")
            original=db.execute("SELECT day FROM reviews WHERE capture=? AND capture>0 AND platform=?",
                                (batch.recover,batch.platform)).fetchone()
            require(original,"这批截图已核对或来源不符，请刷新")
            day=original["day"]
            db.execute("UPDATE reviews SET capture=0,version=version+1 WHERE capture=?",(batch.recover,))
        ids=[insert(db,i.text,i.stars,platform=batch.platform,day=day or i.day,ref=i.ref,
                    packaging_stars=i.packaging_stars) for i in items]
        if batch.recover is not None:
            require(all(ids),"有重复或空白内容，请核对后再保存")
        return {"ids":[i for i in ids if i],"total":len(items)}

@routes.get("/api/evaluation")
def evaluate():
    labels = (ROOT/"labels.txt").read_text("utf8").splitlines()
    return [dict(text=t,stars=s,expected=l,actual=analyze(t,s)["label"])
        for (s,_,t),l in zip(SAMPLES,labels,strict=True)]

class Content(BaseModel):
    version:int
    reply:str = Field(min_length=1,max_length=300)
    label:str

class DraftRequest(BaseModel):
    version:int
    label:str

class Confirmation(BaseModel):
    version:int
    ticket:str
    confirmed:bool = False

def current(db, rid, version):
    row = db.execute("SELECT * FROM reviews WHERE id=?",(rid,)).fetchone()
    if not row or row["capture"] is not None: raise HTTPException(404,"找不到这条评价")
    if row["sent"] or row["version"] != version:
        raise HTTPException(409,"这条评价已更新，请重新查看")
    return row

def check(reply,row,policy,label,editing=False):
    if label not in ("好评","中评","差评"):
        raise HTTPException(400,"分类无效")
    if 0 in analysis(row)["keys"] and label!="差评":
        raise HTTPException(400,"食品安全类反馈请按差评处理")
    if permitted(reply,plan(row,policy,label=label)) and safe(reply):
        return False
    if not editing and not (row["edited"] and reply==row["reply"] and row["label"]==label):
        raise HTTPException(400,"请先在调整措辞中保存修改")
    error=edit_error(reply,policy,row["name"])
    if error:
        raise HTTPException(400,error)
    return True

def ticket(row):
    data = [str(db_path())] + [row[k] for k in ("id","version","label","reply")]
    return hmac.new(KEY,json.dumps(data).encode(),hashlib.sha256).hexdigest()

def save_content(rid,content,editing):
    with connect(True) as db:
        row=current(db,rid,content.version)
        policy=profile(db)
        reply=content.reply.strip()
        edited=check(reply,row,policy,content.label,editing)
        db.execute("""UPDATE reviews SET reply=?, edited=?, manual=manual OR label!=?, label=?,
            version=version+1 WHERE id=?""",(reply,edited,content.label,content.label,rid))
        row=current(db,rid,row["version"]+1)
        result={"row":public(row,policy)}
        if not editing:
            result["ticket"]=ticket(row)
        return result

@routes.post("/api/reviews/{rid}/edit")
def edit(rid:int,content:Content):
    return save_content(rid,content,True)

@routes.post("/api/reviews/{rid}/preview")
def preview(rid:int,content:Content):
    return save_content(rid,content,False)

@routes.post("/api/reviews/{rid}/send")
def send(rid:int, confirmation:Confirmation):
    with connect(True) as db:
        row=current(db,rid,confirmation.version)
        if not confirmation.confirmed or not confirmation.ticket.isascii() or not hmac.compare_digest(ticket(row),confirmation.ticket):
            raise HTTPException(403,"请由店主确认当前版本")
        check(row["reply"],row,profile(db),row["label"])
        receipt=f"R-{rid:04}-{secrets.token_hex(3).upper()}"
        db.execute("UPDATE reviews SET sent=?,receipt=?,version=version+1 WHERE id=?",
            (time.time(),receipt,rid))
        return {"receipt":receipt,"reply":row["reply"],"platform":row["platform"]}

@routes.post("/api/reviews/{rid}/draft")
def suggest(rid:int, content:DraftRequest, alt:int=0):
    require(content.label in ("差评","中评","好评"),"分类无效")
    with connect() as db:
        row=current(db,rid,content.version)
        require(content.label=="差评" or 0 not in analysis(row)["keys"],"食品安全反馈请按差评处理")
        return plan(row,profile(db),alt,content.label)

class ScoreRequest(BaseModel):
    version:int
    retry_draft:bool=False
    rewrite:bool=False
    label:str|None=None

score_lock=threading.Lock()
inflight=set()

@routes.get("/api/scoring")
def scoring_status():
    return scoring.info(bool(phone_db.get()))

@routes.post("/api/reviews/{rid}/score")
def ai_score(rid:int, body:ScoreRequest, request:Request):
    cfg=scoring.settings()
    mobile=bool(phone_db.get())
    if not cfg.get("key") or (mobile and cfg.get("mobile") is not True):
        raise HTTPException(403,"请先在电脑端配置 DeepSeek 并授权评分")
    with connect() as db:
        row=current(db,rid,body.version)
        label=body.label or row["label"]
        require(label in ("差评","中评","好评"),"分类无效")
        require(label=="差评" or 0 not in analysis(row)["keys"],"食品安全反馈请按差评处理")
        require(not body.rewrite or row["ai"],"请先完成首次 AI 拟稿")
        require(body.rewrite or not row["ai"] or (body.retry_draft and not plan(row,profile(db)).get("generated")),
                "已有可用结果，无需重复调用")
    key=(db_path(),rid)
    with score_lock:
        if key in inflight:raise HTTPException(409,"本条评价正在生成回复")
        # Recheck the version after a preceding request has left the in-flight set.
        with connect() as db:
            current(db,rid,body.version)
        if mobile and getattr(request.app.state,"calls",0)>=50:
            raise HTTPException(429,"本次扫码的 50 次 AI 额度已用完")
        if not scoring.LIMIT.acquire(False):
            raise HTTPException(429,"当前评分任务较多，请稍后重试")
        if mobile:request.app.state.calls=getattr(request.app.state,"calls",0)+1
        inflight.add(key)
    try:
        if body.rewrite:
            ai=json.loads(row["ai"])
            old=[row["reply"],*ai.get("drafts",[]),*ai.get("previous",[])]
            drafts=scoring.rewrite(row["text"],row["stars"],label,cfg,old)
            ai.update(previous=ai.get("drafts",[]),drafts=drafts,draft_label=label,
                      draft_at=int(time.time()),draft_model=cfg["model"])
        else:
            ai=scoring.score(row["text"],row["stars"],cfg)
        if mobile and not request.app.state.valid():
            raise HTTPException(403,"本次扫码已结束")
        with connect(True) as db:
            row=current(db,rid,body.version)
            a=assess(row["text"],row["stars"],ai)
            if body.rewrite or (body.label and label!=row["label"] and 0 not in a["keys"]):
                a["label"]=label
            elif row["manual"] and 0 not in a["keys"]:
                a["label"]=row["label"]
            pending=dict(row,ai=json.dumps(ai,ensure_ascii=False),label=a["label"])
            p=plan(pending,profile(db))
            if body.rewrite and (not p.get("generated") or p["reply"]==row["reply"]):
                raise HTTPException(502,"没有适合这条评价的新稿，已保留原稿。")
            keep=bool(row["edited"])
            saved_label=row["label"] if keep and body.rewrite else a["label"]
            manual=bool(row["manual"] or (saved_label!=row["label"] and body.label==saved_label))
            db.execute("UPDATE reviews SET ai=?,label=?,manual=?,reply=?,version=version+1 WHERE id=?",
                       (pending["ai"],saved_label,manual,row["reply"] if keep else p["reply"],rid))
        return {"ai":ai,"candidate":p["reply"] if p.get("generated") else None,
                "generated":p.get("generated",[]),"label":a["label"],"version":body.version+1}
    finally:
        with score_lock:
            inflight.discard(key)
            scoring.LIMIT.release()

scoring.install(app)
app.include_router(routes)
share=PhoneShare(routes,init,ROOT)
# A separate listener and secret keep previously issued guest codes isolated.
manager=PhoneShare(routes,init,ROOT,owner_db=lambda:DB)
class MirrorControl(BaseModel):
    owner:str=Field(min_length=32,max_length=64,pattern=r"^[a-zA-Z0-9-]+$")

# Desktop only. This route is never mounted on a phone or demo listener.
@app.post("/api/mirror/{action}")
def mirror(action:str,body:MirrorControl,request:Request):
    if not request.client or request.client.host not in {"127.0.0.1","::1"} or practice.get():
        raise HTTPException(403,"请在本机工作台操作投屏")
    require(action in ("start","status","stop"),"未知投屏操作")
    try:
        return receiver.manage(action,body.owner)
    except RuntimeError as error:
        raise HTTPException(409,str(error))
    except OSError:
        raise HTTPException(400,"无法启动接收器，请检查本机安装目录和运行权限")

@app.post("/api/manager/{action}")
def manager_access(action:str):
    return manager.manage(action)

@app.post("/api/phone/{action}")
def phone(action:str):
    return share.manage(action)

app.mount("/",StaticFiles(directory=ROOT/"tao_ui",html=True))
if __name__ == "__main__":
    uvicorn.run(app,host="127.0.0.1",port=int(os.environ.get("TAO_PORT","8719")),access_log=False)
