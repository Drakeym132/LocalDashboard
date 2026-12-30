// History charts: up to an hour of a metric's readings, with values on hover or by arrow key.
import {node,pills} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {live} from '/shell/live.js'
import {save,settings} from '/shell/settings.js'
import {rate} from '/apps/monitor/metrics.js'

// A history chart that stays current, with buttons for its time range. The choice is saved as the setting key,
// for one card if memory is its ctx.
// Call update after each reading. Nothing is drawn once alive() turns false.
export function liveHistory(metric,key,alive=()=>true,memory={recall:key=>settings[key],keep:save}){
  let rows=[], loading=false, minutes=memory.recall(key)||'15'
  const plot=history(metric)
  const draw=()=>{if(rows.length)plot.draw(rows,+minutes)}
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
  const range=pills('Time range',{'3':'3 min','15':'15 min','60':'1 hour'},minutes,value=>{minutes=value;memory.keep({[key]:value});draw()})
  return {range,el:plot.el,draw,load,update}
}
function history(metric){
  const el=node('div','','history'), legend=node('div','','legend')
  const canvas=node('canvas',''), tip=node('div','','tip'), summary=node('p','Loading history…','summary')
  canvas.tabIndex=0
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',metric.title+' history. Use the arrow keys to read values.')
  tip.hidden=true
  tip.setAttribute('role','status')
  if(metric.series.length>1)for(const [name,,color] of metric.series){
    const item=node('span',name), key=node('i','')
    key.style.background='var('+color+')'
    item.prepend(key);legend.append(item)
  }
  const box=node('div','','plot')
  box.append(canvas,tip)
  el.append(legend,box,summary)
  let points=[],from=0,to=1,hover=null
  const pad={left:metric.format===rate?70:42,right:6,top:28,bottom:22}
  const at=t=>new Date(t*1000).toLocaleTimeString('en-US',{timeZone:live.stats.zone,hour:'numeric',minute:'2-digit',second:'2-digit',hourCycle:settings.hours==='24'?'h23':'h12'})
  function draw(rows,minutes){
    if(rows){
      to=rows.length?rows.at(-1)[0]:Date.now()/1000
      from=to-minutes*60
      points=rows.filter(r=>r[0]>=from)
      if(hover!==null&&hover>=points.length)hover=null
      summary.replaceChildren(...metric.series.map(([name,col])=>{
        const v=points.map(r=>r[col]).filter(n=>n!=null)
        return node('span',(metric.series.length>1?name+': ':'')+(v.length?'Average '+metric.format(Math.round(v.reduce((a,b)=>a+b,0)/v.length*10)/10)+' · Peak '+metric.format(Math.max(...v)):'No readings yet'))
      }))
    }
    const w=canvas.clientWidth,h=canvas.clientHeight,style=getComputedStyle(el)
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
    for(const v of [0,max/2,max]){
      ctx.beginPath();ctx.moveTo(pad.left,Y(v));ctx.lineTo(w-pad.right,Y(v));ctx.stroke()
      ctx.fillText(metric.format(v),0,Y(v)+4)
    }
    const start=at(from).replace(/:\d\d(?= |$)/,'')
    // A narrow chart has room only for the end.
    if(ctx.measureText(start+'  Now').width<w-pad.left-pad.right)ctx.fillText(start,pad.left,h-5)
    ctx.textAlign='right'
    ctx.fillText('Now',w-pad.right,h-5)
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
        if(metric.series.length===1){
          ctx.lineTo(run.at(-1)[0],Y(0));ctx.lineTo(run[0][0],Y(0));ctx.closePath()
          ctx.globalAlpha=.12;ctx.fillStyle=ink;ctx.fill();ctx.globalAlpha=1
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
    tip.replaceChildren(node('small',at(row[0])),...metric.series.map(([name,col])=>node('b',(metric.series.length>1?name+' ':'')+(row[col]==null?'—':metric.format(row[col])))))
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x-tip.offsetWidth/2))+'px'
  }
  canvas.onpointermove=e=>{
    if(!points.length)return
    const box=canvas.getBoundingClientRect(), t=from+(e.clientX-box.left-pad.left)/(box.width-pad.left-pad.right)*(to-from)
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
