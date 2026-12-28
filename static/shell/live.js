// The server's latest readings, which it sends every 3 seconds.
import {emit,on} from '/shell/hub.js'
import {watch} from '/shell/stream.js'

// stats is null until the first reading. offset is the server's clock minus this one's, in milliseconds.
export const live = {stats:null, offset:0, online:false}
export function start(){
  on('lost',()=>{live.online=false;emit('status',false)})
  watch('status',(stats,now)=>{
    // The server answers but has stopped taking readings.
    const fresh=live.online=now-stats.sample<=12
    if(fresh){live.stats=stats;live.offset=now*1000-Date.now()}
    emit('status',fresh)
  })
}
