// Codex chat: ask the server's read-only Codex, follow its progress and return to earlier chats.
import {build,icon,node,since} from '/shell/ui.js'
import {api,preview,verify} from '/shell/api.js'
import {live} from '/shell/live.js'
import {watch} from '/shell/stream.js'
import {modal} from '/shell/modal.js'

const controls=`
  <button class="bubble-button round" data-ref="history" title="Chat history" aria-label="Chat history"><i data-icon="history"></i></button>
  <button class="bubble-button" data-ref="new" hidden>New chat</button>`
const markup=`
  <div class="panes blank" data-ref="panes">
    <nav class="earlier" data-ref="earlier" aria-label="Earlier chats" hidden></nav>
    <div class="talk">
      <div class="start">
        <h3>What can I help with?</h3>
        <div class="suggestions">
          <button class="bubble-tile bubble-tile--soft" data-prompt="Check the current health of this server. Summarize CPU, memory, GPU, disk and uptime and flag anything unusual."><i data-icon="pulse"></i>Check health</button>
          <button class="bubble-tile bubble-tile--soft" data-prompt="Which processes are using the most CPU and memory on this server right now? Summarize briefly without exposing command arguments."><i data-icon="layers"></i>Top processes</button>
        </div>
      </div>
      <div class="thread" data-ref="thread" role="log" aria-live="polite" hidden></div>
      <div class="error" data-ref="error" role="alert" hidden></div>
      <form class="bubble-tile composer">
        <textarea data-ref="prompt" rows="1" maxlength="12000" placeholder="Ask Codex…" aria-label="Message Codex"></textarea>
        <span class="note" title="Codex runs in a read-only sandbox on this server."><i data-icon="shield"></i><span>Read-only</span></span>
        <button class="bubble-button bubble-button--primary round send" data-ref="send" aria-label="Send message" title="Send message" disabled><i data-icon="up"></i></button>
      </form>
    </div>
  </div>`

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
// What was typed but not sent, kept while the chat is off the page.
let draft=''
export default {id:'chat',title:'Codex chat',brief:'Codex',icon:'terminal',className:'chat',size:[7,3],mount(root,ctx){
  const bar=build(ctx.heading,controls), ref=build(root,markup)
  const promptBox=ref('prompt'),thread=ref('thread'),send=ref('send')
  let current=ctx.recall('chat')||'',active=null,pending=false,lastRender='',lastEarlier='',version=0
  if(preview)promptBox.placeholder='Codex is offline here'
  promptBox.value=draft
  draft=''
  function updateButton(){
    const stop=active && active===current
    send.disabled=pending || !live.online || (!stop && (Boolean(active)||!promptBox.value.trim()))
    send.title=stop?'Stop response':active?'Another chat is running':'Send message'
    send.setAttribute('aria-label', send.title)
    icon(send.firstElementChild,stop?'stop':'up')
  }
  function error(text=''){
    ref('error').textContent=text
    ref('error').hidden=!text
  }
  function renderChat(data){
    active=data.active
    updateButton()
    const phase=active && active===current?data.phase:''
    const key=JSON.stringify([current,data.messages,phase])
    if(lastRender===key)return
    const atBottom=!lastRender || thread.scrollHeight-thread.scrollTop-thread.clientHeight<60
    lastRender=key
    ref('panes').classList.toggle('blank',!data.messages.length)
    bar('new').hidden=!data.messages.length
    offer()
    thread.hidden=!data.messages.length
    thread.replaceChildren(...data.messages.map(m=>message(m.text,m.role)))
    if(phase)thread.append(node('article',phase+'…','wait'))
    if(atBottom)thread.scrollTop=thread.scrollHeight
  }
  // The latest chats, on a card with the room. The history button has them all.
  function renderEarlier(recent){
    const key=JSON.stringify([recent,active,current])
    if(lastEarlier===key)return
    lastEarlier=key
    ref('earlier').hidden=!recent.length
    root.classList.toggle('has-earlier',Boolean(recent.length))
    ref('earlier').replaceChildren(node('h3','Earlier chats'),...recent.map(item=>{
      const btn=node('button','')
      btn.append(node('span',item.title,'cut'),node('small',active===item.id?'Running':since(item.updated)))
      btn.title=item.title
      if(item.id===current)btn.setAttribute('aria-current','true')
      btn.onclick=()=>switchChat(item.id)
      return btn
    }))
  }
  // For a card too narrow for the buttons.
  function offer(){
    ctx.menu({Chat:[...ref('panes').classList.contains('blank')?[]:[['New chat',fresh]],['Chat history',browse]]})
  }
  async function loadChat(){
    const request=++version
    try{
      const data=await api('chat/'+current)
      if(request!==version)return
      renderChat(data)
      renderEarlier(data.recent)
    }catch{}  // The server says how chats stand again when the stream is back.
  }
  function switchChat(id){
    current=id
    ctx.keep({chat:id})
    lastRender=''
    error()
    renderChat({active,messages:[]})
    lastRender=''
    loadChat()
    promptBox.focus()
  }
  function fresh(){
    promptBox.value=''
    resize()
    switchChat('')
  }
  async function browse(){
    const view=modal('Chat history'), list=view.root
    try{
      const data=await api('chat/')
      if(!view.alive())return
      if(!data.recent.length)list.append(node('p','Your dashboard chats will appear here.'))
      for(const item of data.recent){
        const btn=node('button',item.title,'bubble-tile bubble-tile--soft')
        btn.append(node('small',(data.active===item.id?'Running · ':'')+new Date(item.updated*1000).toLocaleString()))
        btn.onclick=()=>{view.close();switchChat(item.id)}
        list.append(btn)
      }
    }catch{if(view.alive())list.append(node('p','Could not load chats. Check your SSH connection.'))}
  }
  bar('new').onclick=fresh
  bar('history').onclick=browse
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
  root.querySelectorAll('[data-prompt]').forEach(btn=>btn.onclick=()=>{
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
        await verify()
        const sent=await api('send',{id,prompt})
        active=sent.id
        if(current===id){
          current=sent.id
          ctx.keep({chat:current})
          if(promptBox.value.trim()===prompt)promptBox.value=''
          resize();lastRender=''
          promptBox.focus()
        }
      }
    }catch(err){error(err.message)}
    finally{pending=false;updateButton();loadChat()}
  }
  ctx.on('status',updateButton)
  // Moving a card resets its scrolling, and moving or resizing it can change its width.
  ctx.on('layout',()=>{thread.scrollTop=thread.scrollHeight;resize()})
  resize()
  offer()
  // The server signals each step of a chat, and how things stand when the page connects.
  const stop=watch('chat',loadChat)
  return ()=>{
    draft=promptBox.value||draft
    stop()
    version++
  }
}}
