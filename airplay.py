"""One explicitly started, local AirPlay receiver. No recording or automatic publishing."""
import atexit
import hashlib
import os
from pathlib import Path
import secrets
import subprocess
import threading
import time

BASE=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"XiaoTao19"/"AirPlay"
ENGINE=BASE/"AirBridge-0.3.0"/"backend"
EXE_SHA="e1fbca6b1b6e5a30887230259a4ad04a2559c36ba350284e7e46bb14426d7217"
ARCHIVE_SHA="29866d361d31eb3381ab4533b3d49de99b8ae0322330d86aad2f54500c7e6886"
URL="https://github.com/hull-cai/AirBridge-Windows/releases/download/v0.3.0/AirBridge-Windows-Portable-x64.zip"
NAME="XiaoTao-19"


def installed(folder=ENGINE):
    exe=folder/"uxplay.exe"
    try:
        return ((folder/"gstreamer-1.0"/"libgstlibav.dll").is_file()
                and hashlib.sha256(exe.read_bytes()).hexdigest()==EXE_SHA)
    except OSError:
        return False


def install():
    """Run explicitly on a new PC. Only the receiver backend and licenses are extracted."""
    import concurrent.futures
    import tempfile
    import urllib.request
    import zipfile
    if os.name!="nt":
        raise RuntimeError("投屏接收器需要 Windows 64 位电脑。")
    if installed():
        print("投屏接收器已就绪。")
        return
    BASE.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        archive=Path(__file__).parent/"AirBridge-Windows-Portable-x64.zip"
        cached=BASE/archive.name
        if not archive.exists() and cached.is_file():
            archive=cached
        if not archive.exists():
            print("正在下载 AirBridge 0.3.0 便携包，约 197 MB。",flush=True)
            archive=Path(tmp)/"engine.zip"
            with urllib.request.urlopen(URL,timeout=30) as resp:
                link=resp.url
            size,part=196553457,2*1024**2
            def block(start):
                end=min(start+part,size)-1
                for attempt in range(4):
                    try:
                        req=urllib.request.Request(link,headers={"Range":f"bytes={start}-{end}"})
                        with urllib.request.urlopen(req,timeout=30) as resp:
                            data=resp.read(part+1)
                            if resp.status==206 and len(data)==end-start+1:
                                return data
                    except OSError:
                        pass
                    time.sleep(attempt+1)
                raise RuntimeError("下载中断，请重试或按说明离线安装。")
            with archive.open("wb") as out, concurrent.futures.ThreadPoolExecutor(4) as pool:
                for i,data in enumerate(pool.map(block,range(0,size,part))):
                    out.write(data)
                    if i%10==9:
                        print(f"已下载 {out.tell()*100//size}%",flush=True)
        sha=hashlib.sha256()
        with archive.open("rb") as f:
            for data in iter(lambda:f.read(1024*1024),b""):
                sha.update(data)
        if sha.hexdigest()!=ARCHIVE_SHA:
            raise RuntimeError("文件校验失败，已停止安装。")
        stage=Path(tmp)/"AirBridge-0.3.0"
        with zipfile.ZipFile(archive) as z:
            z.extractall(stage,[s for s in z.namelist() if s.startswith(("backend/","licenses/"))])
        if not installed(stage/"backend"):
            raise RuntimeError("未找到匹配的接收器，已停止安装。")
        if ENGINE.parent.exists():
            raise RuntimeError("安装目录已有其他文件，请保留原目录并检查接收器版本。")
        stage.rename(ENGINE.parent)
        print("已校验并安装接收器，打开工作台，点「iPhone 投屏」。")


