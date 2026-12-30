// History charts: up to an hour of a metric's readings, with values on hover or by arrow key.
import {node,pills,worded} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {live} from '/shell/live.js'
import {save,settings} from '/shell/settings.js'
import {rate} from '/apps/monitor/metrics.js'

const RANGES={'3':['3 min','3m'],'15':['15 min','15m'],'60':['1 hour','1h']}
// A history chart that stays current, with buttons for its time range. The choice is saved as the setting key,
// for one card if memory is its ctx. With lanes, there is also a chart for each series on its own.
// Call update after each reading. Nothing is drawn once alive() turns false.
export function liveHistory(metric,key,alive=()=>true,memory={recall:key=>settings[key],keep:save},lanes=false){
  let rows=[], loading=false, minutes=memory.recall(key)||'15'
  const plot=history(metric), singles=lanes?metric.series.map(series=>history({...metric,title:series[0],series:[series]},true)):[]
  const draw=()=>{if(rows.length)for(const one of [plot,...singles])one.draw(rows,+minutes)}
  const load=async()=>{
    if(loading)return
    loading=true
    try{
      const data=await api('history')
      if(alive()){rows=data.rows;draw()}
    }catch{if(alive()&&!rows.length)plot.fail()}
    loading=false
  }
  const update=()=>{
    const stats=live.stats
    if(!stats)return
    const time=Math.round(stats.sample), last=stats.history.at(-1)
    // Ask again if the history hasn't arrived or has a gap, such as after a dropped connection.
    if(!rows.length||time-rows.at(-1)[0]>15)return load()
    if(time>rows.at(-1)[0])rows.push([time,last[0],last[1],last[2],...(stats.rates||[null,null])])
    if(rows.length>1200)rows.shift()
    draw()
  }
  const choose=value=>{
    minutes=value
    memory.keep({[key]:value})
    draw()
    offer()
  }
  const range=pills('Time range',RANGES,minutes,choose)
  // The same choice in the title's menu, for a card too narrow for the buttons.
  function offer(){memory.menu?.({'Time range':Object.entries(RANGES).map(([value,[text]])=>[text,()=>{range.show(value);choose(value)},value===minutes])})}
  offer()
  return {range,el:plot.el,lanes:singles.map(one=>one.el),draw,load,update}
}
// A chart with its key, or if it is a lane, on a tile that names its one series and gives the reading.
function history(metric,lane=false){
  const el=node('div','',lane?'bubble-tile metric lane':'history'), legend=node('div','','legend')
  const canvas=node('canvas',''), tip=node('div','','tip'), summary=node('p',lane?'':'Loading history…','summary')
  const averages=node('table','','averages'), reading=node('strong','',metric.format===rate?'rate':'')
  canvas.tabIndex=0
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',metric.title+' history. Use the arrow keys to read values.')
  tip.hidden=true
  tip.setAttribute('role','status')
  const box=node('div','','plot')
  box.append(canvas,tip)
  const several=metric.series.length>1
  if(lane){
    el.style.setProperty('--tone','var('+metric.series[0][2]+')')
    const face=node('div','','face'), name=node('span','','name'), graph=node('div','','graph')
    name.append(...worded(metric.format===rate?[metric.series[0][0],metric.series[0][3]]:metric.series[0][0]))
    graph.append(box)
    face.append(name,reading,summary,graph)
    el.append(face)
  }else el.append(legend,box,averages,summary)
  // The current readings, in the key, and with the average and peak in the table that wide cards show.
  const now=metric.series.map(([name,,color,brief])=>{
    const item=node('span',''), figure=node('b',''), row=node('tr',''), head=node('th',''), cells=[node('td',''),node('td',''),node('td','')]
    item.style.setProperty('--tone','var('+color+')')
    head.style.setProperty('--tone','var('+color+')')
    head.scope='row'
    head.append(name)
    item.append(...worded(brief?[name,brief]:name),figure)
    row.append(head,...cells)
    return {item,row,cells,show(texts){figure.textContent=texts[0];cells.forEach((cell,i)=>{cell.textContent=texts[i]})}}
  })
  if(several){
    legend.append(...now.map(one=>one.item))
    const top=node('tr','')
    top.append(node('td',''),...['Now','Average','Peak'].map(text=>{const cell=node('th',text);cell.scope='col';return cell}))
    averages.append(top,...now.map(one=>one.row))
  }
  let points=[],from=0,to=1,hover=null,frame={left:0,right:0}
  const at=t=>new Date(t*1000).toLocaleTimeString('en-US',{timeZone:live.stats.zone,hour:'numeric',minute:'2-digit',second:'2-digit',hourCycle:settings.hours==='24'?'h23':'h12'})
  function draw(rows,minutes){
    if(rows){
      to=rows.length?rows.at(-1)[0]:Date.now()/1000
      from=to-minutes*60
      points=rows.filter(r=>r[0]>=from)
      if(hover!==null&&hover>=points.length)hover=null
      summary.replaceChildren(...metric.series.map(([name,col],i)=>{
        const v=points.map(r=>r[col]).filter(n=>n!=null), last=v.length?metric.format(v.at(-1)):'—'
        const average=v.length?metric.format(Math.round(v.reduce((a,b)=>a+b,0)/v.length*10)/10):'—', peak=v.length?metric.format(Math.max(...v)):'—'
        now[i].show([last,average,peak])
        reading.textContent=last
        const text=node('span',several?name+': ':'')
        text.append(...v.length?[...worded(['Average','Avg']),' '+average+' · Peak '+peak]:['No readings yet'])
        return text
      }))
    }
    const w=canvas.clientWidth,h=canvas.clientHeight,style=getComputedStyle(el)
    // The card shows this chart only at some sizes.
    if(!w||!h)return
    // A small lane is only the line, from edge to edge.
    const bare=lane&&(w<200||h<64)
    const pad=bare?{left:0,right:0,top:4,bottom:0}:{left:metric.format===rate?70:42,right:lane?0:6,top:lane?12:28,bottom:22}
    frame=pad
    canvas.width=w*2;canvas.height=h*2
    const ctx=canvas.getContext('2d')
    ctx.scale(2,2)
    const peak=Math.max(0,...points.flatMap(r=>metric.series.map(s=>r[s[1]]||0)))
    const step=10**Math.floor(Math.log10(Math.max(peak,1)))
    const max=metric.format===rate?Math.max(1000,[1,2,5,10].map(n=>n*step).find(n=>n>=peak)):[5,10,25,50,100].find(n=>n>=peak)||100
    const X=t=>pad.left+(t-from)/(to-from)*(w-pad.left-pad.right)
    const Y=v=>h-pad.bottom-v/max*(h-pad.top-pad.bottom)
    ctx.font='570 11px "Albert Sans", Inter, sans-serif'
    ctx.fillStyle=style.getPropertyValue('--gray')
    ctx.strokeStyle=style.getPropertyValue('--line')
    for(const v of bare?[]:[0,max/2,max]){
      ctx.beginPath();ctx.moveTo(pad.left,Y(v));ctx.lineTo(w-pad.right,Y(v));ctx.stroke()
      ctx.fillText(metric.format(v),0,Y(v)+4)
    }
    const start=at(from).replace(/:\d\d(?= |$)/,'')
    // A narrow chart has room only for the end.
    if(!bare&&ctx.measureText(start+'  Now').width<w-pad.left-pad.right)ctx.fillText(start,pad.left,h-5)
    ctx.textAlign='right'
    if(!bare)ctx.fillText('Now',w-pad.right,h-5)
    for(const [,col,color] of metric.series){
      const ink=style.getPropertyValue(color)
      // Break the line wherever samples are missing.
      const runs=[]
      points.forEach((r,i)=>{
        if(r[col]==null)return
        const before=points[i-1]
        if(!before||before[col]==null||r[0]-before[0]>15)runs.push([])
        runs.at(-1).push([X(r[0]),Y(r[col])])
      })
      for(const run of runs){
        ctx.beginPath()
        run.forEach(p=>ctx.lineTo(...p))
        ctx.strokeStyle=ink;ctx.lineWidth=2;ctx.lineJoin='round';ctx.stroke()
        if(!several){
          ctx.lineTo(run.at(-1)[0],Y(0));ctx.lineTo(run[0][0],Y(0));ctx.closePath()
          ctx.globalAlpha=lane?.22:.12;ctx.fillStyle=ink;ctx.fill();ctx.globalAlpha=1
        }
      }
    }
    tip.hidden=hover===null
    if(hover===null)return
    const row=points[hover],x=X(row[0])
    ctx.strokeStyle=style.getPropertyValue('--gray');ctx.lineWidth=1
    ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,h-pad.bottom);ctx.stroke()
    for(const [,col,color] of metric.series)if(row[col]!=null){
      ctx.beginPath();ctx.arc(x,Y(row[col]),4.5,0,Math.PI*2)
      ctx.fillStyle=style.getPropertyValue(color);ctx.fill()
      ctx.strokeStyle=style.getPropertyValue('--bubble-modal-bg');ctx.lineWidth=2;ctx.stroke()
    }
    tip.replaceChildren(node('small',at(row[0])),...metric.series.map(([name,col])=>node('b',(several?name+' ':'')+(row[col]==null?'—':metric.format(row[col])))))
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x-tip.offsetWidth/2))+'px'
  }
  canvas.onpointermove=e=>{
    if(!points.length)return
    const box=canvas.getBoundingClientRect(), t=from+(e.clientX-box.left-frame.left)/(box.width-frame.left-frame.right)*(to-from)
    hover=points.reduce((best,r,i)=>Math.abs(r[0]-t)<Math.abs(points[best][0]-t)?i:best,0)
    draw()
  }
  canvas.onpointerleave=canvas.onblur=()=>{hover=null;if(points.length)draw()}
  canvas.onkeydown=e=>{
    const move={ArrowLeft:-1,ArrowRight:1}[e.key]
    if(!move||!points.length)return
    e.preventDefault()
    hover=Math.max(0,Math.min(points.length-1,(hover??points.length)+move*Math.max(1,Math.round(points.length/60))))
    draw()
  }
  return {el,draw,fail(){summary.textContent='Could not load history. Check your SSH connection.'}}
}
