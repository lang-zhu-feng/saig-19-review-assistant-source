;(async()=>{
 if(globalThis.taoFeed){globalThis.taoFeed.show();return}
 const send=data=>chrome.runtime.sendMessage(data)
 const {source}=await send({type:'platform'})
 if(!source)return
 const host=document.createElement('div')
 host.style.cssText='all:initial;position:fixed;z-index:2147483647;right:12px;bottom:14px;pointer-events:auto'
 const box=host.attachShadow({mode:'closed'})
 box.innerHTML='<style>*{box-sizing:border-box}section{font:14px/1.6 system-ui,sans-serif;width:min(355px,90vw);background:#fff;color:#392a20;border:1px solid #eddad0;border-radius:15px;padding:15px;box-shadow:0 5px 24px #38240027}strong{font-size:16px}p{margin:8px 0}small{display:block;color:#705849}button{font:inherit;border-radius:8px;border:1px solid #e8d6c9;color:#943916;background:white;padding:7px 12px;margin:6px 6px 0 0;cursor:pointer}button:first-child{background:#c54217;color:white;border-color:#c54217}button:disabled{opacity:.5}label{display:block;margin-top:6px}pre{line-height:1.55;font:inherit;max-height:22vh;padding:6px 9px;overflow:auto;white-space:pre-wrap;background:#fff6ee;border-radius:8px}#mark{position:fixed;pointer-events:none;outline:2px solid #e96a20;background:#ffaa331a}#msg{color:#943916}#mini{background:#195e48;color:white;border-radius:12px;padding:9px 12px} [hidden]{display:none!important}</style>'+
 '<div id="mark" hidden></div><button id="mini" hidden></button><section><strong></strong><p id="help"></p><pre hidden></pre><div id="options" hidden><label><input type="checkbox" id="include"> 同时导入当前显示的评价</label><label><input type="checkbox" id="auth"> 已核对本店和正文范围，获准同步</label></div><small id="msg" role="status"></small><div id="buttons"></div></section>'
 document.documentElement.append(host)
 const el=s=>box.querySelector(s)
 el('strong').textContent=(source==='饿了么'?'淘宝闪购':source)+' · 陶仙居'
 const here=location.href
 const pending=new Map(),seen=new Set()
 let noRows=false,active=false,closed=false,sending=false,attempted=false,selector='',refresh=null,observer,handler,timer,heartbeat,refreshTimer,total=0,last='',batchTimer,firstPick
 const show=()=>{el('section').hidden=false;el('#mini').hidden=true}
 const mini=()=>{el('section').hidden=true;el('#mini').hidden=false}
 el('#mini').onclick=show
 globalThis.taoFeed={show}
 function msg(s){el('#msg').textContent=s;el('#mini').textContent='小陶 · '+s}
 function actions(...buttons){
  el('#buttons').replaceChildren()
  for(const [name,fn] of buttons){
   const b=document.createElement('button');b.textContent=name;b.onclick=fn;el('#buttons').append(b)
  }
 }
 function unpick(){
  if(handler)document.removeEventListener('click',handler,true)
  document.removeEventListener('pointermove',highlight,true)
  el('#mark').hidden=true
 }
 function stop(reason){
  if(closed)return
  closed=true;active=false
  unpick();observer?.disconnect()
  clearTimeout(timer);clearInterval(heartbeat);clearInterval(refreshTimer);clearTimeout(batchTimer)
  if(attempted)send({type:'stop',total,status:reason||'已停止'}).catch(()=>{})
  globalThis.taoFeed=null
  if(reason){show();el('pre').hidden=el('#options').hidden=true;el('#help').textContent=reason;msg('请点插件重新连接');actions(['关闭',()=>host.remove()])}
  else host.remove()
 }
 function highlight(e){
  if(e.target===host){el('#mark').hidden=true;return}
  const r=e.target.getBoundingClientRect()
  el('#mark').hidden=false
  Object.assign(el('#mark').style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'})
 }
 function pick(fn){
  unpick()
  handler=e=>{
   if(e.composedPath().includes(host))return
   e.preventDefault();e.stopImmediatePropagation()
   unpick();fn(e.target)
  }
  document.addEventListener('click',handler,true)
  document.addEventListener('pointermove',highlight,true)
 }
 function safeText(n){
  if(!n||n.childElementCount>8||n.querySelector('input,textarea,button,[contenteditable=true]')||n.closest('a,button,input,form [contenteditable=true],textarea,select,script,style,[hidden],[aria-hidden=true]')||!n.getClientRects().length||getComputedStyle(n).visibility!=='visible')return ''
  const t=n.innerText?.trim().replace(/\s+/g,' ')||''
  if(t.length<2||t.length>1000||/验证码|密码|登录|订单编号|手机号|收货地址|https?:\/\/|商家回复|商户回复|店家回复|顾客昵称|^暂无|^加载|^共\d+条|^点击|^[\d\s.:：-]+$|(?:…|\.\.\.)$/.test(t))return ''
  return t.replace(/1[3-9]\d{9}/g,'〔已隐藏〕').replace(/(?:订单号|联系方式|电话|微信号?)\s*[:：]?\s*[A-Za-z0-9_-]{5,}/g,'〔已隐藏〕')
 }
 function findPattern(a,b){
  if(a===b||!a.isConnected||!b.isConnected)return ''
  const paths=[]
  for(let x=a,y=b;x&&y&&x!==y&&x!==document.body;x=x.parentElement,y=y.parentElement){
   if(x.localName!==y.localName)return ''
   const classes=[...x.classList].filter(c=>y.classList.contains(c)&&!/^(active|hover|selected|focus|current|first|last|is-)/i.test(c)).slice(0,3)
   let tag=x.localName+classes.map(c=>'.'+CSS.escape(c)).join('')
   if(x.parentElement!==y.parentElement&&!classes.length){
    const index=n=>[...n.parentElement.children].filter(k=>k.localName===n.localName).indexOf(n)+1
    if(index(x)!==index(y))return ''
    tag+=':nth-of-type('+index(x)+')'
   }
   paths.unshift(tag)
   if(x.parentElement===y.parentElement){
    for(let root=x.parentElement;root&&root!==document.documentElement;root=root.parentElement){
     const base=root.id?'#'+CSS.escape(root.id):root.localName+[...root.classList].slice(0,2).map(c=>'.'+CSS.escape(c)).join('')
     paths.unshift(base)
     if(document.querySelectorAll(base).length===1)return paths.join(' > ')
    }
   }
  }
  return ''
 }
 function rows(){
  const nodes=Array.from(document.querySelectorAll(selector))
  if(nodes.length>100)return []
  return nodes.map(safeText).filter(Boolean)
 }
 function setup(){
  refresh=null
  el('#options').hidden=el('pre').hidden=true
  el('#auth').checked=false;el('#include').checked=false
  el('#help').textContent='请打开本店评价列表，按最新排序。依次点两条不同评价的正文，让插件识别列表中的同一位置。'
  msg('请点第一条评价正文')
  actions(['取消',()=>stop()])
  pick(a=>{
   if(!safeText(a)){setup();msg('请选完整的评价正文，不要选按钮或已折叠文字');return}
   firstPick=a
   msg('请再点另一条评价的正文')
   pick(b=>{
    selector=findPattern(firstPick,b)
    if(!selector||!safeText(b)||rows().length<2){setup();msg('未匹配同一列表，请重新点两条评价的相同位置');return}
    confirmList()
   })
  })
 }
 function confirmList(){
  const texts=rows()
  if(!texts.length){setup();return}
  el('#help').textContent='请核对这里只包含本店顾客评价正文。默认仅接收此后出现在列表顶部的新评价。'
  el('pre').hidden=el('#options').hidden=false
  el('pre').textContent=texts.map((t,i)=>(i+1)+'　'+t).join('\n')
  msg('匹配 '+texts.length+' 条 · '+(refresh?'每 60 秒点一次指定刷新按钮':'随页面更新'))
  actions(['开始接收',()=>start(texts)],['重选正文',setup],[refresh?'取消定时刷新':'指定刷新按钮',()=>{
   if(refresh){refresh=null;confirmList();return}
   el('#options').hidden=el('pre').hidden=true
   el('#help').textContent='仅当平台允许时，点页面已有的「刷新」按钮。请勿选择发布或提交操作。'
   msg('不需要刷新时可返回');actions(['返回',confirmList])
   pick(n=>{
    const control=n.closest('button,[role=button],a')
    if(isRefresh(control))refresh=control
    confirmList()
    if(!refresh)msg('只接受明确标为「刷新」的独立按钮')
   })
  }],['取消',()=>stop()])
 }
 function isRefresh(n){
  return n?.isConnected&&!n.disabled&&!(n.tagName==='BUTTON'&&n.type==='submit'&&n.form)&&/^(?:刷新|刷新列表|刷新评价|重新加载)$/.test((n.innerText||n.title||n.getAttribute('aria-label')||'').trim())
 }
 function observe(){
  if(!active)return
  if(location.href!==here)return stop('页面地址已变化，已停止读取')
  const texts=rows()
  if(!texts.length){
   if(!noRows){noRows=true;msg('未找到正文，检查登录和列表');flush()}
   return
  }
  if(noRows){noRows=false;flush()}
  if(texts[0]===last)return
  const boundary=texts.findIndex(t=>seen.has(t))
  if(boundary<0){stop('列表已全部变化，无法确认新旧，请核对后重连');return}
  for(const t of texts.slice(0,boundary))if(!seen.has(t))pending.set(t,{text:t})
  for(const t of texts)seen.add(t)
  last=texts[0]
  if(pending.size)flush()
 }
 async function flush(){
  if(sending||closed)return
  if(location.href!==here){stop('页面地址已变化，已停止读取');return}
  sending=true;attempted=true
  const items=[...pending.values()].slice(0,50)
  try{
   const reply=await send({type:active?'read':'start',items,total,status:noRows?'未找到正文，请检查商家页':refresh?'每 60 秒刷新':'随页面更新'})
   if(closed)return
   if(reply.stop){stop('连接已失效');return}
   if(reply.error)throw Error(reply.error)
   items.forEach(i=>pending.delete(i.text))
   total+=reply.count
   if(!active){
    active=true
    el('#options').hidden=el('pre').hidden=true
    el('#help').textContent=refresh?'已连接 · 每 60 秒刷新一次':'已连接 · 等待页面更新。请保持当前门店、排序和筛选条件。'
    actions(['收起',mini],['停止读取',()=>stop()])
    observer=new MutationObserver(records=>{
     if(records.every(r=>r.target===host))return
     if(!timer)timer=setTimeout(()=>{timer=null;observe()},450)
    })
    observer.observe(document.body,{childList:true,characterData:true,subtree:true})
    heartbeat=setInterval(()=>{observe();flush()},12000)
    if(refresh)refreshTimer=setInterval(()=>{
     if(location.href!==here||!isRefresh(refresh)){stop('刷新按钮或页面已变化，已停止读取');return}
     refresh.click()
    },60000)
    mini()
   }
   msg(noRows?'未找到正文，检查登录和列表':'已接收 '+total+' 条')
   if(pending.size)batchTimer=setTimeout(flush,250)
  }catch(e){
   show();msg((e.message||'连接失败')+(active?' · 等待重试':''))
   if(!active)actions(['重试',flush],['取消',()=>stop()])
  }finally{sending=false}
 }
 function start(texts){
  if(!el('#auth').checked){msg('请确认授权和正文范围');return}
  if(JSON.stringify(rows())!==JSON.stringify(texts)){confirmList();msg('列表已更新，请再次核对');return}
  last=texts[0]
  for(const t of texts){seen.add(t);if(el('#include').checked)pending.set(t,{text:t})}
  actions(['取消',()=>stop()])
  flush()
 }
 window.addEventListener('pagehide',()=>stop(),{once:true})
 setup()
})()
