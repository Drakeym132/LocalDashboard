// The cards on the page. Each runs an app and takes a number of the grid's 12 columns and of its rows.
// Drag a card's right or bottom edge to resize it, and its title bar to move it. A card keeps the size it is given: the space
// beside it stays empty until another card fits there. As it grows, its neighbours make way for it.
// A card's title is a menu that changes its app, resizes, moves or removes the card, and the + button above the cards adds one.
// While the title has the focus, Shift and an arrow key resize the card, and Alt and an arrow key move it.
import {$,icon,node,worded} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {apps,launch} from '/shell/apps.js'
import {modal} from '/shell/modal.js'
import {pack,reshape} from '/shell/pack.js'
import {glide} from '/shell/glide.js'
import {save as store,settings} from '/shell/settings.js'

const COLUMNS=12, NARROWEST=2, SHORTEST=2, TALLEST=6, MOST=24
// Browsers allow six connections to a server. The page's own stream holds one, and requests need some free.
const STREAMS=3
const WIDTHS={2:'Sixth of the row',3:'Quarter of the row',4:'Third of the row',6:'Half of the row',8:'Two thirds of the row',9:'Three quarters of the row',12:'Full row'}
const HEIGHTS={2:'Short',3:'Medium',4:'Tall',6:'Tallest'}
// Up to this width in pixels, a card's controls are in its title's menu. The same as in style.css.
const TINY=235
const USUAL=[{app:'system',w:5,h:3},{app:'chat',w:7,h:3},{app:'activity',w:12,h:2}]
const grid=document.querySelector('.grid')
// On a small screen the cards stack in one column, so there is nothing to resize.
const small=matchMedia('(max-width:860px)')
// Between phone and desktop widths the columns are narrow, so a card takes at least three.
const middle=matchMedia('(max-width:1250px)')
const least=()=>middle.matches?3:NARROWEST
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
// The cards as they are saved: copies, because dragging changes those in layout.
const kept=()=>layout.map(card=>({...card}))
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
const menus=()=>{for(const card of layout)menu(open[card.id].select,card)}
middle.addEventListener('change',()=>{flow();menus();emit('layout')})
small.addEventListener('change',menus)
const cardOf=id=>layout.find(card=>card.id===id)
const spotOf=card=>spots[layout.indexOf(card)]
// Whether one more card of this app would leave enough connections. A card that is about to change doesn't count.
const room=(app,leaving)=>!app.streams||layout.filter(card=>card!==leaving&&apps[card.app].streams).length<STREAMS
const arranged=(cards=layout)=>pack(cards,COLUMNS,least())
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
// How far a card can be resized.
const limits=()=>({columns:COLUMNS,least:least(),shortest:SHORTEST,tallest:TALLEST})
// What an app may keep for its card, such as the folder it shows. An app's first card keeps it as a setting of its own, so
// that it is still there if the card is removed and added again. Any further card has a view, which goes when the card does.
const memory=id=>({
  menu(groups){
    open[id].extras=groups
    menu(open[id].select,cardOf(id))
  },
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
const resize=(card,axis,size)=>commit(card,reshape(layout,spots,layout.indexOf(card),axis,size,limits()))
// Resize a card by one column or row.
function nudge(card,axis,by){
  const lim=limits(), size=spotOf(card)[axis==='x'?'w':'h']+by
  const [low,high]=axis==='x'?[lim.least,COLUMNS]:[SHORTEST,TALLEST]
  if(whole(size,low,high))return resize(card,axis,size)
  say(card,'Can’t get '+(axis==='x'?by<0?'narrower':'wider':by<0?'shorter':'taller'))
}
// Move a card one place, or as many as it takes for the page to look different, since a gap can draw it back.
function move(card,by){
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
  // The mark is on the size that shows, which in a narrow window may be wider than the saved one.
  const spot=spotOf(card)
  const sizes=(axis,names)=>Object.entries(names).map(([n,name])=>[':'+axis+n,name+(spot?.[axis]===+n?' ✓':'')])
  const extras=open[card.id].panel.clientWidth<=TINY?Object.entries(open[card.id].extras||{}):[]
  select.replaceChildren(
    ...extras.map(([label,items],i)=>group(label,items.map(([text,,chosen],j)=>[':extra '+i+' '+j,text+(chosen?' ✓':'')]))),
    group('Show',Object.values(apps).map(app=>[app.id,app.title,app.id!==card.app&&!room(app,card)])),
    ...small.matches?[]:[group('Width',sizes('w',WIDTHS).filter(([value])=>+value.slice(2)>=least())),group('Height',sizes('h',HEIGHTS))],
    group('Card',[...Object.keys(apps[card.app].actions||{}).map(name=>[':do '+name,name]),[':earlier','Move earlier',layout.length<2],[':later','Move later',layout.length<2],[':remove','Remove this card',layout.length<2]]))
  select.value=card.app
}
function choose(id,value){
  const card=cardOf(id)
  if(value.startsWith(':extra ')){
    const [i,j]=value.split(' ').slice(1), [,act]=Object.values(open[id].extras)[i][j]
    menu(open[id].select,card)
    return act()
  }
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
// The card whose slot holds a point on screen, or in an empty space, the card before it in that row, with gap set.
// Not the element there, since one gliding past would count.
function cardAt(px,py){
  const rect=grid.getBoundingClientRect(), {column,row}=cell()
  const x=Math.min(COLUMNS-1,Math.floor((px-rect.left)/column)), y=Math.floor((py-rect.top)/row)
  for(let col=x;col>=0;col--){
    const i=spots.findIndex(spot=>col>=spot.x&&col<spot.x+spot.w&&y>=spot.y&&y<spot.y+spot.h)
    if(i>=0)return {over:layout[i],gap:col<x}
  }
  return {}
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
  // The card may have become tiny or grown since the menu was made.
  pick.onpointerenter=select.onfocus=()=>{const card=cardOf(id);if(card)menu(select,card)}
  select.onkeydown=e=>{
    const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key], card=cardOf(id)
    if(!step||e.shiftKey===e.altKey||e.ctrlKey||e.metaKey)return
    e.preventDefault()
    if(e.altKey)move(card,step[0]+step[1])
    else if(!small.matches)nudge(card,step[0]?'x':'y',step[0]+step[1])
  }
  const title=node('h2','')
  title.append(...worded(app.brief?[app.title,app.brief]:app.title))
  pick.append(title,arrow,select)
  heading.append(pick)
  panel.append(heading,status)
  // Dragging the title bar moves the card to the place of whichever card it is dragged over, or after the card before a gap.
  heading.onpointerdown=e=>{
    if(e.button||small.matches||e.target.closest('.pick,button,select,input,.pills,.track'))return
    let last=id, moved=false
    dragging=true
    heading.setPointerCapture(e.pointerId)
    heading.onpointermove=e=>{
      const {over,gap}=cardAt(e.clientX,e.clientY), here=over&&over.id+(gap?' gap':'')
      // Wait until the pointer reaches a different place, so that two cards of unequal size don't trade places back and forth.
      if(here===last)return
      last=here
      const card=cardOf(id)
      if(!over||over===card)return
      const from=layout.indexOf(card), at=layout.indexOf(over), to=gap&&from>at?at+1:at
      if(to===from)return
      moved=true
      panel.classList.add('moving')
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
      // A glide that is still running would outweigh the size set here.
      for(const animation of slot.getAnimations())animation.cancel()
      const card=cardOf(id), i=layout.indexOf(card), lim=limits()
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
        shown=w+'x'+h
        take(next)
        // The dragged card follows the pointer, so only the others glide, along with the slot it will snap into. That can be
        // somewhere else, such as a gap further up that it now fits, but the card stays under the pointer until it is let go.
        glide([...layout.filter(other=>other!==card).map(card=>open[card.id].slot),ghost],()=>{
          place()
          put(slot,spot)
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
        menus()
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
  menus()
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
