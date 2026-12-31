// Sign in with the launcher's token, which follows the # in the address, or on the home network with a passkey, or a password and a code.
// Each is traded for a session, kept in this address's own storage.
import {usable,use} from '/shell/passkey.js'

const $=id=>document.getElementById(id)
const home='login' in document.documentElement.dataset
const say=(text,wrong=false)=>{$('message').textContent=text;$('message').classList.toggle('wrong',wrong)}
async function post(data){
  const answer=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify(data)})
  const found=await answer.json()
  return answer.ok?found:{error:found.error||'The server refused this.'}
}
// Returns what went wrong, or nothing.
async function trade(data){
  const found=await post(data)
  if(found.error)return found.error
  // The session last, because other tabs reload when it changes.
  localStorage.proof=found.proof
  localStorage.session=found.session
}
async function follow(){
  const token=location.hash.slice(1)
  if(!token)return
  // Take the token out of the address and the history.
  history.replaceState(null,'',location.pathname)
  say('Signing in…')
  try{
    // A used link is no trouble in a browser that is already signed in.
    if(!await trade({token})||(await fetch('/api/status',{headers:{Authorization:'Bearer '+localStorage.session}})).ok)location.replace('/')
    else say("This sign-in link no longer works. If you didn't use it yourself, another program on this Mac may have. Open SignalLab.command again, which ends any other session.",true)
  }catch{say('The server did not answer. Check that SignalLab.command is still connected.',true)}
}
// Try to sign in while the buttons are off. attempt returns what went wrong, or nothing.
async function enter(attempt){
  if($('enter').disabled)return
  $('enter').disabled=$('passkey').disabled=true
  say('Signing in…')
  let wrong
  try{wrong=await attempt()}
  catch(err){wrong=err.status?err.message:'The server did not answer. Check that you are on your home network.'}
  if(!wrong)return location.replace('/')
  $('enter').disabled=$('passkey').disabled=false
  say(wrong,true)
  return true
}
$('form').onsubmit=async e=>{
  e.preventDefault()
  if(!await enter(()=>trade({password:$('password').value,code:$('code').value})))return
  $('code').value=''
  $('code').focus()
}
$('passkey').onclick=()=>enter(async()=>{
  const {challenge,error}=await post({passkey:true})
  return error||trade({passkey:await use(challenge)})
})
const quick=usable&&'passkeys' in document.documentElement.dataset
$('quick').hidden=!quick
$('form').hidden=!home
if(!home)say('Open SignalLab.command on your Mac. It opens a new page, signed in over SSH.')
else if(!location.hash)$(quick?'passkey':'password').focus()
// A new link opened in a tab that already shows this page changes only the part after the #.
addEventListener('hashchange',follow)
follow()
