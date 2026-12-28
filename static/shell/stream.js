// The one stream of events from the server, which carries every topic something on the page is watching.
//
// Browsers allow six connections to a server across all their tabs, and each stream holds one.
// So the page has a single stream, and none while it is hidden.
import {emit} from '/shell/hub.js'

const watchers={}, latest={}  // By topic: the functions to call, and the arguments they were last given.
let source=null, topics='', retry, quiet, queued=false

// Call fn(data, now) with the topic's current value and then each new one. now is the server's clock in seconds.
// Returns a function that stops watching.
export function watch(topic,fn){
  (watchers[topic]||=new Set()).add(fn)
  if(latest[topic])fn(...latest[topic])
  update()
  return ()=>{
    watchers[topic]?.delete(fn)
    if(watchers[topic]?.size)return
    delete watchers[topic]
    delete latest[topic]
    update()
  }
}
// Wait a moment, since cards start and stop together.
function update(){
  if(queued)return
  queued=true
  setTimeout(()=>{
    queued=false
    if((document.hidden?'':Object.keys(watchers).sort().join())!==topics)connect()
  },0)
}
function connect(){
  clearTimeout(retry)
  clearTimeout(quiet)
  source?.close()
  source=null
  topics=document.hidden?'':Object.keys(watchers).sort().join()
  if(!topics)return
  source=new EventSource('/api/events/'+topics)
  source.onmessage=e=>{
    listen()
    const {topic,data,now}=JSON.parse(e.data)
    if(!watchers[topic])return
    latest[topic]=[data,now]
    for(const fn of [...watchers[topic]])fn(data,now)
  }
  source.onerror=()=>{
    emit('lost')
    // The browser reconnects by itself unless the server refused.
    if(source?.readyState===EventSource.CLOSED){
      clearTimeout(retry)
      retry=setTimeout(connect,3000)
    }
  }
  listen()
}
// A tunnel can hang without closing. Readings come every 3 seconds, so a long silence means that it has.
function listen(){
  clearTimeout(quiet)
  quiet=setTimeout(()=>{emit('lost');connect()},12000)
}
document.addEventListener('visibilitychange',update)
