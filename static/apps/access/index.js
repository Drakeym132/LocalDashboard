// Access: the switches for what may change the server, the browsers that are signed in, and the passkeys.
// Turning a switch on asks for a passkey, or the password and a new code. Turning one off, signing a browser out or removing a passkey
// happens at once.
// The heading switches between the two, and a card with room for both shows both.
import {build,icon,node,pills,since,worded} from '/shell/ui.js'
import {api,verify} from '/shell/api.js'
import {emit} from '/shell/hub.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {make,usable,use} from '/shell/passkey.js'
import {watch} from '/shell/stream.js'

// What each switch allows, and what that means for whoever is signed in. process-control has nothing to switch yet.
const SWITCHES={
  'file-writes':{icon:'folder',title:'Change files',about:'Upload, rename, trash',means:'Whoever is signed in can upload files to your Files folder, rename them and move them to the trash.'},
  terminal:{icon:'terminal',title:'Terminal',about:'Run commands',means:'Whoever is signed in can do all that your account on the server can, including turning on everything else here.'},
  'fan-control':{icon:'fan',title:'Fan control',about:'Set fan speeds',means:'Whoever is signed in can set fan speeds. If the server gets hot, the fans go back by themselves.'}
}
const SIDES={features:'Features',browsers:'Browsers'}
const problem=err=>err.status?err.message:err.name==='TimeoutError'||err instanceof TypeError?'Could not reach the server.':err.message

// A dialog that asks for the password and a code. label is its button's, send(answer) uses what was typed, and done(result) follows.
// With a passkey there is quick(), which does the same by itself.
function prove(title,means,ready,{label,send,quick,done}){
  const view=modal(title)
  view.root.append(node('p',means))
  if(!ready)return view.root.append(node('p','This takes a password, which isn’t set up yet. See Sign-in in the README.'))
  const form=node('form','','unlock'), wrong=node('p','','problem'), go=node('button',label,'bubble-button'), fast=node('button','Use a passkey','bubble-button bubble-button--primary')
  const field=(label,input,more)=>{
    const box=node('label',label)
    Object.assign(input,{required:true,...more})
    box.append(input)
    return box
  }
  // Password managers file a password under a name.
  const account=node('input','','sr-only'), password=node('input',''), code=node('input','')
  Object.assign(account,{name:'username',autocomplete:'username',value:'SignalLab',readOnly:true,tabIndex:-1})
  account.setAttribute('aria-hidden','true')
  wrong.setAttribute('role','alert')
  wrong.hidden=true
  async function attempt(act,secret=true){
    if(go.disabled)return
    go.disabled=fast.disabled=true
    wrong.hidden=true
    try{
      if(secret)await verify()
      const result=await act()
      if(view.alive())view.close()
      return done(result)
    }catch(err){
      if(!view.alive())return
      wrong.textContent=problem(err)
      wrong.hidden=false
    }
    go.disabled=fast.disabled=false
    return true
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(!await attempt(()=>send({password:password.value,code:code.value})))return
    code.value=''
    code.focus()
  }
  if(quick){
    fast.type='button'
    // What a passkey signs is of no use to another program.
    fast.onclick=()=>attempt(quick,false)
    form.append(fast,node('p','or','or'))
  }else go.classList.add('bubble-button--primary')
  form.append(account,field('Password',password,{type:'password',autocomplete:'current-password'}),
    field('New code',code,{autocomplete:'one-time-code',inputMode:'numeric',maxLength:20,spellcheck:false}),wrong,go)
  view.root.append(form)
  ;(quick?fast:password).focus()
}
// Turn a switch on. done is called with how things stand then.
function unlock(name,{login,passkeys},done){
  const {title,means}=SWITCHES[name], turn=answer=>api('access/switch',{name,on:true,...answer})
  prove('Turn on '+title.toLowerCase(),means,login,{label:'Turn on',send:turn,done,
    quick:usable&&passkeys.length&&(async()=>turn({passkey:await use((await api('access/challenge',{name})).challenge)}))})
}
const enroll=done=>prove('Add a passkey','A passkey signs you in, and turns on features, with your fingerprint, your face or your device’s passcode.',true,
  {label:'Continue',send:async answer=>api('access/passkey/add',{passkey:await make(await api('access/passkey/ask',answer))}),done})

