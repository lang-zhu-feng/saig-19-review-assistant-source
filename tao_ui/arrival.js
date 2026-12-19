const liveMode=new URLSearchParams(location.search).get('live')==='1'
let liveCount=0
const unseen=new Set()
const originalTitle=document.title
function apiURL(path){return '/api/'+path+(liveMode?(path.includes('?')?'&':'?')+'live=1':'')}
async function setupLive(){
 $('#liveStatus').hidden=false
 $('#exitLive').onclick=()=>location.replace('/')
 $('#liveProgress').textContent='正在连接模拟来源'
 $('.shopMenu').hidden=true
 $('.importGroup').hidden=true
 $('#scope').disabled=true
 $('#scope').setAttribute('aria-label','仅模拟评价')
 reset()
 liveCount=(await api('live/start',{})).count
 $('#restartLive').hidden=isVisit
 $('#restartLive').onclick=async()=>{
  if(!confirm('要清空本轮模拟记录并重新演示吗？同步手机也会重新开始。'))return
  try{await api('live/start?restart=1',{});reset();await sync()}
  catch(e){toast(e.message,true)}
 }
}
function updateArrivals(rows){
 if(liveMode){
  const n=state.rows.length
  $('#liveProgress').textContent=n+' / '+liveCount+(n>=liveCount?' · 已收齐':' · 每 5 秒一条')
 }
 for(const r of rows)unseen.add(r.id)
 const pending=new Map(state.rows.filter(r=>!r.sent).map(r=>[r.id,r]))
 for(const id of unseen)if(!pending.has(id))unseen.delete(id)
 const alerts=[...unseen].map(id=>pending.get(id))
 const priority=r=>r.safety?3:r.label==='差评'?(r.warning?2:1):0
 alerts.sort((a,b)=>priority(b)-priority(a)||b.created-a.created)
 const target=alerts[0]
 const box=$('#arrival')
 box.hidden=!target
 document.title=target?'（'+alerts.length+' 条新评价）'+originalTitle:originalTitle
 if(!target)return
 const negatives=alerts.filter(r=>r.label==='差评').length
 const source=target.platform===sample?'模拟':sourceName(target.platform)
 const flag=target.safety?'食品安全':target.warning==='高星投诉'?'高星投诉':target.label
 const title=alerts.length===1?source+' · '+(flag==='高星投诉'||flag==='食品安全'?flag:'新'+flag):alerts.length+' 条新评价'+(negatives?' · '+negatives+' 条差评':'')
 const notify=rows.filter(r=>readers.get(r.platform)?.notify)
 if(notify.length&&!document.hasFocus()&&window.Notification?.permission==='granted'){
  try{
   const note=new Notification('小陶掌柜 · 新评价',{body:notify.some(r=>r.label==='差评')?'有差评待查看':'有新评价待查看',tag:'tao-inbox'})
   note.onclick=()=>{window.focus();note.close()}
  }catch{for(const r of notify)readers.get(r.platform).notify=false}
 }
 box.classList.toggle('urgentArrival',!!negatives)
 $('#seeArrival').innerHTML=icon('bell')+'<span>'+esc(title)+'</span><strong>去回复</strong>'
 $('#seeArrival').onclick=()=>{
  unseen.delete(target.id)
  const alreadyReading=onPhone.matches&&document.body.classList.contains('reading')
  state.page='inbox'
  reset();setCharts(false)
  if(!scoped().some(r=>r.id===target.id))setScope(isSimulation(target)?simulation:target.platform)
  state.selected=target.id
  render();updateArrivals([])
  if(alreadyReading){document.body.classList.add('reading');window.scrollTo(0,0)}
  else openReview()
 }
 $('#hideArrival').onclick=()=>{unseen.clear();updateArrivals([])}
}
