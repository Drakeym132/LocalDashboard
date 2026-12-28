'use strict'
const $ = id => document.getElementById(id)
const icons = {
  settings:'M10 2h4l.7 2.5 2.3 1.3 2.5-.6 2 3.6-1.8 1.9v2.6l1.8 1.9-2 3.6-2.5-.6-2.3 1.3L14 22h-4l-.7-2.5L7 18.2l-2.5.6-2-3.6 1.8-1.9v-2.6L2.5 8.8l2-3.6 2.5.6 2.3-1.3ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  uptime:'M4 10a8.5 8.5 0 1 1 1 7M1 7l3 3 3-3M12 7v5l3 2',
  server:'M4 3h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1V4q0-1 1-1M4 14h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1v-5q0-1 1-1M7 6.5h.2M7 17.5h.2',
  cpu:'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  gpu:'M2 4v15m0-13h18q2 0 2 2v7q0 2-2 2H2m6 0v2h8v-2M12 11.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0m3-1.5h4m-4 3h4',
  memory:'M2 6h20v10h-20zM6 10v2m4-2v2m4-2v2m4-2v2M5 16v3m4-3v3m6-3v3m4-3v3',
  disk:'M2 14l3-9h14l3 9v5H2zM2 14h20M6 16.5h.2m3 0h.2',
  network:'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 19h.1',
  activity:'M2 12h5l3-9 4 18 3-9h5',
  pulse:'M12 21 3.5 12a5.7 5.7 0 0 1 8.5-7 5.7 5.7 0 0 1 8.5 7ZM5 13h4l2-4 2 6 2-3h5',
  layers:'M2 7 12 2l10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  sliders:'M4 7h9m4 0h3M4 17h3m4 0h9M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5m0-4v.25',
  terminal:'M4 5l7 7-7 7m9-1h8',
  history:'M3 12a9 9 0 1 1 2 6M3 6v6h6M12 7v5l3 2',
  shield:'M12 2c3 2 6 3 8 3v7q0 6-8 10-8-4-8-10V5c2 0 5-1 8-3Zm-3 10 2 2 4-4',
  plus:'M12 4v16M4 12h16', up:'M12 20V4m-7 7 7-7 7 7', down:'M12 4v16m-7-7 7 7 7-7',
  chevron:'M6 9l6 6 6-6',
  close:'M5 5l14 14M5 19 19 5', stop:'M6 6h12v12H6z'
}
function icon(el, name) {
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>'
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon))
function node(tag, text, cls) {
  const el = document.createElement(tag)
  el.textContent = text
  if(cls) el.className = cls
  return el
}
async function api(path, data) {
  const options = {signal:AbortSignal.timeout(10000), cache:'no-store'}
  if(data) Object.assign(options, {method:'POST', headers:{'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify(data)})
  const result=await fetch('/api/'+path, options)
  const json=await result.json()
  if(!result.ok) throw new Error(json.error || 'Request failed. Check your SSH connection.')
  return json
}

let stats, offset=0, online=false, sliding=false, frame=0
// The scene follows the server's clock unless a preset or the slider holds it at an hour.
// By default, light and dark follow the scene.
const HOURS={dawn:6.6,day:12,dusk:18.2,night:23}
const systemDark=matchMedia('(prefers-color-scheme: dark)')
function look(){
  const now=new Date(Date.now()+offset)
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:stats?.zone,hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(now)
  const [h,m]=['hour','minute'].map(type=>+parts.find(p=>p.type===type).value)
  const held=HOURS[localStorage.scene]??parseFloat(localStorage.scene), live=isNaN(held), hour=live?h+m/60:held
  const place=localStorage.place||'lake', night=scene.isNight(hour,place), theme=localStorage.theme
  const dark=theme==='dark'||(theme==='system'?systemDark.matches:theme!=='light'&&night)
  const root=document.documentElement
  const changed=root.classList.contains('dark')!==dark
  root.classList.toggle('dark',dark)
  root.classList.toggle('night',night)
  scene.set(hour,place,sliding)
  root.style.setProperty('--scene-tint',scene.tint())
  const minutes=Math.round(hour*60), label=dayTime(minutes)
  $('hour').value=minutes
  $('hour').setAttribute('aria-valuetext',label)
  $('hour-label').textContent=label
  $('live').setAttribute('aria-pressed',live)
  if(changed&&stats)renderMetrics()
}
systemDark.onchange=look
function dayTime(minutes){
  const h=Math.floor(minutes/60)%24, m=String(minutes%60).padStart(2,'0')
  return localStorage.hours==='24'?String(h).padStart(2,'0')+':'+m:(h%12||12)+':'+m+(h<12?' AM':' PM')
}
$('hour').oninput=()=>{
  sliding=true
  localStorage.scene=$('hour').value/60
  $('hour-label').textContent=dayTime(+$('hour').value)
  // Repaint at most once a frame while dragging.
  frame||=requestAnimationFrame(()=>{frame=0;look()})
}
$('hour').onchange=()=>{sliding=false;look()}
$('hour').onpointerenter=$('hour').onfocus=()=>scene.preload(localStorage.place)
$('live').onclick=()=>{localStorage.scene='live';look()}

// The Glass tile adjusts how solid each layer is, and how much of the scene's color it takes on.
// The defaults come from glass.css, which Save as default rewrites when running preview.py.
const LAYERS={card:'Cards',tile:'Tiles',pill:'Buttons',menu:'Menu buttons'}
let glass=JSON.parse(localStorage.glass||'{}')
const knobs=[]
for(const [layer,title] of Object.entries(LAYERS)){
  document.querySelector('.knobs').append(node('span',title))
  for(const kind of ['frost','tint']){
    const input=node('input','',kind), key=layer+'-'+kind
    const usual=Math.round(getComputedStyle(document.documentElement).getPropertyValue('--'+key)*100)
    input.type='range'
    input.setAttribute('aria-label',title+' '+kind)
    input.oninput=()=>{
      glass[key]=+input.value
      localStorage.glass=JSON.stringify(glass)
      applyGlass()
    }
    knobs.push({input,key,usual})
    document.querySelector('.knobs').append(input)
  }
}
function applyGlass(){
  for(const {input,key,usual} of knobs){
    const value=glass[key]??usual
    input.value=value
    input.title=value+'%'
    document.documentElement.style.setProperty('--'+key,value/100)
  }
  $('glass-save').textContent='Save as default'
  $('glass-save').disabled=knobs.every(({input,usual})=>+input.value===usual)
}
$('glass-reset').onclick=()=>{glass={};localStorage.removeItem('glass');applyGlass()}
$('glass-save').onclick=async()=>{
  const values=Object.fromEntries(knobs.map(({input,key})=>[key,+input.value]))
  try{
    await api('glass',values)
    for(const knob of knobs)knob.usual=values[knob.key]
    glass={}
    localStorage.removeItem('glass')
    applyGlass()
    $('glass-save').textContent='Saved'
  }catch{$('glass-save').textContent='Could not save'}
}
const tuner=$('tuner')
function placeTuner(x,y){
  tuner.style.left=Math.max(8,Math.min(innerWidth-tuner.offsetWidth-8,x))+'px'
  tuner.style.top=Math.max(8,Math.min(innerHeight-tuner.offsetHeight-8,y))+'px'
  tuner.style.right=tuner.style.bottom='auto'
}
function showTuner(open){
  tuner.hidden=!open
  $('glass').setAttribute('aria-expanded',open)
  if(open&&localStorage.glassAt)placeTuner(...JSON.parse(localStorage.glassAt))
}
function toggleTuner(open){localStorage.glassOpen=open;showTuner(open)}
$('glass').onclick=()=>toggleTuner(tuner.hidden)
$('glass-close').onclick=()=>{toggleTuner(false);$('glass').focus()}
tuner.querySelector('header').onpointerdown=e=>{
  if(e.target.closest('button'))return
  const bar=e.currentTarget, box=tuner.getBoundingClientRect(), dx=e.clientX-box.left, dy=e.clientY-box.top
  bar.setPointerCapture(e.pointerId)
  bar.onpointermove=e=>placeTuner(e.clientX-dx,e.clientY-dy)
  bar.onlostpointercapture=()=>{
    bar.onpointermove=null
    const {left,top}=tuner.getBoundingClientRect()
    localStorage.glassAt=JSON.stringify([left,top])
  }
}
applyGlass()
// Open it from the start where it fits beside the cards.
showTuner(localStorage.glassOpen?localStorage.glassOpen==='true':innerWidth>=1910)

function clock() {
  if (!stats || !online) return
  const date=new Date(Date.now()+offset)
  const use12=localStorage.hours!=='24'
  const options={timeZone:stats.zone,hour:use12?'numeric':'2-digit',minute:'2-digit',hourCycle:use12?'h12':'h23'}
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-US',options).formatToParts(date).map(p=>[p.type,p.value]))
  $('time').textContent=values.hour+':'+values.minute
  $('meridiem').textContent=values.dayPeriod||''
  $('date').textContent=date.toLocaleDateString('en-US',{timeZone:stats.zone,weekday:'long',month:'long',day:'numeric',year:'numeric'})
  const mins=Math.floor((stats.uptime+date.getTime()/1000-stats.sample)/60)
  $('uptime').textContent=(mins>=1440?Math.floor(mins/1440)+'d ':'')+Math.floor(mins%1440/60)+'h '+mins%60+'m'
}
function chart(id,column){
  const el=$(id+'-chart')
  const w=el.clientWidth,h=el.clientHeight
  el.width=w*2; el.height=h*2
  const ctx=el.getContext('2d')
  ctx.scale(2,2)
  const color=getComputedStyle(el).color
  const series=stats.history.map(row=>row[column])
  if(series.length===1)series.push(series[0])
  const peak=Math.max(5,...series)
  ctx.lineWidth=1.8;ctx.strokeStyle=color;ctx.lineJoin='round'
  ctx.beginPath()
  series.forEach((value,index)=>{
    const x=index*w/Math.max(series.length-1,1),y=h-6-value*(h-10)/peak
    ctx.lineTo(x,y)
  })
  ctx.stroke()
  const fill=ctx.createLinearGradient(0,0,0,h)
  fill.addColorStop(0,color);fill.addColorStop(1,'transparent')
  ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath()
  ctx.globalAlpha=.22;ctx.fillStyle=fill;ctx.fill()
  el.title='Peak '+Math.max(...series)+'% over '+(stats.history.length*3)+' seconds'
}
function temp(n){
  if(n==null)return ''
  return ' · '+(localStorage.temp==='F'? Math.round(n*9/5+32)+'°F':n+'°C')
}
function rate(n){
  if(n==null)return '—'
  if(n<1000)return n+' B/s'
  return n<1e6?+(n/1e3).toFixed(1)+' KB/s':+(n/1e6).toFixed(1)+' MB/s'
}
function renderMetrics(){
  clock()
  $('host').textContent=stats.name
  $('cpu').textContent=stats.cpu+'%'
  $('cpu-label').textContent=stats.model+temp(stats.temp)
  $('gpu').textContent=stats.gpu?stats.gpu.load+'%':'—'
  $('gpu-label').textContent=stats.gpu?stats.gpu.name+temp(stats.gpu.temp):'Unavailable'
  chart('cpu',0)
  if(stats.gpu)chart('gpu',1)
  $('gpu-chart').hidden=!stats.gpu
  for(const id of ['ram','disk']) {
    const [used,total]=stats[id], pct=100*used/total
    $(id).textContent=Math.round(pct)+'%'
    $(id+'-label').textContent=(used/2**30).toFixed(1)+' / '+(total/2**30).toFixed(1)+' GiB'
    $(id+'-bar').style.width=pct+'%'
  }
  $('rx').textContent=rate(stats.rates?.[0])
  $('tx').textContent=rate(stats.rates?.[1])
  for(const chart of Object.values(charts))chart.update()
}
async function refresh(){
  try{
    const next=await api('status')
    if(!next.sample || next.now-next.sample>12)throw Error('No data')
    stats=next;offset=stats.now*1000-Date.now()
    online=true
    renderMetrics()
    look()
    detail?.update()
  }catch{
    online=false
  }
  $('connection').className=online?'online':'offline'
  $('connection').querySelector('b').textContent=online?'Online':'Offline'
  $('connection').title=online?'Updated every 3 seconds':'Last known values. Reconnect via SSH.'
  updateButton()
  setTimeout(refresh,3000)
}
function modal(title){
  detail=null
  $('modal-title').textContent=title
  $('content').replaceChildren()
  if(!$('modal').open)$('modal').showModal()
  return $('content')
}
$('close').onclick=()=>$('modal').close()
$('modal').onclick=e=>{if(e.target===$('modal'))$('modal').close()}
$('modal').onclose=()=>{detail=null}
function pills(label,options,value,choose){
  const group=node('div','','pills')
  group.setAttribute('role','group')
  group.setAttribute('aria-label',label)
  const select=key=>{
    for(const btn of group.children){
      btn.dataset.active=btn.dataset.key===key
      btn.setAttribute('aria-pressed',btn.dataset.active)
    }
  }
  for(const [key,text] of Object.entries(options)){
    const btn=node('button',text,'control')
    btn.dataset.key=key
    btn.onclick=()=>{select(key);choose(key)}
    group.append(btn)
  }
  select(value)
  return group
}
$('prefs').onclick=()=>{
  const root=modal('Display settings')
  for(const [id,title,options] of [
    ['place','Scene',{lake:'Lake',desert:'Desert'}],
    ['scene','Time of day',{live:'Live',dawn:'Dawn',day:'Day',dusk:'Dusk',night:'Night'}],
    ['theme','Appearance',{scene:'Match scene',light:'Light',dark:'Dark',system:'System'}],
    ['hours','Time format',{'12':'12-hour','24':'24-hour'}],
    ['temp','Temperature',{C:'Celsius',F:'Fahrenheit'}]
  ]){
    const row=node('div','','setting')
    row.append(node('span',title),pills(title,options,options[localStorage[id]]||id==='scene'&&parseFloat(localStorage.scene)>=0?localStorage[id]:id==='hours'?'12':Object.keys(options)[0],key=>{
      localStorage[id]=key
      look()
      if(stats)renderMetrics()
    }))
    root.append(row)
  }
}

// Metric details: up to an hour of history and, for CPU and memory, the top processes.
const percent=n=>+n.toFixed(1)+'%', gib=n=>(n/2**30).toFixed(1)+' GiB'
const size=n=>n<2**30?Math.round(n/2**20)+' MiB':gib(n)
const METRICS={
  cpu:{title:'CPU',series:[['CPU',1,'--cpu']],format:percent,processes:['cpu',percent],facts:()=>[['Processor',stats.model+temp(stats.temp)]]},
  gpu:{title:'GPU',series:[['GPU',2,'--gpu']],format:percent,facts:()=>stats.gpu?[
    ['Graphics',stats.gpu.name+temp(stats.gpu.temp)],['GPU memory',stats.gpu.used+' / '+stats.gpu.total+' MiB']]:[['Graphics','Unavailable']]},
  memory:{title:'Memory',series:[['Memory',3,'--memory']],format:percent,processes:['memory',size],facts:()=>[
    ['In use',gib(stats.ram[0])],['Available',gib(stats.ram[1]-stats.ram[0])]]},
  storage:{title:'Storage',series:[],facts:()=>[
    ['Used',gib(stats.disk[0])],['Not used',gib(stats.disk[1]-stats.disk[0])],['Capacity',gib(stats.disk[1])],['Mount','/']]},
  network:{title:'Network',series:[['Download',4,'--down'],['Upload',5,'--up']],format:rate,facts:()=>[['Interface',stats.interface||'Unavailable']]}
}
let detail=null
// The Activity tile charts these together, all as percentages.
const ACTIVITY={title:'Activity',series:[METRICS.cpu,METRICS.gpu,METRICS.memory].flatMap(m=>m.series),format:percent}
document.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>openMetric(METRICS[btn.dataset.metric]))
function fact(name,value){
  const row=node('p',name)
  row.append(node('b',value))
  return row
}
// A history chart that stays current, with buttons for its time range. The choice is saved under key.
function liveHistory(metric,key,alive=()=>true){
  let rows=[], loading=false, minutes=localStorage[key]||'15'
  const plot=history(metric)
  const draw=()=>{if(rows.length)plot.draw(rows,+minutes)}
  const load=async()=>{
    if(loading)return
    loading=true
    try{
      const data=await api('history')
      if(alive()){rows=data.rows;draw()}
    }catch{if(alive()&&!rows.length)plot.fail()}
    loading=false
  }
  const update=()=>{
    const time=Math.round(stats.sample), last=stats.history.at(-1)
    // Ask again if the history hasn't arrived or has a gap, such as after a dropped connection.
    if(!rows.length||time-rows.at(-1)[0]>15)return load()
    if(time>rows.at(-1)[0])rows.push([time,last[0],last[1],last[2],...(stats.rates||[null,null])])
    if(rows.length>1200)rows.shift()
    draw()
  }
  const range=pills('Time range',{'3':'3 min','15':'15 min','60':'1 hour'},minutes,value=>{minutes=localStorage[key]=value;draw()})
  return {range,el:plot.el,draw,load,update}
}
// Charts that fill a whole tile. They only fetch and draw while their tile is showing.
const panels=Object.fromEntries([...document.querySelectorAll('[data-tile]')].map(el=>[el.dataset.tile,el]))
const charts={}
for(const [tile,metric] of Object.entries({activity:ACTIVITY,network:METRICS.network})){
  const chart=liveHistory(metric,tile+'Range')
  charts[tile]={update(){if(!panels[tile].hidden)chart.update()}}
  panels[tile].querySelector('.panel-heading').append(chart.range)
  panels[tile].append(chart.el)
}
const processRows=(items,field,format)=>items.map(item=>{
  const row=node('p','','bubble-tile bubble-tile--soft')
  row.append(node('span',item.name),node('small','PID '+item.pid),node('b',format(item[field])))
  return row
})
let ranking
async function rankProcesses(){
  clearTimeout(ranking)
  if(panels.processes.hidden)return
  if(!document.hidden)try{
    const data=await api('processes')
    for(const {processes} of [METRICS.cpu,METRICS.memory])$('top-'+processes[0]).replaceChildren(...processRows(data[processes[0]],...processes))
  }catch{
    for(const id of ['top-cpu','top-memory'])$(id).replaceChildren(node('p','Could not read processes. Check your SSH connection.'))
  }
  clearTimeout(ranking)
  ranking=setTimeout(rankProcesses,5000)
}

// Each tile's title is a menu that picks what fills that spot: left, right, then the wide one below.
// Picking something already on the page swaps the two.
const USUAL=['system','chat','activity']
let layout=USUAL
try{
  const saved=JSON.parse(localStorage.tiles)
  if(saved.length===3&&new Set(saved).size===3&&saved.every(tile=>Object.hasOwn(panels,tile)))layout=saved
}catch{}
function arrange(){
  const grid=document.querySelector('.grid')
  for(const [tile,panel] of Object.entries(panels)){
    panel.hidden=!layout.includes(tile)
    panel.querySelector('.pick select').value=tile
  }
  // Hidden panels go last, so the visible ones are always the first three.
  grid.append(...layout.map(tile=>panels[tile]),...Object.values(panels).filter(panel=>panel.hidden))
  thread.scrollTop=thread.scrollHeight
  resize()
  if(stats)renderMetrics()
  rankProcesses()
}
for(const [tile,panel] of Object.entries(panels)){
  const pick=node('div','','pick'), select=node('select',''), arrow=node('i','')
  select.append(...Object.entries(panels).map(([value,el])=>new Option(el.querySelector('h2').textContent,value)))
  select.setAttribute('aria-label','Tile content')
  select.title='Change this tile'
  select.onchange=()=>{
    const next=select.value, spot=layout.indexOf(tile)
    layout=layout.map((old,i)=>i===spot?next:old===next?tile:old)
    localStorage.tiles=JSON.stringify(layout)
    arrange()
    panels[next].querySelector('.pick select').focus()
  }
  icon(arrow,'chevron')
  const heading=panel.querySelector('.panel-heading')
  pick.append(heading.querySelector('i'),heading.querySelector('h2'),arrow,select)
  heading.prepend(pick)
}
async function openMetric(metric){
  const root=modal(metric.title)
  if(!stats)return root.append(node('p','Waiting for server…'))
  const mine=detail={update(){}}
  const facts=node('div','','facts')
  const showFacts=()=>facts.replaceChildren(...metric.facts().map(f=>fact(...f)))
  showFacts()
  mine.update=showFacts
  if(metric.series.length){
    const chart=liveHistory(metric,'range',()=>detail===mine)
    root.append(chart.range,chart.el)
    mine.redraw=chart.draw
    mine.update=()=>{showFacts();chart.update()}
    chart.load()
  }
  root.append(facts)
  if(metric.processes){
    const [field,format]=metric.processes
    const list=node('div','','processes')
    list.append(node('p','Measuring…'))
    root.append(node('h3','Top processes'),list)
    const load=async()=>{
      try{
        const data=await api('processes')
        if(detail!==mine)return
        list.replaceChildren(...processRows(data[field],field,format))
      }catch{
        if(detail!==mine)return
        list.replaceChildren(node('p','Could not read processes. Check your SSH connection.'))
      }
      setTimeout(()=>{if(detail===mine)load()},5000)
    }
    load()
  }
}
function history(metric){
  const el=node('div','','history'), legend=node('div','','legend')
  const canvas=node('canvas',''), tip=node('div','','tip'), summary=node('p','Loading history…','summary')
  canvas.tabIndex=0
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',metric.title+' history. Use the arrow keys to read values.')
  tip.hidden=true
  tip.setAttribute('role','status')
  if(metric.series.length>1)for(const [name,,color] of metric.series){
    const item=node('span',name), key=node('i','')
    key.style.background='var('+color+')'
    item.prepend(key);legend.append(item)
  }
  const box=node('div','','plot')
  box.append(canvas,tip)
  el.append(legend,box,summary)
  let points=[],from=0,to=1,hover=null
  const pad={left:metric.format===rate?70:42,right:6,top:28,bottom:22}
  const at=t=>new Date(t*1000).toLocaleTimeString('en-US',{timeZone:stats.zone,hour:'numeric',minute:'2-digit',second:'2-digit',hourCycle:localStorage.hours==='24'?'h23':'h12'})
  function draw(rows,minutes){
    if(rows){
      to=rows.length?rows.at(-1)[0]:Date.now()/1000
      from=to-minutes*60
      points=rows.filter(r=>r[0]>=from)
      if(hover!==null&&hover>=points.length)hover=null
      summary.replaceChildren(...metric.series.map(([name,col])=>{
        const v=points.map(r=>r[col]).filter(n=>n!=null)
        return node('span',(metric.series.length>1?name+': ':'')+(v.length?'Average '+metric.format(Math.round(v.reduce((a,b)=>a+b,0)/v.length*10)/10)+' · Peak '+metric.format(Math.max(...v)):'No readings yet'))
      }))
    }
    const w=canvas.clientWidth,h=canvas.clientHeight,style=getComputedStyle(el)
    canvas.width=w*2;canvas.height=h*2
    const ctx=canvas.getContext('2d')
    ctx.scale(2,2)
    const peak=Math.max(0,...points.flatMap(r=>metric.series.map(s=>r[s[1]]||0)))
    const step=10**Math.floor(Math.log10(Math.max(peak,1)))
    const max=metric.format===rate?Math.max(1000,[1,2,5,10].map(n=>n*step).find(n=>n>=peak)):[5,10,25,50,100].find(n=>n>=peak)||100
    const X=t=>pad.left+(t-from)/(to-from)*(w-pad.left-pad.right)
    const Y=v=>h-pad.bottom-v/max*(h-pad.top-pad.bottom)
    ctx.font='11px Inter, sans-serif'
    ctx.fillStyle=style.getPropertyValue('--gray')
    ctx.strokeStyle=style.getPropertyValue('--line')
    for(const v of [0,max/2,max]){
      ctx.beginPath();ctx.moveTo(pad.left,Y(v));ctx.lineTo(w-pad.right,Y(v));ctx.stroke()
      ctx.fillText(metric.format(v),0,Y(v)+4)
    }
    ctx.fillText(at(from).replace(/:\d\d(?= |$)/,''),pad.left,h-5)
    ctx.textAlign='right'
    ctx.fillText('Now',w-pad.right,h-5)
    for(const [,col,color] of metric.series){
      const ink=style.getPropertyValue(color)
      // Break the line wherever samples are missing.
      const runs=[]
      points.forEach((r,i)=>{
        if(r[col]==null)return
        const before=points[i-1]
        if(!before||before[col]==null||r[0]-before[0]>15)runs.push([])
        runs.at(-1).push([X(r[0]),Y(r[col])])
      })
      for(const run of runs){
        ctx.beginPath()
        run.forEach(p=>ctx.lineTo(...p))
        ctx.strokeStyle=ink;ctx.lineWidth=2;ctx.lineJoin='round';ctx.stroke()
        if(metric.series.length===1){
          ctx.lineTo(run.at(-1)[0],Y(0));ctx.lineTo(run[0][0],Y(0));ctx.closePath()
          ctx.globalAlpha=.12;ctx.fillStyle=ink;ctx.fill();ctx.globalAlpha=1
        }
      }
    }
    tip.hidden=hover===null
    if(hover===null)return
    const row=points[hover],x=X(row[0])
    ctx.strokeStyle=style.getPropertyValue('--gray');ctx.lineWidth=1
    ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,h-pad.bottom);ctx.stroke()
    for(const [,col,color] of metric.series)if(row[col]!=null){
      ctx.beginPath();ctx.arc(x,Y(row[col]),4.5,0,Math.PI*2)
      ctx.fillStyle=style.getPropertyValue(color);ctx.fill()
      ctx.strokeStyle=style.getPropertyValue('--bubble-modal-bg');ctx.lineWidth=2;ctx.stroke()
    }
    tip.replaceChildren(node('small',at(row[0])),...metric.series.map(([name,col])=>node('b',(metric.series.length>1?name+' ':'')+(row[col]==null?'—':metric.format(row[col])))))
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x-tip.offsetWidth/2))+'px'
  }
  canvas.onpointermove=e=>{
    if(!points.length)return
    const box=canvas.getBoundingClientRect(), t=from+(e.clientX-box.left-pad.left)/(box.width-pad.left-pad.right)*(to-from)
    hover=points.reduce((best,r,i)=>Math.abs(r[0]-t)<Math.abs(points[best][0]-t)?i:best,0)
    draw()
  }
  canvas.onpointerleave=canvas.onblur=()=>{hover=null;if(points.length)draw()}
  canvas.onkeydown=e=>{
    const move={ArrowLeft:-1,ArrowRight:1}[e.key]
    if(!move||!points.length)return
    e.preventDefault()
    hover=Math.max(0,Math.min(points.length-1,(hover??points.length)+move*Math.max(1,Math.round(points.length/60))))
    draw()
  }
  return {el,draw,fail(){summary.textContent='Could not load history. Check your SSH connection.'}}
}
$('info').onclick=()=>{
  const root=modal('System details')
  if(!stats)return root.append(node('p','Waiting for server…'))
  for(const [name,value] of Object.entries({
    Hostname:stats.name,'Operating system':stats.os,'Time zone':stats.zone,
    'GPU memory':stats.gpu?stats.gpu.used+' / '+stats.gpu.total+' MiB':'Unavailable',
    'Network interface':stats.interface || 'Unavailable','Disk mount':'/','Sample interval':'3 seconds','Chart window':'Up to 3 minutes'
  })){
    root.append(fact(name,value))
  }
}

