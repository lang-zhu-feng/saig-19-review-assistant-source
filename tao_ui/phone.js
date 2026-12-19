const onPhone=matchMedia('(max-width:900px)')
const isVisit=!['localhost','127.0.0.1'].includes(location.hostname)
let returnView=null

function setupPhone(){
 const pair=$('#pair')
 if(!isVisit){
  pair.hidden=false
  pair.onclick=async()=>{
   pair.disabled=true
   try{showCode(await api('manager/open',{}))}
   catch(e){toast(e.message,true)}
   finally{pair.disabled=false}
  }
 }
 if(history.state?.review)history.replaceState(null,'',location.pathname+location.search)
 window.addEventListener('popstate',()=>{
  if(returnView)restoreList()
 })
}

function openReview(y=window.scrollY,page=state.page){
 if(!onPhone.matches){
  $('.row.current')?.scrollIntoView({block:'nearest'})
  return
 }
 returnView={y,page}
 history.pushState({review:true},'',location.pathname+location.search+'#review')
 document.body.classList.add('reading')
 window.scrollTo(0,0)
}
function restoreList(){
 const view=returnView
 returnView=null
 document.body.classList.remove('reading')
 if(view){
  if(view.page!==state.page){state.page=view.page;render()}
  window.scrollTo(0,view.y)
 }
}
function leaveReview(){
 if(history.state?.review)history.back()
 else restoreList()
}

function showCode(data){
 const synced=!!data.synced,base=synced?'manager/':'phone/'
 const body='<div class="join"><div class="pairModes">'+
 '<button type="button" id="syncMode" aria-pressed="'+synced+'">店长同步</button>'+
 '<button type="button" id="trialMode" aria-pressed="'+!synced+'">独立试用</button></div>'+
 '<p>手机和电脑连接同一 Wi-Fi，用相机扫码</p>'+
 '<img alt="'+(synced?'店长同步':'独立试用')+'二维码" width="254" height="254" src="'+data.image+'">'+
 '<div id="scanStatus" role="status">等待扫码</div><small>有效至 '+esc(data.until)+' · 电脑需保持运行</small>'+
 '<p class="hint">'+(synced?'仅给店长扫码。可查看、修改和确认电脑上的评价。结束同步后，门店记录仍保留在电脑上。':'每台手机独立试用，无法访问门店数据。换码或结束试用后清空试用记录。')+'</p>'+
 '<div class="line"><button type="button" class="bare" id="renewCode">'+icon('refresh')+'换一个码</button>'+
 '<button type="button" class="bare" id="copyLink">复制链接</button><button type="button" class="bare" id="stopCode">'+(synced?'结束同步':'结束试用')+'</button></div></div>'
 dialog('手机扫码',body,'保存二维码',()=>{
  const a=document.createElement('a')
  a.download=synced?'店长同步.png':'独立试用.png';a.href=data.image;a.click()
 })
 $('#cancel').textContent='关闭'
 const form=modal.querySelector('form')
 async function switchMode(target){
  if(target===base)return
  $('#syncMode').disabled=$('#trialMode').disabled=true
  try{
   const next=await api(target+'open',{})
   if(modal.open&&form.isConnected)showCode(next)
  }catch(e){
   if(form.isConnected){
    $('#error').textContent=e.message
    $('#syncMode').disabled=$('#trialMode').disabled=false
   }
  }
 }
 $('#syncMode').onclick=()=>switchMode('manager/')
 $('#trialMode').onclick=()=>switchMode('phone/')
 const status=$('#scanStatus')
 $('#copyLink').onclick=async()=>{
  try{await navigator.clipboard.writeText(data.link);$('#copyLink').textContent='已复制'}
  catch{window.prompt('复制手机访问链接',data.link)}
 }
 async function refresh(){
  if(!status.isConnected||!modal.open)return
  try{
   const info=await api(base+'status',{})
   if(!status.isConnected||!modal.open)return
   if(!info.active||info.address!==data.address){
    if(status.isConnected){
     status.textContent='二维码已过期，请重新打开手机扫码'
     $('.join img').hidden=true;$('#submit').disabled=true;$('#copyLink').disabled=true
    }
    return
   }
   status.textContent=info.count?'已进入工作台 · '+info.count+' 个浏览器':'等待扫码'
   status.classList.toggle('online',info.count>0)
  }catch{status.textContent='正在重新连接工作台'}
  if(modal.open&&status.isConnected)setTimeout(refresh,2500)
 }
 refresh()
 async function update(action){
  if(!confirm(synced?'这会断开所有同步手机，电脑上的门店记录会保留。继续吗？':'这会断开所有试用手机并清空试用数据，继续吗？'))return
  try{
   const next=await api(base+action,{})
   if(!modal.open||!form.isConnected)return
   if(next.active)showCode(next)
   else{modal.close();toast(synced?'手机同步已结束':'手机试用已结束')}
  }catch(e){$('#error').textContent=e.message}
 }
 $('#renewCode').onclick=()=>update('renew')
 $('#stopCode').onclick=()=>update('stop')
}
