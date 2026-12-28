// Services: what runs on the server and how it is doing. Select a service to follow its log. For looking only.
import {build,fact,icon,node,pills} from '/shell/ui.js'
import {api,session} from '/shell/api.js'
import {live} from '/shell/live.js'
import {settings} from '/shell/settings.js'
import {watch} from '/shell/stream.js'

const markup=`
  <nav class="crumbs" data-ref="crumbs" aria-label="Service" hidden></nav>
  <div class="unit-facts" data-ref="facts" hidden></div>
  <input class="filter" data-ref="filter" type="search" placeholder="Filter services" aria-label="Filter services" autocomplete="off" spellcheck="false">
  <div class="listing units" data-ref="list"></div>
  <div class="log" data-ref="log" role="log" aria-live="off" tabindex="0" aria-label="Log" hidden></div>`
const SCOPES={user:'Yours',system:'System'}, LEVELS={all:'All',warnings:'Warnings'}
// Problems first, then what runs, then the rest. The server sorts by name.
const ORDER=['failed','activating','reloading','deactivating','active','inactive']
const rank=unit=>unit.state==='active'&&unit.detail!=='running'?4.5:(ORDER.indexOf(unit.state)+1||ORDER.length)-1
const MOST=3000  // Log entries to keep on the page.

const say=unit=>({failed:'Failed',activating:'Starting',deactivating:'Stopping',reloading:'Reloading',inactive:'Stopped'})[unit.state]
  ||(unit.detail==='running'?'Running':unit.detail==='exited'?'Finished':unit.detail||unit.state)
const tone=unit=>unit.state==='failed'?'bad':unit.state==='active'?unit.detail==='running'?'good':'':unit.state==='inactive'?'off':'warn'
const plain=name=>name.replace(/\.service$/,'')
function moment(time,extra){
  return new Date(time*1000).toLocaleString('en-US',{timeZone:live.stats?.zone,hourCycle:settings.hours==='24'?'h23':'h12',hour:'numeric',minute:'2-digit',...extra})
}
const day=time=>moment(time,{hour:undefined,minute:undefined,weekday:'short',month:'short',day:'numeric',year:'numeric'})

