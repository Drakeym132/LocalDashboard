// Files: browse one folder on the server and all that is in it. Select a file to preview or download it.
import {build,fact,icon,node} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {save,settings} from '/shell/settings.js'

const controls='<button class="bubble-button round" data-ref="refresh" title="Refresh" aria-label="Refresh"><i data-icon="refresh"></i></button>'
const markup=`
  <nav class="crumbs" data-ref="crumbs" aria-label="Folder"></nav>
  <div class="listing" data-ref="listing"></div>`

function bytes(n){
  if(n<1000)return n+' B'
  const unit=n<999500?1:n<999.5e6?2:n<999.5e9?3:4
  return +(n/1000**unit).toPrecision(3)+' '+['KB','MB','GB','TB'][unit-1]
}
function day(time,extra){
  return new Date(time*1000).toLocaleString('en-US',{timeZone:live.stats?.zone,year:'numeric',month:'short',day:'numeric',...extra})
}
async function preview(path,name){
  const view=modal(name), root=view.root
  const box=node('div','','preview')
  box.append(node('p','Opening…'))
  root.append(box)
  let file
  try{file=await api('files/open',{path})}
  catch(err){
    if(view.alive())box.replaceChildren(node('p',err.message))
    return
  }
  if(!view.alive())return
  box.replaceChildren()
  if(file.image){
    const image=node('img','')
    image.alt=name
    image.onerror=()=>box.replaceChildren(node('p','This image could not be shown.'))
    image.src=file.url
    box.append(image)
  }else if(file.text===null)box.append(node('p','There is no preview for this kind of file.'))
  else if(!file.size)box.append(node('p','This file is empty.'))
  else{
    // A text node, so that nothing in the file is taken for markup.
    const text=node('pre',file.text)
    text.tabIndex=0
    box.append(text)
    if(file.cut)box.append(node('p','Only the start is shown. Download the file for all of it.'))
  }
  const details=node('div','','facts')
  details.append(fact('Size',bytes(file.size)),fact('Changed',day(file.modified,{hour:'numeric',minute:'2-digit',hourCycle:settings.hours==='24'?'h23':'h12'})))
  const link=node('a','','bubble-button bubble-button--primary download'), mark=node('i','')
  icon(mark,'download')
  link.append(mark,'Download')
  link.href=file.url
  link.download=file.name
  root.append(details,link)
}
export default {id:'files',title:'Files',icon:'folder',className:'files',size:[6,3],mount(root,ctx){
  const bar=build(ctx.heading,controls), ref=build(root,markup)
  let folder=settings.folder||'', version=0, stale=false
  const join=name=>folder?folder+'/'+name:name
  function crumbs(name){
    const parts=folder?folder.split('/'):[]
    const steps=[name,...parts].map((part,i)=>{
      const step=node('button',part)
      if(i===parts.length)step.setAttribute('aria-current','true')
      step.onclick=()=>show(parts.slice(0,i).join('/'))
      return step
    })
    ref('crumbs').replaceChildren(...steps)
    ref('crumbs').scrollLeft=ref('crumbs').scrollWidth
  }
  function row(entry){
    const line=node('button',''), mark=node('i','')
    icon(mark,entry.kind==='folder'?'folder':'file')
    line.className=entry.kind
    line.append(mark,node('span',entry.name),node('small',entry.size===null?'':bytes(entry.size)),node('small',entry.modified===null?'':day(entry.modified)))
    line.title=entry.name
    if(entry.kind==='other'){
      line.disabled=true
      line.title+=' can\'t be opened from here'
    }
    line.onclick=()=>entry.kind==='folder'?show(join(entry.name)):preview(join(entry.name),entry.name)
    return line
  }
  async function show(path){
    const request=++version
    let data
    try{data=await api('files/list',{path})}
    catch(err){
      if(request!==version)return
      // The folder from last time may be gone.
      if(err.status&&path&&!ref('crumbs').firstChild)return show('')
      stale=!err.status
      ref('listing').replaceChildren(node('p',err.status?err.message:'Could not reach the server.'))
      return
    }
    if(request!==version)return
    const moved=data.path!==folder
    stale=false
    folder=data.path
    if((settings.folder||'')!==folder)save({folder})
    crumbs(data.root)
    const list=ref('listing'), at=list.scrollTop
    list.replaceChildren(...data.entries.map(row))
    if(!data.total)list.append(node('p','This folder is empty.'))
    if(data.total>data.entries.length)list.append(node('p','Showing '+data.entries.length+' of '+data.total+' items.'))
    list.scrollTop=moved?0:at
  }
  bar('refresh').onclick=()=>show(folder)
  // Try again once the server is back.
  ctx.on('status',fresh=>{if(fresh&&stale)show(folder)})
  show(folder)
  return ()=>{version++}
}}
