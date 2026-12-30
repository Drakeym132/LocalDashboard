// System status: whether the server is online, for how long it has been up, and its latest CPU, GPU, memory, storage and
// network readings. Select a reading for its details.
import {build} from '/shell/ui.js'
import {live,REACH,uptime} from '/shell/live.js'
import {METRICS,rate,temp} from '/apps/monitor/metrics.js'
import {openMetric} from '/apps/monitor/detail.js'

const server=`
  <div class="server">
    <span class="up"><span>Uptime</span> <b data-ref="uptime">—</b></span>
    <span class="host" data-ref="host"></span>
    <span class="reach" data-ref="reach">Connecting</span>
  </div>`
const markup=`
  <div class="tiles">
    <button class="bubble-tile metric cpu" data-metric="cpu">
      <span class="top"><i class="badge" data-icon="cpu"></i><b>CPU</b><strong data-ref="cpu">—</strong></span>
      <small data-ref="cpu-label">Processor</small>
      <canvas data-ref="cpu-chart" aria-hidden="true"></canvas>
    </button>
    <button class="bubble-tile metric gpu" data-metric="gpu">
      <span class="top"><i class="badge" data-icon="gpu"></i><b>GPU</b><strong data-ref="gpu">—</strong></span>
      <small data-ref="gpu-label">Graphics</small>
      <canvas data-ref="gpu-chart" aria-hidden="true"></canvas>
    </button>
    <button class="bubble-tile metric memory" data-metric="memory">
      <span class="top"><i class="badge" data-icon="memory"></i><b>Memory</b><strong data-ref="ram">—</strong></span>
      <small data-ref="ram-label">RAM</small>
      <span class="meter"><span data-ref="ram-bar"></span></span>
    </button>
    <button class="bubble-tile metric storage" data-metric="storage">
      <span class="top"><i class="badge" data-icon="disk"></i><b>Storage</b><strong data-ref="disk">—</strong></span>
      <small data-ref="disk-label">Root disk</small>
      <span class="meter"><span data-ref="disk-bar"></span></span>
    </button>
    <button class="bubble-tile bubble-tile--soft metric network" data-metric="network">
      <i class="badge" data-icon="network"></i><b>Network</b>
      <span title="Download"><i data-icon="down"></i><span data-ref="rx">—</span></span>
      <span title="Upload"><i data-icon="up"></i><span data-ref="tx">—</span></span>
    </button>
  </div>`
export default {id:'system',title:'System status',icon:'activity',className:'system',size:[5,3],mount(root,ctx){
  const bar=build(ctx.heading,server), ref=build(root,markup)
  root.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>openMetric(METRICS[btn.dataset.metric]))
  // The last 3 minutes of a column of the readings' short history.
  function chart(id,column){
    const el=ref(id+'-chart'), stats=live.stats
    const w=el.clientWidth,h=el.clientHeight
    el.width=w*2; el.height=h*2
    const ctx=el.getContext('2d')
    ctx.scale(2,2)
    const color=getComputedStyle(el).color
    const series=stats.history.map(row=>row[column])
    if(series.length===1)series.push(series[0])
    const peak=Math.max(5,...series)
    ctx.lineWidth=1.8;ctx.strokeStyle=color;ctx.lineJoin='round'
    ctx.beginPath()
    series.forEach((value,index)=>{
      const x=index*w/Math.max(series.length-1,1),y=h-6-value*(h-10)/peak
      ctx.lineTo(x,y)
    })
    ctx.stroke()
    const fill=ctx.createLinearGradient(0,0,0,h)
    fill.addColorStop(0,color);fill.addColorStop(1,'transparent')
    ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.closePath()
    ctx.globalAlpha=.22;ctx.fillStyle=fill;ctx.fill()
    el.title='Peak '+Math.max(...series)+'% over '+(stats.history.length*3)+' seconds'
  }
  function reach(){
    const state=live.online?'online':'offline'
    if(!live.online&&!live.stats)return
    bar('reach').className='reach '+state
    bar('reach').textContent=live.online?'Online':'Offline'
    bar('reach').title=REACH[state]
  }
  function render(){
    const stats=live.stats
    if(!stats)return
    bar('uptime').textContent=uptime()
    bar('host').textContent=stats.name
    ref('cpu').textContent=stats.cpu+'%'
    ref('cpu-label').textContent=stats.model+temp(stats.temp)
    ref('gpu').textContent=stats.gpu?stats.gpu.load+'%':'—'
    ref('gpu-label').textContent=stats.gpu?stats.gpu.name+temp(stats.gpu.temp):'Unavailable'
    chart('cpu',0)
    if(stats.gpu)chart('gpu',1)
    ref('gpu-chart').hidden=!stats.gpu
    for(const id of ['ram','disk']) {
      const [used,total]=stats[id], pct=100*used/total
      ref(id).textContent=Math.round(pct)+'%'
      ref(id+'-label').textContent=(used/2**30).toFixed(1)+' / '+(total/2**30).toFixed(1)+' GiB'
      ref(id+'-bar').style.width=pct+'%'
    }
    ref('rx').textContent=rate(stats.rates?.[0])
    ref('tx').textContent=rate(stats.rates?.[1])
  }
  ctx.on('status',fresh=>{reach();if(fresh)render()})
  ctx.on('redraw',render)
  reach()
  render()
}}
