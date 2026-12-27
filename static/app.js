'use strict'
const $ = id => document.getElementById(id)
const icons = {
  settings:'M10 2h4l.7 2.5 2.3 1.3 2.5-.6 2 3.6-1.8 1.9v2.6l1.8 1.9-2 3.6-2.5-.6-2.3 1.3L14 22h-4l-.7-2.5L7 18.2l-2.5.6-2-3.6 1.8-1.9v-2.6L2.5 8.8l2-3.6 2.5.6 2.3-1.3ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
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
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5m0-4v.25',
  terminal:'M4 5l7 7-7 7m9-1h8',
  history:'M3 12a9 9 0 1 1 2 6M3 6v6h6M12 7v5l3 2',
  shield:'M12 2c3 2 6 3 8 3v7q0 6-8 10-8-4-8-10V5c2 0 5-1 8-3Zm-3 10 2 2 4-4',
  plus:'M12 4v16M4 12h16', up:'M12 20V4m-7 7 7-7 7 7', down:'M12 4v16m-7-7 7 7 7-7',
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

let stats, offset=0, online=false
function clock() {
  if (!stats || !online) return
  const date=new Date(Date.now()+offset)
  const use12=localStorage.hours!=='24'
  const options={timeZone:stats.zone,hour:use12?'numeric':'2-digit',minute:'2-digit',second:'2-digit',hourCycle:use12?'h12':'h23',timeZoneName:'short'}
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-US',options).formatToParts(date).map(p=>[p.type,p.value]))
  $('time').textContent=[values.hour, values.minute, values.second].join(':')
  $('meridiem').textContent=values.dayPeriod||''
  $('zone').textContent=values.timeZoneName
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
  fill.addColorStop(0,color);fill.addColorStop(1,'white')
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
}
async function refresh(){
  try{
    const next=await api('status')
    if(!next.sample || next.now-next.sample>12)throw Error('No data')
    stats=next;offset=stats.now*1000-Date.now()
    online=true
    renderMetrics()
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
  $('modal-title').textContent=title
  $('content').replaceChildren()
  $('modal').showModal()
  return $('content')
}
$('close').onclick=()=>$('modal').close()
$('modal').onclick=e=>{if(e.target===$('modal'))$('modal').close()}
$('prefs').onclick=()=>{
  const root=modal('Display settings')
  for(const [id,title,options] of [['hours','Time format',{'12':'12-hour','24':'24-hour'}],['temp','Temperature',{C:'Celsius',F:'Fahrenheit'}]]) {
    const label=node('label',title)
    const select=node('select','')
    for(const [key,value] of Object.entries(options))select.add(new Option(value,key,false,localStorage[id]===key))
    select.onchange=()=>{localStorage[id]=select.value;if(stats)renderMetrics()}
    label.append(select);root.append(label)
  }
}
$('info').onclick=()=>{
  const root=modal('System details')
  if(!stats)return root.append(node('p','Waiting for server…'))
  for(const [name,value] of Object.entries({
    Hostname:stats.name,'Operating system':stats.os,'Time zone':stats.zone,
    'GPU memory':stats.gpu?stats.gpu.used+' / '+stats.gpu.total+' MiB':'Unavailable',
    'Network interface':stats.interface || 'Unavailable','Disk mount':'/','Sample interval':'3 seconds','Chart window':'Up to 3 minutes'
  })){
    const row=node('p',name);row.append(node('b',value));root.append(row)
  }
}

// Keep chat content inert. Only create text nodes and simple formatting elements.
function message(text,role){
  const el=node('article','',role)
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
      const btn=node('button',item.title)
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
refresh()
setInterval(clock,500)
window.addEventListener('resize',()=>{if(stats)renderMetrics()})
loadChat()
