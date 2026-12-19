// Receiver controls remain on the loopback workbench. A separate browser grant
// is required before any selected pixels can be submitted to local OCR.
function mirrorPanel(){
 return '<section id="mirrorLink">'+
  '<div class="pairLine"><b>1　连接 iPhone</b><button id="startAir" type="button">开启接收</button></div>'+
  '<p id="airStatus" role="status">两端连接同一可信 Wi-Fi。在电脑上开启接收，或使用已有的投屏窗口。</p>'+
  '<details><summary>首次使用或手机搜不到电脑？</summary><p>确认两端在同一网络，Windows 设为专用网络。可双击项目内的「投屏专用网络放行.cmd」授权接收器。访客网络可能禁止设备互访。</p></details>'+
  '<b>2　打开商家 App 的评价页</b><p>核对门店和平台，按最新排序。保持亮屏，关闭通知预览。只共享投屏窗口，切换 App 前先停止读取。</p></section>'+
  '<div class="mirrorSchedule"><label for="mirrorInterval">检查投屏</label>'+
  '<select id="mirrorInterval">'+[1,3,5,10].map(n=>'<option value="'+n+'"'+(n===3?' selected':'')+'>每 '+n+' 分钟</option>').join('')+
  '<option value="0">画面变化时</option></select>'+
  '<small>只检查手机当前可见内容。商家 App 不自动更新时，请在手机上下拉刷新。</small></div>'
}
function prepareMirror(){
 const link=$('#mirrorLink'),button=$('#startAir'),info=$('#airStatus'),error=$('#error')
 const owner=crypto.randomUUID()
 let active=false,closed=false,timer
 const stop=()=>{
  clearInterval(timer)
  if(active)fetch('/api/mirror/stop',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json','X-Tao':'owner'},body:JSON.stringify({owner})}).catch(()=>toast('连接已断开，接收器将超时关闭',true))
  info.replaceChildren()
  active=false
 }
 const release=()=>{
  closed=true
  stop()
  window.removeEventListener('pagehide',release)
 }
 window.addEventListener('pagehide',release)
 function inactive(){
  active=false
  clearInterval(timer)
  button.textContent='开启接收'
  info.textContent='请用 iPhone 的「屏幕镜像」连接电脑。已有投屏窗口可直接选择。'
 }
 button.onclick=async()=>{
  if(active){stop();inactive();return}
  error.textContent=''
  const capture=$('#capture')
  capture.disabled=button.disabled=true
  button.textContent='正在开启…'
  try{
   const data=await api('mirror/start',{owner})
   active=data.active
   if(closed||!link.isConnected||!modal.open){stop();return}
   button.textContent='关闭接收'
   info.innerHTML='在 iPhone 控制中心点「屏幕镜像」，选 <strong>'+esc(data.name)+'</strong>。<br>在手机上输入配对码 <strong class="pin">'+esc(data.pin)+'</strong>'
   timer=setInterval(async()=>{
    try{
     const data=await api('mirror/status',{owner})
     if(active&&!data.active){
      inactive()
      toast('投屏接收器已关闭，请重新连接',true)
     }
    }catch{if(active)toast('无法确认投屏状态，请检查电脑服务',true)}
   },20000)
  }catch(e){
   inactive()
   error.textContent=e.message==='Not Found'?'请双击「启动iPhone投屏.cmd」打开新版工作台。':e.message
  }finally{capture.disabled=button.disabled=false}
 }
 return release
}

function mirrorArea(image){
 const width=image.videoWidth||image.width,height=image.videoHeight||image.height
 return photoRect(image)||{x:0,y:0,w:width,h:height}
}

// Use the same video-to-canvas conversion for the preview, the comparison
// and the OCR input. The live video can advance while the PNG is encoded.
function mirrorSnapshot(video){
 const snapshot=document.createElement('canvas')
 snapshot.width=video.videoWidth;snapshot.height=video.videoHeight
 snapshot.getContext('2d').drawImage(video,0,0)
 return snapshot
}

function mirrorKey(image,area,fullScreen=false){
 const canvas=document.createElement('canvas')
 canvas.width=160
 canvas.height=Math.min(360,Math.max(60,Math.round(160*area.h/area.w)))
 const ctx=canvas.getContext('2d')
 ctx.drawImage(image,area.x,area.y,area.w,area.h,0,0,canvas.width,canvas.height)
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data
 // Ignore the iPhone clock for change detection only. OCR still sees the full frame.
 const offset=fullScreen&&area.h>area.w*1.5?Math.floor(canvas.height*.04)*canvas.width:0
 const key=new Uint8Array(pixels.length/4-offset)
 for(let i=0,p=4*offset;i<key.length;i++,p+=4)key[i]=(pixels[p]+2*pixels[p+1]+pixels[p+2])>>2
 return key
}
function sameMirror(a,b){
 if(!a||a.length!==b?.length)return false
 // Video compression can perturb flat backgrounds in every frame.
 let changed=0
 for(let i=0;i<a.length;i++)if(Math.abs(a[i]-b[i])>25&&++changed>12)return false
 return true
}
