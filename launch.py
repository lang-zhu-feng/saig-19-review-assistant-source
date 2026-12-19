"""One local server. Reopening the launcher reuses the running workspace."""
import json
import os
import socket
import threading
import time
import webbrowser
from http.client import HTTPConnection, HTTPException

import uvicorn
from app import app, health

HOST="127.0.0.1"
PORT=int(os.environ.get("TAO_PORT","8719"))
def ready(port=PORT):
    conn=HTTPConnection(HOST,port,timeout=1.5)
    try:
        conn.request("GET","/api/health")
        resp=conn.getresponse()
        if resp.status!=200:
            return False
        payload=json.load(resp)
        return payload==health()
    except (OSError,HTTPException,ValueError):
        return False
    finally:
        conn.close()

def show(port):
    url=f"http://{HOST}:{port}/"+("?mirror=1" if os.getenv("TAO_MIRROR")=="1" else "")
    print("小陶掌柜",url,flush=True)
    if not os.getenv("TAO_NO_BROWSER"):
        webbrowser.open(url)

def wait_to_show(port):
    for _ in range(60):
        if ready(port):
            show(port)
            return
        time.sleep(.2)

def main():
    for port in range(PORT,PORT+10):
        with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as sock:
            if hasattr(socket,"SO_EXCLUSIVEADDRUSE"):
                sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
            try:
                sock.bind((HOST,port))
            except OSError:
                for _ in range(5):
                    if ready(port):
                        show(port)
                        return
                    time.sleep(.2)
                continue
            config=uvicorn.Config(app,host=HOST,port=port,access_log=False)
            threading.Thread(target=wait_to_show,args=(port,),daemon=True).start()
            uvicorn.Server(config).run(sockets=[sock])
            return
    raise SystemExit("未找到可用的工作台端口，请检查本机服务。")

if __name__=="__main__":
    main()
