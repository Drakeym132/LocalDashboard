// The apps the shell can show, in menu order.
//
// An app is {id, title, icon, className, size, mount(root, ctx)}. size is a new card's [columns, rows]. mount fills root with the app and may return
// a function that stops it. ctx.heading is the title bar, where an app can add its own controls, and
// listeners added with ctx.on end when the app closes. An app can be open in several cards, so it keeps no element IDs.
// ctx.keep({key: value}) remembers something for this card, and ctx.recall(key) gives it back. The key must be one that
// services/settings.py lists.
// An app may also have needs, the name of the switch on the server that must be on for it to be offered, and streams,
// true if a card of it can hold a connection open. actions, {label: fn}, are extra items for its title menu. Each fn returns a
// promise of what to tell screen readers.
import {api} from '/shell/api.js'
import {scope} from '/shell/hub.js'
import system from '/apps/monitor/system.js'
import chat from '/apps/chat/index.js'
import {activity,network} from '/apps/monitor/charts.js'
import processes from '/apps/monitor/processes.js'
import files from '/apps/files/index.js'
import terminal from '/apps/terminal/index.js'
import units from '/apps/units/index.js'
import appearance from '/apps/look/index.js'

export const apps=Object.fromEntries([system,chat,activity,network,processes,files,terminal,units,appearance].map(app=>[app.id,app]))
// Leave out the apps whose switch is off. The server refuses what they would ask for in any case.
export async function admit(){
  let on={}
  try{on=await api('switches')}catch{}
  for(const app of Object.values(apps))if(app.needs&&!on[app.needs])delete apps[app.id]
}
// Start an app inside root. Returns a function that stops it.
export function launch(app,root,heading,memory){
  const listeners=scope()
  const stop=app.mount(root,{heading,on:listeners.on,...memory})
  return ()=>{listeners.end();stop?.()}
}
