function visionChoice(){
 if(!state.cloud?.ready||state.cloud.model!=='deepseek-flash')return ''
 return '<label class="opt visionOpt"><input id="vision" type="checkbox"><span>用 DeepSeek 识别截图<small class="localNote">选图或窗口更新时发送筛选后的正文图片片段，另计识图费用。请先遮盖个人信息。</small></span></label>'
}
function quickPanel(mirror=false){
 return '<div id="quick"'+(mirror?' class="mirrorQuick"':'')+'>'+(mirror?'':visionChoice())+'<div id="droparea"><button type="button" id="pick">'+icon('upload')+'选择截图或表格</button><button type="button" id="capture">'+icon('edit')+'截取窗口</button><small>可按 Ctrl+V 粘贴或拖入最多 8 张截图，也可导入一份表格</small>'+
 '<input hidden id="file" type="file" accept="image/png,image/jpeg,image/webp,.xlsx,.txt,.csv,.tsv" multiple></div>'+
 '<section id="cropBox" hidden><div class="line"><b id="cropTitle">自动识别正文，可拖动调整范围</b><button type="button" class="bare" id="cropCancel">取消截取</button></div><canvas id="crop"></canvas><button type="button" id="recognize">识别评价</button></section>'+
 '<div class="line readStatus"><b id="status" role="status">每行一条，可直接修改</b><a href="/评价导入模板.csv" download>表格模板</a></div>'+
 '<textarea id="input" placeholder="识别出的评价会显示在这里，可删除无关行或合并换行。" required></textarea></div>'
}
async function localRead(type,body,signal,hashes=[],mirror=false,filterAI=false,fullScreen=false){
 const headers={'X-Tao':'owner'}
 if(mirror)headers['X-Tao-Mirror']=filterAI?'ai':'1'
 if(mirror&&fullScreen)headers['X-Tao-Mirror-Area']='full'
 if((type==='vision'||mirror)&&hashes.length)headers['X-Seen-Lines']=hashes.join(',')
 const response=await fetch('/api/read/'+type,{method:'POST',headers,body,signal})
 const data=await response.json()
 if(!response.ok)throw Error(data.detail||'未能读取该文件')
 if(mirror&&(!data.reader||!Array.isArray(data.metadata)))throw Error('当前页面连接的是旧版服务。请双击「启动iPhone投屏.cmd」打开新版工作台。')
 return data
}
async function singleFrame(){
 if(!navigator.mediaDevices?.getDisplayMedia)throw Error('当前浏览器可通过选择截图读入')
 const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false})
 const video=document.createElement('video')
 try{
  video.muted=true
  video.srcObject=stream
  await video.play()
  const canvas=document.createElement('canvas')
  canvas.width=video.videoWidth;canvas.height=video.videoHeight
  if(!canvas.width||!canvas.height)throw Error('请重新选择窗口')
  canvas.getContext('2d').drawImage(video,0,0)
  return canvas
 }finally{
  stream.getTracks().forEach(t=>t.stop())
  video.srcObject=null
 }
}
async function decodeScreenshot(file){
 if(window.createImageBitmap){
  try{return await createImageBitmap(file)}catch{}
 }
 const image=new Image(),url=URL.createObjectURL(file)
 try{
  image.src=url;await image.decode()
  return image
 }finally{URL.revokeObjectURL(url)}
}
async function png(image,area,mirror=false){
 const {x,y,w,h}=area||{x:0,y:0,w:image.width,h:image.height}
 if(w<20||h<12)throw Error('请框选更大的评价区域')
 const screenWidth=mirror?Math.min(image.videoWidth||image.width,(image.videoHeight||image.height)*.54):w
 const scale=Math.min(mirror?Math.min(4,Math.max(1,Math.round(1040/screenWidth*20)/20)):h>w*1.35?Math.max(1,550/w):w<1200?2:1.35,Math.sqrt(14000000/(w*h)),(mirror?3950:8800)/Math.max(w,h))
 const canvas=document.createElement('canvas')
 canvas.width=Math.floor(w*scale);canvas.height=Math.floor(h*scale)
 const ctx=canvas.getContext('2d')
 if(mirror)ctx.imageSmoothingQuality='high'
 ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
 ctx.drawImage(image,x,y,w,h,0,0,canvas.width,canvas.height)
 // Preserve light rating labels and colored emoji in the local phone crop.
 const result=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
 if(!result)throw Error('无法读取图片，请重新截图')
 return result
}
// The selected window stays local. A hand-drawn rectangle overrides automatic framing.
const readers=new Map()
const isReading=job=>readers.get(job.platform)===job
function stopReader(job,note='已停止读取',failed=false){
 if(!isReading(job))return
 readers.delete(job.platform)
 clearTimeout(job.timer)
 clearTimeout(job.drainTimer)
 job.controller.abort()
 job.track?.stop()
 job.endMirror?.()
 if(job.video)job.video.srcObject=null
 job.element.remove()
 $('#readingStatus').hidden=!readers.size
 showReaderButton()
 if(note){
  toast(sourceName(job.platform)+' · '+note,failed)
  if(!active())render()
 }
}
window.addEventListener('pagehide',()=>{for(const job of readers.values())stopReader(job,'')})
function lineKey(t){
 return t.normalize('NFKC').toLowerCase().replace(/[\s，。！？、,.!?]/g,'')
}
const partialNotice='底部评价未显示完整，已暂缓导入。请在手机上向上滑一点'
function readerKey(text,mirror){
 const key=lineKey(text)
 return mirror?key.replace(/😂|〔表情〕|\uFE0F/g,''):key
}
// A dated review can return on a later day. A frame with no visible date
// should match reviews collected today, even if their original dates differ.
function rememberReview(seen,key,day,recent=true){
 if(day)seen.add(day+'|'+key)
 if(recent)seen.add(key)
 if(!day)seen.add('*|'+key)
}
function knownReviews(job){
 const seen=new Set(job.seen)
 for(const row of state.rows){
  if(row.platform!==job.platform)continue
  const recent=row.day===state.today||receivedDate(row.created)===state.today
  if(job.mirror||recent)rememberReview(seen,readerKey(row.text,job.mirror),row.day,recent)
 }
 return seen
}
function editedMetadata(first,lines){
 if(lines.length===first.lines.length&&lines.every((line,i)=>line===first.lines[i]))return first.metadata
 // Never transfer a rating by position after an edit, insertion or deletion.
 const matches=new Map()
 for(const [i,line] of first.lines.entries()){
  const key=readerKey(line,true)
  matches.set(key,matches.has(key)?{}:first.metadata[i])
 }
 return lines.map(line=>matches.get(readerKey(line,true))||{})
}
const imageName=name=>/\.(png|jpe?g|webp)$/i.test(name)
async function chooseFolder(){
 const folder=await window.showDirectoryPicker({mode:'read'})
 for(const other of readers.values()){
  if(other.folder&&await folder.isSameEntry(other.folder))throw Error('这个文件夹已用于'+sourceName(other.platform)+'，请为每个平台选择独立目录')
 }
 const skipped=new Set()
 for await(const h of folder.values())if(h.kind==='file'&&imageName(h.name))skipped.add(h.name)
 return {folder,skipped,controller:new AbortController()}
}
async function nextImage(job,status){
 for await(const h of job.folder.values()){
  if(!isReading(job))return null
  if(h.kind!=='file'||!imageName(h.name)||job.skipped.has(h.name))continue
  const file=await h.getFile()
  if(!file.size||Date.now()-file.lastModified<500)continue
  if(file.size>12000000){job.skipped.add(h.name);toast('已跳过超过 12 MB 的截图',true);continue}
  status('已发现新截图，正在识别')
  let bitmap
  try{
   bitmap=await decodeScreenshot(file)
   return {frame:await png(bitmap,photoRect(bitmap)),key:h.name}
  }catch(e){
   if(job.failed!==h.name){job.failed=h.name;return null}
   job.skipped.add(h.name);job.failed=null
   toast('有一张截图无法打开，请另存为新文件',true)
  }finally{bitmap?.close?.()}
 }
 return null
}
function startReader(job){
 readers.set(job.platform,job)
 job.seen=new Set()
 job.total=0
 job.queue=[]
 async function drain(){
  if(!job.auto||!job.queue.length||job.generating||!isReading(job))return
  // Another platform can be generating drafts when a scheduled check finishes.
  clearTimeout(job.drainTimer)
  if(!$('#scoreProgress').hidden){job.drainTimer=setTimeout(drain,850);return}
  job.generating=true
  try{
   const ok=await batchScore(job.queue.splice(0),job.controller.signal)
   if(!isReading(job))return
   if(!ok){
    job.auto=false
    job.queue.length=0
    status()
    toast('已暂停自动拟稿，继续本地识别',true)
   }
  }finally{job.generating=false}
  if(isReading(job)&&job.queue.length)drain()
 }
 showReaderButton()
 const element=job.element=document.createElement('div')
 element.className='feedRow'
 element.dataset.platform=job.platform
 element.innerHTML='<strong></strong><span></span><small role="status"></small><button class="bare">停止读取</button>'
 const name=sourceName(job.platform)
 element.querySelector('strong').textContent=name
 const stop=element.querySelector('button')
 stop.setAttribute('aria-label','停止读取'+name)
 stop.onclick=()=>stopReader(job)
 let checkNow
 if(job.mirror){
  element.classList.add('mirroring')
  checkNow=document.createElement('button')
  checkNow.id='checkNow';checkNow.type='button';checkNow.textContent='立即检查'
  checkNow.title='重新检查投屏画面。需要刷新评价列表时，请在手机上下拉。'
  checkNow.onclick=()=>read()
  stop.before(checkNow)
 }
 $('#readerInfo').append(element)
 $('#readingStatus').hidden=false
 job.track?.addEventListener('ended',()=>stopReader(job,'共享已结束，自动读取已停止',true),{once:true})
 let message='正在检查'
 const status=(value=message)=>{
  if(!isReading(job))return
  message=value
  const label=element.querySelector('span'),info=element.querySelector('small')
  const mode=job.mirror?(job.fullScreen?'iPhone 整屏':'iPhone 选区')+(job.intervalMs?' · 每 '+job.intervalMs/60000+' 分钟':' · 画面变化时'):job.folder?'截图文件夹':'窗口'
  const summary=mode+' · 新增 '+job.total+' 条'+(job.received?' · 最近收到 '+job.received:'')
  const times=(job.checkedAt?'上次检查 '+job.checkedAt+' · ':'')+(job.nextAt?'下次 '+job.nextAt+' · ':'')
  const current=job.checking||job.pending?message:job.blocked||(job.partial?partialNotice:message)
  const detail=times+(job.vision?'DeepSeek 识图 · ':'')+(job.auto?(job.mirror?'AI 筛选与拟稿 · ':'AI 拟稿 · '):'')+current
  if(label.textContent!==summary)label.textContent=summary
  if(info.textContent!==detail)info.textContent=detail
 }
 async function read(){
  if(!isReading(job)||job.checking)return
  clearTimeout(job.timer)
  job.checking=true
  job.nextAt=''
  if(checkNow)checkNow.disabled=true
  if(!job.last||job.intervalMs)status('正在检查')
  let checked=false
  const {video,track,area,platform,controller}=job
  try{
   let frame,key,result
   if(job.first){
    // Reuse the exact text the owner saw, even if the window has since changed.
    key=job.first.key;result=job.first
    job.first=null
    checked=true
   }else if(job.folder){
    const image=await nextImage(job,status)
    if(!image){status('等待新截图');return}
    frame=image.frame;key=image.key
   }else{
    if(track.readyState!=='live')return stopReader(job,'共享已结束',true)
    if(track.muted||video.readyState<2){job.pending=null;job.partial=false;job.blocked='';status('等待窗口恢复');return}
    if(job.width!==video.videoWidth||job.height!==video.videoHeight)return stopReader(job,'窗口尺寸已变化，请重新选择窗口',true)
    const same=job.mirror?sameMirror:(a,b)=>a===b
    const snapshot=job.mirror?mirrorSnapshot(video):null
    if(job.mirror)key=mirrorKey(snapshot,area,job.fullScreen)
    else{
     frame=await png(video,area||photoRect(video)||{x:0,y:0,w:job.width,h:job.height})
     key=await frameKey(frame)
    }
    if(!isReading(job))return
    if(same(key,job.last)){
     job.pending=null;checked=true
     status(job.intervalMs?'画面未变':job.mirror?'等手机翻页或刷新':'等待画面更新');return
    }
    if(!same(key,job.pending)){
     if(!job.pending)job.movingSince=Date.now()
     if(job.intervalMs&&Date.now()-job.movingSince>=7000){
      job.pending=null;job.partial=false;job.blocked=''
      status('画面持续变化，停在评价页后可点「立即检查」')
      return
     }
     job.pending=key;status('等待画面稳定');return
    }
    if(job.mirror)frame=await png(snapshot,area,true)
    job.pending=null
    checked=true
    status(job.mirror&&job.auto?'正在识别并筛选评价':'正在识别评价')
   }
   if(!isReading(job))return
   if(!result){
    let recognized
    try{recognized=await localRead(job.vision?'vision':'image',frame,controller.signal,job.hashes,job.mirror,job.auto,job.fullScreen)}
    catch(e){
     if(!job.vision||controller.signal.aborted)throw e
     job.vision=false
     toast(e.message+' · 已切回本机识图',true)
     recognized=await localRead('image',frame,controller.signal)
    }
    if(!isReading(job))return
    if(recognized.fallback){
     job.auto=false;job.queue.length=0
     toast(recognized.fallback+' · 已切回本机识别与拟稿',true)
    }
    if(recognized.hashes)job.hashes=[...new Set([...recognized.hashes,...(job.hashes||[])])].slice(0,300)
    job.partial=!!recognized.partial
    job.blocked=recognized.blocked?'已跳过本屏，'+recognized.blocked:''
    if(job.blocked){job.last=key;status(job.blocked);return}
    if(recognized.unchanged){
     job.last=key;job.skipped?.add(key);status('已跳过重复画面');return
    }
    if(recognized.uncertain)toast('部分文字无法确认，请用快速导入核对原图',true)
    result=filteredFrame(recognized,!recognized.vision)
   }
   if(!isReading(job)||(track&&track.readyState!=='live'))return
   job.partial=result.partial
   const known=knownReviews(job)
   const items=[]
   for(const [i,line] of result.lines.entries()){
    const text=line.trim(),k=readerKey(text,job.mirror)
    const meta=result.metadata[i]||{}
    const seen=meta.day?known.has(meta.day+'|'+k)||known.has('*|'+k):known.has(k)
    if(!k||seen||text.length>1000||text.includes('〔已隐藏〕')||/^(?:暂无|没有更多|加载中|点击|登录|刷新|正在加载|上一页|下一页|共\d+条)/.test(text))continue
    rememberReview(known,k,meta.day)
    items.push({...meta,text})
   }
   if(job.original){
    for(const [i,line] of job.original.lines.entries()){
     rememberReview(known,readerKey(line,job.mirror),job.original.metadata[i]?.day)
    }
    job.seen=known
    job.original=null
   }
   if(!items.length){
    job.last=key;job.skipped?.add(key)
    if(job.folder&&!result.lines.length&&!job.vision)toast(sourceName(platform)+' · 截图未找到明确的评价正文，可用快速导入核对',true)
    status('暂无新评价');return
   }
   const {ids}=await api('reviews',{platform,shop:state.shop,items},controller.signal)
   job.last=key
   job.skipped?.add(key)
   job.seen=known
   job.total+=ids.length
   if(!isReading(job))return
   if(ids.length){
    job.received=receivedTime(Date.now()/1000)
    await sync(true)
    status('已更新评价列表')
    if(isReading(job)&&job.auto){job.queue.push(...ids);drain()}
   }else status('已跳过重复评价')
  }catch(e){
   if(isReading(job))stopReader(job,'自动读取已停，'+e.message,true)
  }finally{
   if(isReading(job)){
    job.checking=false
    // Confirm a changed frame within this check, even for ten-minute intervals.
    const delay=job.pending&&job.intervalMs?700:job.intervalMs||850
    if(checkNow){
     checkNow.disabled=!!job.pending
     if(job.intervalMs){
      const now=Date.now()
      if(checked)job.checkedAt=receivedTime(now/1000)
      if(!job.pending)job.nextAt=receivedTime((now+delay)/1000)
     }
     status()
    }
    job.timer=setTimeout(read,delay)
   }
  }
 }
 read()
}
async function chooseFeed(mirror=false){
 const stream=await navigator.mediaDevices.getDisplayMedia({
  video:true,audio:false,selfBrowserSurface:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
 })
 const track=stream.getVideoTracks()[0],video=document.createElement('video')
 try{
  const surface=track.getSettings().displaySurface
  if(mirror&&surface!=='window')throw Error('请在共享对话框中选「窗口」，再点显示 iPhone 的投屏窗口')
  if(surface==='monitor')throw Error('请只选商家后台的窗口或标签页')
  video.muted=true;video.srcObject=stream
  await video.play()
  const width=video.videoWidth,height=video.videoHeight
  if(!width||!height)throw Error('请重新选择商家窗口')
  return {track,video,width,height,controller:new AbortController()}
 }catch(e){stream.getTracks().forEach(t=>t.stop());throw e}
}
function setupQuick(initial,continuous=false,useVision=false,mirror=false){
 const file=$('#file'),input=$('#input'),drop=$('#droparea'),status=$('#status'),submit=$('#submit'),error=$('#error')
 const crop=$('#crop'),box=$('#cropBox'),capture=$('#capture'),pick=$('#pick')
 const controller=new AbortController()
 let source,area,start,busy=false,feed=null,first=null
 const endMirror=mirror?prepareMirror():null
 let handedOff=false
 const title=$('#cropTitle'),recognize=$('#recognize'),cancelCrop=$('#cropCancel')
 const refresh=document.createElement('button'),full=document.createElement('button')
 let fullScreen=mirror
 const vision=$('#vision')
 const mirrorAI=mirror&&!!$('#mirrorAI')
 function showArea(){
  full.hidden=fullScreen
  recognize.textContent=(mirrorAI?'AI 识别':'识别')+(fullScreen?'整屏':'选区')
  title.textContent=fullScreen?'手机整屏 · 可拖动框选':'已选择部分画面'
 }
 if(mirror){
  refresh.type='button';refresh.id='refreshPreview';refresh.className='bare'
  refresh.textContent='刷新预览'
  full.type='button';full.id='mirrorFull';full.className='bare'
  full.textContent='恢复整屏';full.hidden=true
  const actions=document.createElement('div')
  actions.className='line'
  recognize.replaceWith(actions)
  actions.append(recognize,refresh,full)
 }
 if(vision)vision.checked=useVision
 let lastFrame=null,usingVision=false
 async function readFrame(frame,signal=controller.signal){
  lastFrame=frame
  usingVision=!!vision?.checked
  if(usingVision)status.textContent='正在筛选正文并请求 DeepSeek 识图…'
  let result
  try{result=await localRead(usingVision?'vision':'image',frame,signal,[],mirror,mirrorAI,fullScreen)}
  catch(e){
   if(!usingVision||signal.aborted)throw e
   vision.checked=usingVision=false
   error.textContent=e.message+' · 已切回本机识别'
   result=await localRead('image',frame,signal)
  }
  if(result.uncertain)error.textContent=result.vision?'部分文字与本机识别有出入，请取消勾选并核对。':'未找到可发送的正文片段，未调用 DeepSeek。请取消勾选后核对。'
  return result
 }
 const once=document.createElement('button'),tip=document.createElement('small')
 once.id='pickImage';once.type='button';once.innerHTML=icon('photo')+'选择已有截图'
 function release(){
  if(feed){feed.controller.abort();feed.track?.stop();if(feed.video)feed.video.srcObject=null;feed=null}
 }
 modal.addEventListener('close',()=>{release();if(!handedOff)endMirror?.();source=null;crop.width=0;controller.abort()},{once:true})
 function loading(value){
  busy=value
  for(const element of [input,submit,pick,capture,file,recognize,cancelCrop,once,refresh,full])element.disabled=value
  if(vision)vision.disabled=value
  if(continuous)$('#platform').disabled=value||!!feed
  if(mirror){submit.disabled=value||!first;const btn=input.closest('form')?.querySelector('#startAir');if(btn)btn.disabled=value}
  submit.dataset.busy=value?'yes':''
 }
 function totals(){
  const count=input.value.split(/\r?\n/).filter(s=>s.trim()).length
  const engine=first?.filtered?'AI 筛选 · ':usingVision?'DeepSeek · ':''
  if(continuous){
   if(mirror){
    const edited=first&&input.value!==input.dataset.recognized
    refresh.textContent=edited?'放弃修改并刷新':'刷新预览'
    full.textContent=edited?'放弃修改并恢复整屏':'恢复整屏'
    if(!first){status.textContent='点「'+recognize.textContent+'」读取预览。手机翻页后请先刷新预览。';return}
   }
   const detail=$('#skipInitial')?.checked?'当前文字仅用于去重，不导入':count?engine+'已识别 '+count+' 条，可直接修改':first?.partial?'':'未找到正文，可调整范围或等待新评价'
   status.textContent=[detail,first?.partial?partialNotice+'，再点「刷新预览」':''].filter(Boolean).join('。')
   return
  }
  if(input.closest('.fromAlbum')){
   status.textContent=count?engine+'共 '+count+' 条 · 每行一条':'请核对截图内容'
   return
  }
  status.textContent=count?engine+(input.dataset.table==='true'?'表格已读入，核对后导入':'识别区 · '+count+' 条，核对后导入'):'每行一条，可直接修改'
 }
 input.oninput=totals
 function append(lines){
  if(input.dataset.table==='true')input.value=''
  input.dataset.table='false'
  const hasExisting=input.value.trim().length>0
  input.value=[...new Set([...input.value.split(/\r?\n/),...lines].filter(v=>v.trim()))].join('\n')
  if(hasExisting)lastFrame=null
  input.dataset.recognized=input.value
 }
 async function run(job){
  if(busy)return
  loading(true);error.textContent=''
  try{await job()}
  catch(e){
   if(mirror&&e.name==='NotAllowedError')error.textContent='未共享窗口。请在电脑上重新选择投屏窗口。'
   else if(e.name!=='AbortError'&&e.name!=='NotAllowedError')error.textContent=e.message||'读取失败，请重试'
  }finally{loading(false);totals()}
 }
 async function readFiles(files){
  if(!files.length)return
  await run(async()=>{
   if(files.length>8)throw Error('一次最多选择 8 张截图')
   if(files.some(f=>f.size>12000000))throw Error('单个文件不能超过 12 MB')
   const f=files[0]
   if(files.every(f=>/^image\/(jpeg|png|webp)$/.test(f.type)||(!f.type&&imageName(f.name)))){
    const failed=[]
    for(const [i,entry] of files.entries()){
     if(controller.signal.aborted)return
     status.textContent='正在识别 · '+(i+1)+' / '+files.length
     let bitmap
     try{
      bitmap=await decodeScreenshot(entry)
      const result=await readFrame(await png(bitmap,photoRect(bitmap)))
      const lines=screenshotLines(result.lines)
      if(!lines.length)throw Error(error.textContent||'未识别到评价，请选择更清晰的截图')
      append(lines)
     }catch(e){failed.push('第 '+(i+1)+' 张，'+e.message)}
     finally{bitmap?.close?.()}
    }
    if(failed.length)throw Error(failed.join('；'))
    if(files.length!==1)lastFrame=null
   }else{
    usingVision=false;lastFrame=null
    if(files.length!==1)throw Error('多选仅支持截图，表格请单独导入')
    status.textContent='读取表格中…'
    let value
    if(/\.xlsx$/i.test(f.name)){
     const result=await localRead('excel',f,controller.signal)
     value=result.raw
    }else{
     if(!/\.(csv|tsv|txt)$/i.test(f.name))throw Error('请选择图片、XLSX、CSV、TSV 或 TXT')
     if(f.size>1000000)throw Error('文本文件需小于 1 MB')
     const bytes=await f.arrayBuffer()
     try{value=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
     catch{value=new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
    }
    input.dataset.table=String(/\.(xlsx|csv|tsv)$/i.test(f.name));input.value=value
    const match=value.match(/(?:^|[\n\r])"?(美团外卖|饿了么|京东外卖|其他来源)"?[,\t]/)
    if(match&&!$('#platform').value)$('#platform').value=match[1]
   }
  })
 }
 function acceptFiles(files){
  if(mirror||!files.length||busy||submit.disabled)return
  if(!continuous)return readFiles(files)
  if(!files.every(f=>/^image\/(jpeg|png|webp)$/.test(f.type)||(!f.type&&imageName(f.name)))){
   error.textContent='请选择 PNG、JPG 或 WebP 截图，表格请用快速导入';return
  }
  const platform=$('#platform').value,auto=!!$('#watchAI')?.checked
  modal.addEventListener('close',()=>{
   entry(true,files,false,!!vision?.checked)
   $('#platform').value=platform
   if($('#autoScore'))$('#autoScore').checked=auto
  },{once:true})
  modal.close()
 }
 file.onchange=()=>{acceptFiles([...file.files]);file.value=''}
 once.onclick=pick.onclick=()=>file.click()
 modal.addEventListener('paste',e=>{
  const images=clipboardShots(e)
  if(!images.length||!modal.open||!drop.isConnected)return
  e.preventDefault()
  acceptFiles(images)
 },{signal:controller.signal})
 drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')}
 drop.ondragleave=()=>drop.classList.remove('over')
 drop.ondrop=e=>{e.preventDefault();e.stopPropagation();drop.classList.remove('over');acceptFiles([...e.dataTransfer.files])}
 if(!navigator.mediaDevices?.getDisplayMedia||(onPhone.matches&&!mirror))capture.hidden=true
 if(onPhone.matches&&!mirror){
  pick.innerHTML=icon('photo')+'从相册选择截图'
  file.accept='image/png,image/jpeg,image/webp'
  const table=document.createElement('input')
  table.hidden=true;table.type='file';table.accept='.xlsx,.txt,.csv,.tsv'
  table.onchange=()=>{readFiles([...table.files]);table.value=''}
  const choose=document.createElement('button')
  choose.type='button';choose.textContent='导入表格'
  choose.onclick=()=>{if(!busy)table.click()}
  pick.after(choose,table)
  drop.querySelector('small').textContent='每次最多 8 张截图，或 1 份表格'
  if(drop.closest('.fromAlbum')){
   choose.hidden=true
   pick.textContent='再选截图'
   drop.querySelector('small').hidden=true
   $('#quick .readStatus').append(pick)
   drop.hidden=true
  }
 }
 function paint(){
  const ctx=crop.getContext('2d')
  ctx.drawImage(source,0,0)
  const rect=area||photoRect(source)
  if(!rect)return
  ctx.fillStyle='rgba(27,25,19,.55)';ctx.fillRect(0,0,crop.width,crop.height)
  const {x,y,w,h}=rect
  if(!w||!h)return
  ctx.drawImage(source,x,y,w,h,x,y,w,h)
  ctx.lineWidth=Math.max(2,crop.width/(mirror?88:250));ctx.strokeStyle='#ff6b35';ctx.strokeRect(x,y,w,h)
 }
 function coords(e){
  const r=crop.getBoundingClientRect()
  return [Math.min(crop.width,Math.max(0,(e.clientX-r.left)*crop.width/r.width)),Math.min(crop.height,Math.max(0,(e.clientY-r.top)*crop.height/r.height))]
 }
 crop.onpointerdown=e=>{
  if(busy||start||e.button!==0)return
  start={id:e.pointerId,point:coords(e),original:area}
  crop.setPointerCapture(e.pointerId)
 }
 crop.onpointermove=e=>{
  if(start?.id!==e.pointerId||busy)return
  const [x,y]=coords(e)
  const [left,top]=start.point
  area={x:Math.min(x,left),y:Math.min(y,top),w:Math.abs(x-left),h:Math.abs(y-top)}
  paint()
 }
 function invalidatePreview(){
  first=null
  input.value=''
  input.readOnly=false
  $('#skipInitial')?.parentElement.remove()
  submit.disabled=true
  error.textContent=''
  totals()
 }
 crop.onpointerup=crop.onpointercancel=e=>{
  if(start?.id!==e.pointerId)return
  const original=start.original,r=crop.getBoundingClientRect()
  start=null
  if(e.type==='pointercancel'||!area||area===original||area.w<20||area.h<12||
      area.w*r.width/crop.width<6||area.h*r.height/crop.height<6){
   area=original;paint();return
  }
  if(mirror){
   const x=Math.round(area.x),y=Math.round(area.y)
   area={x,y,w:Math.round(area.x+area.w)-x,h:Math.round(area.y+area.h)-y}
  }
  paint()
  if(mirror){
   fullScreen=false
   showArea()
   invalidatePreview()
  }else if(continuous)run(inspectFrame)
 }
 async function inspectFrame(){
  first=null
  input.value=''
  input.hidden=$('#quick .readStatus').hidden=false
  status.textContent=mirrorAI?'正在本机识别并用 DeepSeek 筛选…':'正在本机识别评价…'
  // A previous launcher may still be serving the current static files on an
  // older port. Check support before sending it a full-screen frame.
  if(mirror&&fullScreen&&!((await api('health')).mirror>=4))
   throw Error('此窗口的旧版服务无法检查整屏是否为评价页。请双击「启动iPhone投屏.cmd」打开新版，或拖动框选评价区。')
  if(!feed||controller.signal.aborted)return
  const frame=await png(source,area||photoRect(source),mirror)
  const data=await readFrame(frame,feed.controller.signal)
  if(!feed||controller.signal.aborted)return
  if(data.blocked)throw Error('已跳过本屏，'+data.blocked+'，再点「刷新预览」。也可以拖动框选评价区。')
  const result=filteredFrame(data,mirror||(!area&&!data.vision))
  const {lines}=result
  if(mirror&&Math.min(feed.width,feed.height*.54)<300)error.textContent='投屏窗口偏小，请核对星级和表情。可放大窗口后重新选择。'
  if(mirror&&data.reader==='Windows')error.textContent='本次使用 Windows 识别，请核对浅色小字和换行。'
  if(data.fallback)error.textContent=data.fallback+' · 已切回本机识别与拟稿，可重新识别以重试。'
  let skip=$('#skipInitial')
  if(!skip){
   const option=document.createElement('label')
   option.className='opt'
   option.innerHTML='<input type="checkbox" id="skipInitial"><span>只接收之后出现的新评价，跳过当前画面</span>'
   input.after(option)
   skip=option.querySelector('input')
   skip.onchange=()=>{input.readOnly=skip.checked;totals()}
  }
  skip.parentElement.hidden=!lines.length
  if(!lines.length)skip.checked=input.readOnly=false
  first={...result,key:mirror?mirrorKey(source,area,fullScreen):await frameKey(frame),hashes:data.hashes,filtered:data.aiFiltered,localOnly:!!data.fallback}
  input.dataset.recognized=input.value=lines.join('\n')
  title.textContent=mirror?(fullScreen?'手机整屏':'已识别选区')+' · '+data.reader:area?'已识别选区 · 可重新框选':'自动识别正文 · 可拖动调整范围'
 }

 capture.onclick=()=>run(async()=>{
  if(continuous){
   if(!$('#platform').value){$('#platform').focus();throw Error('请先选择对应的外卖平台')}
   feed=await chooseFeed(mirror)
   if(controller.signal.aborted){release();return}
   source=mirrorSnapshot(feed.video)
   feed.track.addEventListener('ended',()=>{
    if(feed){clearCrop();error.textContent='共享已结束，请重新选择窗口'}
   },{once:true})
  }else source=await singleFrame()
  if(controller.signal.aborted)return
  title.textContent='自动识别正文，可拖动调整范围'
  crop.width=source.width;crop.height=source.height;area=mirror?mirrorArea(source):null;paint()
  box.hidden=false;drop.hidden=true
  if(mirror){
   $('#mirrorLink').hidden=true
   $('#airStatus')?.querySelector('.pin')?.replaceChildren('••••')
   fullScreen=true
   showArea()
   input.hidden=$('#quick .readStatus').hidden=false
   modal.scrollTop=0
  }else if(continuous)await inspectFrame()
 })
 function clearCrop(){
  release();first=null;start=null;error.textContent=''
  $('#folderHint')?.remove();crop.hidden=false;box.hidden=true;drop.hidden=false;crop.width=0;source=null;area=null
  if(continuous){
   $('#platform').disabled=false
   $('#skipInitial')?.parentElement.remove()
   input.readOnly=false
   lastFrame=null;usingVision=false
   if(mirror){$('#mirrorLink').hidden=false;submit.disabled=true}else drop.insertBefore(once,tip)
   input.value='';input.hidden=$('#quick .readStatus').hidden=true
  }
 }
 cancelCrop.onclick=clearCrop
 function checkPreview(){
  if(!feed||!area||start||feed.video.readyState<2)throw Error('请等待投屏画面恢复')
  if(feed.video.videoWidth!==crop.width||feed.video.videoHeight!==crop.height)throw Error('投屏尺寸变化，请重新选择窗口')
 }
 refresh.onclick=()=>run(async()=>{
  checkPreview()
  source.getContext('2d').drawImage(feed.video,0,0)
  if(fullScreen)area=mirrorArea(source)
  paint()
  invalidatePreview()
  showArea()
 })
 full.onclick=()=>{
  if(!source||busy||start)return
  fullScreen=true
  area=mirrorArea(source)
  paint()
  showArea()
  invalidatePreview()
 }
 recognize.onclick=()=>run(async()=>{
  if(mirror){
   // OCR reads the same frozen frame that was used to position the rectangle.
   checkPreview()
   return inspectFrame()
  }
  if(area&&(area.w<20||area.h<12))throw Error('请框选更大的评价区域')
  status.textContent='正在识别…'
  const result=await readFrame(await png(source,area||photoRect(source)))
  const lines=screenshotLines(result.lines)
  if(!lines.length)throw Error(error.textContent||'未读到评价，请调整范围')
  append(lines);clearCrop()
 })
 if(vision)vision.onchange=()=>{
  if(continuous&&feed?.video){
   if(first&&input.value!==input.dataset.recognized){
    vision.checked=!vision.checked
    error.textContent='已保留修改。要重新识别，请先点「重新选择」。'
    return
   }
   run(inspectFrame);return
  }
  if(!continuous&&!lastFrame&&input.value.trim()){
   status.textContent='已保留原文，下次选图使用新设置'
   return
  }
  if(!continuous&&lastFrame){
   if(input.value.trim()&&input.value!==input.dataset.recognized){
    lastFrame=null
    status.textContent='已保留修改，下次选图使用新设置'
    return
   }
   run(async()=>{
    const result=await readFrame(lastFrame)
    input.value=screenshotLines(result.lines).join('\n')
    input.dataset.recognized=input.value
   })
  }
 }
 if(continuous){
  file.accept='image/png,image/jpeg,image/webp'
  drop.prepend(once)
  once.after(tip)
  drop.classList.add('watchChoices')
  input.placeholder='每行一条，开始后自动保存。没有评价时可等窗口更新。'
  $('#quick .readStatus a').hidden=true
  pick.hidden=!window.showDirectoryPicker
  pick.textContent='监测截图文件夹'
  pick.onclick=()=>run(async()=>{
   if(!$('#platform').value)throw Error('请先选择对应的外卖平台')
   feed=await chooseFolder()
   if(controller.signal.aborted){release();return}
   drop.hidden=true;box.hidden=false;crop.hidden=true
   const hint=document.createElement('p')
   hint.id='folderHint';hint.className='hint'
   hint.textContent='已选择「'+feed.folder.name+'」。已跳过 '+feed.skipped.size+' 张已有图片。请用新文件名保存截图。'
   title.textContent='监测新截图'
   box.append(hint,once)
  })
  capture.textContent='监测评价窗口'
  if(!capture.hidden)drop.prepend(capture)
  if(!pick.hidden)capture.after(pick)
  tip.textContent='也可粘贴或拖入已有截图'
  const hint=drop.querySelector('small:last-of-type')
  hint.textContent='每个平台单独选评价页或专用截图文件夹。文件夹只读新增图片。'
  once.before(hint)
  $('#recognize').hidden=true
  $('#cropCancel').textContent='重新选择'
  $('#quick .readStatus').hidden=input.hidden=true
  input.required=false
  if(mirror){
   pick.hidden=once.hidden=tip.hidden=true
   drop.ondragover=drop.ondrop=null
   capture.className='primary'
   capture.innerHTML=icon('mirror')+'选择投屏窗口'
   hint.textContent=capture.hidden?'请在本机新版 Edge 或 Chrome 浏览器中打开工作台':'浏览器弹窗里点「窗口」，再选择显示手机画面的窗口。'
   recognize.hidden=false
   showArea()
   input.placeholder='识别后请核对原文，每行一条。'
   input.setAttribute('aria-label','投屏识别结果')
   submit.disabled=true
  }
  return ()=>{
   if(feed?.folder){const result={...feed,vision:!!vision?.checked};feed=null;return result}
   if(!feed||feed.track.readyState!=='live')throw Error('请先选择窗口或截图文件夹')
   if(!first||start)throw Error('请等待识别完成，或重新选择窗口')
   const lines=input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
   if(lines.length>200||lines.some(line=>line.length>1000))throw Error('最多 200 条，每条最多 1000 字')
   const skip=$('#skipInitial')?.checked
   const metadata=editedMetadata(first,lines)
   const result={...feed,area,vision:!!vision?.checked,hashes:first.hashes,
    first:{key:first.key,lines:skip?[]:lines,metadata,partial:first.partial}}
   result.original=skip?{lines:[...first.lines,...lines],metadata:[...first.metadata,...metadata]}:first
   if(mirror){
    result.mirror=true
    result.fullScreen=fullScreen
    result.intervalMs=Number($('#mirrorInterval').value)*60000
    result.localOnly=first.localOnly;result.endMirror=endMirror;handedOff=true
   }
   feed=null
   return result
  }
 }
 if(initial.length)readFiles(initial)
}
function renderUrgent(){
 const button=$('#urgent')
 const rows=scoped().filter(r=>!r.sent&&r.label==='差评')
 button.hidden=!rows.length||state.page!=='inbox'
 if(button.hidden)return
 const risk=rows.filter(r=>r.safety),high=rows.filter(r=>r.warning==='高星投诉')
 button.innerHTML=icon('bell')+'差评 '+rows.length
 button.title=(risk.length?'含 '+risk.length+' 条食品安全反馈。':'')+'点击优先处理'
 button.onclick=()=>{
  setCharts(false)
  reset();state.priority=true;state.label='差评';state.selected=(risk[0]||high[0]||rows[0]).id;render()
  openReview()
 }
}
document.addEventListener('DOMContentLoaded',()=>{
 window.addEventListener('paste',e=>{
  if(modal.open||liveMode||!state.rev||e.defaultPrevented||e.target?.isContentEditable||e.target?.closest?.('textarea,input,select'))return
  const files=clipboardShots(e)
  if(files.length){e.preventDefault();entry(true,files)}
 })
 window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()})
 window.addEventListener('drop',e=>{
  if(!e.dataTransfer.files.length)return
  e.preventDefault()
  if(!modal.open&&state.rev)entry(true,[...e.dataTransfer.files])
 })
})
