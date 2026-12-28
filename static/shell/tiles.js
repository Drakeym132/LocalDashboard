// The cards on the page. Each runs an app and takes a number of the grid's 12 columns and of its rows.
// Drag a card's right or bottom edge to resize it, and its title bar to move it. The cards after it flow around it.
// A card's title is a menu that changes its app, resizes, moves or removes the card, and the + button in the toolbar adds one.
// While the title has the focus, Shift and an arrow key resize the card, and Alt and an arrow key move it.
import {$,icon,node} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {apps,launch} from '/shell/apps.js'
import {modal} from '/shell/modal.js'
import {pack} from '/shell/pack.js'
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
const open={}  // By card ID: the card's app, panel and heading, and the function that stops its app.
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
// Give the settings a copy, because dragging changes the cards in layout.
const save=()=>store({tiles:layout.map(card=>({...card}))})
// Show the saved layout. A drag in progress is left to finish.
export function restore(){
  if(dragging)return
  const next=saved()
  if(JSON.stringify(next)===JSON.stringify(layout))return
  layout=next
  arrange()
}
on('settings',keys=>{if(keys.includes('tiles'))restore()})
middle.addEventListener('change',()=>{place();emit('layout')})
small.addEventListener('change',()=>{for(const card of layout)menu(open[card.id].select,card)})
const cardOf=id=>layout.find(card=>card.id===id)
const spotOf=card=>spots[layout.indexOf(card)]
// Whether one more card of this app would leave enough connections. A card that is about to change doesn't count.
const room=(app,leaving)=>!app.streams||layout.filter(card=>card!==leaving&&apps[card.app].streams).length<STREAMS
const arranged=free=>pack(middle.matches?layout.map(card=>({...card,w:Math.max(card.w,5)})):layout,COLUMNS,layout.indexOf(free))
// Put each card in its place. free is a card to show at its own height, even where that leaves a gap.
function place(free){
  spots=arranged(free)
  layout.forEach((card,i)=>{
    const {x,y,w,h}=spots[i]
    for(const [name,value] of Object.entries({x:x+1,y:y+1,w,h}))open[card.id].panel.style.setProperty('--'+name,value)
  })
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
function resize(card,w,h){
  card.w=Math.max(NARROWEST,Math.min(COLUMNS,w))
  card.h=Math.max(SHORTEST,Math.min(TALLEST,h))
  save()
  arrange()
  say(card,card.w+' of '+COLUMNS+' columns wide, '+card.h+' rows high')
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
  const sizes=(axis,names)=>Object.entries(names).map(([n,name])=>[':'+axis+n,name+(card[axis]===+n?' ✓':'')])
  select.replaceChildren(
    group('Show',Object.values(apps).map(app=>[app.id,app.title,app.id!==card.app&&!room(app,card)])),
    ...small.matches?[]:[group('Width',sizes('w',WIDTHS)),group('Height',sizes('h',HEIGHTS))],
    group('Card',[[':earlier','Move earlier',layout.length<2],[':later','Move later',layout.length<2],[':remove','Remove this card',layout.length<2]]))
  select.value=card.app
}
function choose(id,value){
  const card=cardOf(id)
  let next=card
  if(value===':remove'){
    layout=layout.filter(other=>other!==card)
    next=layout[0]
  }else if(value===':earlier'||value===':later')move(card,value===':later'?1:-1)
  else if(value.startsWith(':w'))resize(card,+value.slice(2),card.h)
  else if(value.startsWith(':h'))resize(card,card.w,+value.slice(2))
  else layout[layout.indexOf(card)]=next=made(value,{w:card.w,h:card.h})
  if(next!==card){
    save()
    arrange()
  }
  menu(open[next.id].select,next)
  open[next.id].select.focus()
}
function frame(id){
  const app=apps[cardOf(id).app]
  const panel=node('section','','panel control control--static '+(app.className||''))
  const heading=node('div','','panel-heading'), pick=node('div','','pick')
  const mark=node('i',''), arrow=node('i',''), select=node('select',''), status=node('span','','sr-only')
  icon(mark,app.icon)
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
    // Start from the height that shows, in case the card has grown to fill a gap.
    else if(!small.matches)resize(card,card.w+step[0],step[1]>0?Math.max(card.h,spotOf(card).h)+1:card.h+step[1])
  }
  pick.append(mark,node('h2',app.title),arrow,select)
  heading.append(pick)
  panel.append(heading,status)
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
      const from=layout.indexOf(cardOf(id)), to=layout.findIndex(card=>open[card.id].panel===over)
      layout.splice(to,0,...layout.splice(from,1))
      // Only place the cards for now. Moving the element itself would end the drag.
      place()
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
      let drawing=0, shown=''
      dragging=true
      grip.setPointerCapture(e.pointerId)
      panel.classList.add('sizing')
      grip.onpointermove=e=>{
        // The card may have moved to another row since the last step, so measure it again.
        const box=panel.getBoundingClientRect()
        const column=(grid.clientWidth+gap)/COLUMNS, row=(box.height+gap)/spotOf(card).h
        const w=axis.includes('x')?Math.max(NARROWEST,Math.min(COLUMNS,Math.round((e.clientX-box.left+gap)/column))):card.w
        const h=axis.includes('y')?Math.max(SHORTEST,Math.min(TALLEST,Math.round((e.clientY-box.top+gap)/row))):card.h
        if(shown===w+'x'+h)return
        shown=w+'x'+h
        card.w=w
        card.h=h
        // Show the height being chosen, though the card may grow again to fill a gap once it is let go.
        place(axis.includes('y')?card:null)
        // Redraw charts at most once a frame while resizing.
        drawing||=requestAnimationFrame(()=>{drawing=0;emit('redraw')})
      }
      // The release point counts too, in case no move arrived there.
      grip.onpointerup=e=>grip.onpointermove?.(e)
      grip.onlostpointercapture=()=>{
        grip.onpointermove=null
        panel.classList.remove('sizing')
        dragging=false
        place()
        save()
        emit('layout')
        emit('redraw')
      }
    }
    panel.append(grip)
  }
  return {app:app.id,panel,heading,select,status}
}
function arrange(){
  for(const id of Object.keys(open))if(cardOf(id)?.app!==open[id].app){
    open[id].stop()
    open[id].panel.remove()
    delete open[id]
  }
  const added=layout.filter(card=>!open[card.id])
  for(const {id} of added)open[id]=frame(id)
  // Putting an element in again resets its scrolling and takes the focus from it, so do it only if the order changed.
  const panels=layout.map(card=>open[card.id].panel)
  if(panels.some((panel,i)=>grid.children[i]!==panel)){
    const focused=document.activeElement
    grid.append(...panels)
    if(grid.contains(focused))focused.focus({preventScroll:true})
  }
  place()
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
