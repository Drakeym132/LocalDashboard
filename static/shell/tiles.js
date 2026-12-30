// The cards on the page. Each runs an app and takes a number of the grid's 12 columns and of its rows.
// Drag a card's right or bottom edge to resize it, and its title bar to move it. Its neighbours trade space with it, and the
// others flow around them, so that no gap is left where a card can grow into it.
// A card's title is a menu that changes its app, resizes, moves or removes the card, and the + button above the cards adds one.
// While the title has the focus, Shift and an arrow key resize the card, and Alt and an arrow key move it.
import {$,icon,node} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {apps,launch} from '/shell/apps.js'
import {modal} from '/shell/modal.js'
import {pack,reshape} from '/shell/pack.js'
import {glide} from '/shell/glide.js'
import {save as store,settings} from '/shell/settings.js'

const COLUMNS=12, NARROWEST=4, SHORTEST=2, TALLEST=6, MOST=24
// Browsers allow six connections to a server. The page's own stream holds one, and requests need some free.
const STREAMS=3
const WIDTHS={4:'Third of the row',6:'Half of the row',8:'Two thirds of the row',12:'Full row'}
const HEIGHTS={2:'Short',3:'Medium',4:'Tall',6:'Tallest'}
const USUAL=[{app:'system',w:5,h:3},{app:'chat',w:7,h:3},{app:'activity',w:12,h:2}]
const grid=document.querySelector('.grid')
// On a small screen the cards stack in one column, so there is nothing to resize.
const small=matchMedia('(max-width:860px)')
// Between phone and desktop widths the columns are narrow, so a card takes at least five.
const middle=matchMedia('(max-width:1050px)')
const open={}  // By card ID: the card's app, slot, panel and heading, and the function that stops its app.
const whole=(n,least,most)=>Number.isInteger(n)&&n>=least&&n<=most
// An ID that none of these cards has: the app's own, or with a number after it.
function fresh(app,cards){
  let id=app
  for(let n=2;cards.some(card=>card.id===id);n++)id=app+'-'+n
  return id
}
function saved(){
  try{
    const cards=[]
    // Before cards could be resized, the layout was three app IDs.
    for(const card of settings.tiles.map((card,i)=>typeof card==='string'?{...USUAL[i],app:card}:card)){
      // Leave out an app whose switch was turned off since, and keep the rest.
      if(!Object.hasOwn(apps,card.app))continue
      const {app,w,h,view}=card
      if(!whole(w,NARROWEST,COLUMNS)||!whole(h,SHORTEST,TALLEST))throw Error('Invalid card')
      // Cards had no ID while each app could be on the page only once.
      const id=typeof card.id==='string'&&!cards.some(other=>other.id===card.id)?card.id:fresh(app,cards)
      cards.push({id,app,w,h,...view&&{view}})
    }
    if(cards.length)return cards
  }catch{}
  return USUAL.map(card=>({id:card.app,...card}))
}
// In page order. Each card is {id, app, w, h, view}: a width in columns, a height in rows, and what its app shows in it.
let layout=[], spots=[], dragging=false
// The cards as they are saved: copies, because dragging changes those in layout. A card grown into a gap can be taller than
// saved() accepts, so its height is capped.
const kept=()=>layout.map(card=>({...card,h:Math.min(TALLEST,card.h)}))
const save=()=>store({tiles:kept()})
// Show the saved layout. A drag in progress is left to finish.
export function restore(){
  if(dragging)return
  const next=saved()
  if(JSON.stringify(next)===JSON.stringify(kept()))return
  layout=next
  arrange()
}
on('settings',keys=>{if(keys.includes('tiles'))restore()})
middle.addEventListener('change',()=>{flow();emit('layout')})
small.addEventListener('change',()=>{for(const card of layout)menu(open[card.id].select,card)})
const cardOf=id=>layout.find(card=>card.id===id)
const spotOf=card=>spots[layout.indexOf(card)]
// Whether one more card of this app would leave enough connections. A card that is about to change doesn't count.
const room=(app,leaving)=>!app.streams||layout.filter(card=>card!==leaving&&apps[card.app].streams).length<STREAMS
const arranged=(cards=layout)=>pack(middle.matches?cards.map(card=>({...card,w:Math.max(card.w,5)})):cards,COLUMNS)
// Where an element goes on the grid.
function put(el,{x,y,w,h}){
  for(const [name,value] of Object.entries({x:x+1,y:y+1,w,h}))el.style.setProperty('--'+name,value)
}
// Put each card in its place.
function place(){
  spots=arranged()
  layout.forEach((card,i)=>put(open[card.id].slot,spots[i]))
}
// Make a change to the layout, and let the cards glide to where it puts them.
const flow=(change=place,extra=[])=>glide([...layout.map(card=>open[card.id].slot),...extra],change)
// Give the cards these widths and heights. The cards are changed in place, since other code holds on to them.
const take=sizes=>layout.forEach((card,i)=>{card.w=sizes[i].w;card.h=sizes[i].h})
// Before a change to the layout, give each card the size it shows, so that space is traded from what the user sees.
function adopt(){
  if(!small.matches)take(spots)
}
// How far card i can be resized. It may show taller than the tallest height by filling a gap, and keeping that is no shrink.
const limits=i=>({columns:COLUMNS,least:middle.matches?5:NARROWEST,shortest:SHORTEST,tallest:Math.max(TALLEST,spots[i].h)})
// The cards with card i at a new width (axis x) or height (axis y).
function sized(i,axis,size,lim){
  const next=reshape(layout,spots,i,axis,size,lim)
  // A card at the grid's right edge has no room to widen into, so it takes the width anyway and goes to a row of its own.
  if(axis==='x')next[i].w=Math.max(lim.least,Math.min(COLUMNS,size))
  return next
}
// What an app may keep for its card, such as the folder it shows. An app's first card keeps it as a setting of its own, so
// that it is still there if the card is removed and added again. Any further card has a view, which goes when the card does.
const memory=id=>({
  recall(key){const view=cardOf(id)?.view;return view?view[key]:settings[key]},
  keep(changes){
    const card=cardOf(id)
    if(!card)return
    if(!card.view)return store(changes)
    card.view={...card.view,...changes}
    save()
  }
})
const made=(app,size)=>({id:fresh(app,layout),app,...size,...layout.some(card=>card.app===app)&&{view:{}}})
function commit(card,next){
  take(next)
  save()
  arrange()
  const {w,h}=spotOf(card)
  say(card,w+' of '+COLUMNS+' columns wide, '+h+' rows high')
}
function resize(card,axis,size){
  adopt()
  const i=layout.indexOf(card)
  commit(card,sized(i,axis,size,limits(i)))
}
// Resize a card by one column or row, or by as many as it takes for the page to look different, since a gap can draw it back.
function nudge(card,axis,by){
  adopt()
  const i=layout.indexOf(card), lim=limits(i), side=axis==='x'?'w':'h', was=JSON.stringify(spots)
  const [least,most]=axis==='x'?[lim.least,COLUMNS]:[lim.shortest,lim.tallest]
  for(let size=spots[i][side]+by;size>=least&&size<=most;size+=by){
    const next=sized(i,axis,size,lim)
    if(JSON.stringify(arranged(next))!==was)return commit(card,next)
  }
  say(card,'Can’t get '+(axis==='x'?by<0?'narrower':'wider':by<0?'shorter':'taller'))
}
// Move a card one place, or as many as it takes for the page to look different, since a gap can draw it back.
function move(card,by){
  adopt()
  const before=[...layout], look=()=>JSON.stringify(arranged().map(({x,y},i)=>[layout[i].id,x,y]).sort()), was=look()
  for(let to=layout.indexOf(card)+by;to>=0&&to<layout.length;to+=by){
    layout.splice(layout.indexOf(card),1)
    layout.splice(to,0,card)
    if(small.matches||look()!==was){
      save()
      arrange()
      open[card.id].panel.scrollIntoView({behavior:'smooth',block:'nearest'})
      return say(card,'Place '+(to+1)+' of '+layout.length)
    }
  }
  layout=before
  say(card,by<0?'Already first':'Already last')
}
// For screen readers, which can't see a card change.
const say=(card,text)=>{open[card.id].status.textContent=text}
function menu(select,card){
  const group=(label,options)=>{
    const el=node('optgroup','')
    el.label=label
    el.append(...options.map(([value,text,off])=>{
      const option=new Option(text,value)
      option.disabled=Boolean(off)
      return option
    }))
    return el
  }
  // The mark is on the size that shows, which may be bigger than the saved one.
  const spot=spotOf(card)
  const sizes=(axis,names)=>Object.entries(names).map(([n,name])=>[':'+axis+n,name+(spot?.[axis]===+n?' ✓':'')])
  select.replaceChildren(
    group('Show',Object.values(apps).map(app=>[app.id,app.title,app.id!==card.app&&!room(app,card)])),
    ...small.matches?[]:[group('Width',sizes('w',WIDTHS)),group('Height',sizes('h',HEIGHTS))],
    group('Card',[...Object.keys(apps[card.app].actions||{}).map(name=>[':do '+name,name]),[':earlier','Move earlier',layout.length<2],[':later','Move later',layout.length<2],[':remove','Remove this card',layout.length<2]]))
  select.value=card.app
}
function choose(id,value){
  const card=cardOf(id)
  let next=card
  if(value===':remove'){
    layout=layout.filter(other=>other!==card)
    next=layout[0]
  }else if(value===':earlier'||value===':later')move(card,value===':later'?1:-1)
  else if(value.startsWith(':do '))apps[card.app].actions[value.slice(4)]().then(text=>say(card,text||''))
  else if(value.startsWith(':w'))resize(card,'x',+value.slice(2))
  else if(value.startsWith(':h'))resize(card,'y',+value.slice(2))
  else layout[layout.indexOf(card)]=next=made(value,{w:card.w,h:card.h})
  if(next!==card){
    save()
    arrange()
  }
  menu(open[next.id].select,next)
  open[next.id].select.focus()
}
// The grid's gap, and the distance from the start of one column or row to the start of the next.
function cell(){
  const style=getComputedStyle(grid), gap=parseFloat(style.columnGap)
  return {gap,column:(grid.clientWidth+gap)/COLUMNS,row:parseFloat(style.gridAutoRows)+gap}
}
// The card whose slot holds a point on screen. Not the element there, since one gliding past would count.
function cardAt(px,py){
  const rect=grid.getBoundingClientRect(), {column,row}=cell()
  const x=Math.floor((px-rect.left)/column), y=Math.floor((py-rect.top)/row)
  return layout[spots.findIndex(spot=>x>=spot.x&&x<spot.x+spot.w&&y>=spot.y&&y<spot.y+spot.h)]
}
function frame(id){
  const app=apps[cardOf(id).app]
  // The slot is what sits on the grid and glides. Gliding the glass card itself costs about half the frames.
  const slot=node('div','','slot'), panel=node('section','','panel control control--static '+(app.className||''))
  const heading=node('div','','panel-heading'), pick=node('div','','pick')
  const arrow=node('i',''), select=node('select',''), status=node('span','','sr-only')
  icon(arrow,'chevron')
  status.setAttribute('role','status')
  select.setAttribute('aria-label',app.title+' card')
  select.title='Change, resize, move or remove this card. With the keyboard, Shift and an arrow key resize it, and Option or Alt and an arrow key move it.'
  select.onchange=()=>choose(id,select.value)
  select.onkeydown=e=>{
    const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key], card=cardOf(id)
    if(!step||e.shiftKey===e.altKey||e.ctrlKey||e.metaKey)return
    e.preventDefault()
    if(e.altKey)move(card,step[0]+step[1])
    else if(!small.matches)nudge(card,step[0]?'x':'y',step[0]+step[1])
  }
  pick.append(node('h2',app.title),arrow,select)
  heading.append(pick)
  panel.append(heading,status)
  // Dragging the title bar moves the card to the place of whichever card it is dragged over.
  heading.onpointerdown=e=>{
    if(e.button||small.matches||e.target.closest('.pick,button,select,input,.pills,.track'))return
    let last=cardOf(id), moved=false
    dragging=true
    heading.setPointerCapture(e.pointerId)
    heading.onpointermove=e=>{
      const over=cardAt(e.clientX,e.clientY)
      // Wait until the pointer reaches a different card, so that two cards of unequal size don't trade places back and forth.
      if(over===last)return
      last=over
      const card=cardOf(id)
      if(!over||over===card)return
      // Only once something moves, so that a plain click changes nothing.
      if(!moved)adopt()
      moved=true
      panel.classList.add('moving')
      const from=layout.indexOf(card), to=layout.indexOf(over)
      layout.splice(to,0,...layout.splice(from,1))
      // Only place the cards for now. Moving the element itself would end the drag.
      flow()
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
      // A second press during a drag (another finger, say) would leave the first drag's outline behind.
      if(e.button||dragging)return
      e.preventDefault()
      adopt()
      // A glide that is still running would outweigh the size set here.
      for(const animation of slot.getAnimations())animation.cancel()
      const card=cardOf(id), i=layout.indexOf(card), lim=limits(i)
      // Every step starts from the cards as they were, so that dragging back gives the neighbours their sizes back.
      const base=layout.map(card=>({...card})), was=spots.map(spot=>({...spot})), spot=was[i]
      // Measure the grid rather than the card, which may still be gliding.
      const {gap,column,row}=cell()
      const width=spot.w*column-gap, height=spot.h*row-gap
      const origin=()=>{
        const rect=grid.getBoundingClientRect()
        return {left:rect.left+spot.x*column,top:rect.top+spot.y*row}
      }
      const start=origin(), grabX=e.clientX-start.left-width, grabY=e.clientY-start.top-height
      const ghost=node('div','','ghost')
      let drawing=0, w=spot.w, h=spot.h, shown=w+'x'+h
      dragging=true
      grip.setPointerCapture(e.pointerId)
      slot.classList.add('sizing')
      slot.style.width=width+'px'
      slot.style.height=height+'px'
      put(ghost,spot)
      grid.append(ghost)
      grip.onpointermove=e=>{
        // The page may have scrolled since the last step.
        const {left,top}=origin()
        const px=axis.includes('x')?Math.max(lim.least*column-gap,Math.min((COLUMNS-spot.x)*column-gap,e.clientX-grabX-left)):width
        const py=axis.includes('y')?Math.max(SHORTEST*row-gap,Math.min(lim.tallest*row-gap,e.clientY-grabY-top)):height
        slot.style.width=px+'px'
        slot.style.height=py+'px'
        // Redraw charts at most once a frame while resizing.
        drawing||=requestAnimationFrame(()=>{drawing=0;emit('redraw')})
        // Snap a little past halfway, so that a pointer resting there doesn't flicker between two sizes.
        const across=(px+gap)/column, down=(py+gap)/row
        if(Math.abs(across-w)>.6)w=Math.round(across)
        if(Math.abs(down-h)>.6)h=Math.round(down)
        if(shown===w+'x'+h)return
        let next=reshape(base,was,i,'x',w,lim)
        if(h!==spot.h)next=reshape(next,arranged(next),i,'y',h,lim)
        const trial=arranged(next)[i]
        // The card being resized must stay where it is.
        if(trial.x!==spot.x||trial.y!==spot.y)return
        shown=w+'x'+h
        take(next)
        // The dragged card follows the pointer, so only the others glide, along with the slot it will snap into.
        glide([...layout.filter(other=>other!==card).map(card=>open[card.id].slot),ghost],()=>{
          place()
          put(ghost,spots[i])
        })
      }
      // The release point counts too, in case no move arrived there.
      grip.onpointerup=e=>grip.onpointermove?.(e)
      grip.onlostpointercapture=()=>{
        grip.onpointermove=null
        dragging=false
        // The card eases from the size under the pointer into its slot.
        flow(()=>{
          slot.classList.remove('sizing')
          slot.style.width=slot.style.height=''
          ghost.remove()
          place()
        })
        save()
        for(const card of layout)menu(open[card.id].select,card)
        emit('layout')
        emit('redraw')
      }
    }
    panel.append(grip)
  }
  slot.append(panel)
  return {app:app.id,slot,panel,heading,select,status}
}
function arrange(){
  for(const id of Object.keys(open))if(cardOf(id)?.app!==open[id].app){
    open[id].stop()
    open[id].slot.remove()
    delete open[id]
  }
  const added=layout.filter(card=>!open[card.id])
  for(const {id} of added)open[id]=frame(id)
  // Putting an element in again resets its scrolling and takes the focus from it, so do it only if the order changed.
  const slots=layout.map(card=>open[card.id].slot)
  flow(()=>{
    if(slots.some((slot,i)=>grid.children[i]!==slot)){
      const focused=document.activeElement
      grid.append(...slots)
      if(grid.contains(focused))focused.focus({preventScroll:true})
    }
    place()
  })
  for(const card of layout)menu(open[card.id].select,card)
  // An app starts once its card is on the page at its size, so that it can measure itself.
  for(const {id,app} of added)open[id].stop=launch(apps[app],open[id].panel,open[id].heading,memory(id))
  $('add').disabled=layout.length>=MOST
  emit('layout')
  emit('redraw')
}
$('add').onclick=()=>{
  const view=modal('Add a card')
  for(const app of Object.values(apps)){
    const btn=node('button','','bubble-tile bubble-tile--soft app'), mark=node('i','')
    icon(mark,app.icon)
    btn.append(mark,app.title)
    if(!room(app)){
      btn.disabled=true
      btn.append(node('small','At most '+STREAMS+' cards of '+Object.values(apps).filter(app=>app.streams).map(app=>app.title).join(' and ')))
    }
    btn.onclick=()=>{
      const [w,h]=app.size, card=made(app.id,{w,h})
      layout.push(card)
      save()
      arrange()
      view.close()
      open[card.id].panel.scrollIntoView({behavior:'smooth',block:'nearest'})
    }
    view.root.append(btn)
  }
}
