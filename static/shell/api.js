// The session from signing in. localStorage is kept apart for each port, so programs on other ports can't read it.
export const session=()=>({Authorization:'Bearer '+localStorage.session})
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
