// The server's latest readings, fetched every 3 seconds.
import {api} from '/shell/api.js'
import {emit} from '/shell/hub.js'

// stats is null until the first reading. offset is the server's clock minus this one's, in milliseconds.
export const live = {stats:null, offset:0, online:false}
export async function refresh(){
  let fresh=false
  try{
    const next=await api('status')
    if(!next.sample || next.now-next.sample>12)throw Error('No data')
    live.stats=next;live.offset=next.now*1000-Date.now()
    fresh=live.online=true
  }catch{
    live.online=false
  }
  emit('status',fresh)
  setTimeout(refresh,3000)
}
