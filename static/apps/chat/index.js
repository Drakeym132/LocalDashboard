// Codex chat: ask the server's read-only Codex, follow its progress and return to earlier chats.
import {build,icon,node} from '/shell/ui.js'
import {api,preview,verify} from '/shell/api.js'
import {live} from '/shell/live.js'
import {watch} from '/shell/stream.js'
import {modal} from '/shell/modal.js'

const controls=`
  <button class="bubble-button round" data-ref="history" title="Chat history" aria-label="Chat history"><i data-icon="history"></i></button>
  <button class="bubble-button" data-ref="new"><i data-icon="plus"></i>New chat</button>`
const markup=`
  <div class="empty" data-ref="empty">
    <svg class="emblem" viewBox="0 0 88 82" aria-hidden="true">
      <defs>
        <linearGradient id="violet" x1="0%" y1="0%" x2="88%" y2="100%">
          <stop stop-color="#a892ff"/><stop offset=".48" stop-color="#8260f3"/><stop offset="1" stop-color="#5531cb"/>
        </linearGradient>
      </defs>
      <rect x="13" y="12" width="60" height="58" rx="17" fill="#d3c6ff" transform="rotate(-16 43 41)"/>
      <rect x="16" y="10" width="60" height="58" rx="17" fill="#ae94ff" transform="rotate(11 46 39)"/>
      <rect x="14" y="9" width="60" height="58" rx="17" fill="url(#violet)" stroke="#fff" stroke-opacity=".45"/>
      <path d="m29 28 10 10-10 10m15 0h13" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <h3>What can I help with?</h3>
    <div class="suggestions">
      <button class="bubble-button" data-prompt="Check the current health of this server. Summarize CPU, memory, GPU, disk and uptime and flag anything unusual."><i data-icon="pulse"></i>Check server health</button>
      <button class="bubble-button" data-prompt="Which processes are using the most CPU and memory on this server right now? Summarize briefly without exposing command arguments."><i data-icon="layers"></i>Top processes</button>
    </div>
  </div>
  <div class="thread" data-ref="thread" role="log" aria-live="polite" hidden></div>
  <div class="error" data-ref="error" role="alert" hidden></div>
  <form class="bubble-tile">
    <textarea data-ref="prompt" rows="1" maxlength="12000" placeholder="Ask Codex anything…" aria-label="Message Codex"></textarea>
    <div class="actions"><span title="Codex runs in a read-only sandbox on this server."><i data-icon="shield"></i>Read-only</span>
      <button class="bubble-button bubble-button--primary round send" data-ref="send" aria-label="Send message" title="Send message" disabled><i data-icon="up"></i></button>
    </div>
  </form>`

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
let draft='', opened=0
export default {id:'chat',title:'Codex chat',icon:'terminal',className:'chat',size:[7,3],mount(root,ctx){
  const bar=build(ctx.heading,controls), ref=build(root,markup.replaceAll('violet','violet-'+(++opened)))
  const promptBox=ref('prompt'),thread=ref('thread'),send=ref('send')
  let current=ctx.recall('chat')||'',active=null,pending=false,lastRender='',version=0
  if(preview)promptBox.placeholder='Preview only · Codex is offline'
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
    ref('empty').hidden=Boolean(data.messages.length)
    thread.hidden=!data.messages.length
    thread.replaceChildren(...data.messages.map(m=>message(m.text,m.role)))
    if(phase)thread.append(node('article',phase+'…','wait'))
    if(atBottom)thread.scrollTop=thread.scrollHeight
  }
  async function loadChat(){
    const request=++version
    try{
      const data=await api('chat/'+current)
      if(request!==version)return
      renderChat(data)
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
  bar('new').onclick=()=>{promptBox.value='';resize();switchChat('')}
  bar('history').onclick=async()=>{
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
  // The server signals each step of a chat, and how things stand when the page connects.
  const stop=watch('chat',loadChat)
  return ()=>{
    draft=promptBox.value||draft
    stop()
    version++
  }
}}
