// Trade the launcher's token, which follows the # in the address, for a session, kept in this address's own storage.
const say=text=>{document.getElementById('message').textContent=text}
async function signIn(){
  const token=location.hash.slice(1)
  if(!token)return
  // Take the token out of the address and the history.
  history.replaceState(null,'',location.pathname)
  say('Signing in…')
  try{
    const answer=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify({token})})
    if(answer.ok){
      const {session,proof}=await answer.json()
      // The session last, because other tabs reload when it changes.
      localStorage.proof=proof
      localStorage.session=session
    }
    // A used link is no trouble in a browser that is already signed in.
    if(answer.ok||(await fetch('/api/status',{headers:{Authorization:'Bearer '+localStorage.session}})).ok)location.replace('/')
    else say("This sign-in link no longer works. If you didn't use it yourself, another program on this Mac may have. Open SignalLab.command again, which ends any other session.")
  }catch{say('The server did not answer. Check that SignalLab.command is still connected.')}
}
// A new link opened in a tab that already shows this page changes only the part after the #.
addEventListener('hashchange',signIn)
signIn()
