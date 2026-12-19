// Windows integration test. The phone window is a generated video; OCR and storage are real.
const {chromium}=require('playwright')
const {spawn}=require('node:child_process')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tao19-test-'))
const output=process.env.TAO_TEST_SHOTS
let browser,server
async function test(){
 const env={...process.env,TAO_DB:path.join(tmp,'test.sqlite'),PYTHONPATH:path.join(__dirname,'_excel_lib'),PYTHONDONTWRITEBYTECODE:'1'}
 const src=`import socket,app,uvicorn,json
flag=app.DB.with_suffix('.fake')
app.scoring.settings=lambda:{"key":"dummy","model":"deepseek-flash"} if flag.exists() else {}
def fake_request(key,body):
    assert key=="dummy"
    data=json.loads(body["messages"][1]["content"])
    if "candidates" in data:
        with flag.open("a",encoding="utf-8") as stream:
            print(json.dumps(data,ensure_ascii=False),file=stream)
        value={"keep":[c["id"] for c in data["candidates"] if "优惠" not in c["text"]]}
    else:
        value={"score":80,"evidence":data["text"][:6],"reason":"表达对本次体验的肯定","issues":[],"drafts":[]}
    return {"choices":[{"finish_reason":"stop","message":{"content":json.dumps(value)}}]}
app.scoring.request_json=fake_request
s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1],flush=True)
uvicorn.Server(uvicorn.Config(app.app,log_level='error')).run(sockets=[s])`
 server=spawn('python',['-c',src],{cwd:__dirname,env,windowsHide:true,stdio:['ignore','pipe','inherit']})
 const port=await new Promise((resolve,reject)=>{
  server.stdout.once('data',b=>resolve(Number(b.toString().trim())))
  server.once('exit',()=>reject(Error('test server exited')))
 })
 const base='http://127.0.0.1:'+port
 browser=await chromium.launch({channel:'chrome',headless:true})
 const page=await browser.newPage({viewport:{width:1440,height:930},locale:'zh-CN'})
 const errors=[],requests=[]
 const ocrCount=()=>requests.filter(path=>path==='/api/read/image').length
 const stop=page.locator('.mirroring button[aria-label^="停止读取"]')
 const checkNow=page.locator('.mirroring').getByRole('button',{name:'立即检查'})
 // Advance only the browser timers. The generated video and local OCR stay real.
 await page.clock.install()
 const minute=60_000
 async function updateScreen(draw){
  await page.evaluate(draw)
  // Allow the new canvas frame to reach the 10 fps video before advancing time.
  await page.waitForTimeout(350)
 }
 const idle=()=>page.waitForFunction(()=>document.querySelector('#checkNow')?.disabled===false)
 async function expectStopped(){
  await page.waitForSelector('.mirroring',{state:'detached'})
  assert.equal(await page.evaluate(()=>videoTrack.readyState),'ended')
  const count=ocrCount()
  await page.clock.fastForward(10*minute)
  assert.equal(ocrCount(),count)
 }
 page.on('pageerror',e=>{errors.push(e);console.error(e)})
 page.on('request',r=>{if(r.method()==='POST')requests.push(new URL(r.url()).pathname)})
 page.setDefaultTimeout(14000)
 await page.addInitScript(()=>{
  window.surface='window'
  navigator.mediaDevices.getDisplayMedia=async()=>{
   const c=document.createElement('canvas')
   c.width=560;c.height=1180
   const ctx=c.getContext('2d')
   window.paintScreen=(text)=>{
    ctx.fillStyle='#f5f5f5';ctx.fillRect(0,0,c.width,c.height)
    ctx.fillStyle='white';ctx.fillRect(0,0,560,155)
    ctx.fillStyle='#333';ctx.font='bold 30px Microsoft YaHei';ctx.fillText('外卖评价',220,77)
    ctx.font='22px Microsoft YaHei';ctx.fillText('全部　　 好评　　 中评　　 差评',55,132)
    for(const [i,line] of [text,'面条很好吃，下次还会再来'].entries()){
     const y=182+i*368
     ctx.fillStyle='white';ctx.beginPath();ctx.roundRect(18,y,524,350,18);ctx.fill()
     ctx.fillStyle='#777';ctx.font='22px Microsoft YaHei';ctx.fillText('匿名顾客',44,y+52)
     ctx.font='27px Microsoft YaHei';ctx.fillStyle='#202020';ctx.fillText(line,44,y+121)
     ctx.fillStyle='#f9f9f9';ctx.fillRect(38,y+173,480,117)
     ctx.fillStyle='#777';ctx.font='22px Microsoft YaHei'
     ctx.fillText('商家回复',52,y+217);ctx.fillText('我们会仔细核对每份面。',52,y+259)
    }
    ctx.fillStyle='#888';ctx.font='21px Microsoft YaHei';ctx.fillText('没有更多了',222,1000)
   }
   window.paintCards=(next=false)=>{
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height)
    const print=(s,x,y,size=22,color='#222')=>{ctx.fillStyle=color;ctx.font=size+'px Microsoft YaHei';ctx.fillText(s,x,y)}
    print('全部 26    回头客 12    当地人评价 23',24,205)
    for(const [i,lines] of [
     [next?'今天回去又经过了这家老店':'小时候放学总是经过这家老店','这么多年还在开，真好啊'],
     ['该用户没有填写内容'],
     ['每天进店都可以领取优惠']
    ].entries()){
     const y=255+i*255
     print('模拟食客  黄金会员',100,y,20)
     print(next&&!i?'商品4星  包装3星':'商品5星  包装5星',100,y+35,18,'#888')
     print(next&&!i?'2026.09.11':'2026.10.12',424,y+35,18,'#888')
     lines.forEach((s,j)=>print(s,24,y+85+j*42,24))
     print('有用',465,y+170,18,'#777')
     print('商家回复：感谢您的好评',24,y+205,19,'#777')
    }
    if(next)print('没有更多了',220,1148)
    else{
     print('商品3星  包装5星',100,1090,18,'#888')
     print('这次点的面条很好吃，但是汤里少了一份肉',24,1148,26)
    }
   }
   window.paintClock=()=>{
    ctx.fillStyle='#222';ctx.font='bold 22px Arial';ctx.fillText('11:37',32,26)
   }
   window.paintChat=()=>{
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height)
    ctx.fillStyle='#222';ctx.font='26px Microsoft YaHei'
    ctx.fillText('聊天记录',210,70)
    ctx.fillText('味道不错，下次一起吃饭吧',24,182)
   }
   if(document.querySelector('#mirrorAI'))window.paintCards()
   else window.paintScreen('少送了一份面，电话也没接')
   const stream=c.captureStream(10)
   window.videoTrack=stream.getVideoTracks()[0]
   const settings=videoTrack.getSettings.bind(videoTrack)
   videoTrack.getSettings=()=>({...settings(),displaySurface:window.surface})
   return stream
  }
 })
 const shot=async name=>{if(output)await page.screenshot({path:path.join(output,name+'.png')})}
 await page.goto(base+'/?mirror=1')
 await page.waitForSelector('#startAir')
 assert.equal(await page.inputValue('#mirrorInterval'),'3')
 assert.deepEqual(await page.locator('#mirrorInterval option').evaluateAll(o=>o.map(v=>v.value)),['1','3','5','10','0'])
 const wide=await page.evaluate(()=>{
  const c=document.createElement('canvas')
  c.width=1200;c.height=600
  const ctx=c.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(450,0,300,600)
  return mirrorArea(c)
 })
 assert.ok(wide.x>=440&&wide.x<=450&&wide.x+wide.w>=750&&wide.x+wide.w<=760)
 assert.equal(wide.y,0)
 assert.equal(wide.h,600)
 await page.selectOption('#platform','美团外卖')
 await shot('connect')
 if(process.env.TAO_TEST_RECEIVER==='1'){
  await page.click('#startAir')
  await page.waitForSelector('#airStatus .pin',{timeout:30000})
  assert.match(await page.textContent('.pin'),/^\d{4}$/)
  assert.equal((await page.request.post(base+'/api/mirror/status',{data:{owner:'x'.repeat(32)}})).status(),403)
  assert.equal((await page.request.post(base+'/api/mirror/status',{headers:{'X-Tao':'owner'},data:{owner:'x'.repeat(32)}})).status(),409)
 }
 await page.evaluate(()=>window.surface='monitor')
 await page.click('#capture')
 await page.waitForFunction(()=>document.querySelector('#error').textContent.includes('窗口'))
 assert.equal(await page.evaluate(()=>videoTrack.readyState),'ended')
 await page.evaluate(()=>window.surface='window')
 await page.click('#capture')
 await page.waitForSelector('#crop')
 assert.equal(requests.includes('/api/read/image'),false)
 assert.equal(await page.isDisabled('#submit'),true)
 const rect=await page.locator('#crop').boundingBox()
 await page.mouse.move(rect.x+rect.width*.04,rect.y+rect.height*.14)
 await page.mouse.down()
 await page.mouse.move(rect.x+rect.width*.96,rect.y+rect.height*.82,{steps:4})
 await page.mouse.up()
 // The phone moves, but reading a hand-selected preview uses the shown snapshot.
 await updateScreen(()=>paintScreen('这家炒饭很好吃'))
 await page.click('#recognize')
 await page.waitForFunction(()=>!document.querySelector('#submit').disabled)
 const lines=await page.inputValue('#input')
 console.log('OCR',lines)
 await shot('crop')
 assert.match(lines,/少送/);assert.match(lines,/好吃/);assert.doesNotMatch(lines,/商家|核对|匿名/)
 assert.equal(lines.split('\n').length,2)
 assert.equal(lines,'少送了一份面，电话也没接\n面条很好吃，下次还会再来')
 await page.fill('#input',lines+'。')
 await page.mouse.click(rect.x+30,rect.y+45)
 await page.mouse.down()
 await page.mouse.move(rect.x+33,rect.y+48)
 await page.mouse.up()
 assert.equal(await page.inputValue('#input'),lines+'。')
 assert.equal(await page.isDisabled('#submit'),false)
 await page.click('#refreshPreview')
 assert.equal(await page.isDisabled('#submit'),true)
 await page.click('#recognize')
 await page.waitForFunction(()=>!document.querySelector('#submit').disabled)
 assert.match(await page.inputValue('#input'),/炒饭很好吃/)
 await page.click('#skipInitial')
 await page.click('#submit')
 await page.waitForSelector('.mirroring')
 const selectedArea=()=>page.evaluate(()=>readers.get('美团外卖').area)
 const manual=await selectedArea()
 assert.ok(manual.h>790&&manual.h<815&&manual.y>155&&manual.y<175)
 assert.match(await page.textContent('.mirroring span'),/选区.*每 3 分钟/)
 assert.match(await page.textContent('.mirroring small'),/上次检查.*下次/)
 assert.equal(requests.includes('/api/reviews'),false)
 const previewCount=ocrCount()
 await updateScreen(()=>paintScreen('面条有点咸，味道还不错'))
 await page.clock.fastForward(3*minute-5000)
 assert.equal(ocrCount(),previewCount)
 assert.equal(await checkNow.isEnabled(),true)
 await page.clock.fastForward(5000)
 await page.waitForSelector('.row')
 await idle()
 const rows=async()=>page.evaluate(()=>state.rows.filter(r=>r.platform==='美团外卖').map(r=>[r.text,r.label,!!r.reply,!!r.sent]))
 const found=await rows()
 console.log('rows',found)
 assert.equal(found.length,1);assert.match(found[0][0],/有点咸/)
 assert.ok(found[0][2]&&!found[0][3])
 assert.equal(ocrCount(),previewCount+1)
 await updateScreen(()=>paintScreen('漏送了餐具，电话也没接'))
 await checkNow.click()
 assert.equal(await checkNow.isDisabled(),true)
 await page.waitForFunction(()=>document.querySelectorAll('.row').length===2)
 await idle()
 assert.ok((await rows()).some(r=>r[1]==='差评'))
 await shot('reading')
 await updateScreen(()=>paintScreen('面条有点咸，味道还不错'))
 await page.clock.fastForward(3*minute)
 await idle()
 assert.equal(ocrCount(),previewCount+3)
 assert.equal((await rows()).length,2)
 assert.equal(requests.filter(p=>p==='/api/reviews').length,2)
 assert.ok(!requests.some(p=>p.includes('vision')||p.endsWith('score')||p.endsWith('send')))
 await page.click('#seeArrival')
 await page.waitForTimeout(450)
 await shot('complaint')
 await stop.click()
 await expectStopped()
 await page.setViewportSize({width:755,height:815})
 await page.click('#mirror')
 await page.waitForSelector('#startAir')
 await shot('narrow')
 await page.selectOption('#platform','饿了么')
 await page.selectOption('#mirrorInterval','0')
 await page.click('#capture')
 await page.waitForSelector('#crop')
 const smallRect=await page.locator('#crop').boundingBox()
 await page.mouse.move(smallRect.x+20,smallRect.y+15)
 await page.mouse.down()
 await page.mouse.move(smallRect.x+smallRect.width-20,smallRect.y+smallRect.height-15,{steps:4})
 await page.mouse.up()
 assert.match(await page.textContent('#recognize'),/选区/)
 await page.click('#mirrorFull')
 assert.match(await page.textContent('#recognize'),/整屏/)
 await page.click('#recognize')
 await page.waitForFunction(()=>!document.querySelector('#submit').disabled)
 await page.fill('#input','面条很好吃，下次还会再来')
 await page.click('#submit')
 await page.waitForFunction(()=>state.rows.some(r=>r.platform==='饿了么'))
 await idle()
 assert.match(await page.textContent('.mirroring span'),/整屏.*画面变化时/)
 assert.equal(await page.evaluate(()=>state.rows.filter(r=>r.platform==='饿了么').length),1)
 await updateScreen(()=>paintScreen('这家炒饭很好吃'))
 await page.waitForFunction(()=>state.rows.some(r=>r.platform==='饿了么'&&r.text.includes('炒饭')))
 await page.evaluate(()=>videoTrack.dispatchEvent(new Event('ended')))
 await expectStopped()
 await page.waitForTimeout(300)
 await page.goto(base+'/')
 await page.waitForSelector('.row')
 assert.equal((await rows()).length,2)
 // A mock key only in the test server enables screening without a checkbox.
 const flag=path.join(tmp,'test.fake')
 fs.writeFileSync(flag,'')
 await page.goto(base+'/?mirror=1')
 await page.waitForSelector('#mirrorAI')
 assert.equal(await page.locator('#watchAI').count(),0)
 assert.deepEqual(await page.evaluate(()=>{
  const frame=filteredFrame({lines:['匿名用户','面条很好吃','汤太贵了😂'],metadata:[{stars:3},{stars:5},{stars:2}]},true)
  return editedMetadata(frame,['汤 太贵了','新加的行','面条很好吃'])
 }),[{stars:2},{},{stars:5}])
 await page.selectOption('#platform','美团外卖')
 await page.selectOption('#mirrorInterval','1')
 await page.click('#capture')
 await page.waitForSelector('#crop')
 await page.click('#recognize')
 await page.waitForFunction(()=>!document.querySelector('#submit').disabled)
 const selected=await page.inputValue('#input')
 console.log('AI preview',selected)
 await shot('ai-filter')
 assert.equal(selected,'小时候放学总是经过这家老店这么多年还在开，真好啊')
 assert.match(await page.textContent('#status'),/AI 筛选/)
 assert.match(await page.textContent('#status'),/向上滑/)
 await page.click('#submit')
 await page.waitForFunction(()=>state.rows.some(r=>r.text.includes('小时候')&&r.ai))
 const auto=await selectedArea()
 assert.deepEqual(auto,{x:0,y:0,w:560,h:1180})
 assert.match(await page.textContent('.mirroring span'),/整屏.*每 1 分钟/)
 const ratings=word=>page.evaluate(word=>{
  const row=state.rows.find(r=>r.text.includes(word))
  return [row.stars,row.packaging_stars,row.day]
 },word)
 assert.deepEqual(await ratings('小时候'),[5,5,'2026-10-12'])
 assert.match(await page.textContent('.mirroring small'),/向上滑/)
 const firstPageCount=ocrCount()
 await updateScreen(()=>paintClock())
 await page.clock.fastForward(minute)
 await idle()
 assert.equal(ocrCount(),firstPageCount)
 // Full-screen monitoring must not send a chat message that sounds like a review.
 await updateScreen(()=>paintChat())
 await checkNow.click()
 await idle()
 assert.match(await page.textContent('.mirroring small'),/已跳过本屏/)
 assert.equal((await rows()).length,3)
 assert.equal(ocrCount(),firstPageCount+1)
 // A busy batch on another source must not postpone these drafts by a full minute.
 await page.evaluate(()=>document.querySelector('#scoreProgress').hidden=false)
 await updateScreen(()=>paintCards(true))
 await page.clock.fastForward(minute)
 await page.waitForFunction(()=>state.rows.some(r=>r.text.includes('今天回去')))
 await idle()
 assert.equal(requests.filter(s=>s.endsWith('/score')).length,1)
 await page.evaluate(()=>document.querySelector('#scoreProgress').hidden=true)
 await page.waitForFunction(()=>state.rows.some(r=>r.text.includes('今天回去')&&r.ai))
 assert.equal(ocrCount(),firstPageCount+2)
 assert.deepEqual(await ratings('今天回去'),[4,3,'2026-09-11'])
 assert.doesNotMatch(await page.textContent('.mirroring small'),/向上滑/)
 await updateScreen(()=>paintCards())
 await checkNow.click()
 await idle()
 assert.match(await page.textContent('.mirroring small'),/向上滑/)
 // Stop during the short stability wait. No delayed OCR should survive.
 await updateScreen(()=>paintCards(true))
 await checkNow.click()
 assert.equal(await checkNow.isDisabled(),true)
 await stop.click()
 await expectStopped()
 const batches=fs.readFileSync(flag,'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s).candidates.map(c=>c.text))
 assert.deepEqual(batches,[[selected,'每天进店都可以领取优惠'],['今天回去又经过了这家老店这么多年还在开，真好啊']])
 assert.equal(requests.filter(s=>s.endsWith('/score')).length,2)
 assert.equal((await rows()).length,4)
 assert.ok(!requests.some(s=>s.endsWith('/send')||s.includes('/vision')))
 assert.deepEqual(errors,[])
 console.log('OK',requests)
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 if(browser)await browser.close()
 if(server&&server.exitCode===null){
  const ended=new Promise(resolve=>server.once('exit',resolve))
  server.kill()
  await ended
 }
 for(const name of fs.readdirSync(tmp))if(name==='test.fake'||/^test\.sqlite([.-][a-z]+)?$/.test(name))fs.unlinkSync(path.join(tmp,name))
 fs.rmdirSync(tmp)
})
