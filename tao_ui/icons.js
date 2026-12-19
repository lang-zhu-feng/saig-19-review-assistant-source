const paths = {
mirror:'M5 17H3V4h18v13h-2M6 21l6-8 6 8z',
qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4M14 20h2m4 0h1m0-6h-1',
report:'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
photo:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M16 8a1.5 1.5 0 1 0 .01 0',
bulb:'M9 21h6M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9Z',
inbox:'M4 4h16l2 11v5H2v-5L4 4ZM2 14h6l2 3h4l2-3h6',
history:'M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v6l3 2',
chart:'M4 3v18h17M8 16v-5m5 5V5m5 11V8',
shop:'M3 10l2-7h14l2 7M3 10q2 5 6 0 3 5 6 0 4 5 6 0M5 13v8h14v-8M10 21v-5h4v5',
upload:'M12 16V3M7 8l5-5 5 5M4 14v6h16v-6',plus:'M12 4v16M4 12h16',
sort:'M7 3v18l-4-4M17 21V3l4 4',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6',
good:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M8 14q4 6 8 0M8.5 9v1m7-1v1',
mid:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M9 15h6M8.5 9v1m7-1v1',
bad:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M8 17q4-6 8 0M8.5 9v1m7-1v1',
spark:'M10 4Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v6m-3-3h6',
refresh:'M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
shield:'M12 2L4 5v7q0 6 8 10 8-4 8-10V5l-8-3Zm-4 10 3 3 5-6',
send:'M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3',close:'M6 6l12 12M6 18 18 6',
back:'M19 12H4m6-6-6 6 6 6',down:'M6 9l6 6 6-6',tick:'m4 12 5 5L20 6',
bell:'M4 17h16q-2-2-2-8c0-8-12-8-12 0q0 6-2 8Zm6 3q2 3 4 0',
edit:'m16 4 4 4M4 20l1-5L17 3l4 4L9 19Z',
star:'M12 2l3 6.5 7 .9-5 5 .9 7-5.9-3.3-6 3.3 1-7-5-5 7-.9z'
};
function icon(name) {
 return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="'+(name==='star'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>'
}
document.querySelectorAll('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
function avatar(id){
 const k=(id-1)%6
 const bg=['#fce3b7','#dce9fa','#f9dce0','#d5eedf','#e5ddf7','#fae5d8'][k]
 const fur=['#ed9947','#af7653','#fffaf4','#fffef1','#f9f6ef','#edb160'][k]
 const ear=['M11 26 10 9 23 16H33L46 9 45 28','M11 27a9 9 0 1 1 11-12h12a9 9 0 1 1 11 12','M16 23Q8 2 17 2q6 0 9 15h5Q36 0 41 3q6 2-1 21','M12 29Q9 17 20 14L25 17Q39 8 44 24','M10 26 9 8 24 16H32L46 8 46 25','M12 24Q7 6 19 14L27 16Q53 4 43 26'][k]
 return '<svg class="avatar" viewBox="0 0 56 56"><circle cx="28" cy="28" r="28" fill="'+bg+'"/><g fill="'+fur+'"><path d="'+ear+'"/><ellipse cx="28" cy="32" rx="20" ry="17"/></g>'+(k===0||k===4?'<path d="M23 15l2 6m5-6-1 6m6-5-2 5" stroke="#a45c29" opacity=".55" stroke-width="3" stroke-linecap="round"/>':'')+'<ellipse cx="28" cy="37" rx="10" ry="8" fill="#fffcf1"/><g fill="#46352e"><circle cx="19" cy="30" r="2.1"/><circle cx="37" cy="30" r="2.1"/><path d="M25 34q3-3 6 0l-3 3Z"/></g><path d="M23 37q2 4 5 0 3 4 5 0" fill="none" stroke="#46352e" stroke-width="1.6" stroke-linecap="round"/><path d="M14 35h3m22 0h3" stroke="#ef907f" stroke-width="3" stroke-linecap="round"/></svg>'
}