export default {id:'access',title:'Access',icon:'shield',className:'access',size:[4,3],mount(root,ctx){
  const ref=build(root,`
    <p class="access-note" data-ref="note" role="status" hidden></p>
    <div class="access-body" data-ref="body" data-side="features">
      <section class="features" data-ref="features" aria-label="Features"></section>
      <section class="browsers" aria-label="Browsers">
        <h3>Signed in</h3>
        <div class="items" data-ref="browsers"><p>Loading…</p></div>
      </section>
    </div>`)
  let data=null, alive=true, asked=0
  ctx.heading.append(pills('Show',SIDES,'features',key=>{ref('body').dataset.side=key},'track sides'))

  function say(text=''){
    ref('note').textContent=text
    ref('note').hidden=!text
  }
  // The page's apps, and the terminal's styles, were settled when it was loaded.
  async function changed(name,found){
    data=found
    render()
    if(name==='file-writes')emit('files')
    if(name!=='terminal')return
    // Load only a page that comes from the server.
    try{await verify();location.reload()}
    catch(err){if(alive)say(problem(err))}
  }
  const rows=Object.entries(SWITCHES).map(([name,{icon:picture,title,about}])=>{
    const row=node('button','','bubble-tile bubble-tile--soft feature'), mark=node('i',''), words=node('span','','cut')
    icon(mark,picture)
    words.append(title,node('small',about,'cut'))
    row.append(mark,words,node('span','','flip'))
    row.setAttribute('role','switch')
    row.setAttribute('aria-label',title)
    row.title=about
    row.disabled=true
    row.onclick=async()=>{
      say()
      if(!data.switches[name])return unlock(name,data,found=>changed(name,found))
      row.disabled=true
      try{await changed(name,await api('access/switch',{name,on:false}))}
      catch(err){if(alive){say(problem(err));render()}}
    }
    ref('features').append(row)
    return ()=>{
      row.disabled=false
      row.setAttribute('aria-checked',data.switches[name])
    }
  })
  // A row with a name, something about it in a long and a short form, and a button.
  function entry(name,about,label,act){
    const row=node('div','','browser'), words=node('span','','cut'), button=node('button','','bubble-button'), mark=node('i',''), small=node('small','','cut')
    icon(mark,'close')
    small.append(...worded(about))
    words.append(name,small)
    words.title=name+', '+about[0]
    button.append(mark,node('span',label))
    button.setAttribute('aria-label',label+' '+name)
    button.title=label
    button.onclick=async()=>{
      say()
      button.disabled=true
      try{await act()}
      catch(err){
        if(alive)say(problem(err))
      }
      if(alive)load()
    }
    row.append(node('i','','dot'),words,button)
    return row
  }
  function browser(one){
    const until=one.ends&&new Date(one.ends*1000).toLocaleDateString('en-US',{timeZone:live.stats?.zone,month:'short',day:'numeric'})
    const used=one.here?'This browser':one.seen?'Used '+short(since(one.seen)):'', about=[used,until?'until '+until:'While it is open'].filter(Boolean).join(' · ')
    const row=entry(one.name,[about,used||'While it is open'],'Sign out',async()=>{
      await api('access/signout',{id:one.id})
      if(!one.here)return
      delete localStorage.session
      delete localStorage.proof
      location.replace('/signin.html')
      await new Promise(()=>{})
    })
    if(one.here)row.classList.add('here')
    return row
  }
  const short=text=>text.replace(/^(To|Yes)/,s=>s.toLowerCase())
  const passkey=one=>entry(one.name,['Added '+short(since(one.made))+(one.seen?' · used '+short(since(one.seen)):''),one.seen?'Used '+short(since(one.seen)):'Not used yet'],'Remove',
    ()=>api('access/passkey/remove',{id:one.id}))
  // Passkeys need a password first, and an address with a name.
  function keys(){
    if(!data.login||!usable&&!data.passkeys.length)return []
    const add=node('button','','adder'), plus=node('i','')
    icon(plus,'plus')
    add.append(plus,node('span','Add a passkey'))
    add.onclick=()=>{say();enroll(()=>alive&&load())}
    return [node('h4','Passkeys'),...data.passkeys.map(passkey),...usable?[add]:[]]
  }
  function render(){
    for(const show of rows)show()
    ref('browsers').replaceChildren(...data.devices.map(browser),...keys())
  }
  async function load(){
    const turn=++asked
    try{
      const found=await api('access')
      if(!alive||turn!==asked)return
      data=found
      render()
    }catch(err){if(alive&&turn===asked&&err.status!==403)say(problem(err))}
  }
  const stop=watch('access',load)
  return ()=>{alive=false;stop()}
}}
