// The card layout and display settings. The server keeps them, so every browser shows the same dashboard.
// What belongs to one window, such as the open chat or a chart's range, stays in localStorage.
import {api} from '/shell/api.js'
import {emit} from '/shell/hub.js'
import {watch} from '/shell/stream.js'

// Current values by key: tiles, glass, place, scene, theme, hours and temp. A missing one has its default.
// Read from it freely, but change it with save.
export const settings={}
// What the server last said, then changes on their way to it, then changes yet to be sent.
let stored={}, sending=null, waiting={}, revision=-1, timer

// Change some settings now and on the server soon after. null returns one to its default.
export function save(changes){
  Object.assign(waiting,changes)
  merge()
  // A slider makes many changes a second, so send them together.
  timer||=setTimeout(send,250)
}
async function send(){
  clearTimeout(timer)
  timer=0
  if(sending||!Object.keys(waiting).length)return
  sending=waiting
  waiting={}
  let answer
  try{answer=await api('settings',sending,{keepalive:true})}
  catch(err){
    // If the server refused the changes, drop them. If it didn't answer, keep them until it is back.
    if(!err.status)waiting={...sending,...waiting}
  }
  sending=null
  if(answer){take(answer);send()}
  else merge()
}
function take(data){
  // An answer and an event can arrive in either order.
  if(data.revision<revision)return merge()
  revision=data.revision
  stored=data.values
  merge()
}
// Bring settings up to date and signal which changed.
function merge(){
  const next={...stored,...sending,...waiting}
  const changed=[...new Set([...Object.keys(settings),...Object.keys(next)])]
    .filter(key=>JSON.stringify(settings[key]??null)!==JSON.stringify(next[key]??null))
  for(const key of changed){
    if(next[key]==null)delete settings[key]
    else settings[key]=next[key]
  }
  if(changed.length)emit('settings',changed)
}
// Settings were once kept in the browser. The first browser to open the page gives the server its own.
function adopt(){
  const old={}
  for(const key of ['place','scene','theme','hours','temp'])if(localStorage[key])old[key]=localStorage[key]
  for(const key of ['tiles','glass'])try{old[key]=JSON.parse(localStorage[key])}catch{}
  if(Object.keys(old).length)save(old)
}
export async function load(){
  try{
    take(await api('settings'))
    if(!revision)adopt()
  }catch{}  // The stream brings them when the server answers.
  watch('settings',data=>{take(data);send()})
  addEventListener('pagehide',send)
}
