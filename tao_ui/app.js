const $ = s=>document.querySelector(s)
const esc = v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const kinds = {'好评':'good','中评':'mid','差评':'bad'}
const state={rows:[],page:'inbox',label:'全部',selected:0,rev:0,priority:true,scope:localStorage.getItem("source")||"",platforms:[],policy:{}}
const modal=$('#modal'), edits=new Map()
let toastTimer
function toast(text,alert=false){
 const t=$('#toast')
 clearTimeout(toastTimer)
 t.innerHTML=icon(alert?'bell':'inbox')+esc(text)
 t.className=alert?'alert':''; t.hidden=false
 toastTimer=setTimeout(()=>t.hidden=true,4300)
}
async function api(path,body,signal){
 const resp=await fetch(apiURL(path),body?{signal,method:'POST',headers:{'Content-Type':'application/json','X-Tao':'owner'},body:JSON.stringify(body)}:{})
 const data=await resp.json()
 if(!resp.ok)throw Error(typeof data.detail==='string'?data.detail:'请检查输入内容和长度')
 return data
}
function date(ts,relative=false){
 const d=new Date(ts*1000),n=Math.floor((Date.now()-ts*1000)/60000)
 if(relative&&n<60)return n<1?'刚刚':n+' 分钟前'
 return d.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
}
function stars(n){
 return n?'<span class="stars" aria-label="'+n+'星">'+[1,2,3,4,5].map(i=>'<span class="'+(i<=n?'lit':'')+'">'+icon('star')+'</span>').join('')+'</span>':'<small>未评分</small>'
}
function chip(label){return '<span class="chip '+kinds[label]+'">'+label+'</span>'}
const sample='赛题样本'
const simulation='模拟评价'
const isSimulation=r=>r.platform===sample&&/^模拟评价 \d+$/.test(r.name)
const params=new URLSearchParams(location.search)
const examplesView=params.get('examples')==='1'
const simulationView=params.get('demo')==='1'&&!examplesView
if(simulationView)state.scope=simulation
if(examplesView){
 state.scope=sample
 $('#searchBar').hidden=false
 $('#find').setAttribute('aria-expanded','true')
 $('#q').value='示例食客'
}
function sourceName(name){return name==='饿了么'?'淘宝闪购（饿了么）':name}
function receivedDate(ts){
 const d=new Date(ts*1000)
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
function receivedTime(ts){
 return new Date(ts*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
}
function reviewMeta(r){
 const ratings=r.packaging_stars
  ?'<small class="cardRatings">'+(r.stars?'商品 '+esc(r.stars)+' 星 · ':'')+'包装 '+esc(r.packaging_stars)+' 星</small>'
  :stars(r.stars)
 const received=receivedDate(r.created)
 const stamp=r.platform===sample?date(r.created,true):
  (r.day===received?'':r.day+' 评价 · ')+received+' '+receivedTime(r.created)+' 收到'
 return ratings+'<time>'+esc(sourceName(r.platform)+' · '+stamp)+'</time>'
}
function scoped(){
 if(state.scope===simulation)return state.rows.filter(isSimulation)
 return state.rows.filter(r=>state.scope==='门店评价'?r.platform!==sample:r.platform===state.scope)
}
function setScope(value){
 state.scope=value
 if(!liveMode&&!(examplesView&&value===sample)&&!(simulationView&&value===simulation))localStorage.setItem('source',value)
 $('#scope').value=value
}
function active(){return state.rows.find(r=>r.id===state.selected)}
function content(row){
 const edit=edits.get(row.id)
 return edit?.version===row.version?edit:{version:row.version,reply:row.reply,label:row.label,edited:row.edited,clarify:row.clarify}
}
// Keep typed text per review until the owner saves it. Never rebase silently.
const typedReplies=new Map(),savingReplies=new Set()
async function sync(announce=false){
 const data=await api('reviews')
 if(data.rev<=state.rev)return
 const previous=new Map(state.rows.map(r=>[r.id,r]))
 const incoming=(state.rev||liveMode)?data.rows.filter(r=>!r.sent&&(liveMode||r.platform!==sample)&&(!previous.has(r.id)||(r.label==='差评'&&previous.get(r.id).label!=='差评'))):[]
 const old=active()
 Object.assign(state,data)
 if(isVisit&&state.synced)$('#syncBadge').hidden=false
 const sources=liveMode?[simulation]:['门店评价',...state.platforms]
 if(examplesView)sources.unshift(sample)
 if(simulationView)sources.unshift(simulation)
 $('#scope').innerHTML=sources.map(v=>'<option value="'+esc(v)+'">'+esc(sourceName(v))+'</option>').join('')
 setScope(sources.includes(state.scope)?state.scope:sources[0])
 $('#mobileShot').disabled=liveMode||!state.platforms.length
 if(!liveMode&&!examplesView&&!simulationView)showReaderButton()
 updateArrivals(incoming)
 const alreadyHandled=old&&!old.sent&&active()?.sent&&state.page==='inbox'&&document.body.classList.contains('reading')
 if(alreadyHandled&&!modal.open){
  leaveReview()
  toast('这条评价已确认，可在回复记录查看')
 }
 render(old&&active()?.version===old.version)
}
function render(keep=false){
 const hist=state.page==='history'
 const all=scoped().filter(r=>!!r.sent===hist)
 const counts={'全部':all.length}
 for(const k of ['差评','中评','好评'])counts[k]=all.filter(r=>r.label===k).length
 $('#title').textContent=(hist?'回复记录':'待回复')+' '+all.length
 document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===state.page))
 $('.actions').hidden=hist
 renderUrgent()
 if(hist)setCharts(false)
 else if(!$('#overview').hidden)drawCharts()
 $('#sourceInfo').textContent=sourceName(state.scope)+' · '+scoped().length+' 条评价'
 $('#filters').innerHTML=Object.keys(counts).map(l=>'<button class="'+(l===state.label?'selected':'')+'" data-filter="'+l+'" aria-pressed="'+(l===state.label)+'">'+l+(l==='全部'?'':' '+counts[l])+'</button>').join('')
 $('#sort').hidden=hist||!all.length
 $('#filters').hidden=!all.length&&state.label==='全部'
 $('#find').hidden=!all.length&&$('#searchBar').hidden
 $('#sort span').textContent=state.priority?'差评优先':'时间优先'
 const query=$('#q').value.trim().toLowerCase()
 const shown=all.filter(r=>(state.label==='全部'||state.label===r.label)&&[r.text,r.name,...r.tags,hist?r.reply:''].join(' ').toLowerCase().includes(query))
 const priority=r=>r.safety?4:r.label==='差评'?(r.warning?3:2):r.warning?1:0
 shown.sort((a,b)=>(state.priority&&!hist&&(priority(b)-priority(a)))||(hist?b.sent-a.sent:b.created-a.created))
 const capture=!hist&&state.captures?.find(c=>state.scope==='门店评价'||state.scope===c.platform)
 const verify=$('#verifyCapture')
 verify.hidden=!capture
 if(capture){
  verify.textContent=capture.platform+' · '+(capture.lines.length?capture.lines.length+' 段截图文字待核对':'截图有断行')+'，点此核对'
  verify.onclick=()=>verifyCapture(capture)
 }
 $('#work').classList.toggle('noRows',!shown.length)
 if(!shown.some(r=>r.id===state.selected)){state.selected=shown[0]?.id||0;keep=false}
 $('#rows').innerHTML=shown.map(r=>{
  const flag=r.safety?'食品安全':r.warning||r.label
  const name=r.platform===sample?r.name:sourceName(r.platform)
  return '<button data-id="'+r.id+'" class="row '+(r.id===state.selected?'current':'')+'"><div class="info"><div class="line"><b>'+esc(name)+'</b><span class="chip '+kinds[r.label]+'">'+esc(flag)+'</span><time>'+esc(hist||r.platform===sample?date(hist?r.sent:r.created,true):receivedDate(r.created)===receivedDate(Date.now()/1000)?receivedTime(r.created)+' 收到':receivedDate(r.created)+' 收到')+'</time></div><p>'+esc(r.text)+'</p></div></button>'
 }).join('')
 if(!keep||!shown.length)detail()
}
function verifyCapture(capture){
 dialog('核对截图','<p class="hint">已排除平台筛选栏和评分标签。请对照原图修改错字、调整换行，每行保留一条评价。保存后先用本地分类。</p><textarea id="verified" required aria-label="核对评价正文"></textarea>','保存评价',async()=>{
  const lines=$('#verified').value.split(/\r?\n/).map(t=>t.trim()).filter(Boolean)
  if(!lines.length)throw Error('请填写顾客的评价原文')
  const data=await api('reviews',{platform:capture.platform,recover:capture.id,items:lines.map(text=>({text}))})
  modal.close();reset();await sync();render();toast('已保存 '+data.ids.length+' 条评价')
 })
 $('#verified').value=capture.lines.join('\n')
}
function detail(){
 const r=active(),d=$('#detail')
 if(!r){
  d.replaceChildren()
  if(liveMode&&state.page==='inbox'&&!$('#q').value&&state.label==='全部'){
   $('#rows').innerHTML='<div class="empty">'+icon('bell')+'<h2>'+(state.rows.length<liveCount?'等待下一条模拟评价…':'本轮模拟评价已处理完')+'</h2></div>'
   document.body.classList.remove('reading');return
  }
  const emptyInbox=state.page==='inbox'&&state.label==='全部'&&!$('#q').value
  const hasCapture=!$('#verifyCapture').hidden
  const message=$('#q').value?'未找到相关评价':state.page==='history'?'还没有回复记录':
   state.label!=='全部'?'当前分类已处理完':hasCapture?'截图核对后再计入评价':'暂时没有待回复的评价'
  const add=emptyInbox&&!hasCapture?'<button class="primary" id="emptyAdd">读入评价</button>':''
  const choices=emptyInbox&&!hasCapture&&state.scope==='门店评价'&&!readers.size
   ?'<div class="emptyPlatforms">'+state.platforms.filter(v=>v!=='其他来源').map(v=>'<button data-source="'+esc(v)+'">'+esc(sourceName(v))+'</button>').join('')+'</div>':''
  $('#rows').innerHTML='<div class="empty">'+(hasCapture?'':icon('inbox'))+'<h2>'+message+'</h2>'+(choices||add)+'</div>'
  if($('#emptyAdd')){
   if(onPhone.matches)$('#emptyAdd').textContent='选截图'
   $('#emptyAdd').onclick=e=>{e.stopPropagation();if(onPhone.matches)return chooseShots();$('#loadMenu').focus();$('#loadMenu').click()}
  }
  for(const btn of document.querySelectorAll('.emptyPlatforms button'))btn.onclick=()=>{
   if(!$('#mirror').hidden)return entry(true,[],true,false,btn.dataset.source,true)
   if(onPhone.matches)return chooseShots(btn.dataset.source)
   entry(true,[],!$('#watch').hidden,false,btn.dataset.source)
  }
  document.body.classList.remove('reading');return
 }
 const c=content(r)
 const generated=c.generated||r.generated||[]
 const aiDraft=generated.some(line=>c.reply.startsWith(line))
 const problems=c.label==='差评'?(r.issues?.length?r.issues:['其他反馈']):r.tags
 const select='<label class="correct '+kinds[c.label]+'">'+c.label+icon('down')+'<select id="label" aria-label="修正分类">'+Object.keys(kinds).map(l=>'<option '+(l===c.label?'selected':'')+'>'+l+'</option>').join('')+'</select></label>'
 const warning=r.warning?starFlag(r):''
 const evidence=c.label===r.label?r.reason:'店主修改了分类，确认时保存。'
 const policy=Object.values(state.features).find(([,fact,phrase])=>c.reply.endsWith(phrase))?.[0]
 const explanation='<div id="reason" hidden><b>分类依据</b> '+esc(evidence)+
  (r.ai?'<p class="aiBox"><b>'+esc(r.ai.model?.startsWith('deepseek-')?'DeepSeek':'AI')+' · 满意度 '+esc(r.ai.score)+'/100 · '+esc(r.ai.label)+'</b><br>'+esc(r.ai.reason)+(r.ai.at?'<br><small>'+esc(r.ai.model||'')+' · '+esc(date(r.ai.at))+(r.ai.draft_at?'<br>最近重写 · '+esc(r.ai.draft_model)+' · '+esc(new Date(r.ai.draft_at*1000).toLocaleString('zh-CN',{hour12:false})):'' )+'</small>':'')+'</p>':'')+
  (c.reply&&!r.sent?'<p><b>回复依据</b> '+esc(c.edited?'店主修改':c.subject||r.subject)+(policy?' · '+esc(policy):'')+'</p>':'')+'</div>'
 const replyTitle=c.edited?'店主草稿':aiDraft?'AI 回复草稿':'本地草稿'
 d.innerHTML='<button class="bare back" id="back">'+icon('back')+'返回评价列表</button>'+
 '<div class="customer">'+avatar(r.id)+'<div><b>'+esc(r.name)+'</b><div class="meta">'+reviewMeta(r)+'</div></div>'+
 (r.sent||r.safety?chip(c.label):select)+'</div>'+
 '<p class="review">'+esc(r.text)+'</p><div class="tags">'+warning+
 (c.label==='差评'?problems.slice(0,2).map(t=>'<span>'+esc(t)+'</span>').join(''):'')+
 '<button class="bare" id="why" aria-expanded="false" aria-controls="reason">查看依据'+icon('down')+'</button></div>'+explanation+'<hr>'+
 (r.sent?'<h2>'+icon('tick')+'店主已确认</h2><p class="review">'+esc(r.reply)+'</p><div class="receipt">'+esc(sourceName(r.platform))+' · '+date(r.sent)+'</div>'+(r.platform===sample?'':'<button id="copy">复制回复</button>'):
 '<div class="line draft"><h2>'+icon(aiDraft?'spark':'edit')+'<span id="replyTitle">'+replyTitle+'</span></h2><div class="tools">'+scorePanel(r)+'</div></div>'+
 (scoreErrors.has(r.id)?'<p class="scoreError">'+esc(scoreErrors.get(r.id))+'</p>':'')+
 '<div class="editor"><textarea id="reply" aria-label="修改回复措辞" maxlength="300" rows="3" placeholder="在这里直接写回复"></textarea>'+
 '<div class="line replyMeta"><button class="bare" id="resetReply" hidden>恢复原稿</button><small id="replyHint">可直接修改</small><small id="editCount"></small></div></div>'+
 '<div id="replyConflict" hidden><p>另一端已更新草稿</p><p id="latestReply"></p><div class="line"><button class="bare" id="loadLatest">使用最新稿</button><button class="bare" id="keepTyped">保留我的修改</button></div></div>'+
 (c.restore?'<button class="bare" id="restoreOwner">恢复我的手写稿</button>':'')+
 '<div class="bottom"><button id="saveDraft">保存草稿</button><button class="primary" id="preview">'+icon('tick')+'确认回复</button></div>')
 $('#back').onclick=leaveReview
 $('#why').onclick=()=>{$('#reason').hidden=!$('#reason').hidden;$('#why').setAttribute('aria-expanded',String(!$('#reason').hidden));$('#why').innerHTML=($('#reason').hidden?'查看依据':'收起依据')+icon('down')}
 if(r.sent){if($('#copy'))$('#copy').onclick=()=>copyReply(r.reply);return}
 bindReply(r,c,replyTitle)
}
function bindReply(r,c,replyTitle){
 const field=$('#reply'),save=$('#saveDraft'),confirm=$('#preview'),reset=$('#resetReply')
 const counter=$('#editCount'),hint=$('#replyHint'),label=$('#label'),score=$('#scoreNow'),restore=$('#restoreOwner')
 const pending=typedReplies.get(r.id)
 field.value=pending?.text??c.reply
 if(c.clarify)field.placeholder='评价细节不足，请直接写一句追问。'
 function update(){
  const draft=typedReplies.get(r.id)
  const stale=!!draft&&draft.version!==r.version
  const busy=scoringIds.has(r.id)||savingReplies.has(r.id)
  const empty=!field.value.trim()
  field.readOnly=busy
  counter.textContent=field.value.length+' / 300'
  $('#replyTitle').textContent=draft?'店主草稿':replyTitle
  hint.textContent=draft?'未保存':'可直接修改'
  reset.hidden=!draft||stale
  reset.disabled=busy
  save.disabled=busy||empty||stale||(!draft&&c.label===r.label&&c.reply===r.reply)
  confirm.disabled=busy||empty||stale
  if(label)label.disabled=busy||stale
  if(score)score.disabled=busy||stale
  if(restore)restore.hidden=!!draft
  $('#replyConflict').hidden=!stale
  if(stale)$('#latestReply').textContent=c.reply||'暂无回复'
 }
 field.oninput=()=>{
  if(field.value===c.reply)typedReplies.delete(r.id)
  else typedReplies.set(r.id,{text:field.value,version:typedReplies.get(r.id)?.version??r.version})
  update()
 }
 reset.onclick=$('#loadLatest').onclick=()=>{
  typedReplies.delete(r.id)
  field.value=c.reply
  update();field.focus()
 }
 $('#keepTyped').onclick=()=>{
  typedReplies.set(r.id,{version:r.version,text:field.value})
  update();field.focus()
 }
 if(restore)restore.onclick=()=>{edits.delete(r.id);render()}
 if(label)label.onchange=()=>suggest(r,label.value)
 if(score)score.onclick=async()=>{
  try{
   if(typedReplies.has(r.id)&&!await saveText())return
   if(active()?.id===r.id)await scoreOne(r.id,true)
  }catch(e){toast(e.message,true)}
 }
 async function saveText(){
  const draft=typedReplies.get(r.id)
  if(draft&&draft.version!==r.version)throw Error('请先核对另一端的新稿')
  const reply=field.value.trim()
  if(!reply)throw Error('请填写回复内容')
  savingReplies.add(r.id)
  update()
  try{
   const result=await api('reviews/'+r.id+'/edit',{version:r.version,label:c.label,reply})
   typedReplies.delete(r.id)
   edits.delete(r.id)
   await sync()
   const current=active()
   if(current?.id!==r.id)return
   if(current.version!==result.row.version)throw Error('这条评价已更新，请重新核对')
   return current
  }finally{
   savingReplies.delete(r.id)
   if(field.isConnected)update()
   else if(active()?.id===r.id)detail()
  }
 }
 save.onclick=async()=>{
  try{await saveText();toast('草稿已保存，待店主确认')}
  catch(e){toast(e.message,true)}
 }
 confirm.onclick=async()=>{
  try{
   const row=typedReplies.has(r.id)?await saveText():r
   if(row&&active()?.id===row.id&&!modal.open)await preview(row)
  }catch(e){toast(e.message,true)}
 }
 update()
}
async function suggest(r,label){
 const c=content(r)
 try{
  const data=await api('reviews/'+r.id+'/draft',{version:c.version,label})
  if(active()?.id!==r.id||active()?.version!==r.version||modal.open)return
  edits.set(r.id,{...c,label,edited:false,generated:data.generated||[],reply:data.clarify?'':data.parts.join(''),subject:data.subject,basis:data.basis,clarify:data.clarify})
  render()
 }catch(e){toast(e.message,true);detail()}
}
async function copyReply(reply){
 const done=()=>toast('回复已复制，可粘贴到商家后台')
 try{await navigator.clipboard.writeText(reply);done();return}catch{}
 const field=document.createElement('textarea')
 field.value=reply;field.readOnly=true
 field.style.cssText='position:fixed;top:0;left:0;opacity:0;font-size:16px'
 document.body.append(field)
 try{
  field.focus({preventScroll:true});field.select();field.setSelectionRange(0,reply.length)
  if(document.execCommand('copy')){done();return}
 }catch{}finally{field.remove()}
 dialog('长按复制回复','<p class="hint">长按下方文字选择复制，再回商家后台粘贴。</p><textarea id="manualCopy" readonly>'+esc(reply)+'</textarea>','完成',()=>modal.close())
 $('#manualCopy').select()
}
function shopSettings(){
 const rev=state.rev
 dialog('门店设置','<p class="hint">只勾选本店能做到的服务，回复才会提及。</p>'+
 Object.entries(state.features).map(([k,[title,fact]])=>'<label class="opt fact"><input type="checkbox" value="'+k+'" '+(state.policy[k]?'checked':'')+'><span>'+esc(fact)+'</span></label>').join('')+
 '<p class="hint">保存后更新自动草稿，保留店主手写内容。</p>','保存并更新',async()=>{
   await api('policy',{enabled:[...modal.querySelectorAll('input:checked')].map(el=>el.value),rev})
   edits.clear();modal.close();await sync();render();toast('门店设置已更新')
 })
}
function dialog(title,body,action,submit){
 modal.innerHTML='<form><div class="line"><h2>'+title+'</h2><button type="button" class="bare" id="cancelX" aria-label="关闭">'+icon('close')+'</button></div>'+body+'<div id="error" role="alert"></div><div class="dialogBtns"><button type="button" id="cancel">取消</button><button class="primary" id="submit">'+action+'</button></div></form>'
 $('#cancel').onclick=$('#cancelX').onclick=()=>modal.close()
 const form=$('dialog form')
 form.onsubmit=async e=>{
   e.preventDefault(); const b=$('#submit');b.disabled=true
   try{await submit()}catch(e){$('#error').textContent=e.message}finally{b.disabled=!!b.dataset.busy}
 }
 modal.showModal();modal.scrollTop=0
}
async function preview(r){
 const b=$('#preview'),field=$('#reply')
 b.disabled=true;field.readOnly=true
 savingReplies.add(r.id)
 for(const el of $('#detail').querySelectorAll('#saveDraft,#scoreNow,#label,#restoreOwner'))el.disabled=true
 try{
  const {row,ticket}=await api('reviews/'+r.id+'/preview',content(r))
  edits.delete(r.id)
  await sync()
  if(active()?.id!==r.id||modal.open)return
  const practice=row.platform===sample
  dialog('店主确认回复','<p class="hint">'+esc(state.shop)+' · '+esc(sourceName(row.platform))+'</p><blockquote>'+esc(row.text)+'</blockquote><p class="final">'+esc(row.reply)+'</p>'+(row.warning?'<label class="opt"><input type="checkbox" required>已核对平台星级、投诉内容和回复</label>':''),practice?'确认并归档':'确认并复制',async()=>{
   const result=await api('reviews/'+r.id+'/send',{version:row.version,ticket,confirmed:true})
   modal.close();leaveReview()
   if(practice)toast('已保存到回复记录')
   else await copyReply(result.reply)
   await sync()
  })
 }catch(e){toast(e.message,true)}finally{
  savingReplies.delete(r.id)
  if(active()?.id===r.id)detail()
 }
}
function chooseShots(platform=''){
 if(liveMode||!state.rev||modal.open)return
 const picker=$('#mobileFiles')
 picker.value=''
 picker.onchange=()=>{
  const files=Array.from(picker.files)
  picker.value=''
  if(files.length&&!modal.open)entry(true,files,false,false,platform)
 }
 picker.click()
}
$('#mobileShot').onclick=()=>chooseShots()
function entry(batch,files=[],continuous=false,useVision=false,initialPlatform='',mirror=false){
 if(liveMode)return
 const preferred=initialPlatform||(state.platforms.includes(state.scope)?state.scope:localStorage.getItem('lastPlatform'))
 const selected=continuous&&readers.has(preferred)?'':preferred
 const source='<div class="fields"><label>平台<select id="platform" required><option value="">选择平台</option>'+state.platforms.map(k=>{
  const taken=continuous&&readers.has(k)
  return '<option value="'+esc(k)+'" '+(taken?'disabled':selected===k?'selected':'')+'>'+esc(sourceName(k))+(taken?' · 读取中':'')+'</option>'
 }).join('')+'</select></label><label>门店<strong>'+esc(state.shop)+'</strong><small>武汉市江岸区鄱阳街81号</small></label></div>'
 if(continuous){
  const mirrorAI=mirror&&!!state.cloud?.ready
  const mirrorNote=mirrorAI
   ?'<p class="hint" id="mirrorAI"><b>DeepSeek 自动筛选、分类并拟稿</b>仅发送脱敏文字，筛选按批、拟稿按条计费。</p>'
   :'<p class="hint">本机识别与拟稿。<a href="/ai" target="_blank">配置 DeepSeek</a> 后重新打开投屏即可自动筛选。切换 App 前先停止读取。</p>'
  dialog(mirror?'iPhone 投屏识别':'自动读评价',source+(mirror?mirrorNote+mirrorPanel():'')+quickPanel(mirror)+
   (mirror?'':'<p class="hint">请核对店名和地址，按最新排序。窗口只读可见内容，页面不自动更新时需手动刷新。</p>')+
   (window.Notification&&Notification.permission!=='denied'?'<label class="opt"><input type="checkbox" id="watchNotify"><span>切到其他窗口时，在电脑上提醒我</span></label>':'')+
   (!mirror&&state.cloud?.ready?'<label class="opt"><input type="checkbox" id="watchAI"><span>自动用 DeepSeek 判断并拟稿<small class="localNote">判断和拟稿仅发送脱敏文字，每条按次计费。</small></span></label>':''),
   '开始自动读取',()=>{
    const platform=$('#platform').value
    if(!platform||readers.has(platform))throw Error('请选择尚未读取的平台')
    if([...document.querySelectorAll('#pageFeeds [data-page-source]:not(.warn)')].some(row=>row.dataset.pageSource===platform))throw Error('该平台已连接商家页，请先在插件中停止读取')
    const job={...takeFeed(),platform}
    job.auto=mirror?mirrorAI&&!job.localOnly:!!$('#watchAI')?.checked
    if($('#watchNotify')?.checked){
     job.notify=Notification.permission==='granted'
     if(!job.notify)Notification.requestPermission().then(v=>{
      job.notify=v==='granted'
      if(!job.notify)toast('未开启系统通知，工作台仍会提醒')
     }).catch(()=>toast('系统通知不可用，工作台仍会提醒'))
    }
    localStorage.setItem('lastPlatform',platform)
    modal.close()
    if(state.scope!=='门店评价'){reset();setScope('门店评价')}
    startReader(job)
    render(true)
   })
  const takeFeed=setupQuick([],true,false,mirror)
  return
 }
 const fromAlbum=onPhone.matches&&batch&&files.length>0
 dialog(fromAlbum?'核对评价':batch?'导入评价':'录入评价',source+(batch?
 quickPanel():
 '<div class="fields"><label>星级<select id="stars"><option value="0">未评分</option>'+[5,4,3,2,1].map(n=>'<option value="'+n+'">'+n+' 星</option>').join('')+'</select></label><label>评价日期<input type="date" id="day" value="'+state.today+'" max="'+state.today+'" required></label></div><textarea id="input" maxlength="1000" placeholder="粘贴顾客的评价原文" required></textarea>')+scoreChoice(),
 fromAlbum?'确认并拟稿':batch?'导入并分类':'录入并分类',async()=>{
  const text=$('#input').value.trim(),platform=$('#platform').value,auto=$('#autoScore')?.checked
  if(!platform)throw Error('请选择这批截图来自哪个平台')
  if(auto&&!$('#scoreProgress').hidden)throw Error('上一批正在生成回复，可取消勾选后继续导入')
  if(batch&&(!text||$('#submit').dataset.busy))throw Error('请先选择评价图片或表格')
  const data=batch?{raw:text,table:$('#input').dataset.table==='true'}:{items:[{text,stars:+$('#stars').value,day:$('#day').value}]}
  const {ids,total}=await api('reviews',{...data,platform,shop:state.shop})
  if(!ids.length)throw Error('没有新评价，请检查重复项和空行')
  localStorage.setItem('lastPlatform',platform);state.page='inbox'
  modal.close();reset();setScope(readers.size||state.scope==='门店评价'?'门店评价':platform);state.selected=ids.length===1?ids[0]:0;await sync();render()
  const bad=state.rows.filter(r=>ids.includes(r.id)&&r.label==='差评')
  if(!fromAlbum||total>ids.length)toast('已录入 '+ids.length+' 条'+(total>ids.length?'，跳过 '+(total-ids.length)+' 条':'')+(bad.length?'，其中 '+bad.length+' 条差评':''),!!bad.length)
  window.scrollTo(0,0);if(!batch||ids.length===1)openReview()
  if(auto)batchScore(ids)
 })
 if(fromAlbum){
  const panel=$('#quick')
  panel.classList.add('fromAlbum')
  const select=$('#platform')
  select.parentElement.hidden=true
  const sources=document.createElement('div')
  sources.className='sourceChoices'
  sources.setAttribute('role','group')
  sources.setAttribute('aria-label','截图来自哪个平台')
  for(const k of state.platforms){
   const button=document.createElement('button')
   button.type='button'
   button.textContent=k==='饿了么'?'淘宝闪购':k==='其他来源'?'其他':k
   button.dataset.value=k
   button.onclick=()=>{select.value=k;select.dispatchEvent(new Event('change'))}
   sources.append(button)
  }
  const sourceTitle=document.createElement('span')
  sourceTitle.textContent='截图来源 · 同一平台可选 8 张'
  sourceTitle.className='sourceTitle'
  panel.before(sourceTitle,sources)
  $('#input').setAttribute('autocorrect','off')
  select.onchange=()=>{
   for(const b of sources.children)b.setAttribute('aria-pressed',String(select.value===b.dataset.value))
   $('#submit').textContent=select.value?'确认并拟稿':'请先选择平台'
   if(select.value&&$('#error').textContent==='请选择这批截图来自哪个平台')$('#error').textContent=''
  }
  select.onchange()
  select.required=false
  $('#quick .readStatus a').hidden=true
  $('#input').setAttribute('aria-label','评价正文，每行一条')
  $('#input').placeholder='请核对原文，每行一条评价'
  const vision=panel.querySelector('.visionOpt')
  if(vision){
   const details=document.createElement('details')
   details.innerHTML='<summary>识图设置</summary>'
   details.append(vision)
   panel.append(details)
  }
 }
 if(batch)setupQuick(files,false,useVision)
}
async function evaluate(){
 const rows=await api('evaluation')
 const correct=rows.filter(r=>r.actual===r.expected).length
 const misses=rows.filter(r=>r.expected==='差评'&&r.actual!=='差评').length
 if(!modal.open)dialog('本地分类自测','<section id="test"></section>','关闭',()=>modal.close())
 $('#cancel').hidden=true
 $('#test').innerHTML='<div class="line"><h2>赛题样本</h2><button type="button" id="rerun">'+icon('refresh')+'重新运行</button></div><h1>'+Math.round(correct*100/rows.length)+'%　<small>正确 '+correct+' / '+rows.length+'　差评漏判 '+misses+' 条</small></h1><p class="hint">按好评、中评、差评三分类核对，每条最多得 1 次正确。50 条开发样本中至少 45 条正确即达 90%。此处只测本地规则，不计差评原因和云端评分。</p><table><thead><tr><th>评价</th><th>预设</th><th>预测</th></tr></thead><tbody>'+rows.map(r=>'<tr class="'+(r.actual===r.expected?'':'wrong')+'"><td>'+esc(r.text)+'</td><td>'+r.expected+'</td><td>'+chip(r.actual)+'</td></tr>').join('')+'</tbody></table>'
 $('#rerun').onclick=()=>evaluate().then(()=>toast('已重新运行自测'))
}
function reset(){
 state.label='全部';state.selected=0;$('#q').value='';$('#searchBar').hidden=true;$('#find').setAttribute('aria-expanded','false');$('#rows').scrollTop=0;document.body.classList.remove('reading')
}
$('nav').onclick=e=>{
 const button=e.target.closest('button');if(!button)return
 state.page=button.dataset.page;reset();render();window.scrollTo(0,0)
}
$('#rows').onclick=e=>{
 const row=e.target.closest('[data-id]');if(!row)return
 state.selected=+row.dataset.id;render();openReview()
}
for(const id of ['#filters','#overview'])$(id).onclick=e=>{
 const button=e.target.closest('[data-filter]');if(!button)return
 if(id==='#overview')setCharts(false)
 reset();state.label=button.dataset.filter;render();if(onPhone.matches)window.scrollTo(0,0)
}
$('#sort').onclick=()=>{state.priority=!state.priority;state.selected=0;$('#rows').scrollTop=0;render()}
$('#q').oninput=()=>{state.selected=0;$('#rows').scrollTop=0;render()}
$('#scope').onchange=e=>{setScope(e.target.value);reset();render()}
function setCharts(show){
 $('#overview').hidden=!show
 $('#showCharts').setAttribute('aria-expanded',String(show))
 $('#showCharts span').textContent=show?'收起':'图表'
 if(show)drawCharts()
 else $('#overview').replaceChildren()
}
$('#showCharts').onclick=()=>setCharts($('#overview').hidden)
$('#find').onclick=()=>{
 const opening=$('#searchBar').hidden
 $('#searchBar').hidden=!opening
 $('#find').setAttribute('aria-expanded',String(opening))
 $('#q').value=''
 render()
 if(opening)$('#q').focus()
}
function toggleMenu(button,open){
 button.setAttribute('aria-expanded',String(open))
 document.getElementById(button.getAttribute('aria-controls')).hidden=!open
}
document.addEventListener('click',e=>{
 for(const button of document.querySelectorAll('.flyout > button')){
  toggleMenu(button,button.contains(e.target)&&button.getAttribute('aria-expanded')!=='true')
 }
})
document.addEventListener('focusin',e=>{
 const open=$('.flyout > button[aria-expanded=true]')
 if(open&&!open.parentElement.contains(e.target))toggleMenu(open,false)
})
document.addEventListener('keydown',e=>{
 if(e.key!=='Escape')return
 const opened=$('.flyout > button[aria-expanded=true]')
 if(opened){toggleMenu(opened,false);opened.focus()}
})
$('#settings').onclick=shopSettings
$('#add').onclick=()=>entry(false)
$('#import').onclick=()=>entry(true)
setupPhone()
function showReaderButton(){
 const full=!!state.platforms.length&&readers.size>=state.platforms.length
 $('#mirror').hidden=isVisit||liveMode||examplesView||simulationView||!state.platforms.length||full||[...readers.values()].some(j=>j.mirror)
 const blocked=isVisit||onPhone.matches||(!navigator.mediaDevices?.getDisplayMedia&&!window.showDirectoryPicker)
 $('#watch').hidden=blocked||!!state.platforms.length&&readers.size>=state.platforms.length
 $('#addReader').hidden=$('#watch').hidden
}
$('#mirror').onclick=()=>entry(true,[],true,false,'',true)
$('#addReader').onclick=()=>entry(true,[],true)
showReaderButton()
onPhone.addEventListener('change',showReaderButton)
$('#watch').onclick=()=>entry(true,[],true)
async function connectWorkspace(){
 if(liveMode)await setupLive()
 await sync()
 if(params.has('review')&&!liveMode&&!examplesView&&!simulationView){
  const row=state.rows.find(r=>r.id===Number(params.get('review'))&&r.platform!==sample)
  if(row){
   if(!scoped().includes(row))setScope('门店评价')
   state.page=row.sent?'history':'inbox'
   state.selected=row.id
   render()
   openReview()
  }
 }
 if(params.get('mirror')==='1'&&!$('#mirror').hidden)$('#mirror').click()
 let events,retryTimer,disconnected=false
 const badge=$('#syncBadge'),connection=$('#connection')
 function online(value){
  $('#dot').classList.toggle('on',value)
  badge.textContent=value?'已同步':'已断开'
  badge.classList.toggle('offline',!value)
  if(value){
   disconnected=false
   connection.textContent=liveMode?'模拟接收已连接':state.synced?'已与电脑同步':isVisit?'手机独立试用':'本地服务在线'
   return
  }
  if(isVisit&&!disconnected)toast('连接中断，请检查 Wi-Fi 或重新扫码',true)
  disconnected=true
  connection.textContent=isVisit?'连接中断，请检查网络或重新扫码':'连接中断，正在重试'
 }
 async function refreshWorkspace(){
  clearTimeout(retryTimer)
  try{
   await sync(true)
   if(events?.readyState===EventSource.OPEN)online(true)
  }catch{
   online(false)
   if(!document.hidden)retryTimer=setTimeout(refreshWorkspace,3000)
  }
 }
 function listen(){
  if(events&&events.readyState!==EventSource.CLOSED)return
  events=new EventSource(apiURL('events'))
  events.onopen=()=>online(true)
  events.onerror=()=>online(false)
  events.onmessage=e=>{if(+e.data>state.rev)refreshWorkspace()}
 }
 function resume(){
  if(document.hidden)return
  listen()
  refreshWorkspace()
 }
 listen()
 document.addEventListener('visibilitychange',resume)
 window.addEventListener('online',resume)
 window.addEventListener('pageshow',e=>{if(e.persisted)resume()})
 window.addEventListener('pagehide',()=>{clearTimeout(retryTimer);events.close()})
}
connectWorkspace().catch(e=>toast(liveMode?'模拟接收启动失败，请刷新页面':isVisit?'连接失败，请重新扫码':'无法连接工作台',true))
