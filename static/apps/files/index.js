// Files: browse one folder on the server and all that is in it. Select a file to preview or download it.
// While the server's file-writes switch is on, files can also be uploaded, renamed and moved to the trash.
import {build,fact,icon,node,since} from '/shell/ui.js'
import {api,session,verify} from '/shell/api.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {settings} from '/shell/settings.js'
import {emit} from '/shell/hub.js'

const controls=`
  <nav class="crumbs" data-ref="crumbs" aria-label="Folder"></nav>
  <span class="count" data-ref="count"></span>
  <button class="bubble-button" data-ref="upload" hidden><i data-icon="upload"></i>Upload</button>
  <input type="file" data-ref="picker" multiple hidden>
  <button class="bubble-button round" data-ref="refresh" title="Refresh" aria-label="Refresh"><i data-icon="refresh"></i></button>`
const markup=`
  <p class="readonly" data-ref="readonly" hidden>Read only here. <button data-ref="allowed"></button></p>
  <div class="uploads" data-ref="uploads" role="status"></div>
  <div class="split" data-ref="split">
    <div class="items" data-ref="listing"></div>
    <section class="well" data-ref="well" aria-label="Chosen file"></section>
  </div>`
// With this many items or fewer, they share the card's height.
const FEW=6
// Kinds of file that are likely to have a preview, one of which is shown to begin with.
const SHOWS=/\.(txt|md|csv|tsv|json|log|ya?ml|toml|ini|conf|cfg|xml|html?|css|m?js|ts|py|sh|c|h|cpp|rs|go|java|rb|sql|png|jpe?g|gif|webp)$/i

