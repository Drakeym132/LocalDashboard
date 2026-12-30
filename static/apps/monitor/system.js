// System status: whether the server is online, for how long it has been up, and its latest CPU, GPU, memory, storage and
// network readings. Select a reading for its details.
// CPU, GPU and network change by the second, so their tiles have a line. Memory and storage are shares of something fixed, so
// theirs have 40 cells, each a fortieth of the whole. style.css shows what each tile has room for.
import {build,node} from '/shell/ui.js'
import {live,REACH,uptime} from '/shell/live.js'
import {amount,METRICS,percent,rate,size,temp} from '/apps/monitor/metrics.js'
import {openMetric} from '/apps/monitor/detail.js'
import {watchProcesses} from '/apps/monitor/processes.js'

const CELLS=40
const server=`
  <div class="server">
    <span class="up">Up <b data-ref="uptime">—</b></span>
    <span class="host" data-ref="host"></span>
    <span class="reach" data-ref="reach">Connecting</span>
  </div>`
const tile=(id,name,label,graph)=>`
  <button class="bubble-tile metric ${id}" data-metric="${id}">
    <span class="level" data-ref="${id}-level"></span>
    <span class="face">
      <span class="name">${name}</span>${label}
      <span class="graph">${graph}</span>
      <span class="behind" data-ref="${id}-behind"></span>
    </span>
  </button>`
const reading=id=>`<strong data-ref="${id}">—</strong><small data-ref="${id}-label"></small>`
const chart=id=>`<canvas data-ref="${id}-chart" aria-hidden="true"></canvas>`
const cells=id=>`<span class="cells" data-ref="${id}-cells" aria-hidden="true">${'<span></span>'.repeat(CELLS)}</span>`
const markup=`<div class="tiles">`
  +tile('cpu','CPU',reading('cpu'),chart('cpu'))
  +tile('gpu','GPU',reading('gpu'),chart('gpu'))
  +tile('memory','Memory',reading('memory'),cells('memory'))
  +tile('storage','Storage',reading('storage'),cells('storage'))
  +tile('network','Network',`<span class="rates"><span title="Download"><i data-icon="down"></i><span data-ref="rx">—</span></span><span title="Upload"><i data-icon="up"></i><span data-ref="tx">—</span></span></span>`,chart('network'))
  +`</div>`