export default {id:'units',title:'Services',icon:'services',className:'units-card',size:[12,3],streams:true,mount(root,ctx){
  const ref=build(root,markup), side=node('div','','unit-tools')
  ctx.heading.append(side)
  let scope=ctx.recall('units') in SCOPES?ctx.recall('units'):'user', level='all', lists=null
  // open is the service whose log is shown. Each log shown gets its own source, so that late answers to another are dropped.
  let open=null, source=null, retry, first='', last='', newest='', known='', pinned=true

  function tools(){
    side.replaceChildren(open?pills('Entries',LEVELS,level,key=>{level=key;show(open)})
      :pills('Services',SCOPES,scope,key=>{scope=key;ctx.keep({units:key});list()}))
  }
  function list(){
    const box=ref('list'), at=box.scrollTop, focused=box.contains(document.activeElement)&&document.activeElement.dataset.name
    if(!lists)return box.replaceChildren(node('p','Loading…'))
    if(!lists[scope])return box.replaceChildren(node('p','Could not read the services on the server.'))
    const wanted=ref('filter').value.trim().toLowerCase()
    const units=lists[scope].filter(unit=>(unit.name+' '+unit.title).toLowerCase().includes(wanted)).sort((a,b)=>rank(a)-rank(b))
    box.replaceChildren(...units.map(unit=>{
      const row=node('div',''), button=node('button','',tone(unit)), dot=node('i','','dot')
      button.append(dot,node('span',plain(unit.name)),node('small',unit.title===unit.name?'':unit.title),node('small',say(unit)))
      button.title=unit.title||unit.name
      button.dataset.name=unit.name
      button.onclick=()=>{level='all';show({scope,name:unit.name})}
      row.append(button)
      return row
    }))
    if(!units.length)box.append(node('p',wanted?'No service matches.':'There are no services here.'))
    box.scrollTop=at
    if(focused)[...box.querySelectorAll('button')].find(button=>button.dataset.name===focused)?.focus()
  }
  function views(){
    for(const name of ['crumbs','facts','log'])ref(name).hidden=!open
    for(const name of ['filter','list'])ref(name).hidden=Boolean(open)
    tools()
  }
  function back(){
    const name=open?.name
    stop()
    open=null
    views()
    list()
    ;([...ref('list').querySelectorAll('button')].find(button=>button.dataset.name===name)||ref('filter')).focus()
  }
  function stop(){
    clearTimeout(retry)
    source?.abort()
    source=null
  }
  async function facts(){
    const unit=open
    known=JSON.stringify(lists?.[unit.scope]?.find(item=>item.name===unit.name))
    try{
      const data=await api('units/show',unit)
      if(open!==unit)return
      const state=fact('State',say(data)+(data.result&&data.result!=='success'?' ('+data.result+')':'')), rows=[state]
      state.className=tone(data)
      if(data.since)rows.push(fact('Since',moment(data.since,{month:'short',day:'numeric'})))
      if(data.memory!==null)rows.push(fact('Memory',(data.memory/1024**2).toFixed(data.memory<1024**2*10?1:0)+' MB'))
      if(data.pid)rows.push(fact('PID',data.pid))
      if(data.restarts)rows.push(fact('Restarts',data.restarts))
      if(data.enabled)rows.push(fact('At startup',data.enabled))
      ref('facts').replaceChildren(...rows)
    }catch(err){if(open===unit)ref('facts').replaceChildren(node('p',err.status?err.message:'Could not reach the server.'))}
  }
  // One entry. The day is given above the first entry of each.
  function line(item){
    const row=node('div','',item.priority<=3?'bad':item.priority===4?'warn':item.priority===7?'quiet':'')
    const time=node('time',moment(item.time,{second:'2-digit'}))
    time.title=[day(item.time),item.source&&item.source+(item.pid&&' ['+item.pid+']')].filter(Boolean).join(' · ')
    row.append(time,node('span',item.text))
    row.dataset.day=day(item.time)
    row.dataset.cursor=item.cursor
    return row
  }
  function days(){
    const box=ref('log')
    box.querySelectorAll('h3').forEach(title=>title.remove())
    let current=''
    for(const row of [...box.querySelectorAll('div')])if(row.dataset.day!==current){
      current=row.dataset.day
      row.before(node('h3',current))
    }
  }
  function add(entries){
    const box=ref('log'), bottom=pinned
    if(!entries.length)return
    box.querySelector('.none')?.remove()
    for(const item of entries){
      if(day(item.time)!==newest)box.append(node('h3',newest=day(item.time)))
      box.append(line(item))
    }
    last=entries.at(-1).cursor
    // Leave the start alone while someone is reading further up.
    if(bottom){
      const rows=box.querySelectorAll('div')
      if(rows.length>MOST){
        for(const row of [...rows].slice(0,rows.length-MOST))row.remove()
        first=box.querySelector('div').dataset.cursor
        days()
        earlier(true)
      }
      box.scrollTop=box.scrollHeight
    }
  }
  function earlier(more){
    const box=ref('log')
    box.querySelector('.earlier')?.remove()
    if(!more)return
    const button=node('button','Show earlier','bubble-button earlier')
    button.onclick=async()=>{
      const mine=source
      button.disabled=true
      try{
        const data=await api('units/log',{...open,level,before:first})
        if(source!==mine||!button.isConnected)return
        const height=box.scrollHeight-box.scrollTop
        if(data.entries.length)first=data.entries[0].cursor
        button.after(...data.entries.map(line))
        days()
        earlier(data.more)
        box.scrollTop=box.scrollHeight-height
        box.focus()
      }catch{button.disabled=false}
    }
    box.prepend(button)
  }
  async function show(unit){
    stop()
    open=unit
    first=last=newest=''
    pinned=true
    const mine=source=new AbortController(), box=ref('log'), home=node('button','Services'), here=node('button',plain(unit.name))
    home.onclick=back
    here.setAttribute('aria-current','true')
    ref('crumbs').replaceChildren(home,here)
    ref('facts').replaceChildren()
    box.replaceChildren(node('p','Loading…','none'))
    views()
    facts()
    box.focus()
    try{
      const data=await api('units/log',{...unit,level})
      if(source!==mine)return
      box.replaceChildren()
      if(data.entries.length){
        first=data.entries[0].cursor
        add(data.entries)
        earlier(data.more)
        box.scrollTop=box.scrollHeight
      }else box.append(node('p',level==='all'?'No log entries.':'No warnings or errors.','none'))
      follow(mine)
    }catch(err){
      if(source!==mine)return
      box.replaceChildren(node('p',err.status?err.message:'Could not reach the server.','none'))
      if(!err.status)retry=setTimeout(()=>show(unit),3000)
    }
  }
  // New entries come over a stream of their own, since the shared one would skip some. It holds one of the browser's six
  // connections, so there is none while the page is hidden. The next one picks up after the last entry.
  async function follow(mine){
    if(document.hidden)return
    try{
      const path=[open.scope,level,encodeURIComponent(open.name),encodeURIComponent(last)].join('/')
      const answer=await fetch('/api/units/log/'+path,{headers:session(),signal:mine.signal,cache:'no-store'})
      if(!answer.ok){
        const {error}=await answer.json()
        if(source===mine)ref('log').append(node('p','New entries can\'t be shown. '+(error||'')))
        return
      }
      const reader=answer.body.pipeThrough(new TextDecoderStream()).getReader()
      let text=''
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        text+=value
        const events=text.split('\n\n')
        text=events.pop()
        if(source!==mine)return
        add(events.filter(event=>event.startsWith('data: ')).flatMap(event=>JSON.parse(event.slice(6))))
      }
    }catch{}
    if(source===mine)retry=setTimeout(resume,3000)
  }
  function resume(){
    if(!open||document.hidden)return
    stop()
    // Without an entry to pick up after, read from the start.
    if(last)follow(source=new AbortController())
    else show(open)
  }
  const visible=()=>document.hidden?stop():resume()
  document.addEventListener('visibilitychange',visible)
  ref('filter').oninput=list
  root.addEventListener('keydown',e=>{if(e.key==='Escape'&&open)back()})
  views()
  list()
  const unwatch=watch('units',data=>{
    lists=data
    if(!open)list()
    else if(JSON.stringify(data[open.scope]?.find(item=>item.name===open.name))!==known)facts()
  })
  // Keep to the newest entry when the card changes size or moves, unless someone has scrolled up.
  let size=''
  const measure=()=>ref('log').clientWidth+'x'+ref('log').clientHeight
  const follows=()=>{
    if(!open)return
    size=measure()
    if(pinned)ref('log').scrollTop=ref('log').scrollHeight
  }
  ref('log').onscroll=()=>{
    // While the card is being resized, a late event would look like someone scrolling up.
    if(measure()!==size)return
    const box=ref('log')
    pinned=box.scrollHeight-box.scrollTop-box.clientHeight<40
  }
  const observer=new ResizeObserver(follows)
  observer.observe(ref('log'))
  ctx.on('layout',follows)
  return ()=>{
    stop()
    open=null
    unwatch()
    observer.disconnect()
    document.removeEventListener('visibilitychange',visible)
  }
}}
