// Access: the switches for what may change the server, and the browsers that are signed in.
// Turning a switch on asks for the password and a new code. Turning one off, or signing a browser out, happens at once.
// The heading switches between the two, and a card with room for both shows both.
import {build,icon,node,pills,since,worded} from '/shell/ui.js'
import {api,verify} from '/shell/api.js'
import {emit} from '/shell/hub.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {watch} from '/shell/stream.js'

// What each switch allows, and what that means for whoever is signed in. process-control has nothing to switch yet.
const SWITCHES={
  'file-writes':{icon:'folder',title:'Change files',about:'Upload, rename, trash',means:'Whoever is signed in can upload files to your Files folder, rename them and move them to the trash.'},
  terminal:{icon:'terminal',title:'Terminal',about:'Run commands',means:'Whoever is signed in can do all that your account on the server can, including turning on everything else here.'},
  'fan-control':{icon:'fan',title:'Fan control',about:'Set fan speeds',means:'Whoever is signed in can set fan speeds. If the server gets hot, the fans go back by themselves.'}
}
const SIDES={features:'Features',browsers:'Browsers'}
const problem=err=>err.status?err.message:err.name==='TimeoutError'||err instanceof TypeError?'Could not reach the server.':err.message

// Ask for the password and a code, and turn a switch on with them. done is called with how things stand then.
function unlock(name,ready,done){
  const {title,means}=SWITCHES[name], view=modal('Turn on '+title.toLowerCase())
  view.root.append(node('p',means))
  if(!ready)return view.root.append(node('p','This takes a password, which isn’t set up yet. See Sign-in in the README.'))
  const form=node('form','','unlock'), wrong=node('p','','problem'), go=node('button','Turn on','bubble-button bubble-button--primary')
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
  form.append(account,field('Password',password,{type:'password',autocomplete:'current-password'}),
    field('New code',code,{autocomplete:'one-time-code',inputMode:'numeric',maxLength:20,spellcheck:false}),wrong,go)
  form.onsubmit=async e=>{
    e.preventDefault()
    if(go.disabled)return
    go.disabled=true
    wrong.hidden=true
    try{
      await verify()
      const found=await api('access/switch',{name,on:true,password:password.value,code:code.value})
      if(view.alive())view.close()
      return done(found)
    }catch(err){
      if(!view.alive())return
      wrong.textContent=problem(err)
      wrong.hidden=false
      code.value=''
      code.focus()
    }
    go.disabled=false
  }
  view.root.append(form)
  password.focus()
}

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
      if(!data.switches[name])return unlock(name,data.login,found=>changed(name,found))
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
  function browser(one){
    const row=node('div','','browser'+(one.here?' here':'')), words=node('span','','cut'), out=node('button','','bubble-button'), mark=node('i','')
    const until=one.ends&&new Date(one.ends*1000).toLocaleDateString('en-US',{timeZone:live.stats?.zone,month:'short',day:'numeric'})
    const used=one.here?'This browser':one.seen?'Used '+since(one.seen).replace(/^(To|Yes)/,s=>s.toLowerCase()):'', about=[used,until?'until '+until:'While it is open'].filter(Boolean).join(' · ')
    const small=node('small','','cut')
    small.append(...worded([about,used||'While it is open']))
    icon(mark,'close')
    words.append(one.name,small)
    words.title=one.name+', '+about
    out.append(mark,node('span','Sign out'))
    out.setAttribute('aria-label','Sign out '+one.name)
    out.title='Sign out'
    out.onclick=async()=>{
      say()
      out.disabled=true
      try{await api('access/signout',{id:one.id})}
      catch(err){
        if(alive){say(problem(err));load()}
        return
      }
      if(!one.here)return alive&&load()
      delete localStorage.session
      delete localStorage.proof
      location.replace('/signin.html')
    }
    row.append(node('i','','dot'),words,out)
    return row
  }
  function render(){
    for(const show of rows)show()
    ref('browsers').replaceChildren(...data.devices.map(browser))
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