def parent_job(p):
    """Windows closes the last job handle even if the server window is force-closed."""
    import ctypes as c
    from ctypes import wintypes as w
    k=c.WinDLL("kernel32",use_last_error=True)
    k.CreateJobObjectW.restype=w.HANDLE
    k.SetInformationJobObject.argtypes=[w.HANDLE,c.c_int,c.c_void_p,w.DWORD]
    k.AssignProcessToJobObject.argtypes=[w.HANDLE,w.HANDLE]
    k.CloseHandle.argtypes=[w.HANDLE]
    class Limits(c.Structure):
        _fields_=[("times",c.c_longlong*2),("flags",w.DWORD),("min_ws",c.c_size_t),
                  ("max_ws",c.c_size_t),("active",w.DWORD),("mask",c.c_size_t),
                  ("priority",w.DWORD),("scheduling",w.DWORD)]
    class Extended(c.Structure):
        _fields_=[("basic",Limits),("io",c.c_ulonglong*6),("memory",c.c_size_t*4)]
    settings=Extended()
    settings.basic.flags=0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    job=k.CreateJobObjectW(None,None)
    if job:
        if (k.SetInformationJobObject(job,9,c.byref(settings),c.sizeof(settings))
                and k.AssignProcessToJobObject(job,int(p._handle))):
            return lambda:k.CloseHandle(job)
        k.CloseHandle(job)
    # A managed Windows host can disallow nested jobs. The heartbeat still expires.
    return None


class Receiver:
    def __init__(self):
        self.lock=threading.RLock()
        self.proc=None
        self.owner=""
        self.pin=""
        self.deadline=0
        self.close_job=None

    def stop(self,owner=None):
        with self.lock:
            if owner and owner!=self.owner:
                return
            p=self.proc
            self.proc=None
            self.owner=self.pin=""
            if self.close_job:
                self.close_job()
                self.close_job=None
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=3)

    def _watch(self,p,ready):
        # Drain diagnostics without logging device identifiers, codes or other details.
        with p.stdout:
            for line in p.stdout:
                if b"Initialized server socket" in line:
                    ready.set()
        p.wait()
        ready.set()

    def _expire(self,p):
        while p.poll() is None:
            with self.lock:
                if self.proc is not p:
                    return
                if time.monotonic()>=self.deadline:
                    self.stop()
                    return
            time.sleep(5)

    def manage(self,action,owner):
        with self.lock:
            if self.proc and self.proc.poll() is not None:
                self.stop()
            if action=="stop":
                self.stop(owner)
                return {"active":False}
            if self.proc and self.owner!=owner:
                raise RuntimeError("另一个工作台正在接收投屏，请先在原页面停止投屏。")
            if action=="start" and not self.proc:
                if os.name!="nt" or not installed():
                    raise RuntimeError("请先双击项目中的「安装iPhone接收器.cmd」，也可使用已有投屏软件。")
                self.pin=str(1000+secrets.randbelow(9000))
                env=os.environ.copy()
                plugins=str(ENGINE/"gstreamer-1.0")
                env.update(GST_PLUGIN_PATH=plugins,GST_PLUGIN_SYSTEM_PATH=plugins,
                           GST_REGISTRY=str(ENGINE.parent/"registry.bin"),
                           PATH=str(ENGINE)+os.pathsep+env.get("PATH",""))
                # Do not apply a personal UxPlay configuration that could enable recording.
                config=ENGINE/"no-options.rc"
                config.write_text("# XiaoTao 19\n",encoding="ascii")
                args=[str(ENGINE/"uxplay.exe"),"-rc",config.name,"-n",NAME,"-nh",
                      "-pin",self.pin,"-m","-as","0","-nofreeze","-p","47919","-s","1920x1080@30"]
                ready=threading.Event()
                self.proc=p=subprocess.Popen(args,cwd=ENGINE,env=env,stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW)
                self.close_job=parent_job(p)
                self.owner=owner
                threading.Thread(target=self._watch,args=(p,ready),daemon=True).start()
                if not ready.wait(25) or p.poll() is not None:
                    self.stop()
                    raise RuntimeError("接收器启动失败，请关闭重复开启的接收器并检查 47919 至 47921 端口。")
                self.deadline=time.monotonic()+150
                threading.Thread(target=self._expire,args=(p,),daemon=True).start()
            if not self.proc:
                return {"active":False}
            self.deadline=time.monotonic()+150
            return {"active":True,"name":NAME,"pin":self.pin}


receiver=Receiver()
atexit.register(receiver.stop)

if __name__=="__main__":
    try:
        install()
    except Exception as error:
        print(str(error) if isinstance(error,RuntimeError) else "安装失败，请检查网络或按说明离线安装。")
        raise SystemExit(1)
