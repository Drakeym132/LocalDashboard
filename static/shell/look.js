// The scene behind the page and the light or dark appearance. The Appearance card has the slider that moves through the day.
import {emit,on} from '/shell/hub.js'
import {live} from '/shell/live.js'
import {save,settings} from '/shell/settings.js'
import {scene} from '/shell/art.js'

// The scene follows the server's clock unless a preset or the slider holds it at an hour.
// By default, light and dark follow the scene.
const HOURS={dawn:6.6,day:12,dusk:18.2,night:23}
const systemDark=matchMedia('(prefers-color-scheme: dark)')
let sliding=false, frame=0
// The time the scene shows, in minutes and as text, and whether it is the current one.
export const day={minutes:0,label:'',live:true}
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
  day.minutes=Math.round(hour*60)
  day.label=dayTime(day.minutes)
  day.live=current
  emit('day')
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
// Hold the scene at a time of day while the slider moves, and paint it in full once it stops.
export function slide(minutes){
  sliding=true
  save({scene:String(minutes/60)})
}
export function settle(){sliding=false;look()}
export const golive=()=>save({scene:'live'})
// The slider is about to be used.
export const ready=()=>scene.preload(settings.place)
