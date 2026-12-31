// True where a password signs a browser in, which is on the home network and in the preview. Otherwise the page came through the launcher's tunnel.
export const home='login' in document.documentElement.dataset
// The session from signing in. localStorage is kept apart for each port, so programs on other ports can't read it.
export const session=()=>({Authorization:'Bearer '+localStorage.session})
// The answer to a question that only the server which signed this browser in can give, to compare with the one received.
// Once the tunnel drops, any program can take its port. It is sent the session, but never localStorage.proof.
export async function proof(question){
  const bytes=text=>new TextEncoder().encode(text), hash={name:'HMAC',hash:'SHA-256'}
  const key=await crypto.subtle.importKey('raw',bytes(localStorage.proof),hash,false,['sign'])
  return [...new Uint8Array(await crypto.subtle.sign(hash,key,bytes(question)))].map(b=>b.toString(16).padStart(2,'0')).join('')
}
export const outdated=(home?'Sign in':'Open SignalLab.command')+' again, since this sign-in is from before an update.'
export const stranger='Something other than your server answered. Close this page'+(home?'.':' and open SignalLab.command again.')
// Call this right before sending anything private. It throws unless the server that signed this browser in is the one answering.
export async function verify(){
  if(!localStorage.proof)throw Error(outdated)
  const question='proof/'+crypto.randomUUID()
  let answer
  try{answer=await api(question)}
  // Not even JSON came back.
  catch(err){throw err instanceof SyntaxError?Error(stranger):err}
  if(answer?.proof!==await proof(question))throw Error(stranger)
}
// Requests to the server. Passing data makes it a POST. If the server refuses, the error has its status.
export async function api(path, data, extra) {
  const options = {signal:AbortSignal.timeout(10000), cache:'no-store', headers:session(), ...extra}
  if(data) Object.assign(options, {method:'POST', headers:{...session(),'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify(data)})
  const result=await fetch('/api/'+path, options)
  const json=await result.json()
  if(!result.ok) throw Object.assign(new Error(json.error || 'Request failed. Check your connection.'), {status:result.status})
  return json
}
// True when preview.py is serving the page, with sample readings and no Codex.
export const preview='preview' in document.documentElement.dataset
