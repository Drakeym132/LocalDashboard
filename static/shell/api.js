// Requests to the server. Passing data makes it a POST.
export async function api(path, data) {
  const options = {signal:AbortSignal.timeout(10000), cache:'no-store'}
  if(data) Object.assign(options, {method:'POST', headers:{'Content-Type':'application/json','X-Dashboard':'1'},body:JSON.stringify(data)})
  const result=await fetch('/api/'+path, options)
  const json=await result.json()
  if(!result.ok) throw new Error(json.error || 'Request failed. Check your SSH connection.')
  return json
}
// True when preview.py is serving the page, with sample readings and no Codex.
export const preview='preview' in document.documentElement.dataset
