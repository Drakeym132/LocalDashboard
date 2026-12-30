// Activity and Network: history charts that fill a whole card. A tiny or tall card has a lane for each series, and a card in
// between has them in one chart, with a table beside it on a full row.
import {node} from '/shell/ui.js'
import {liveHistory} from '/apps/monitor/history.js'
import {ACTIVITY,METRICS} from '/apps/monitor/metrics.js'

function charted(id,icon,metric){
  return {id,title:metric.title,icon,className:'charted',size:[6,2],mount(root,ctx){
    let alive=true
    const chart=liveHistory(metric,id+'Range',()=>alive,ctx,true), lanes=node('div','','lanes')
    ctx.heading.append(chart.range)
    lanes.append(...chart.lanes)
    root.append(chart.el,lanes)
    ctx.on('status',fresh=>{if(fresh)chart.update()})
    ctx.on('redraw',chart.update)
    chart.update()
    return ()=>{alive=false}
  }}
}
export const activity=charted('activity','pulse',ACTIVITY)
export const network=charted('network','network',METRICS.network)
