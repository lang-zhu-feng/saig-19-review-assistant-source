const colorMap={'好评':'#23a17b','中评':'#f6b449','差评':'#ed654f'}
function daysTo(end){
 const date=new Date(end+'T00:00:00Z')
 return Array.from({length:7},(_,i)=>new Date(+date-(6-i)*86400000).toISOString().slice(0,10))
}
function drawCharts(){
 const chart=$('#overview'), rows=scoped(), todo=rows.filter(r=>!r.sent)
 const slices=[],legend=[]
 let start=0
 for(const [label,color] of Object.entries(colorMap)){
  const n=todo.filter(r=>r.label===label).length
  const pct=todo.length?n/todo.length*100:0
  if(n)slices.push(color+' '+start+'% '+(start+pct)+'%')
  start+=pct
  legend.push('<button data-filter="'+label+'" aria-pressed="'+(state.label===label)+'"><i style="background:'+color+'"></i>'+label+' <b>'+n+' 条</b><small>'+Number(pct.toFixed(1))+'%</small></button>')
 }
 const pie='<div class="split"><div class="ring" style="background:'+(slices.length?'conic-gradient('+slices.join(',')+')':'#eeeae4')+'"><button data-filter="全部" aria-label="查看全部待回复"><strong>'+todo.length+'</strong><small>待回复</small></button></div><div class="pieList">'+legend.join('')+'</div></div>'
 const end=(state.scope===sample||state.scope===simulation)&&rows.length?rows.map(r=>r.day).sort().pop():state.today
 const groups=daysTo(end).map(day=>{
  const daily=rows.filter(r=>r.day===day)
  return {day,count:daily.length,bad:daily.filter(r=>r.label==='差评').length}
 })
 const limit=Math.ceil(Math.max(4,...groups.map(g=>g.count))/4)*4
 const axis=Array.from({length:5},(_,i)=>'<div class="gridLine" style="bottom:'+i*25+'%"><span>'+i*limit/4+'</span></div>').join('')
 const col=(n,css)=>'<span class="column '+css+'" style="height:'+100*n/limit+'%"><b>'+n+'</b></span>'
 const bars=groups.map(g=>'<div class="pair" title="'+g.day+' · 评价 '+g.count+' 条，其中差评 '+g.bad+' 条"><div>'+col(g.count,'reviewQty')+col(g.bad,'badQty')+'</div><small>'+g.day.slice(5).replace('-','/')+'</small></div>').join('')
 chart.innerHTML='<section class="panel queueChart"><div class="line"><h2>待回复分布</h2><button class="bare" data-filter="全部">全部 '+todo.length+' 条</button></div>'+pie+'</section>'+
  '<section class="panel weekChart"><div class="line"><h2>近 7 天评价趋势</h2><div class="scale"><span><i></i>全部评价</span><span><i></i>其中差评</span></div></div>'+
  (groups.some(g=>g.count)?'<div class="plot">'+axis+bars+'</div>':'<div class="blankWeek">近 7 天还没有评价</div>')+'</section>'
 const ring=chart.querySelector('.ring')
 if(!todo.length)return
 ring.style.cursor='pointer'
 ring.onclick=e=>{
  if(e.target!==ring)return
  const box=ring.getBoundingClientRect()
  const angle=(Math.atan2(e.clientX-box.left-box.width/2,box.top+box.height/2-e.clientY)+2*Math.PI)%(2*Math.PI)
  let sum=0
  for(const label of Object.keys(colorMap)){
   sum+=todo.filter(r=>r.label===label).length
   if(angle/(2*Math.PI)<sum/todo.length){chart.querySelector('[data-filter="'+label+'"]').click();break}
  }
 }
}
