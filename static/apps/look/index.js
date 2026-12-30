// Appearance: a slider that moves the scene through the day, the scene, light or dark, and units on one side, and the glass on
// the other. The heading switches between the sides, and a card with room for both shows both.
// Each choice is saved on the server.
import {build,icon,node,pills} from '/shell/ui.js'
import {preview} from '/shell/api.js'
import {modal} from '/shell/modal.js'
import {save,settings} from '/shell/settings.js'
import {view} from '/shell/art.js'
import {day,golive,ready,settle,slide} from '/shell/look.js'
import {keepGlass,level,resetLevel,setLevel,usualLevel} from '/shell/glass.js'

const markup=`
  <div class="body" data-ref="body">
    <div class="general" data-ref="general">
      <div class="choice slide day">
        <span>Time</span>
        <input type="range" class="hour" data-ref="hour" min="0" max="1435" step="5" aria-label="Background time of day">
        <button class="value" data-ref="live"></button>
      </div>
    </div>
    <div class="glass">
      <div class="choice layers" data-ref="layers"><span>Glass</span></div>
      <div class="choice slide"><span>Frost</span><input type="range" class="frost" data-ref="frost"><button class="value" data-ref="frost-value"></button></div>
      <div class="choice slide"><span>Tint</span><input type="range" class="tint" data-ref="tint"><button class="value" data-ref="tint-value"></button></div>
    </div>
  </div>`
// Each row of choices has one or more settings, and a setting's first option is its default.
const ROWS={
  Scene:{place:{lake:'Lake',desert:'Desert'}},
  Theme:{theme:{scene:'Match scene',light:'Light',dark:'Dark',system:'System'}},
  Units:{hours:{'12':'12-hour','24':'24-hour'},temp:{C:'°C',F:'°F'}}
}
const NAMES={place:'Scene',theme:'Theme',hours:'Time format',temp:'Temperature'}
const LAYERS={card:'Cards',tile:'Tiles',pill:'Buttons',menu:'Toolbar'}
// What each layer's sample shows over the scene, made of the same glass as the real thing.
const SAMPLES={
  card:'<i class="slab"></i>',
  tile:'<i class="slab whole"></i><i class="bubble-tile"></i>',
  pill:'<i class="slab whole"></i><i class="bubble-button"></i>',
  menu:'<i class="bar"></i>'
}
// The preview can write the current glass to glass.css.
const actions=preview&&{'Save this glass as the default':async()=>{
  try{
    await keepGlass()
    return 'Glass saved as the default'
  }catch(err){modal('Could not save the glass').root.append(node('p',err.message))}
}}
export default {id:'look',title:'Appearance',icon:'sliders',className:'look',size:[5,3],actions:actions||{},mount(root,ctx){
  const ref=build(root,markup), groups={}, pictures=[]
  const chosen=(id,options)=>options[settings[id]]?settings[id]:Object.keys(options)[0]
  for(const [title,parts] of Object.entries(ROWS)){
    const row=node('div','','choice '+title.toLowerCase()), tracks=node('div','','tracks')
    for(const [id,options] of Object.entries(parts)){
      const group=pills(NAMES[id],options,chosen(id,options),key=>save({[id]:key}),'track')
      groups[id]=()=>group.show(chosen(id,options))
      tracks.append(group)
    }
    row.append(node('span',title),tracks)
    ref('general').append(row)
  }
  // The button of one option in a group.
  const option=(name,key)=>root.querySelector('.'+name+' [data-key='+key+']')
  function picture(place){
    const canvas=node('canvas','')
    canvas.setAttribute('aria-hidden','true')
    pictures.push({place,scene:view(canvas,true)})
    return canvas
  }
  for(const place of Object.keys(ROWS.Scene.place))option('scene',place).prepend(picture(place))

  let layer='card'
  ref('layers').append(pills('Layer of glass',LAYERS,layer,key=>{layer=key;showGlass()},'track samples'))
  for(const [key,shapes] of Object.entries(SAMPLES)){
    const sample=node('span','','sample')
    sample.setAttribute('aria-hidden','true')
    sample.innerHTML=shapes
    sample.prepend(picture())
    option('layers',key).prepend(sample)
  }

  // What is beside a slider shows its value, and takes it back to the usual one after it has moved.
  function showValue(btn,text,usual,title){
    btn.replaceChildren(text)
    if(!usual){
      const arrow=node('i','')
      icon(arrow,'undo')
      btn.prepend(arrow)
    }
    btn.title=title
    btn.disabled=usual
  }
  // Pressing it turns it off, so hand the keyboard's place to the slider.
  const back=(input,undo)=>()=>{input.focus();undo()}

  const knobs=['frost','tint'].map(kind=>{
    const input=ref(kind), btn=ref(kind+'-value'), key=()=>layer+'-'+kind
    input.oninput=()=>setLevel(key(),+input.value)
    btn.onclick=back(input,()=>resetLevel(key()))
    return ()=>{
      const usual=usualLevel(key())
      input.value=level(key())
      input.setAttribute('aria-label',LAYERS[layer]+' '+kind)
      input.setAttribute('aria-valuetext',level(key())+'%')
      showValue(btn,level(key())+'%',level(key())===usual,level(key())===usual?'The default':'Return to the default, '+usual+'%')
    }
  })
  function showGlass(){for(const show of knobs)show()}

  // Painting every picture at once would hold up the slider, so they take turns, one in each frame.
  const behind=new Set()
  let frame=0
  function catchUp(){
    const [next]=behind
    behind.delete(next)
    next.scene.set(day.minutes/60,next.place||settings.place||'lake')
    frame=behind.size?requestAnimationFrame(catchUp):0
  }
  function showDay(){
    // Before the first reading there is no time yet.
    if(!day.label)return
    ref('hour').value=day.minutes
    ref('hour').setAttribute('aria-valuetext',day.label)
    showValue(ref('live'),day.live?'Live':day.label,day.live,day.live?'The scene follows the clock':'Return to the current time')
    ref('live').classList.toggle('on',day.live)
    for(const picture of pictures)behind.add(picture)
    frame||=requestAnimationFrame(catchUp)
  }
  ref('hour').oninput=()=>slide(+ref('hour').value)
  ref('hour').onchange=settle
  ref('hour').onpointerenter=ref('hour').onfocus=ready
  ref('live').onclick=back(ref('hour'),golive)

  const show=side=>{ref('body').dataset.side=side}
  const sides=pills('Settings shown',{general:'General',glass:'Glass'},'general',show,'track sides')
  ctx.heading.append(sides)
  show('general')

  // Another card or browser may have made the change.
  ctx.on('settings',keys=>{
    if(keys.includes('glass'))showGlass()
    for(const key of keys)groups[key]?.()
  })
  ctx.on('day',showDay)
  showGlass()
  showDay()
  return ()=>cancelAnimationFrame(frame)
}}
