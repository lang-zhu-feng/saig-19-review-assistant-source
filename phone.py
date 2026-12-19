"""On-demand LAN listener. Its router contains only the merchant workflow."""
import asyncio
import base64
from contextvars import ContextVar
from datetime import datetime
import io
import ipaddress
from pathlib import Path
import secrets
import socket
import tempfile
import threading
import time

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
import segno
import uvicorn

phone_db = ContextVar("phone_db", default=None)
practice = ContextVar("practice", default=False)
phone_synced = ContextVar("phone_synced", default=False)
DURATION = 8 * 3600


def lan_ip():
    # Routing lookup only, no data is sent.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect(("192.0.2.1", 9))
        ip = ipaddress.IPv4Address(probe.getsockname()[0])
    if any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")):
        return str(ip)
    raise OSError("no private interface")


async def protect(request, call_next):
    if request.method == "POST":
        origin = request.headers.get("origin")
        if (origin and origin != str(request.base_url).rstrip("/")) or request.headers.get("x-tao") != "owner":
            return JSONResponse({"detail":"请从工作台内操作"},403)
    live=request.query_params.get("live")=="1" and request.url.path.startswith("/api/")
    token=practice.set(live)
    try:
        response = await call_next(request)
    finally:
        practice.reset(token)
    response.headers.update({"Cache-Control":"no-store","X-Frame-Options":"DENY",
                             "Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"})
    return response


class Visit:
    def __init__(self, host, root, routes, init, *, port=0, key=None, expires=None, owner_db=None):
        self.owner_db=owner_db
        self.cookie="tao_manager" if owner_db else "tao_visit"
        self.host = host
        self.key = key or secrets.token_urlsafe(24)
        self.expires = expires or time.time() + DURATION
        self.closed = threading.Event()
        self.sessions = {}
        self.opened = set()
        self.tmp = tempfile.TemporaryDirectory(prefix="tao19-")
        self.sock = socket.socket(socket.AF_INET,socket.SOCK_STREAM)
        try:
            if hasattr(socket,"SO_EXCLUSIVEADDRUSE"):
                self.sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
            self.sock.bind((host,port))
            self.address = "%s:%s" % self.sock.getsockname()
            self.url = f"http://{self.address}/join/{self.key}"
            image = io.BytesIO()
            segno.make_qr(self.url,error="m").save(image,kind="png",scale=14,border=4,dark="#2d201b",light="white")
            self.png = image.getvalue()
            phone = FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
            phone.state.read_limit = asyncio.Semaphore(2)
            phone.state.valid = self.valid
            phone.middleware("http")(self.authenticate)
            phone.middleware("http")(protect)
            phone.include_router(routes)
            phone.mount("/", StaticFiles(directory=root/"tao_ui",html=True))
            self.init = init
            self.server = uvicorn.Server(uvicorn.Config(phone,access_log=False,proxy_headers=False,
                log_config=None,ws="none",timeout_graceful_shutdown=4))
            self.thread = threading.Thread(target=self.run,daemon=True)
        except Exception:
            self.sock.close()
            self.tmp.cleanup()
            raise

    def valid(self):
        return not self.closed.is_set() and time.time() < self.expires

    async def authenticate(self, request, call_next):
        if request.headers.get("host") != self.address or not self.valid():
            return PlainTextResponse("请向店主获取新的二维码",status_code=403)
        sid = request.cookies.get(self.cookie)
        path = request.url.path
        if request.method=="GET" and path.startswith("/join/"):
            if not secrets.compare_digest(path.encode(),("/join/"+self.key).encode()):
                return PlainTextResponse("二维码已失效，请重新扫码",status_code=403)
            if sid not in self.sessions:
                if len(self.sessions) >= 24:
                    return PlainTextResponse("扫码人数已满，请店主换码",status_code=429)
                sid = secrets.token_hex(24)
                if self.owner_db:
                    self.sessions[sid] = Path(self.owner_db())
                else:
                    db = Path(self.tmp.name)/(sid+".sqlite")
                    token = phone_db.set(db)
                    try:
                        self.init()
                        self.sessions[sid] = db
                    finally:
                        phone_db.reset(token)
            response = RedirectResponse("/",status_code=303)
            response.set_cookie(self.cookie,sid,httponly=True,samesite="lax",max_age=max(1,int(self.expires-time.time())))
            return response
        if sid not in self.sessions:
            if path.startswith("/api/"):
                return JSONResponse({"detail":"请重新扫码进入工作台"},403)
            return PlainTextResponse("请扫描电脑上「手机扫码」中的二维码进入",status_code=403)
        token = phone_db.set(self.sessions[sid])
        mode = phone_synced.set(bool(self.owner_db))
        try:
            response = await call_next(request)
            if path=="/api/reviews" and response.status_code==200:
                self.opened.add(sid)
            return response
        finally:
            phone_synced.reset(mode)
            phone_db.reset(token)

    def run(self):
        try:
            self.server.run(sockets=[self.sock])
        finally:
            self.closed.set()
            self.sock.close()
            self.tmp.cleanup()

    def stop(self):
        self.closed.set()
        if hasattr(self,"timer"):
            self.timer.cancel()
        self.server.should_exit = True
        self.thread.join(timeout=6)


class PhoneShare:
    def __init__(self,routes,init,root,owner_db=None):
        self.owner_db=owner_db
        self.routes,self.init,self.root = routes,init,root
        self.file = None if owner_db else root/"店长扫码.png"
        self.current = None
        self.lock = threading.RLock()

    def stop(self,visit=None):
        with self.lock:
            if self.current and (visit is None or visit is self.current):
                old,self.current = self.current,None
                old.stop()
                if self.file:self.file.unlink(missing_ok=True)

    def manage(self,action):
        with self.lock:
            if action=="status":
                visit=self.current
                if not visit or not visit.valid():
                    return {"active":False}
                return {"active":True,"address":visit.address,"count":len(visit.opened)}
            if action=="stop":
                self.stop()
                return {"active":False}
            if action not in ("open","renew"):
                raise HTTPException(404,"操作不存在")
            try:
                host = lan_ip()
                if self.current and (action=="renew" or self.current.host!=host or not self.current.valid()):
                    self.stop()
                if not self.current:
                    visit = Visit(host,self.root,self.routes,self.init,owner_db=self.owner_db)
                    visit.thread.start()
                    self.current = visit
                    for _ in range(100):
                        if visit.server.started:
                            break
                        if visit.closed.wait(.03):
                            break
                    if not visit.server.started:
                        raise OSError("failed to listen")
                    visit.timer = threading.Timer(DURATION,self.stop,args=(visit,))
                    visit.timer.daemon = True
                    visit.timer.start()
                visit = self.current
                if self.file:self.file.write_bytes(visit.png)
                return {"active":True,"synced":bool(self.owner_db),"address":visit.address,"link":visit.url,
                        "until":datetime.fromtimestamp(visit.expires).strftime("%m月%d日 %H:%M"),
                        "image":"data:image/png;base64,"+base64.b64encode(visit.png).decode()}
            except OSError:
                self.stop()
                raise HTTPException(503,"请检查电脑是否已连上门店 Wi-Fi，且工作台目录可写，再重新打开扫码。")
