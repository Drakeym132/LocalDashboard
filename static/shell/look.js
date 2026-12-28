// The scene behind the page and the light or dark appearance, with the slider that moves through the day.
import {$} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {live} from '/shell/live.js'
import {save,settings} from '/shell/settings.js'
import {scene} from '/shell/art.js'

// The scene follows the server's clock unless a preset or the slider holds it at an hour.
// By default, light and dark follow the scene.
const HOURS={dawn:6.6,day:12,dusk:18.2,night:23}
const systemDark=matchMedia('(prefers-color-scheme: dark)')
let sliding=false, frame=0
export function look(){
  const now=new Date(Date.now()+live.offset)
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:live.stats?.zone,hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(now)
  const [h,m]=['hour','minute'].map(type=>+parts.find(p=>p.type===type).value)
  const held=HOURS[settings.scene]??parseFloat(settings.scene), current=isNaN(held), hour=current?h+m/60:held
  const place=settings.place||'lake', night=scene.isNight(hour,place), theme=settings.theme
  const dark=theme==='dark'||(theme==='system'?systemDark.matches:theme!=='light'&&night)
  const root=document.documentElement
  const changed=root.classList.contains('dark')!==dark
  root.classList.toggle('dark',dark)
  root.classList.toggle('night',night)
  scene.set(hour,place,sliding)
  root.style.setProperty('--scene-tint',scene.tint())
  const minutes=Math.round(hour*60), label=dayTime(minutes)
  $('hour').value=minutes
  $('hour').setAttribute('aria-valuetext',label)
  $('hour-label').textContent=label
  $('live').setAttribute('aria-pressed',current)
  if(changed)emit('redraw')
}
systemDark.onchange=look
on('status',fresh=>{if(fresh)look()})
on('settings',keys=>{
  // Repaint at most once a frame while dragging.
  if(keys.some(key=>['place','scene','theme','hours'].includes(key)))frame||=requestAnimationFrame(()=>{frame=0;look()})
  if(keys.includes('hours')||keys.includes('temp'))emit('redraw')
})
function dayTime(minutes){
  const h=Math.floor(minutes/60)%24, m=String(minutes%60).padStart(2,'0')
  return settings.hours==='24'?String(h).padStart(2,'0')+':'+m:(h%12||12)+':'+m+(h<12?' AM':' PM')
}
$('hour').oninput=()=>{
  sliding=true
  save({scene:String($('hour').value/60)})
  $('hour-label').textContent=dayTime(+$('hour').value)
}
$('hour').onchange=()=>{sliding=false;look()}
$('hour').onpointerenter=$('hour').onfocus=()=>scene.preload(settings.place)
$('live').onclick=()=>save({scene:'live'})
