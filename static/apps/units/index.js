// Services: what runs on the server and how it is doing. Select a service to follow its log. For looking only.
// A card with the room shows the log beside or below the list, and begins with a service that failed. In others the log takes
// the list's place.
import {build,fact,icon,node,pills} from '/shell/ui.js'
import {api,session} from '/shell/api.js'
import {live} from '/shell/live.js'
import {settings} from '/shell/settings.js'
import {watch} from '/shell/stream.js'

const markup=`
  <div class="split" data-ref="split">
    <div class="side">
      <input class="filter" data-ref="filter" type="search" placeholder="Filter services" aria-label="Filter services" autocomplete="off" spellcheck="false" hidden>
      <div class="items units" data-ref="list"></div>
    </div>
    <section class="well" data-ref="well" aria-label="Chosen service">
      <header data-ref="head"><button class="bubble-button round back" data-ref="back" title="All services" aria-label="All services"><i data-icon="back"></i></button><span class="cut" data-ref="name"></span></header>
      <div class="unit-facts" data-ref="facts"></div>
      <div class="log" data-ref="log" role="log" aria-live="off" tabindex="0" aria-label="Log"></div>
    </section>
  </div>`
const SCOPES={user:'Yours',system:'System'}, LEVELS={all:'All',warnings:['Warnings','Warn']}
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
  const ref=build(root,markup)
  let scope=ctx.recall('units') in SCOPES?ctx.recall('units'):'user', level='all', lists=null
  // open is the service whose log is shown. Each log shown gets its own source, so that late answers to another are dropped.
  // chosen is whether someone selected it, rather than the card.
  let open=null, chosen=false, source=null, retry, settling, first='', last='', newest='', known='', pinned=true
  // Whether the card has room for both the list and a log. style.css decides.
  const beside=()=>getComputedStyle(ref('split')).getPropertyValue('--well').trim()==='1'
  const choose=key=>{
    scope=key
    ctx.keep({units:key})
    offer()
    // The list of the others comes back, in place of a log.
    if(open&&!beside())close()
    list()
    if(beside())begin()
  }
  const scopes=pills('Services',SCOPES,scope,choose), levels=pills('Entries',LEVELS,level,key=>{level=key;show(open)})
  ctx.heading.append(scopes)
  ref('head').append(levels)
  // For a card too narrow for the buttons.
  const offer=()=>ctx.menu({Services:Object.entries(SCOPES).map(([key,text])=>[text,()=>{scopes.show(key);choose(key)},key===scope])})

  const sorted=()=>[...lists?.[scope]||[]].sort((a,b)=>rank(a)-rank(b))
  function list(){
    const box=ref('list'), filter=ref('filter'), at=box.scrollTop, focused=box.contains(document.activeElement)&&document.activeElement.dataset.name
    if(!lists)return box.replaceChildren(node('p','Loading…'))
    if(!lists[scope])return box.replaceChildren(node('p','Could not read the services on the server.'))
    const wanted=filter.value.trim().toLowerCase()
    const units=sorted().filter(unit=>(unit.name+' '+unit.title).toLowerCase().includes(wanted))
    box.replaceChildren(...units.map(unit=>{
      const button=node('button','','unit '+tone(unit)), name=node('span','','cut')
      name.append(plain(unit.name),node('small',unit.title===unit.name?'':unit.title,'about cut'))
      button.append(node('i','','dot'),name,node('small',say(unit),'state'))
      button.title=unit.title||unit.name
      button.dataset.name=unit.name
      button.onclick=()=>choice({scope,name:unit.name})
      return button
    }))
    if(!units.length)box.append(node('p',wanted?'No service matches.':'There are no services here.'))
    point()
    sift()
    box.scrollTop=at
    if(focused)[...box.querySelectorAll('button')].find(button=>button.dataset.name===focused)?.focus()
  }
  // The filter is there once the list is longer than the card.
  function sift(){
    const box=ref('list'), filter=ref('filter'), room=box.clientHeight+(filter.hidden?0:filter.offsetHeight+8)
    if(box.clientHeight)filter.hidden=!filter.value&&document.activeElement!==filter&&box.scrollHeight<=room+1
  }
  function point(){
    for(const button of ref('list').querySelectorAll('button'))
      open?.scope===scope&&open.name===button.dataset.name?button.setAttribute('aria-current','true'):button.removeAttribute('aria-current')
    ref('split').classList.toggle('chosen',Boolean(open))
    ref('split').classList.toggle('reading',Boolean(open)&&chosen)
  }
  function choice(unit){
    chosen=true
    level='all'
    levels.show(level)
    show(unit)
    ref('log').focus({preventScroll:true})
  }
  // Show the log of the service that needs a look most, unless one is shown already.
  function begin(){
    const [unit]=sorted()
    if(!unit||open?.scope===scope)return
    chosen=false
    level='all'
    levels.show(level)
    show({scope,name:unit.name})
  }
  // The card changed size. A log that no one asked for goes when there is no longer room for it beside the list.
  function fit(){
    if(beside()){if(!open)begin()}
    else if(open&&!chosen)close()
    sift()
  }
  function close(){
    stop()
    open=null
    chosen=false
    point()
  }
  function back(){
    const name=open?.name
    close()
    list()
    ;([...ref('list').querySelectorAll('button')].find(button=>button.dataset.name===name)||ref('list')).focus()
    if(beside())begin()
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
    const mine=source=new AbortController(), box=ref('log')
    ref('name').textContent=plain(unit.name)
    ref('facts').replaceChildren()
    box.replaceChildren(node('p','Loading…','none'))
    point()
    facts()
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
  ref('back').onclick=back
  root.addEventListener('keydown',e=>{if(e.key==='Escape'&&open&&!beside())back()})
  offer()
  list()
  const unwatch=watch('units',data=>{
    lists=data
    list()
    if(!open){if(beside())begin()}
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
  // Wait until the card has settled at a size.
  ctx.on('redraw',()=>{clearTimeout(settling);settling=setTimeout(fit,300)})
  return ()=>{
    clearTimeout(settling)
    stop()
    open=null
    unwatch()
    observer.disconnect()
    document.removeEventListener('visibilitychange',visible)
  }
}}
