// The server's latest readings, which it sends every 3 seconds.
import {home} from '/shell/api.js'
import {emit,on} from '/shell/hub.js'
import {watch} from '/shell/stream.js'

// stats is null until the first reading. offset is the server's clock minus this one's, in milliseconds.
export const live = {stats:null, offset:0, online:false}
// How long the server has been up, such as 3d 4h 5m.
export function uptime(){
  const {stats,offset}=live, mins=Math.floor((stats.uptime+(Date.now()+offset)/1000-stats.sample)/60)
  return (mins>=1440?Math.floor(mins/1440)+'d ':'')+Math.floor(mins%1440/60)+'h '+mins%60+'m'
}
export const REACH={online:'Updated every 3 seconds',offline:home?'Last known values. The server isn’t answering.':'Last known values. If this lasts, open SignalLab.command again.'}
export function start(){
  on('lost',()=>{live.online=false;emit('status',false)})
  watch('status',(stats,now)=>{
    // The server answers but has stopped taking readings.
    const fresh=live.online=now-stats.sample<=12
    if(fresh){live.stats=stats;live.offset=now*1000-Date.now()}
    emit('status',fresh)
  })
}
