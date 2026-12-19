;(()=>{
 if(isVisit||liveMode||location.origin!=='http://127.0.0.1:8719'||location.search)return
 const button=$('#linkPage'),box=$('#pageFeeds'),jobs=new Map()
 button.hidden=false
 button.onclick=()=>{
  dialog('连接商家评价页','<ol id="linkSteps"><li>在 Chrome 或 Edge 的扩展管理页启用开发者模式，点「加载已解压的扩展」，选择工作台目录里的「商家评价直连」。只需安装一次。</li><li>保持本页打开。在同一浏览器另开商家后台，确认是陶仙居，按最新排序，在评价列表点小陶插件。</li><li>依次点两条顾客评价的正文，核对匹配范围后开始接收。每个平台单独设置。仅在获得店铺及平台许可的页面使用。</li></ol><p class="hint">页面不自动更新时，可指定页面内的「刷新」按钮。关闭商家标签页、退出登录或切换页面会中断接收。</p>','知道了',()=>modal.close())
  $('#cancel').hidden=true
 }
 const pending=[]
 let scoringNow=false
 async function drain(){
  if(scoringNow||!pending.length||!$('#scoreProgress').hidden)return
  scoringNow=true
  try{
   while(pending.length){
    const {id,job}=pending.shift()
    if(!job.ai.checked||!job.row.isConnected)continue
    await sync(true)
    if(!await batchScore([id]))job.ai.checked=false
   }
  }catch(e){toast('自动拟稿暂停，请核对列表',true)}
  finally{scoringNow=false}
 }
 window.addEventListener('tao-page-feed',async event=>{
  let d
  try{d=JSON.parse(event.detail)}catch{return}
  if(!state.platforms.includes(d.source))return
  let job=jobs.get(d.source)
  if(d.type==='stop'){
   if(job?.tabId===d.tabId){
    job.row.remove();jobs.delete(d.source);box.hidden=!jobs.size
    toast(sourceName(d.source)+' · '+d.status,true)
   }
   return
  }
  if(!job||job.tabId!==d.tabId){
   job?.row.remove()
   const row=document.createElement('div')
   row.dataset.pageSource=d.source
   row.innerHTML='<strong></strong><span></span><label><input type="checkbox"> 自动拟稿（按条计费）</label><small></small>'
   row.querySelector('strong').textContent=sourceName(d.source)
   row.querySelector('label').hidden=!state.cloud?.ready
   box.append(row);box.hidden=false
   job={row,tabId:d.tabId,ai:row.querySelector('input')}
   jobs.set(d.source,job)
   if(!modal.open&&state.page==='inbox'&&!typedReplies.size&&state.scope!=='门店评价'){setScope('门店评价');reset();render()}
  }
  job.last=Date.now()
  job.row.classList.toggle('warn',d.status.includes('未找到'))
  job.row.querySelector('span').textContent='网页直连 · '+d.status+' · 新增 '+(d.total+d.ids.length)+' 条'
  job.row.querySelector('small').textContent='上次连接 '+receivedTime(job.last/1000)+' · 在商家页停止'
  if(d.ids.length){
   if(job.ai.checked)for(const id of d.ids)pending.push({job,id})
   try{await sync(true);drain()}catch{toast('评价已保存，等待重新连接',true)}
  }
 })
 setInterval(()=>{
  for(const job of jobs.values())if(Date.now()-job.last>45000){
   job.row.classList.add('warn')
   job.row.querySelector('span').textContent='连接中断，请检查商家标签页'
   job.row.querySelector('small').textContent='上次连接 '+receivedTime(job.last/1000)
  }
  drain()
 },2500)
})()

// SAIG:collaboration:start
;((n,roles,label)=>{
 function mount(){
   if(document.querySelector('saig-collaboration'))return
   const node=document.createElement('saig-collaboration')
   const root=node.attachShadow({mode:'open'})
   root.innerHTML='<style>:host{display:block;position:relative;background:#e6f2ec;color:#194d43;font:13px/1.5 "Microsoft YaHei",sans-serif;letter-spacing:0;text-align:left}div{display:flex;align-items:center;gap:12px;max-width:1150px;margin:auto;padding:3px 14px;flex-wrap:wrap}span{flex:1}a,summary{color:#11594c;font-weight:600;padding:5px 0;cursor:pointer;text-decoration:none}a:hover{text-decoration:underline}details{max-width:1150px;margin:auto}details>div{padding:8px 0 12px}summary{white-space:nowrap}input{max-width:130px;font:inherit;padding:7px;border:1px solid #7faaa0;border-radius:6px}small{font-size:12px}dialog{max-width:min(360px,82vw);border:none;border-radius:16px;padding:24px;color:#174038}dialog::backdrop{background:#132b2990}dialog p{line-height:1.75}dialog a,button{display:inline-block;background:#11634e;color:white;border:0;border-radius:9px;padding:10px 14px;font:inherit;cursor:pointer}button{background:#edf3ef;color:#154638;margin-left:10px}h3{font-size:18px;margin:0} @media(max-width:600px){span{display:none}div{justify-content:space-between;padding:4px 12px;gap:6px}}@media print{:host{display:none!important}}</style>'+
   '<div><span>#'+n+'　'+roles+'</span><a href="#" id="new">发起协作</a><a id="open" target="_blank" rel="noopener noreferrer">账号与消息 ↗</a></div>'+
   '<dialog><h3>'+roles+'</h3><p>关联本项目的虚拟编号，进入后核对内容、选择接收人。不会自动发送页面资料。</p><label>'+label+'　<input maxlength="36" placeholder="选填，如 A-02"></label><p><small>仅用虚拟编号，不填姓名、电话或口令。请先在主机运行「启动全题协作.cmd」。</small></p><a id="go" target="_blank" rel="noopener noreferrer">进入协作</a><button type="button">取消</button></dialog>'
   const find=s=>root.querySelector(s),popup=find('dialog'),input=find('input')
   const host=/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)&&/^[\d.]+$/.test(location.hostname)?location.hostname:'127.0.0.1'
   const url='http://'+host+':8611/#space-'+n
   find('#open').href=url
   find('#new').onclick=e=>{e.preventDefault();popup.showModal();input.focus()}
   find('button').onclick=()=>popup.close()
   find('#go').href=url
   input.oninput=()=>{input.setCustomValidity('');find('#go').href=url+(input.value.trim()?'/'+encodeURIComponent(input.value.trim()):'')}
   find('#go').onclick=e=>{
     if(!/^[\p{Script=Han}\w-]{0,36}$/u.test(input.value.trim())||/\d{7}/.test(input.value)){
       e.preventDefault();input.setCustomValidity('请用汉字、字母、短数字、下划线或连字符');input.reportValidity()
     }else popup.close()
   }
   document.body.prepend(node)
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount)
 else mount()
})(19,"店员 × 店长","评价编号")
// SAIG:collaboration:end
