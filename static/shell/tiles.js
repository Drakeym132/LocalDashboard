// Three tiles, each running an app: left, right, then the wide one below.
// Each tile's title is a menu that picks its app. Picking one already on the page swaps the two.
import {icon,node} from '/shell/ui.js'
import {emit} from '/shell/hub.js'
import {apps,launch} from '/shell/apps.js'

const USUAL=['system','chat','activity']
const grid=document.querySelector('.grid')
const open={}  // By app ID: the tile's panel and heading, and the function that stops its app.
let layout=USUAL
try{
  const saved=JSON.parse(localStorage.tiles)
  if(saved.length===3&&new Set(saved).size===3&&saved.every(id=>Object.hasOwn(apps,id)))layout=saved
}catch{}
function frame(id){
  const app=apps[id]
  const panel=node('section','','panel control control--static '+(app.className||''))
  const heading=node('div','','panel-heading'), pick=node('div','','pick')
  const mark=node('i',''), arrow=node('i',''), select=node('select','')
  icon(mark,app.icon)
  icon(arrow,'chevron')
  select.append(...Object.values(apps).map(app=>new Option(app.title,app.id)))
  select.setAttribute('aria-label','Tile content')
  select.title='Change this tile'
  select.onchange=()=>{
    const next=select.value, spot=layout.indexOf(id)
    layout=layout.map((old,i)=>i===spot?next:old===next?id:old)
    localStorage.tiles=JSON.stringify(layout)
    arrange()
    open[next].panel.querySelector('.pick select').focus()
  }
  pick.append(mark,node('h2',app.title),arrow,select)
  heading.append(pick)
  panel.append(heading)
  return {panel,heading}
}
export function arrange(){
  for(const id of Object.keys(open))if(!layout.includes(id)){
    open[id].stop()
    open[id].panel.remove()
    delete open[id]
  }
  const added=layout.filter(id=>!open[id])
  for(const id of added)open[id]=frame(id)
  grid.append(...layout.map(id=>open[id].panel))
  // An app starts once its tile is on the page, so that it can measure itself.
  for(const id of added)open[id].stop=launch(apps[id],open[id].panel,open[id].heading)
  for(const id of layout)open[id].panel.querySelector('.pick select').value=id
  emit('layout')
  emit('redraw')
}
