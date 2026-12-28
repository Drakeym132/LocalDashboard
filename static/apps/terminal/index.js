// Terminal: shells that run on the server and go on when this page is closed. Offered while the terminal switch is on.
// xterm.js, in /vendor/, draws the shell and turns keys into what it expects to be sent.
import {build,node} from '/shell/ui.js'
import {emit} from '/shell/hub.js'
import {api,outdated,proof,session,stranger} from '/shell/api.js'

const controls=`
  <div class="pills" data-ref="shells" role="group" aria-label="Shells"></div>
  <button class="bubble-button round" data-ref="new" title="New shell" aria-label="New shell"><i data-icon="plus"></i></button>
  <button class="bubble-button round" data-ref="close" title="Close this shell" aria-label="Close this shell" disabled><i data-icon="close"></i></button>`
const markup=`
  <div class="notice-bar" data-ref="notice" role="status" hidden></div>
  <div class="screen" data-ref="screen"></div>`
// The screen is dark in both appearances, as programs tend to expect.
const theme={background:'#12141d',foreground:'#e8e9f1',cursor:'#b5a2ff',cursorAccent:'#12141d',selectionBackground:'#5b4c9e99',
  black:'#2a2d3a',red:'#ff8a90',green:'#6fdcb0',yellow:'#eec479',blue:'#8ab4ff',magenta:'#c3a6ff',cyan:'#6fd3e8',white:'#d5d8e4',
  brightBlack:'#7d8296',brightRed:'#ffaeb2',brightGreen:'#98ebca',brightYellow:'#f7d99f',brightBlue:'#b0ccff',brightMagenta:'#d9c6ff',brightCyan:'#9be4f3',brightWhite:'#ffffff'}
