// The clock and the toolbar: date, system details, and a notice while the server can't be reached.
import {$,fact,node} from '/shell/ui.js'
import {on} from '/shell/hub.js'
import {live,REACH,uptime} from '/shell/live.js'
import {settings} from '/shell/settings.js'
import {modal} from '/shell/modal.js'

function clock() {
  const stats=live.stats
  if (!stats || !live.online) return
  const date=new Date(Date.now()+live.offset)
  const use12=settings.hours!=='24'
  const options={timeZone:stats.zone,hour:use12?'numeric':'2-digit',minute:'2-digit',hourCycle:use12?'h12':'h23'}
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-US',options).formatToParts(date).map(p=>[p.type,p.value]))
  $('time').textContent=values.hour+':'+values.minute
  $('meridiem').textContent=(values.dayPeriod||'').toLowerCase()
  $('date').textContent=date.toLocaleDateString('en-US',{timeZone:stats.zone,weekday:'long',month:'long',day:'numeric',year:'numeric'})
}
on('status',fresh=>{
  if(fresh)clock()
  // System status says when the server is online, but that card may not be on the page. So say here when it isn't.
  if(live.online)$('notice').replaceChildren()
  else if(!$('notice').firstChild){
    const pill=node('div','','control control--static')
    pill.title=REACH.offline
    pill.append(node('span','Offline','reach offline'))
    $('notice').append(pill)
  }
})
on('redraw',clock)
setInterval(clock,500)

$('info').onclick=()=>{
  const {root}=modal('System details'), stats=live.stats
  if(!stats)return root.append(node('p','Waiting for server…'))
  for(const [name,value] of Object.entries({
    Hostname:stats.name,Uptime:uptime(),'Operating system':stats.os,'Time zone':stats.zone,
    'GPU memory':stats.gpu?stats.gpu.used+' / '+stats.gpu.total+' MiB':'Unavailable',
    'Network interface':stats.interface || 'Unavailable','Disk mount':'/','Sample interval':'3 seconds','Chart window':'Up to 3 minutes'
  })){
    root.append(fact(name,value))
  }
}
