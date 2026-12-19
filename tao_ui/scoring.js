const scoringIds=new Set(), scoreErrors=new Map()
let cancelQueue=false
function starFlag(r){
 return r.warning?'<span class="flag">'+esc(r.warning)+'</span>':''
}
function scorePanel(r){
 if(r.sent)return ''
 const busy=scoringIds.has(r.id)
 if(!state.cloud?.ready)return isVisit?'<small>AI 未授权</small>':'<a href="/ai">接入 AI</a>'
 const action=busy?'生成中…':r.ai?'AI 再写一版':'AI 拟稿'
 return '<button class="bare" id="scoreNow" title="每次请求 DeepSeek，按次计费" '+(busy?'disabled':'')+'>'+icon(r.ai?'refresh':'spark')+action+(busy?'':'<small>按次计费</small>')+'</button>'
}
function scoreChoice(){
 if(!state.cloud?.ready)return '<small class="localNote">使用本地分类。'+(isVisit?'AI 拟稿需电脑端授权。':'<a href="/ai" target="_blank">配置 DeepSeek</a>')+'</small>'
 return '<label class="opt"><input type="checkbox" id="autoScore" checked><span>导入后用 DeepSeek 判断并拟稿<small class="localNote">将脱敏正文和星级发往云端，每条消耗一次 API 额度。请先移除个人信息。</small></span></label>'
}
async function scoreOne(id,manual=false){
 const row=state.rows.find(r=>r.id===id)
 if(!row||row.sent||(!manual&&row.ai)||scoringIds.has(id)||typedReplies.has(id)||savingReplies.has(id))return
 scoringIds.add(id);scoreErrors.delete(id)
 if(active()?.id===id)detail()
 try{
  const result=await api('reviews/'+id+'/score',{version:row.version,rewrite:!!row.ai,label:manual?content(row).label:null})
  await sync()
  const updated=state.rows.find(r=>r.id===id)
  if(!updated||updated.version!==result.version)return
  edits.delete(id)
  if(result.candidate&&updated.edited){
   edits.set(id,{version:updated.version,label:result.label,reply:result.candidate,edited:false,generated:result.generated,restore:true})
  }
  if(manual){
   render()
   if(result.candidate)toast(row.ai?'DeepSeek 已重新拟稿':'DeepSeek 已生成回复')
   else toast('已完成评分，未得到合规 AI 稿',true)
  }
 }catch(e){
  scoreErrors.set(id,e.message)
  throw e
 }finally{
  scoringIds.delete(id)
  if(active()?.id===id)detail()
 }
}
async function batchScore(ids,signal){
 const box=$('#scoreProgress')
 if(!box.hidden)return
 cancelQueue=false
 box.hidden=false
 box.innerHTML='<span role="status"></span><button class="bare">停止后续生成</button>'
 box.querySelector('button').onclick=()=>{cancelQueue=true;box.querySelector('button').textContent='正在停止'}
 let done=0
 try{
  for(const id of ids){
   if(cancelQueue||signal?.aborted)break
   box.querySelector('span').textContent='AI 判断并拟稿 · '+(done+1)+' / '+ids.length
   await scoreOne(id)
   done++
  }
  const negatives=ids.slice(0,done).filter(id=>state.rows.some(r=>r.id===id&&r.label==='差评'&&!r.sent)).length
  toast('已完成 '+done+' 条分析'+(negatives?'，其中 '+negatives+' 条差评待处理':''),!!negatives)
  return done===ids.length
 }catch(e){toast('已暂停生成，'+e.message,true);return false}
 finally{box.hidden=true;box.innerHTML=''}
}
function guide(){
 const setup=isVisit?'请店主在电脑上验证密钥并允许手机使用 AI。':'<a href="/ai">配置或更换 DeepSeek 密钥</a>，用一条虚构的五星投诉验证接口。'
 const chapters=[
 ['从哪开始？','先看排在最前面的评价。电脑右侧显示原文和草稿，手机点列表中的评价查看同一份详情。点标题旁的差评提醒，优先处理食品安全和高星投诉。可在列表上方切换来源。点右上角店名 →「门店设置」，勾选本店实际能做到的服务。'],
 ['如何用 iPhone 投屏？','电脑和 iPhone 连接同一可信 Wi-Fi。电脑点「iPhone 投屏」，选平台，点「开启接收」。手机打开控制中心 → 屏幕镜像，选 XiaoTao-19，输入配对码。关闭通知预览，保持亮屏，打开评价页并按最新排序。电脑点「选择投屏窗口」，默认读取手机整屏。配置过 DeepSeek 后点「AI 识别整屏」，核对后点「开始自动读取」。图片留在本机，筛选按批、拟稿按条计费。切换 App 或平台前请停止读取。'],
 ['投屏会自动刷新手机吗？','电脑默认每 3 分钟检查一次手机当前可见的评价。可选每 1、3、5、10 分钟，或选「画面变化时」方便连续翻页。电脑无法替手机下拉刷新。商家 App 不自动更新时，请在手机上下拉，再点电脑上的「立即检查」。翻页后若仍在预览，先点「刷新预览」。屏幕外的评论需要滑到可见位置，底部残句需要露出全文。'],
 ['怎样及时看到新评价？','免截图时，电脑点「读入评价」→「连接商家评价页」，按提示选择已获授权的本店评价正文。插件仅在商家页出现新正文后接收。也可点「自动读评价」，为每个平台选一个本店评价窗口或独立的截图文件夹。开始后点「添加平台」继续。选「门店评价」可一起看美团外卖、淘宝闪购（饿了么）和京东外卖。可勾选「只接收之后出现的新评价」跳过首屏。时间表示工作台收到评价的时间。点「去回复」优先查看投诉。窗口只读可见文字，平台不自动更新时请刷新。电脑和同步手机要保持工作台打开，手机锁屏时不推送。'],
   ['怎么读入评价？','点「读入评价」，电脑可选「自动读评价」，选择平台，勾选「用 DeepSeek 识别截图」后点「监测评价窗口」，无需框选。核对后点「开始自动读取」，翻页或刷新会自动去重。已有截图可点「选择已有截图」或按 Ctrl+V 粘贴。文件夹只读新增图片。切换门店或离开评价列表前点「停止读取」。也可以从美团外卖、淘宝闪购（饿了么）或京东外卖商家后台截图。手机首页点「选截图」，同一平台一次最多 8 张。核对高亮的平台和原文，每行一条，点「确认并拟稿」。手机要导入表格或手动录入，点「选截图」旁的下拉箭头。电脑可用「快速导入」。图片按导入日记录，截图里的星形图标不自动计分。要保留原星级和日期，可用「手动录入」或下载<a href="/评价导入模板.csv" download>评价表格模板</a>。'],
 ['五星为什么会算差评？','例如“五星给骑手，点两份只收到一份”。星级保留 5 星，正文指出漏餐，进入差评队列。点「查看依据」核对证据。每条评价的倾向只有一类，同一条差评可以有多个原因，例如一条差评同时涉及漏餐和电话未接。像“没有漏送”要结合否定词看。只有给分动机、缺少用餐细节时，请先核实。'],
 ['AI 怎么判断和拟稿？',setup+'<br>「用 DeepSeek 识别截图」会发送筛选后的正文图片片段，单独计费，选图前请遮盖个人信息。不勾选则使用本机识图。勾选自动判断并拟稿，或点「AI 拟稿」。每条将脱敏正文和星级发往 DeepSeek，按账户计费。满意度 0–39 为差评，40–69 为中评，70–100 为好评。明确投诉优先，分歧请复核。AI 按本次体验写回复，系统检查隐私和违规承诺，再按店主设置补充处理方式。无可用 AI 稿时显示本地草稿或请店主选择追问。'],
 ['如何改稿和发布？','核对原文和回复依据。点分类标签可修正，食品安全反馈保留在差评。点「AI 再写一版」会重新请求 DeepSeek，每次计费，保留原评分。生成失败时保留原稿。在回复框直接改字，不消耗额度。点「保存草稿」同步到另一端，或直接点「确认回复」保存并核对全文。信息不足时可以自己写追问。确认后从「回复记录」找回内容，门店评价需复制回对应商家后台发布。示例只归档。'],
 ['怎么看首页图表？','点「图表」展开。扇形图统计当前来源的待回复评价，点分类筛选，点圆心恢复全部。选择后图表收起。柱状图按评价日期显示近七天全部评价及其中的差评，包含已确认的评价。示例截至样本最后一天。'],
 ['扫码后数据留在哪里？','电脑右上角点店名 → 手机扫码。选「店长同步」后，手机和电脑共享评价、已保存的草稿、门店设置和确认记录。两端筛选可独立切换。同步码仅给店长使用。选「独立试用」时每个浏览器单独体验。使用可信局域网 HTTP，电脑需保持运行。换码、结束或 8 小时到期后断开对应手机，门店数据保留，独立试用到期清空。每个入口的手机 AI 请求各限 50 次。']
 ]
 dialog('店长使用说明','<section id="guide">'+chapters.map(([q,a],i)=>'<details '+(i===0?'open':'')+'><summary>'+q+icon('down')+'</summary><p>'+a+'</p></details>').join('')+'</section>','知道了',()=>modal.close())
 $('#cancel').hidden=true
 if(!isVisit){
  const button=$('#cancel')
  button.hidden=false
  button.textContent='分类自测'
  button.onclick=()=>{modal.close();evaluate().catch(e=>toast(e.message,true))}
 }
}
document.addEventListener('DOMContentLoaded',()=>{
 $('#help').onclick=guide
 window.addEventListener('focus',async()=>{
  try{
   const cloud=await api('scoring')
   if(state.cloud?.ready!==cloud.ready){state.cloud=cloud;if(active()&&!modal.open)detail()}
  }catch{}
 })
})