// A request holds 64 KB, and a character takes up to 6 bytes of it.
const MOST=8000
// The open shells, and which card shows each. A shell has one size, so two cards can't both show it.
let shells=[]
const shownIn=new Map()
let loading
// Fetched only once a terminal is shown, since it is larger than the rest of the page's code together.
function load(){
  return loading||=(async()=>{
    const style=node('link','')
    style.rel='stylesheet'
    style.href='/vendor/xterm.css'
    const styled=new Promise((resolve,reject)=>{style.onload=resolve;style.onerror=reject})
    document.head.append(style)
    const [{Terminal},{FitAddon}]=await Promise.all([import('/vendor/xterm.js'),import('/vendor/addon-fit.js'),styled])
    return {Terminal,FitAddon}
  })().catch(err=>{loading=null;throw err})
}
export default {id:'terminal',title:'Terminal',icon:'terminal',className:'shell',size:[12,4],needs:'terminal',streams:true,mount(root,ctx){
  const bar=build(ctx.heading,controls), ref=build(root,markup)
  let alive=true, term, fit, shown=null, busy=false, closing=null
  let at=0, source=null, retry, live=false, muted=false, drawn=Promise.resolve()
  let typed='', sending=false, sizing

  // One line above the screen, with buttons for what to do about it.
  function say(text,...buttons){
    ref('notice').hidden=!text
    ref('notice').replaceChildren(...text?[node('span',text)]:[],...buttons.map(([label,act])=>{
      const button=node('button',label,'bubble-button')
      button.onclick=act
      return button
    }))
  }
  // The shells this card can show.
  const free=()=>shells.filter(number=>(shownIn.get(number)??root)===root)
  function pick(number){
    if(shown!==null)shownIn.delete(shown)
    shown=number
    if(shown!==null){
      shownIn.set(shown,root)
      ctx.keep({shell:shown})
    }
    emit('shells')
  }
  function list(){
    bar('shells').replaceChildren(...shells.length<2?[]:shells.map(number=>{
      const button=node('button',String(number),'control')
      button.dataset.active=number===shown
      button.setAttribute('aria-pressed',number===shown)
      button.setAttribute('aria-label','Shell '+number)
      if(!free().includes(number)){
        button.disabled=true
        button.title='Shown in another card'
      }
      button.onclick=()=>show(number)
      return button
    }))
    bar('close').disabled=shown===null
  }
  async function show(number){
    disconnect()
    pick(number)
    at=0
    say('')
    // Let the last shell's output finish, or the rest of it would be drawn in this one.
    await drawn
    if(!alive||shown!==number)return
    term.reset()
    connect()
    resize()
    term.focus()
  }
  function ended(text){
    shells=shells.filter(number=>number!==shown)
    if(closing===shown){
      if(free().length)return show(free().at(-1))
      text='The shell is closed.'
    }
    pick(null)
    disconnect()
    const other=free().at(-1)
    say(text,['New shell',open],...other?[['Show shell '+other,()=>free().includes(other)?show(other):open()]]:[])
  }
  async function open(){
    if(busy||!term)return
    busy=bar('new').disabled=true
    try{
      fit.fit()
      const {shell}=await api('terminal/open',{cols:term.cols,rows:term.rows})
      shells.push(shell)
      if(alive)show(shell)
      else emit('shells')
    }catch(err){if(alive)say(err.message)}
    finally{busy=bar('new').disabled=false}
  }
  function disconnect(){
    clearTimeout(retry)
    source?.abort()
    source=null
    live=false
    typed=''
  }
  // A stream holds one of the browser's six connections, so there is none while the page is hidden.
  function connect(){
    disconnect()
    if(alive&&shown!==null&&!document.hidden)follow(source=new AbortController(),shown)
  }
  async function follow(mine,number){
    await drawn
    if(source!==mine)return
    muted=false
    if(!localStorage.proof)return say(outdated)
    const question=number+'/'+at+'/'+crypto.randomUUID()
    try{
      const answer=await fetch('/api/terminal/'+question,{headers:session(),signal:mine.signal,cache:'no-store'})
      if(source!==mine)return
      if(!answer.ok){
        const {error}=await answer.json()
        if(source===mine)answer.status===400?ended(error):say(error,['Try again',()=>{say('');connect()}])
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
        for(const event of events){
          if(source!==mine)return
          if(!event.startsWith('data: '))continue
          const data=JSON.parse(event.slice(6))
          if(live)await receive(mine,data)
          else if(data.proof!==await proof('terminal/'+question)){
            if(source!==mine)return
            disconnect()
            return say(stranger)
          }else if(source===mine){
            // The tunnel holds both this stream and the port, so while the stream lasts, no other program can have the port.
            live=true
            if(ref('notice').textContent==='Reconnecting…')say('')
          }
        }
      }
    }catch{}
    if(source!==mine)return
    disconnect()
    say('Reconnecting…')
    retry=setTimeout(connect,3000)
  }
  async function receive(mine,data){
    if('ended' in data)return ended(data.ended>0?'The shell ended with code '+data.ended+'.':'The shell ended.')
    if(data.fresh)term.reset()
    at=data.at
    // Waiting for each piece to be drawn also slows the server down to what this page can take.
    muted=data.old
    drawn=new Promise(resolve=>term.write(Uint8Array.from(atob(data.output),c=>c.charCodeAt(0)),resolve))
    await drawn
    if(source===mine)muted=false
  }
  // One request at a time, as several at once could arrive out of order. What is typed meanwhile goes in the next.
  async function type(text){
    // Until the server has proved itself, what is typed could go to another program.
    if(!live||muted)return
    typed+=text
    if(sending)return
    sending=true
    while(typed&&live){
      let end=Math.min(MOST,typed.length)
      // Keep the two halves of a character such as an emoji together.
      if(end<typed.length&&/[\ud800-\udbff]/.test(typed[end-1]))end--
      const piece=typed.slice(0,end), number=shown
      typed=typed.slice(end)
      try{await api('terminal/type',{shell:number,text:piece})}
      catch(err){
        // Not sent again, because it may have arrived.
        typed=''
        if(alive&&shown===number)say(err.status?err.message:'The connection failed. What you typed last may not have arrived.',['Dismiss',()=>{say('');term.focus()}])
      }
    }
    sending=false
  }
  // Copied text can hold characters that don't show. Escape could end the paste early, and a shell would run the rest at once.
  function paste(e){
    e.preventDefault()
    e.stopPropagation()
    term.paste(e.clipboardData.getData('text/plain').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g,''))
  }
  function resize(){
    clearTimeout(sizing)
    sizing=setTimeout(()=>{
      if(!alive||!term||!ref('screen').clientWidth)return
      fit.fit()
      if(shown!==null)api('terminal/resize',{shell:shown,cols:term.cols,rows:term.rows}).catch(()=>{})
    },80)
  }
  const observer=new ResizeObserver(resize)
  const seen=()=>document.hidden?disconnect():connect()
  async function begin(){
    say('')
    try{
      const {Terminal,FitAddon}=await load()
      if(!alive)return
      if(!term){
        term=new Terminal({theme,fontFamily:'ui-monospace,"SF Mono",Menlo,Consolas,monospace',fontSize:13,lineHeight:1.2,cursorBlink:true,scrollback:10000,macOptionIsMeta:true})
        fit=new FitAddon()
        term.loadAddon(fit)
        term.open(ref('screen'))
        ref('screen').addEventListener('paste',paste,true)
        term.onData(type)
        observer.observe(ref('screen'))
      }
      const answer=await api('terminal')
      if(!alive)return
      shells=answer.shells
      const last=ctx.recall('shell')
      if(free().length)show(free().includes(last)?last:free().at(-1))
      else await open()
    }catch(err){
      if(alive)say(err.status?err.message:'Could not reach the server.',['Try again',begin])
    }
  }
  bar('new').onclick=()=>term?open():begin()
  bar('close').onclick=()=>{
    const number=shown
    say('Close shell '+number+' and stop what runs in it?',['Close shell',async()=>{
      say('')
      closing=number
      try{await api('terminal/close',{shell:number})}
      catch(err){if(alive)say(err.message)}
    }],['Keep it',()=>{say('');term.focus()}])
  }
  document.addEventListener('visibilitychange',seen)
  ctx.on('lost',()=>{if(source&&shown!==null){disconnect();say('Reconnecting…');retry=setTimeout(connect,3000)}})
  ctx.on('shells',list)
  begin()
  return ()=>{
    alive=false
    pick(null)
    disconnect()
    clearTimeout(sizing)
    observer.disconnect()
    document.removeEventListener('visibilitychange',seen)
    term?.dispose()
  }
}}
