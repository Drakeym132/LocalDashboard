// Activity and Network: history charts that fill a whole tile.
import {liveHistory} from '/apps/monitor/history.js'
import {ACTIVITY,METRICS} from '/apps/monitor/metrics.js'

function charted(id,icon,metric){
  return {id,title:metric.title,icon,className:'charted',size:[6,2],mount(root,ctx){
    let alive=true
    const chart=liveHistory(metric,id+'Range',()=>alive,ctx)
    ctx.heading.append(chart.range)
    root.append(chart.el)
    ctx.on('status',fresh=>{if(fresh)chart.update()})
    ctx.on('redraw',chart.update)
    chart.update()
    return ()=>{alive=false}
  }}
}
export const activity=charted('activity','pulse',ACTIVITY)
export const network=charted('network','network',METRICS.network)
