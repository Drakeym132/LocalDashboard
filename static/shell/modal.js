// The one dialog, used for details, settings and chat history.
import {$} from '/shell/ui.js'
import {scope} from '/shell/hub.js'

const dialog=$('modal')
let showing=null
// Open the dialog with a title and no content. The view it returns has the content element as root.
// Listeners added with view.on end, and functions given to view.onclose run, when the dialog closes or shows something else, and view.alive() turns false.
export function modal(title){
  showing?.end()
  const view=showing={root:$('content'),alive:()=>showing===view,close:()=>dialog.close(),...scope()}
  $('modal-title').textContent=title
  view.root.replaceChildren()
  if(!dialog.open)dialog.showModal()
  return view
}
$('close').onclick=()=>dialog.close()
dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
// The close event arrives late, so the dialog may already be open again with something new.
dialog.onclose=()=>{if(!dialog.open){showing?.end();showing=null}}
