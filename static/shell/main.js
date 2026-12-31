// Start the shell: the toolbar and its settings, the cards and their apps, then the readings that fill them.
import {icons,node} from '/shell/ui.js'
import {emit,on} from '/shell/hub.js'
import {modal} from '/shell/modal.js'
import {look} from '/shell/look.js'
import {home} from '/shell/api.js'
import {admit} from '/shell/apps.js'
import {start} from '/shell/live.js'
import {load} from '/shell/settings.js'
import {restore} from '/shell/tiles.js'
import '/shell/hero.js'
import {applyGlass} from '/shell/glass.js'

icons(document)
// Only the lack of a session leads away from this page. A server's refusal doesn't, because when the tunnel is down
// another program can be the one that answers, and its page would run in place of this one.
if(!localStorage.session){
  location.replace('/signin.html')
  await new Promise(()=>{})  // Start nothing while the page changes.
}
on('signedout',()=>{
  const {root}=modal('Signed out')
  if(!home)return root.append(node('p','SignalLab.command was closed, or opened again since. Open it for a new page, and close this one.'))
  const again=node('button','Sign in','bubble-button bubble-button--primary')
  again.onclick=()=>location.assign('/signin.html')
  const box=node('div','','unlock')
  box.append(again)
  root.append(node('p','This browser was signed out, or has been signed in for a month.'),box)
})
// Another tab signed in at this address.
addEventListener('storage',e=>{if(e.key==='session'&&e.newValue)location.reload()})
await admit()
await load()
applyGlass()
restore()
look()
start()
addEventListener('resize',()=>emit('redraw'))
