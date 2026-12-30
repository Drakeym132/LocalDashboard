// The one stream of events from the server, which carries every topic something on the page is watching.
//
// Browsers allow six connections to a server across all their tabs, and each stream holds one.
// So the page has a single stream, and none while it is hidden.
import {session} from '/shell/api.js'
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
    update()
  }
}
// Wait a moment, since cards start and stop together.
function update(){
  if(queued)return
  queued=true
  setTimeout(()=>{
    queued=false
    // Not until now, since a card that opens as the last one watching a topic closes gets its value from here.
    for(const topic of Object.keys(latest))if(!watchers[topic])delete latest[topic]
    if((document.hidden?'':Object.keys(watchers).sort().join())!==topics)connect()
  },0)
}
function connect(){
  clearTimeout(retry)
  clearTimeout(quiet)
  source?.abort()
  source=null
  topics=document.hidden?'':Object.keys(watchers).sort().join()
  if(topics)follow(source=new AbortController(),topics)
}
// EventSource can't send the session, so read the events from a request.
async function follow(mine,names){
  listen()
  try{
    const answer=await fetch('/api/events/'+names,{headers:session(),signal:mine.signal,cache:'no-store'})
    if(answer.status===403){
      clearTimeout(quiet)
      emit('lost')
      return emit('signedout')
    }
    if(!answer.ok)throw Error('No events')
    const reader=answer.body.getReader(), decoder=new TextDecoder()
    let text=''
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      text+=decoder.decode(value,{stream:true})
      // An event ends with an empty line, and one may arrive in parts.
      const events=text.split('\n\n')
      text=events.pop()
      for(const event of events)if(source===mine&&event.startsWith('data: '))receive(JSON.parse(event.slice(6)))
    }
  }catch{}
  // It was closed on purpose, to change topics or because the page is hidden.
  if(source!==mine)return
  clearTimeout(quiet)
  emit('lost')
  retry=setTimeout(connect,3000)
}
function receive({topic,data,now}){
  listen()
  if(!watchers[topic])return
  latest[topic]=[data,now]
  for(const fn of [...watchers[topic]])fn(data,now)
}
// A tunnel can hang without closing. Readings come every 3 seconds, so a long silence means that it has.
function listen(){
  clearTimeout(quiet)
  quiet=setTimeout(()=>{emit('lost');connect()},12000)
}
document.addEventListener('visibilitychange',update)