function bytes(n){
  if(n<1000)return n+' B'
  const unit=n<999500?1:n<999.5e6?2:n<999.5e9?3:4
  return +(n/1000**unit).toPrecision(3)+' '+['KB','MB','GB','TB'][unit-1]
}
function day(time,extra){
  return new Date(time*1000).toLocaleString('en-US',{timeZone:live.stats?.zone,year:'numeric',month:'short',day:'numeric',...extra})
}
// Controls to rename something or move it to the trash. changed runs once that is done.
function manage(view,path,name,changed){
  const box=node('div','','manage'), field=node('input',''), rename=node('button','Rename','bubble-button')
  const trash=node('button','Move to trash','bubble-button'), problem=node('p','','problem')
  field.value=name
  field.maxLength=255
  field.setAttribute('aria-label','New name')
  problem.setAttribute('role','alert')
  problem.hidden=true
  const ready=()=>{rename.disabled=!field.value.trim()||field.value===name}
  const change=async(route,data)=>{
    rename.disabled=trash.disabled=true
    try{
      await api('files/'+route,data)
      if(view.alive())view.close()
      changed()
    }catch(err){
      problem.textContent=err.message
      problem.hidden=false
      trash.disabled=false
      ready()
    }
  }
  field.oninput=ready
  field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&!rename.disabled)rename.click()}
  rename.onclick=()=>change('rename',{path,name:field.value})
  // Ask once more, in place.
  trash.onclick=()=>{
    if(trash.dataset.sure)return change('trash',{path})
    trash.dataset.sure=true
    trash.textContent='Select again to confirm'
  }
  trash.onblur=()=>{delete trash.dataset.sure;trash.textContent='Move to trash'}
  ready()
  box.append(field,rename,trash)
  view.root.append(box,problem)
}
// Send one file. Returns a promise, and a function that stops it. XMLHttpRequest reports progress, which fetch does not.
function send(file,path,progress){
  const request=new XMLHttpRequest()
  let stopped=false
  const done=(async()=>{
    await verify()
    if(stopped)return
    const {url}=await api('files/upload',{path,name:file.name,size:file.size})
    // Again, since what follows is the file itself.
    await verify()
    if(stopped)return
    await new Promise((resolve,reject)=>{
      request.open('POST',url)
      for(const [name,value] of Object.entries({...session(),'X-Dashboard':'1','Content-Type':'application/octet-stream'}))request.setRequestHeader(name,value)
      request.upload.onprogress=e=>{if(e.lengthComputable&&e.total)progress(e.loaded/e.total)}
      request.onabort=resolve
      request.onerror=()=>reject(Error('The upload broke off.'))
      request.onload=()=>{
        if(request.status===200)return resolve()
        let text
        try{text=JSON.parse(request.responseText).error}catch{}
        reject(Error(text||'The upload failed.'))
      }
      request.send(file)
    })
  })()
  return {done,stop(){stopped=true;request.abort()}}
}
// What an open file holds: its picture or the start of its text.
function contents(file,name){
  if(file.image){
    const image=node('img','')
    image.alt=name
    image.onerror=()=>image.replaceWith(node('p','This image could not be shown.'))
    image.src=file.url
    return [image]
  }
  if(file.text===null)return [node('p','There is no preview for this kind of file.')]
  if(!file.size)return [node('p','This file is empty.')]
  // A text node, so that nothing in the file is taken for markup.
  const text=node('pre',file.text)
  text.tabIndex=0
  return [text,...file.cut?[node('p','Only the start is shown. Download the file for all of it.')]:[]]
}
function download(file,cls){
  const link=node('a','','bubble-button '+cls), mark=node('i','')
  icon(mark,'download')
  link.append(mark,'Download')
  link.href=file.url
  link.download=file.name
  return link
}
// A file in the dialog, for a card with no room for it.
async function preview(path,name,writes,changed){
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
  box.replaceChildren(...contents(file,name))
  const details=node('div','','facts')
  details.append(fact('Size',bytes(file.size)),fact('Changed',day(file.modified,{hour:'numeric',minute:'2-digit',hourCycle:settings.hours==='24'?'h23':'h12'})))
  root.append(details,download(file,'bubble-button--primary download'))
  if(writes)manage(view,path,name,changed)
}
export default {id:'files',title:'Files',icon:'folder',className:'files',size:[6,3],mount(root,ctx){
  const bar=build(ctx.heading,controls), ref=build(root,markup)
  let folder=ctx.recall('folder')||'', version=0, stale=false, writes=false
  // The files in the folder, the one that is chosen, and the state of it that the card shows.
  let files=[], chosen=null, shown='', opening=0, settling
  const join=name=>folder?folder+'/'+name:name
  function crumbs(name){
    const parts=folder?folder.split('/'):[]
    const steps=[name,...parts].map((part,i)=>{
      const step=node('button',part)
      if(i===parts.length)step.setAttribute('aria-current','true')
      step.onclick=()=>show(parts.slice(0,i).join('/'))
      return step
    })
    bar('crumbs').replaceChildren(...steps)
  }
  // The buttons for one item: the item itself and, if it can be changed, what else to do with it.
  function row(entry){
    const pair=node('div','','pair'), path=join(entry.name)
    pair.append(line(entry,path))
    if(writes&&entry.kind!=='other'){
      const more=node('button','','more')
      icon(more,'more')
      more.title='Rename or move to trash'
      more.setAttribute('aria-label','Rename or move to trash: '+entry.name)
      more.onclick=()=>manage(modal(entry.name),path,entry.name,()=>emit('files'))
      pair.append(more)
    }
    return pair
  }
  // A folder is a tile and a file is a row.
  function line(entry,path){
    const folder=entry.kind==='folder', line=node('button','',entry.kind+(folder?' bubble-tile bubble-tile--soft':'')), mark=node('i','')
    icon(mark,folder?'folder':'file')
    line.append(mark,node('span',entry.name,'cut'),...folder?[]:[node('small',entry.size===null?'':bytes(entry.size),'size')],
      node('small',entry.modified===null?'':since(entry.modified),'changed'))
    line.title=entry.name+(entry.modified===null?'':' · '+day(entry.modified))
    if(entry.kind==='other'){
      line.disabled=true
      line.title=entry.name+' can\'t be opened from here'
    }
    line.dataset.name=entry.name
    line.onclick=()=>{
      if(folder)return show(path)
      if(!beside())return preview(path,entry.name,writes,()=>emit('files'))
      chosen=entry.name
      point()
      open()
    }
    return line
  }
  // Whether the card has room to show the chosen file. style.css decides.
  const beside=()=>getComputedStyle(ref('split')).getPropertyValue('--well').trim()==='1'
  function point(){
    const marked=beside()?chosen:null
    for(const line of ref('listing').querySelectorAll('.file'))line.dataset.name===marked?line.setAttribute('aria-current','true'):line.removeAttribute('aria-current')
    ref('split').classList.toggle('chosen',chosen!==null)
  }
  // Show the chosen file, if it isn't already there as it is now.
  async function open(){
    const file=files.find(entry=>entry.name===chosen), well=ref('well')
    if(!file||!beside())return
    const path=join(file.name), state=JSON.stringify([path,file.size,file.modified])
    if(state===shown)return
    shown=state
    const request=++opening
    let data, problem
    try{data=await api('files/open',{path})}
    catch(err){problem=err.status?err.message:'Could not reach the server.'}
    if(request!==opening)return
    // So that the next change of size, or the server's return, tries again.
    if(problem)shown=''
    const head=node('header',''), foot=node('footer','')
    head.append(node('span',file.name,'cut'))
    if(problem)return well.replaceChildren(head,node('p',problem))
    foot.append(node('small',bytes(data.size)+' · '+since(data.modified)),download(data,''))
    const inside=node('div','','inside')
    inside.append(...contents(data,data.name))
    well.replaceChildren(head,inside,foot)
  }
  async function show(path){
    const request=++version
    let data
    try{data=await api('files/list',{path})}
    catch(err){
      if(request!==version)return
      // The folder from last time may be gone.
      if(err.status&&path&&!bar('crumbs').firstChild)return show('')
      stale=!err.status
      chosen=null
      point()
      ref('listing').replaceChildren(node('p',err.status?err.message:'Could not reach the server.'))
      return
    }
    if(request!==version)return
    const moved=data.path!==folder
    stale=false
    folder=data.path
    writes=data.writes
    bar('upload').hidden=!writes
    // With the switch on, say where changes can be made.
    ref('readonly').hidden=writes||data.changes===null
    ref('allowed').textContent='Make changes in '+(data.changes||data.root)
    ref('allowed').onclick=()=>show(data.changes)
    if((ctx.recall('folder')||'')!==folder)ctx.keep({folder})
    crumbs(data.root)
    root.classList.toggle('deep',Boolean(folder))
    bar('count').textContent=data.total===1?'1 item':data.total+' items'
    offer()
    // Where there is no room for the whole path, show its end.
    bar('crumbs').scrollLeft=bar('crumbs').scrollWidth
    const list=ref('listing'), at=list.scrollTop, focused=list.contains(document.activeElement)&&document.activeElement.dataset.name
    const folders=node('div','','folders'), rows=node('div','','rows')
    for(const entry of data.entries)(entry.kind==='folder'?folders:rows).append(row(entry))
    list.replaceChildren(...[folders,rows].filter(box=>box.firstChild))
    ref('split').classList.toggle('few',data.total<=FEW)
    if(!data.total)list.append(node('p','This folder is empty.'))
    if(data.total>data.entries.length)list.append(node('p','Showing '+data.entries.length+' of '+data.total+' items.'))
    list.scrollTop=moved?0:at
    if(focused&&!moved)[...list.querySelectorAll('button')].find(button=>button.dataset.name===focused)?.focus()
    files=data.entries.filter(entry=>entry.kind==='file')
    // Begin with the newest file that is likely to have a preview.
    if(moved||!files.some(entry=>entry.name===chosen))
      chosen=files.filter(entry=>entry.size&&SHOWS.test(entry.name)).reduce((newest,entry)=>newest&&newest.modified>=entry.modified?newest:entry,null)?.name??null
    point()
    open()
  }
  // For a card too narrow for the buttons.
  function offer(){
    ctx.menu({Folder:[...writes?[['Upload files',()=>bar('picker').click()]]:[],['Refresh',()=>show(folder)]]})
  }
  // Uploads go one at a time, to the folder that was open when they were chosen.
  const queue=[]
  let sending=null, alive=true
  function add(files){
    for(const file of files){
      const item=node('div',''), state=node('small','Waiting'), stop=node('button','','more')
      icon(stop,'close')
      stop.setAttribute('aria-label','Stop uploading '+file.name)
      item.append(node('span',file.name),state,stop)
      const job={file,folder,item,state}
      stop.onclick=()=>{
        if(sending?.job===job)sending.stop()
        else if(queue.includes(job))queue.splice(queue.indexOf(job),1)
        item.remove()
      }
      ref('uploads').append(item)
      queue.push(job)
    }
    if(!sending)next()
  }
  async function next(){
    const job=queue.shift()
    if(!job||!alive)return
    const report=part=>{job.state.textContent=Math.floor(part*100)+'%';job.item.style.setProperty('--done',part)}
    report(0)
    sending={job,...send(job.file,job.folder,report)}
    try{
      await sending.done
      job.item.remove()
    }catch(err){
      // Leave what went wrong on the card until it is dismissed.
      job.state.textContent=err.message
      job.item.className='failed'
      job.item.lastChild.setAttribute('aria-label','Dismiss')
    }
    sending=null
    if(!alive)return
    emit('files')
    next()
  }
  bar('upload').onclick=()=>bar('picker').click()
  bar('picker').onchange=()=>{add([...bar('picker').files]);bar('picker').value=''}
  // Files can be dropped on the card. Dropped beside it, they would open in place of the dashboard, so ignore them there.
  const dropping=e=>{
    if(!writes||!e.dataTransfer?.types.includes('Files'))return
    e.preventDefault()
    const over=root.contains(e.target)
    // Another Files card sees to what is over it.
    if(over||!e.target.closest?.('.files'))e.dataTransfer.dropEffect=over?'copy':'none'
    root.classList.toggle('dropping',over&&e.type==='dragover')
    if(e.type!=='drop'||!over)return
    // A folder arrives looking like a file, but can't be read.
    add([...e.dataTransfer.items].filter(item=>item.kind==='file'&&!item.webkitGetAsEntry?.()?.isDirectory).map(item=>item.getAsFile()))
  }
  for(const type of ['dragover','drop'])document.addEventListener(type,dropping)
  const left=e=>{if(!e.relatedTarget)root.classList.remove('dropping')}
  document.addEventListener('dragleave',left)
  bar('refresh').onclick=()=>show(folder)
  // Try again once the server is back.
  ctx.on('status',fresh=>{if(fresh&&stale)show(folder)})
  ctx.on('files',()=>show(folder))
  // The card may now have room for the chosen file. Wait until it has settled at a size.
  ctx.on('redraw',()=>{clearTimeout(settling);settling=setTimeout(()=>{point();open()},200)})
  show(folder)
  return ()=>{
    version++
    opening++
    clearTimeout(settling)
    alive=false
    sending?.stop()
    for(const type of ['dragover','drop'])document.removeEventListener(type,dropping)
    document.removeEventListener('dragleave',left)
  }
}}
