// The Glass tile adjusts how solid each layer is, and how much of the scene's color it takes on.
// The defaults come from glass.css, which Save as default rewrites when running preview.py.
import {$,node} from '/shell/ui.js'
import {api,preview} from '/shell/api.js'

const LAYERS={card:'Cards',tile:'Tiles',pill:'Buttons',menu:'Menu buttons'}
let glass=JSON.parse(localStorage.glass||'{}')
const knobs=[]
for(const [layer,title] of Object.entries(LAYERS)){
  document.querySelector('.knobs').append(node('span',title))
  for(const kind of ['frost','tint']){
    const input=node('input','',kind), key=layer+'-'+kind
    const usual=Math.round(getComputedStyle(document.documentElement).getPropertyValue('--'+key)*100)
    input.type='range'
    input.setAttribute('aria-label',title+' '+kind)
    input.oninput=()=>{
      glass[key]=+input.value
      localStorage.glass=JSON.stringify(glass)
      applyGlass()
    }
    knobs.push({input,key,usual})
    document.querySelector('.knobs').append(input)
  }
}
function applyGlass(){
  for(const {input,key,usual} of knobs){
    const value=glass[key]??usual
    input.value=value
    input.title=value+'%'
    document.documentElement.style.setProperty('--'+key,value/100)
  }
  $('glass-save').textContent='Save as default'
  $('glass-save').disabled=knobs.every(({input,usual})=>+input.value===usual)
}
$('glass-reset').onclick=()=>{glass={};localStorage.removeItem('glass');applyGlass()}
$('glass-save').hidden=!preview
$('glass-save').onclick=async()=>{
  const values=Object.fromEntries(knobs.map(({input,key})=>[key,+input.value]))
  try{
    await api('glass',values)
    for(const knob of knobs)knob.usual=values[knob.key]
    glass={}
    localStorage.removeItem('glass')
    applyGlass()
    $('glass-save').textContent='Saved'
  }catch{$('glass-save').textContent='Could not save'}
}
const tuner=$('tuner')
function placeTuner(x,y){
  tuner.style.left=Math.max(8,Math.min(innerWidth-tuner.offsetWidth-8,x))+'px'
  tuner.style.top=Math.max(8,Math.min(innerHeight-tuner.offsetHeight-8,y))+'px'
  tuner.style.right=tuner.style.bottom='auto'
}
function showTuner(open){
  tuner.hidden=!open
  $('glass').setAttribute('aria-expanded',open)
  if(open&&localStorage.glassAt)placeTuner(...JSON.parse(localStorage.glassAt))
}
function toggleTuner(open){localStorage.glassOpen=open;showTuner(open)}
$('glass').onclick=()=>toggleTuner(tuner.hidden)
$('glass-close').onclick=()=>{toggleTuner(false);$('glass').focus()}
tuner.querySelector('header').onpointerdown=e=>{
  if(e.target.closest('button'))return
  const bar=e.currentTarget, box=tuner.getBoundingClientRect(), dx=e.clientX-box.left, dy=e.clientY-box.top
  bar.setPointerCapture(e.pointerId)
  bar.onpointermove=e=>placeTuner(e.clientX-dx,e.clientY-dy)
  bar.onlostpointercapture=()=>{
    bar.onpointermove=null
    const {left,top}=tuner.getBoundingClientRect()
    localStorage.glassAt=JSON.stringify([left,top])
  }
}
applyGlass()
// Open it from the start where it fits beside the cards.
showTuner(localStorage.glassOpen?localStorage.glassOpen==='true':innerWidth>=1910)
// Keep it inside the window.
addEventListener('resize',()=>{if(!tuner.hidden)showTuner(true)})
