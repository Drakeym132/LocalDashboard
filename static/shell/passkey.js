// Making and using passkeys, for the sign-in page and the Access card. Each signs a challenge from the server.
const pack=buffer=>btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unpack=text=>Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
// A passkey belongs to a name, so there are none at an address made of numbers.
export const usable=Boolean(window.PublicKeyCredential&&isSecureContext)&&!/^([\d.]+|\[.*)$/.test(location.hostname)
const reasons={NotAllowedError:'That was canceled or took too long. Try again.',InvalidStateError:'This device already has a passkey for the dashboard.',
  SecurityError:'This browser doesn’t allow passkeys at this address.',NotSupportedError:'This device can’t make a passkey that works here.'}
const explain=err=>{throw reasons[err.name]?Object.assign(Error(reasons[err.name]),{status:400}):err}
// Ask for a passkey. The answer goes to the server as passkey.
export async function use(challenge){
  const {id,response}=await navigator.credentials.get({publicKey:{challenge:unpack(challenge),rpId:location.hostname,userVerification:'required',timeout:120000}}).catch(explain)
  return {id,client:pack(response.clientDataJSON),data:pack(response.authenticatorData),signature:pack(response.signature)}
}
// Make a passkey, unless this device has one of those known. user is what it is filed under.
export async function make({challenge,user,known}){
  const {id,response}=await navigator.credentials.create({publicKey:{
    challenge:unpack(challenge),rp:{id:location.hostname,name:'SignalLab'},user:{id:unpack(user),name:'SignalLab',displayName:'SignalLab dashboard'},
    pubKeyCredParams:[{type:'public-key',alg:-7}],excludeCredentials:known.map(id=>({type:'public-key',id:unpack(id)})),
    authenticatorSelection:{residentKey:'required',userVerification:'required'},attestation:'none',timeout:120000}}).catch(explain)
  return {id,client:pack(response.clientDataJSON),data:pack(response.getAuthenticatorData())}
}