// Keep chat content inert. Only create text nodes and simple formatting elements.
function message(text,role){
  const el=node('article','',role==='user'?'user bubble-tile bubble-tile--soft':role)
  if(role!=='assistant'){el.textContent=text;return el}
  for(const [index,block] of text.split('```').entries()){
    if(index%2)el.append(node('pre',block.replace(/^[\w#+.-]*\n/,'').trimEnd()))
    else for(const part of block.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)){
      if(part.startsWith('**')&&part.endsWith('**'))el.append(node('strong',part.slice(2,-2)))
      else if(part.startsWith('`')&&part.endsWith('`'))el.append(node('code',part.slice(1,-1)))
      else el.append(document.createTextNode(part))
    }
  }
  return el
}
const promptBox=$('prompt'),thread=$('thread'),send=$('send')
let current=localStorage.chatId||'',active=null,pending=false,lastRender='',version=0,poll
function updateButton(){
  const stop=active && active===current
  send.disabled=pending || !online || (!stop && (Boolean(active)||!promptBox.value.trim()))
  send.title=stop?'Stop response':active?'Another chat is running':'Send message'
  send.setAttribute('aria-label', send.title)
  icon(send.firstElementChild,stop?'stop':'up')
}
function error(text=''){
  $('error').textContent=text
  $('error').hidden=!text
}
function renderChat(data){
  active=data.active
  updateButton()
  const phase=active && active===current?data.phase:''
  const key=JSON.stringify([current,data.messages,phase])
  if(lastRender===key)return
  const atBottom=!lastRender || thread.scrollHeight-thread.scrollTop-thread.clientHeight<60
  lastRender=key
  $('empty').hidden=Boolean(data.messages.length)
  thread.hidden=!data.messages.length
  thread.replaceChildren(...data.messages.map(m=>message(m.text,m.role)))
  if(phase)thread.append(node('article',phase+'…','wait'))
  if(atBottom)thread.scrollTop=thread.scrollHeight
}
async function loadChat(){
  const request=++version
  clearTimeout(poll)
  try{
    const data=await api('chat/'+current)
    if(request!==version)return
    renderChat(data)
  }catch{
    if(request!==version)return
  }
  poll=setTimeout(loadChat,active?850:6000)
}
function switchChat(id){
  current=localStorage.chatId=id
  lastRender=''
  error()
  renderChat({active,messages:[]})
  lastRender=''
  loadChat()
  promptBox.focus()
}
$('new').onclick=()=>{promptBox.value='';resize();switchChat('')}
$('history').onclick=async()=>{
  const root=modal('Chat history')
  try{
    const data=await api('chat/')
    if(!$('modal').open || $('modal-title').textContent!=='Chat history')return
    if(!data.recent.length)root.append(node('p','Your dashboard chats will appear here.'))
    for(const item of data.recent){
      const btn=node('button',item.title,'bubble-tile bubble-tile--soft')
      btn.append(node('small',(data.active===item.id?'Running · ':'')+new Date(item.updated*1000).toLocaleString()))
      btn.onclick=()=>{$('modal').close();switchChat(item.id)}
      root.append(btn)
    }
  }catch{root.append(node('p','Could not load chats. Check your SSH connection.'))}
}
function resize(){
  promptBox.style.height='auto'
  promptBox.style.height=Math.min(100,promptBox.scrollHeight)+'px'
  updateButton()
}
promptBox.oninput=resize
promptBox.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
    e.preventDefault()
    if(!send.disabled&&!active)send.form.requestSubmit()
  }
}
document.querySelectorAll('[data-prompt]').forEach(btn=>btn.onclick=()=>{
  promptBox.value=btn.dataset.prompt;resize();promptBox.focus()
})
send.form.onsubmit=async e=>{
  e.preventDefault()
  if(pending||send.disabled)return
  error()
  pending=true;updateButton()
  const id=current
  try{
    if(active===current)await api('stop',{id})
    else{
      const prompt=promptBox.value.trim()
      const sent=await api('send',{id,prompt})
      active=sent.id
      if(current===id){
        current=localStorage.chatId=sent.id
        if(promptBox.value.trim()===prompt)promptBox.value=''
        resize();lastRender=''
        promptBox.focus()
      }
    }
  }catch(err){error(err.message)}
  finally{pending=false;updateButton();loadChat()}
}
arrange()
look()
refresh()
setInterval(clock,500)
window.addEventListener('resize',()=>{if(!tuner.hidden)showTuner(true);if(stats)renderMetrics();detail?.redraw?.()})
loadChat()
