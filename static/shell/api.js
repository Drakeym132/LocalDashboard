// The session from signing in. localStorage is kept apart for each port, so programs on other ports can't read it.
export const session=()=>({Authorization:'Bearer '+localStorage.session})
// The answer to a question that only the server which signed this browser in can give, to compare with the one received.
// Once the tunnel drops, any program can take its port. It is sent the session, but never localStorage.proof.
export async function proof(question){
  const bytes=text=>new TextEncoder().encode(text), hash={name:'HMAC',hash:'SHA-256'}
  const key=await crypto.subtle.importKey('raw',bytes(localStorage.proof),hash,false,['sign'])
  return [...new Uint8Array(await crypto.subtle.sign(hash,key,bytes(question)))].map(b=>b.toString(16).padStart(2,'0')).join('')
}
// Requests to the server. Passing data makes it a POST. If the server refuses, the error has its status.
export async function api(path, data, extra) {
  const options = {signal:AbortSignal.timeout(10000), cache:'no-store', headers:session(), ...extra}
  if(data) Object.assign(options, {method:'POST', headers:{...session(),'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify(data)})
  const result=await fetch('/api/'+path, options)
  const json=await result.json()
  if(!result.ok) throw Object.assign(new Error(json.error || 'Request failed. Check your SSH connection.'), {status:result.status})
  return json
}
// True when preview.py is serving the page, with sample readings and no Codex.
export const preview='preview' in document.documentElement.dataset