export default {id:'system',title:'System status',brief:'System',icon:'activity',className:'system',size:[5,3],mount(root,ctx){
  const bar=build(ctx.heading,server), ref=build(root,markup)
  let ranks=null, unwatch=null, settling
  root.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>openMetric(METRICS[btn.dataset.metric]))
  // The last 3 minutes of some columns of the readings' short history.
  function chart(id,series,least){
    const el=ref(id+'-chart'), w=el.clientWidth, h=el.clientHeight
    // The tile shows it only at some sizes.
    if(!w||!h)return
    el.width=w*2; el.height=h*2
    const pen=el.getContext('2d'), style=getComputedStyle(el)
    pen.scale(2,2)
    const lines=series.map(([column,color])=>[live.stats.history.map(row=>row[column]).filter(value=>value!=null),style.getPropertyValue(color)])
    const peak=Math.max(least,...lines.flatMap(([values])=>values))
    for(const [values,color] of lines){
      if(!values.length)continue
      if(values.length===1)values.push(values[0])
      pen.lineWidth=1.8;pen.strokeStyle=color;pen.lineJoin='round'
      pen.beginPath()
      values.forEach((value,index)=>pen.lineTo(index*w/(values.length-1),h-2-value*(h-6)/peak))
      pen.stroke()
      pen.lineTo(w,h);pen.lineTo(0,h);pen.closePath()
      pen.globalAlpha=.22;pen.fillStyle=color;pen.fill();pen.globalAlpha=1
    }
  }
  // How many cells are filled, and by whom: parts are the shares of its largest users. style.css shades them apart where the tile names them.
  function fill(id,share,parts=[]){
    const on=share>0?Math.max(1,Math.round(share*CELLS)):0
    let sum=0
    const ends=parts.map(part=>Math.round((sum+=part)*CELLS))
    ;[...ref(id+'-cells').children].forEach((cell,i)=>{
      const part=ends.findIndex(end=>i<end)
      cell.className=i>=on?'':'on part-'+(part<0?parts.length:part)
    })
  }
  const list=(id,rows,shaded)=>ref(id+'-behind').replaceChildren(...rows.map(([name,value],i)=>{
    const row=node('span','','pair'), label=node('span',name,'cut')
    if(shaded)label.prepend(node('i','','part-'+i))
    row.append(label,node('b',value))
    return row
  }))
  // The highest and the average of a column of the short history.
  function spread(column){
    const values=live.stats.history.map(row=>row[column]).filter(value=>value!=null)
    return values.length?[Math.max(...values),values.reduce((a,b)=>a+b,0)/values.length]:[null,null]
  }
  function behind(){
    const {stats}=live
    if(!stats)return
    const [used,total]=stats.ram, top=ranks?.memory.slice(0,3)||[]
    list('cpu',ranks?.cpu.slice(0,3).map(item=>[item.name,percent(item.cpu)])||[])
    // Processes can share memory, so together the largest may come to more than what is in use.
    const rest=Math.max(0,used-top.reduce((sum,item)=>sum+item.memory,0))
    list('memory',top.length?[...top.map(item=>[item.name,size(item.memory)]),['Everything else',size(rest)]]:[],true)
    fill('memory',used/total,top.map(item=>item.memory/total))
    const [peak,average]=spread(1)
    list('gpu',stats.gpu?[['GPU memory',+(stats.gpu.used/1024).toFixed(1)+' of '+amount(stats.gpu.total*2**20)],['Average',percent(average)],['Peak',percent(peak)]]:[])
    list('storage',[['Used',amount(stats.disk[0])],['Capacity',amount(stats.disk[1])],['Mount','/']])
    list('network',[['Interface',stats.interface||'Unavailable'],['Peak down',rate(spread(3)[0])],['Peak up',rate(spread(4)[0])]])
  }
  // Ranking processes is work for the server, so ask for it only while a tile is tall enough to name them. style.css decides.
  function rank(){
    const shown=['cpu','memory'].some(id=>getComputedStyle(ref(id+'-behind')).getPropertyValue('--named').trim()==='1')
    if(shown===Boolean(unwatch))return
    unwatch?.()
    unwatch=shown?watchProcesses(data=>{ranks=data;behind()}):null
  }
  function reach(){
    const state=live.online?'online':'offline'
    if(!live.online&&!live.stats)return
    bar('reach').className='reach '+state
    bar('reach').textContent=live.online?'Online':'Offline'
    bar('reach').title=REACH[state]
  }
  function show(id,part,text,label){
    ref(id).textContent=text
    ref(id+'-label').textContent=label
    ref(id+'-level').style.width=part+'%'
  }
  function render(){
    const {stats}=live
    if(!stats)return
    bar('uptime').textContent=uptime()
    bar('host').textContent=stats.name
    show('cpu',stats.cpu,stats.cpu+'%',stats.model+temp(stats.temp))
    show('gpu',stats.gpu?.load||0,stats.gpu?stats.gpu.load+'%':'—',stats.gpu?stats.gpu.name+temp(stats.gpu.temp):'Unavailable')
    chart('cpu',[[0,'--cpu']],5)
    ref('gpu-chart').hidden=!stats.gpu
    if(stats.gpu)chart('gpu',[[1,'--gpu']],5)
    chart('network',[[3,'--down'],[4,'--up']],1000)
    const share=([used,total])=>100*used/total, left=([used,total])=>total-used
    show('memory',share(stats.ram),Math.round(share(stats.ram))+'%',(stats.ram[0]/2**30).toFixed(1)+' of '+amount(stats.ram[1]))
    show('storage',share(stats.disk),Math.round(share(stats.disk))+'%',amount(left(stats.disk))+' free')
    fill('storage',stats.disk[0]/stats.disk[1])
    ref('rx').textContent=rate(stats.rates?.[0])
    ref('tx').textContent=rate(stats.rates?.[1])
    behind()
  }
  // Wait until the card has settled at a size.
  const settle=()=>{clearTimeout(settling);settling=setTimeout(rank,300)}
  ctx.on('status',fresh=>{reach();if(fresh)render()})
  ctx.on('redraw',()=>{render();settle()})
  reach()
  render()
  settle()
  return ()=>{clearTimeout(settling);unwatch?.()}
}}
