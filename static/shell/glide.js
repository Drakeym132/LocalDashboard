// Slides and resizes cards from where they were to where a change to the layout puts them.
// Width and height are animated for real, so that a card's contents reflow rather than stretch.
import {emit} from '/shell/hub.js'

const DURATION=260, EASING='cubic-bezier(.2,.8,.2,1)'
const running=new WeakMap()  // By element: the animations started here that may still be going.
let sizing=0, drawing=0

// Where an element shows now, part way through an animation too, or nothing if it isn't on the page.
function boxOf(el){
  const box=el.isConnected&&el.getBoundingClientRect()
  return box&&box.width&&box.height?box:null
}
// Charts repaint at the size they have, once a frame while any card is changing size, and once more after the last has.
function draw(){
  drawing=sizing?requestAnimationFrame(draw):0
  emit('redraw')
}
// A slide and a change of size are separate animations, because the browser can run a slide on its own without laying the
// page out again, and it stays smooth while a card that is changing size is drawn more slowly.
function start(el,from,to,resizes){
  const animation=el.animate([from,to],{duration:DURATION,easing:EASING})
  running.set(el,[...running.get(el)||[],animation])
  if(!resizes)return
  sizing++
  drawing||=requestAnimationFrame(draw)
  // A cancelled animation rejects.
  const done=()=>{sizing--}
  animation.finished.then(done,done)
}
// Run change, which lays the page out again at once, and move these elements smoothly to where it put them.
export function glide(elements,change){
  if(matchMedia('(prefers-reduced-motion:reduce)').matches)return change()
  // Measure before cancelling, so that an interrupted element carries on from where it shows.
  const before=elements.map(boxOf)
  for(const el of elements){
    for(const animation of running.get(el)||[])animation.cancel()
    running.delete(el)
  }
  change()
  // Measure them all before animating any, since one animation's size can move the next element.
  const after=elements.map(boxOf)
  elements.forEach((el,i)=>{
    const old=before[i], box=after[i], moved=side=>Math.abs(old[side]-box[side])>.5
    if(!box)return
    if(!old)return start(el,{opacity:0,scale:.97},{opacity:1,scale:1})
    if(moved('left')||moved('top'))start(el,{translate:(old.left-box.left)+'px '+(old.top-box.top)+'px'},{translate:'0 0'})
    if(moved('width')||moved('height'))start(el,{width:old.width+'px',height:old.height+'px'},{width:box.width+'px',height:box.height+'px'},true)
  })
}
