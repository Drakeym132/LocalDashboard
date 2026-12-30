// Fans: how fast each turns and, while the server's fan-control switch is on, a slider for how fast it should.
// Select a fan for its details, its name, and its slider on a card with no room for one.
// The graphics card's fan comes with the server's readings. It can only be looked at.
import {build,fact,icon,node} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {save,settings} from '/shell/settings.js'
import {watch} from '/shell/stream.js'
import {degrees} from '/apps/monitor/metrics.js'

const CELLS=40, NARROWEST=170, GAP=8
const MODES={automatic:'Automatic',full:'Full speed',own:'Its own setting',fixed:'Fixed speed'}
const title=fan=>settings.fanNames?.[fan.id]||fan.name
const mode=fan=>fan.held?'Set here':fan.kind==='gpu'?'Set by its driver':MODES[fan.mode]||'Not known'
const rpm=fan=>fan.rpm?.toLocaleString('en-US')
// Why a fan has no slider, or nothing if it has one.
function fixed(fan,on){
  if(fan.kind==='gpu')return 'Only an administrator can set an NVIDIA fan, so the dashboard shows it without changing it.'
  if(!on)return 'Speeds can be set once the fan-control switch is on. See Fans in the README.'
  if(!fan.settable)return 'The server doesn’t let the dashboard set this fan yet. See Fans in the README.'
}
// A slider, with a button beside it that gives the fan back. say is called with what went wrong, or nothing, and moved with each
// percentage on the way.
function tuner(id,say,moved=()=>{}){
  const el=node('div','','tune'), input=node('input','','speed'), back=node('button','','value')
  let fan, busy=false
  input.type='range'
  input.max=100
  el.append(input,back)
  function show(duty,held){
    input.style.setProperty('--at',(duty-input.min)/(100-input.min)*100+'%')
    input.setAttribute('aria-valuetext',duty+'%')
    back.replaceChildren(held?duty+'%':fan.mode==='automatic'?'Auto':fan.mode==='full'?'Full':duty+'%')
    if(held){
      const arrow=node('i','')
      icon(arrow,'undo')
      back.prepend(arrow)
    }
    back.disabled=!held||busy
    back.title=held?fan.kind==='pump'?'Return to full speed':'Return to how it was':mode(fan)
    back.setAttribute('aria-label',back.title+', '+duty+'%')
  }
  async function send(duty){
    busy=true
    back.disabled=true
    say('')
    try{await api('fans/set',{id,duty})}
    catch(err){say(err.status?err.message:'Could not reach the server.')}
    busy=false
    // The server has already sent how things stand, if it could.
    update(fan)
  }
  function update(next){
    fan=next
    // Leave the slider alone while someone moves it.
    if(busy||input.matches(':active'))return
    input.min=fan.floor
    input.value=fan.duty
    input.setAttribute('aria-label',title(fan)+' speed')
    show(fan.duty,fan.held)
  }
  input.oninput=()=>{show(+input.value,true);moved(+input.value)}
  input.onchange=()=>send(+input.value)
  back.onclick=()=>{input.focus();send(null)}
  return {el,update}
}
export default {id:'fans',title:'Fans',icon:'fan',className:'fans',size:[4,3],mount(root,ctx){
  const ref=build(root,`
    <div class="fan-note" data-ref="note" role="status" hidden><span data-ref="said"></span><button class="more" data-ref="dismiss" aria-label="Dismiss"><i data-icon="close"></i></button></div>
    <div class="fan-body">
      <div class="fan-grid" data-ref="grid"><p>Reading fans…</p></div>
      <div class="bubble-tile bubble-tile--soft temps" data-ref="temps" hidden></div>
    </div>`)
  const tiles=new Map(), watchers=new Set()
  let data=null, problem='', dismissed=''

  // The fans that the kernel knows, then the graphics card's.
  function all(){
    const gpu=live.stats?.gpu
    return [...data?.fans||[],...gpu&&gpu.fan!=null?[{id:'gpu',kind:'gpu',name:'GPU',rpm:null,duty:gpu.fan,chip:gpu.name}]:[]]
  }
  function say(text){
    problem=text
    note()
  }
  function note(){
    const text=problem||data?.note||''
    if(!text)dismissed=''
    if(ref('said').textContent!==text)ref('said').textContent=ref('said').title=text
    ref('note').hidden=!text||text===dismissed
  }
  ref('dismiss').onclick=()=>{
    dismissed=problem?'':data?.note||''
    say('')
  }
  function open(id){
    const find=()=>all().find(fan=>fan.id===id), first=find()
    if(!first)return
    const view=modal(title(first)), facts=node('div','','facts'), why=node('p',''), wrong=node('p','','problem')
    const tune=tuner(id,text=>{wrong.textContent=text;wrong.hidden=!text}), field=node('input',''), box=node('div','','manage'), rename=node('button','Rename','bubble-button')
    wrong.hidden=true
    wrong.setAttribute('role','alert')
    field.maxLength=40
    field.value=title(first)
    field.setAttribute('aria-label','Name')
    const ready=()=>{rename.disabled=field.value.trim()===title(find()||first)}
    field.oninput=ready
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&!rename.disabled)rename.click()}
    rename.onclick=()=>{
      const names={...settings.fanNames}, name=field.value.trim()
      // Without a name it gets its own back.
      if(name&&name!==first.name)names[id]=name
      else delete names[id]
      save({fanNames:Object.keys(names).length?names:null})
      field.value=title(first)
      document.getElementById('modal-title').textContent=title(first)
      ready()
    }
    box.append(field,rename)
    const show=()=>{
      const fan=find()
      if(!fan)return
      const reason=fixed(fan,data?.on)
      facts.replaceChildren(...[
        ['Speed',fan.rpm===null?'Not given':fan.rpm?rpm(fan)+' RPM':'Stopped'],['Power',fan.duty===null?'Not given':fan.duty+'%'],['Control',mode(fan)],
        [fan.kind==='gpu'?'Graphics card':'Connected to',fan.chip],...fan.floor&&!reason?[['Lowest allowed',fan.floor+'%']]:[]].map(row=>fact(...row)))
      tune.el.hidden=Boolean(reason)
      if(!reason)tune.update(fan)
      why.textContent=reason||(fan.kind==='pump'?'Given back, the pump runs at full speed. It takes up its own setting again once the server has been powered off.'
        :'A speed set here lasts until the dashboard stops.')
    }
    show()
    ready()
    view.root.append(tune.el,wrong,facts,why,box)
    watchers.add(show)
    view.onclose(()=>watchers.delete(show))
  }
  function tile(id){
    const el=node('div','','bubble-tile metric fan'), face=node('div','','face'), name=node('span','','name cut'), value=node('strong',''), more=node('small','')
    const level=node('span','','level'), graph=node('div','','graph'), cells=node('div','','cells'), cover=node('button','','cover'), tune=tuner(id,say,duty=>{more.textContent='Set here · '+duty+'%'})
    cells.setAttribute('aria-hidden','true')
    cells.append(...Array.from({length:CELLS},()=>node('span','')))
    graph.append(cells)
    face.append(name,value,more,graph,tune.el)
    el.append(level,face,cover)
    cover.onclick=()=>open(id)
    return {el,update(fan){
      const stopped=fan.rpm===0
      name.textContent=title(fan)
      value.replaceChildren(...stopped?['Stopped']:fan.rpm===null?[fan.duty+'%']:[rpm(fan),node('span',' RPM','rpm')])
      el.classList.toggle('stopped',stopped)
      more.textContent=fan.rpm===null||fan.duty===null?mode(fan):mode(fan)+' · '+fan.duty+'%'
      level.style.width=(fan.duty||0)+'%'
      ;[...cells.children].forEach((cell,i)=>{cell.className=i<Math.round((fan.duty||0)*CELLS/100)?'on':''})
      cover.setAttribute('aria-label',title(fan)+', '+value.textContent+', '+more.textContent)
      const settable=!fixed(fan,data?.on)
      tune.el.hidden=!settable
      el.classList.toggle('tunable',settable)
      if(settable)tune.update(fan)
    }}
  }
  // As many columns as fit and leave the last row full, or nearly. The last tile is as wide as what is left of its row.
  function arrange(){
    const grid=ref('grid'), count=tiles.size
    if(!count||!grid.clientWidth)return
    const most=Math.max(1,Math.floor((grid.clientWidth+GAP)/(Math.min(grid.clientWidth,root.clientWidth<=340?118:NARROWEST)+GAP)))
    let columns=root.clientWidth<=235?1:Math.min(most,count)
    const left=columns=>(columns-count%columns)%columns
    for(let fewer=columns-1;fewer>1;fewer--)if(left(fewer)<left(columns))columns=fewer
    grid.style.gridTemplateColumns='repeat('+columns+',minmax(0,1fr))'
    ;[...grid.children].forEach((el,i)=>{el.style.gridColumn=i===count-1&&left(columns)?'span '+(left(columns)+1):''})
  }
  function render(){
    if(!data)return
    const fans=all(), grid=ref('grid')
    for(const [id,one] of tiles)if(!fans.some(fan=>fan.id===id)){one.el.remove();tiles.delete(id)}
    if(!fans.length)grid.replaceChildren(node('p','No fans were found on this server. See Fans in the README.'))
    else grid.querySelector(':scope>p')?.remove()
    for(const fan of fans){
      if(!tiles.has(fan.id)){
        tiles.set(fan.id,tile(fan.id))
        const gpu=tiles.get('gpu')?.el
        fan.id!=='gpu'&&gpu?.parentNode?gpu.before(tiles.get(fan.id).el):grid.append(tiles.get(fan.id).el)
      }
      tiles.get(fan.id).update(fan)
    }
    const temps=Object.entries({...data.temps,...live.stats?.gpu?.temp!=null&&{GPU:live.stats.gpu.temp}})
    ref('temps').hidden=!temps.length
    ref('temps').replaceChildren(...temps.map(([name,value])=>{
      const item=node('span',name)
      item.append(node('b',degrees(value)))
      return item
    }))
    note()
    arrange()
    for(const show of [...watchers])show()
  }
  ctx.on('status',fresh=>{if(fresh)render()})
  ctx.on('settings',keys=>{if(keys.includes('fanNames')||keys.includes('temp'))render()})
  ctx.on('redraw',arrange)
  return watch('fans',found=>{data=found;render()})
}}
