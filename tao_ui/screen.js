// Locate a tall, light screenshot inside a dark photo viewer. Only sample a thumbnail.
function photoRect(image){
 const w=image.videoWidth||image.width,h=image.videoHeight||image.height
 if(w<h||w<240)return null
 const canvas=document.createElement('canvas')
 const a=canvas.width=240,b=canvas.height=Math.round(240*h/w)
 if(b<36)return null
 const ctx=canvas.getContext('2d')
 ctx.drawImage(image,0,0,a,b)
 const pixels=ctx.getImageData(0,0,a,b).data
 const cols=new Array(a).fill(0),rows=new Array(b).fill(0)
 for(let y=0;y<b;y++)for(let x=0;x<a;x++){
  const i=4*(y*a+x)
  if(pixels[i]+pixels[i+1]+pixels[i+2]>570){cols[x]++;rows[y]++}
 }
 const left=cols.findIndex(n=>n>b*.42),right=cols.findLastIndex(n=>n>b*.42)+1
 const width=right-left
 if(left<a*.08||right>a*.92||width<16||width>b*.9)return null
 const top=rows.findIndex(n=>n>width*.45),bottom=rows.findLastIndex(n=>n>width*.45)+1
 if(top<0||bottom-top<width*1.12)return null
 const x=Math.floor((left-1)*w/a),y=Math.max(0,Math.floor((top-1)*h/b))
 return {x,y,w:Math.ceil((right+1)*w/a)-x,h:Math.min(h,Math.ceil((bottom+1)*h/b))-y}
}
function filteredFrame(result,automatic){
 const selected=result.aiFiltered?result.lines.map((_,i)=>i):result.cardLines
 const indices=[]
 const lines=screenshotLines(result.lines,automatic,selected,indices)
 return {lines,metadata:indices.map(i=>result.metadata?.[i]||{}),partial:!!result.partial}
}
function screenshotLines(lines,automatic=false,cardLines=[],indices){
 // Normalize only for matching. Never complete a sentence or change OCR evidence.
 const key=s=>s.normalize('NFKC').replace(/\s/g,'').replace(/亻介/g,'价').replace(/讠平/g,'评')
 const profile=/(?:[LlI1][vV][\d.]*|等级\d+)(?:〔已隐藏〕|20\d\d.*)?$|^.{1,20}20\d\d[.\/-]\d{1,2}[.\/-]\d{1,2}$/
 const phoneMenu=/^(?:(?:[全金釒]部(?:评价)?|好评|中评|差评|有图|待回复|已回复|未回复|排序|最新|筛选)(?:\(\d+\+?\)|\d+\+?)?){2,}$/
 const merchant=/^(?:(?:商[家户冢]|店[家主铺]|本店|卖家)(?:已|的)?(?:回[复覆评]|解释)|回复顾客|陶仙居鱼籽炸酱面$)/
 const header=/^(?:全店立减|该店大众|点[菜餐].{0,6}评|打卡后|外卖评|大众点评评|全部\d|有图.?视频\d|中评\d|差评\d|好评\d|回头客\d|当地人评|评分[\d.:]|月售\d|满\d+减|进店领券)/
 const firstProfile=lines.findIndex(s=>profile.test(key(s)))
 const start=firstProfile>0&&lines.slice(0,firstProfile).some(s=>header.test(key(s)))?firstProfile:0
 const out=[],bodies=new Set(cardLines)
 for(let i=start;i<lines.length;i++){
  const line=lines[i]
  const t=key(line)
  if(merchant.test(t)||phoneMenu.test(t))continue
  if(!t||profile.test(t)||header.test(t)||/^(?:编辑打开方式|打开方式|暂无评价|没有更多|正在加载|加载中|点击展开|查看全部|商品详情|推荐菜[:，,]|[推睢]荐[:,]|匿名用户|商家回复|店家回复|订单号|用户昵称|回复时间)/.test(t))continue
  if(/^(?:[★☆⭐*]+|有用\d*|点赞\d*|全文|展开|外卖评价|已购|最新|综合排序|评价\d*|.*\.(?:jpg|jpeg|png|webp))$/i.test(t)&&lines.length>1)continue
  if(!bodies.has(i)&&/^(?:一般般?|满意|非常满意|很不满意)$/.test(t)&&lines.length>1)continue
  if(automatic){
   // Unattended reads must have review content. Uncertain text stays local.
   if(/〔已隐藏〕|https?:|www\.|@|[a-z0-9_-]{10,}|密码|验证码|账号|密钥|个人资料|地址|订单编号|手机号|顾客姓名|收件人|登录|通知中心|屏幕镜像|收到一条消息|^[^，。！？]{1,18}[:：]/i.test(t))continue
   // A body directly below a product rating needs no sentiment keyword.
   // The same privacy and interface checks above apply to every line.
   if(!bodies.has(i)&&!/好吃|难吃|好喝|难喝|不错|喜欢|满意|好评|差评|失望|推荐|再来|回购|再点|再买|避雷|不行|太差|恶心|糟糕|味道|口味|口感|分量|份量|包装|配送|骑手|外卖|漏[了送餐汤]|少[送给放了餐]|没[送给放带]|送[错到达]|[慢快]了|超时|等了|迟到|餐具|筷子|头发|异物|虫|拉肚子|不舒服|不新鲜|变质|馊|难闻|[咸淡辣腻酸甜臭烫脆硬软凉冷香鲜筋劲]|份面|面[条汤里太很有糊坨没煮不还]|汤[汁洒撒漏]|炸酱|肉[太很少不]|嚼不动|咬不动|不建议|不会再|再也不|还行|一般般|有点贵|卤蛋|酱包|没熟|吃完|吃了|好评给|差劲|服务[太很态好差]|态度|性价比|太贵/.test(t))continue
  }
  const text=line.trim().replace(/全文[∨>]*$/,'').trim()
  if(!text)continue
  out.push(text)
  indices?.push(i)
 }
 return out
}
function clipboardShots(e){
 return [...(e.clipboardData?.files||[])].filter(file=>/^image\/(png|jpeg|webp)$/.test(file.type))
}
async function frameKey(blob){
 const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
 return Array.from(new Uint8Array(hash)).join('.')
}
