// The cards on the page. Each runs an app and takes a number of the grid's 12 columns and of its rows.
// Drag a card's right or bottom edge to resize it, and its title bar to move it. The cards after it flow around it.
// A card's title is a menu that changes its app or removes the card, and the + button in the toolbar adds one.
import {$,icon,node} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {apps,launch} from '/shell/apps.js'
import {modal} from '/shell/modal.js'
import {save as keep,settings} from '/shell/settings.js'

const COLUMNS=12, NARROWEST=4, SHORTEST=2, TALLEST=6
const USUAL=[{app:'system',w:5,h:3},{app:'chat',w:7,h:3},{app:'activity',w:12,h:2}]
const grid=document.querySelector('.grid')
// On a small screen the cards stack in one column, so there is nothing to resize or move.
const small=matchMedia('(max-width:860px)')
const open={}  // By app ID: the card's panel and heading, and the function that stops its app.
const whole=(n,least,most)=>Number.isInteger(n)&&n>=least&&n<=most
function saved(){
  try{
    // Before cards could be resized, the layout was three app IDs.
    const cards=settings.tiles.map((card,i)=>typeof card==='string'?{...USUAL[i],app:card}:card)
      // Leave out an app whose switch was turned off since, and keep the rest.
      .filter(card=>Object.hasOwn(apps,card.app))
    if(cards.length&&new Set(cards.map(card=>card.app)).size===cards.length&&cards.every(({app,w,h})=>
      whole(w,NARROWEST,COLUMNS)&&whole(h,SHORTEST,TALLEST)))return cards.map(({app,w,h})=>({app,w,h}))
  }catch{}
  return USUAL.map(card=>({...card}))
}
// In page order. Each card is {app, w, h}: an app ID, a width in columns and a height in rows.
let layout=[], dragging=false
// Give the settings a copy, because dragging changes the cards in layout.
const save=()=>keep({tiles:layout.map(card=>({...card}))})
// Show the saved layout. A drag in progress is left to finish.
export function restore(){
  if(dragging)return
  const next=saved()
  if(JSON.stringify(next)===JSON.stringify(layout))return
  layout=next
  arrange()
}
on('settings',keys=>{if(keys.includes('tiles'))restore()})
const cardOf=id=>layout.find(card=>card.app===id)
function size(panel,card){
  panel.style.setProperty('--w',card.w)
  // Between phone and desktop widths the columns are narrow, so a card takes at least five.
  panel.style.setProperty('--w-mid',Math.max(card.w,5))
  panel.style.setProperty('--h',card.h)
}
function frame(id){
  const app=apps[id]
  const panel=node('section','','panel control control--static '+(app.className||''))
  const heading=node('div','','panel-heading'), pick=node('div','','pick')
  const mark=node('i',''), arrow=node('i',''), select=node('select','')
  icon(mark,app.icon)
  icon(arrow,'chevron')
  select.append(...Object.values(apps).map(app=>new Option(app.title,app.id)),new Option('Remove this card','remove'))
  select.setAttribute('aria-label','Card content')
  select.title='Change or remove this card'
  select.onchange=()=>{
    const next=select.value, mine=cardOf(id)
    if(next==='remove')layout=layout.filter(card=>card!==mine)
    else{
      // Picking an app that is already on the page swaps the two.
      const other=cardOf(next)
      if(other)other.app=id
      mine.app=next
    }
    save()
    arrange()
    open[next==='remove'?layout[0].app:next].panel.querySelector('.pick select').focus()
  }
  pick.append(mark,node('h2',app.title),arrow,select)
  heading.append(pick)
  panel.append(heading)
  // Dragging the title bar moves the card to the place of whichever card it is dragged over.
  heading.onpointerdown=e=>{
    if(e.button||small.matches||e.target.closest('.pick,button,select,input,.pills'))return
    let last=panel, moved=false
    dragging=true
    heading.setPointerCapture(e.pointerId)
    heading.onpointermove=e=>{
      const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('.grid>.panel')
      // Wait until the pointer reaches a different card, so that two cards of unequal size don't trade places back and forth.
      if(over===last)return
      last=over
      if(!over||over===panel)return
      moved=true
      panel.classList.add('moving')
      const from=layout.indexOf(cardOf(id)), to=layout.findIndex(card=>open[card.app].panel===over)
      layout.splice(to,0,...layout.splice(from,1))
      // Reorder by style for now. Moving the element itself would end the drag.
      layout.forEach((card,i)=>{open[card.app].panel.style.order=i})
      emit('redraw')
    }
    heading.onlostpointercapture=()=>{
      heading.onpointermove=null
      panel.classList.remove('moving')
      dragging=false
      if(moved){save();arrange()}
      else restore()
    }
  }
  for(const [axis,label] of [['x','width'],['y','height'],['xy','size']]){
    const grip=node('div','','grip grip-'+axis)
    grip.title='Drag to change the '+label
    grip.onpointerdown=e=>{
      if(e.button)return
      e.preventDefault()
      const card=cardOf(id), gap=parseFloat(getComputedStyle(grid).columnGap)
      let drawing=0
      dragging=true
      grip.setPointerCapture(e.pointerId)
      panel.classList.add('sizing')
      grip.onpointermove=e=>{
        // The card may have moved to another row since the last step, so measure it again.
        const box=panel.getBoundingClientRect()
        const column=(grid.clientWidth+gap)/COLUMNS, row=(box.height+gap)/card.h
        const w=axis.includes('x')?Math.max(NARROWEST,Math.min(COLUMNS,Math.round((e.clientX-box.left+gap)/column))):card.w
        const h=axis.includes('y')?Math.max(SHORTEST,Math.min(TALLEST,Math.round((e.clientY-box.top+gap)/row))):card.h
        if(w===card.w&&h===card.h)return
        card.w=w
        card.h=h
        size(panel,card)
        // Redraw charts at most once a frame while resizing.
        drawing||=requestAnimationFrame(()=>{drawing=0;emit('redraw')})
      }
      // The release point counts too, in case no move arrived there.
      grip.onpointerup=e=>grip.onpointermove?.(e)
      grip.onlostpointercapture=()=>{
        grip.onpointermove=null
        panel.classList.remove('sizing')
        dragging=false
        save()
        emit('layout')
        emit('redraw')
      }
    }
    panel.append(grip)
  }
  return {panel,heading}
}
function arrange(){
  const ids=layout.map(card=>card.app)
  for(const id of Object.keys(open))if(!ids.includes(id)){
    open[id].stop()
    open[id].panel.remove()
    delete open[id]
  }
  const added=ids.filter(id=>!open[id])
  for(const id of added)open[id]=frame(id)
  grid.append(...ids.map(id=>open[id].panel))
  for(const card of layout){
    const {panel}=open[card.app], select=panel.querySelector('.pick select')
    size(panel,card)
    panel.style.order=''
    select.value=card.app
    select.lastChild.disabled=layout.length<2
  }
  // An app starts once its card is on the page at its size, so that it can measure itself.
  for(const id of added)open[id].stop=launch(apps[id],open[id].panel,open[id].heading)
  $('add').disabled=layout.length===Object.keys(apps).length
  emit('layout')
  emit('redraw')
}
$('add').onclick=()=>{
  const view=modal('Add a card')
  for(const app of Object.values(apps).filter(app=>!cardOf(app.id))){
    const btn=node('button','','bubble-tile bubble-tile--soft app'), mark=node('i','')
    icon(mark,app.icon)
    btn.append(mark,app.title)
    btn.onclick=()=>{
      const [w,h]=app.size
      layout.push({app:app.id,w,h})
      save()
      arrange()
      view.close()
      open[app.id].panel.scrollIntoView({behavior:'smooth',block:'nearest'})
    }
    view.root.append(btn)
  }
}
