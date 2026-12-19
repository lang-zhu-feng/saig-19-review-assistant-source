const brands=[
 ['美团外卖',['meituan.com','sankuai.com']],
 ['饿了么',['ele.me','taobao.com']],
 ['京东外卖',['jd.com','jddj.com']]
]
const target='http://127.0.0.1:8719/'
function platform(url){
 const u=new URL(url)
 return u.protocol==='https:'&&brands.find(([,hosts])=>hosts.some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))?.[0]
}
async function badge(id,text){
 await chrome.action.setBadgeBackgroundColor({tabId:id,color:text==='ON'?'#157250':'#bc4015'})
 await chrome.action.setBadgeText({tabId:id,text})
}
chrome.action.onClicked.addListener(async tab=>{
 try{
  if(!platform(tab.url)){
   await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>alert('请在美团、淘宝闪购或京东的 HTTPS 商家评价列表中打开插件。')})
   return
  }
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['read.js']})
 }catch{badge(tab.id,'!').catch(()=>{})}
})
// The merchant page never receives a workstation token or a response containing store records.
async function deliver(data,sender){
 const id=sender.tab?.id,source=platform(sender.url),doc=sender.documentId
 if(!id||!source||sender.frameId!==0||!doc||sender.id!==chrome.runtime.id)throw Error('请在商家评价页重新连接')
 if(data.type==='platform')return {source}
 const key='feed:'+source
 const holding=(await chrome.storage.session.get(key))[key]
 if(data.type==='start'){
  if(holding&&holding.id!==id&&Date.now()-holding.at<45000)throw Error('这个平台已有窗口在读取，请先停止原窗口')
  await chrome.storage.session.set({[key]:{id,doc,at:Date.now()}})
 }else if(holding?.id!==id||holding.doc!==doc)return {stop:true}
 if(data.type==='stop'){
  await chrome.storage.session.remove(key)
  await badge(id,'')
 }else{
  await chrome.storage.session.set({[key]:{id,doc,at:Date.now()}})
 }
 const items=data.items||[]
 if(!Array.isArray(items)||items.length>50||items.some(i=>typeof i.text!=='string'||!i.text||i.text.length>1000))throw Error('正文范围异常，请重新框定')
 const tabs=(await chrome.tabs.query({url:'http://127.0.0.1/*'})).filter(t=>t.url===target||t.url===target+'#review')
 if(!tabs.length)throw Error('请在同一浏览器打开 127.0.0.1:8719 工作台首页')
 const result=await chrome.scripting.executeScript({
  target:{tabId:tabs[0].id},
  args:[{source,items,type:data.type,status:data.status,total:data.total,tabId:id},target],
  func:async(d,url)=>{
   if(location.origin+location.pathname!==url||location.search||!document.querySelector('#pageFeeds'))return {error:'请刷新本机工作台首页'}
   if(document.querySelector('.feedRow[data-platform="'+d.source+'"]')&&d.type!=='stop')return {error:'此平台正在使用窗口或文件夹，请先停止该来源'}
   const ids=[]
   if(d.items.length){
    const res=await fetch('/api/reviews',{method:'POST',headers:{'Content-Type':'application/json','X-Tao':'owner'},
     signal:AbortSignal.timeout(9000),body:JSON.stringify({platform:d.source,shop:'陶仙居鱼籽炸酱面',items:d.items.map(i=>({text:i.text}))})})
    if(!res.ok)return {error:'评价未保存，请确认正文选区或本机服务'}
    ids.push(...(await res.json()).ids)
   }
   window.dispatchEvent(new CustomEvent('tao-page-feed',{detail:JSON.stringify({...d,items:undefined,ids})}))
   return {count:ids.length}
  }
 })
 const reply=result[0]?.result
 if(!reply||reply.error)throw Error(reply?.error||'工作台未应答')
 if(data.type!=='stop')await badge(id,'ON')
 return reply
}
const queue=new Map()
chrome.runtime.onMessage.addListener((data,sender,reply)=>{
 const k=sender.tab?.url&&platform(sender.tab.url)
 const next=(queue.get(k)||Promise.resolve()).then(()=>deliver(data,sender))
 queue.set(k,next.catch(()=>{}))
 next.then(reply,err=>reply({error:err.message}))
 return true
})
chrome.tabs.onRemoved.addListener(async id=>{
 for(const [key,v] of Object.entries(await chrome.storage.session.get(null))){
  if(key.startsWith('feed:')&&v.id===id)await chrome.storage.session.remove(key)
 }
})
