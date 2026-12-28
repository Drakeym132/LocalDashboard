// A metric's details in the dialog: its history and facts and, for CPU and memory, the top processes.
import {fact,node} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {live} from '/shell/live.js'
import {modal} from '/shell/modal.js'
import {liveHistory} from '/apps/monitor/history.js'
import {processRows} from '/apps/monitor/processes.js'

export function openMetric(metric){
  const view=modal(metric.title), root=view.root
  if(!live.stats)return root.append(node('p','Waiting for server…'))
  const facts=node('div','','facts')
  const showFacts=()=>facts.replaceChildren(...metric.facts().map(f=>fact(...f)))
  showFacts()
  view.on('status',fresh=>{if(fresh)showFacts()})
  if(metric.series.length){
    const chart=liveHistory(metric,'range',view.alive)
    root.append(chart.range,chart.el)
    view.on('status',fresh=>{if(fresh)chart.update()})
    view.on('redraw',chart.draw)
    chart.load()
  }
  root.append(facts)
  if(metric.processes){
    const [field,format]=metric.processes
    const list=node('div','','processes')
    list.append(node('p','Measuring…'))
    root.append(node('h3','Top processes'),list)
    const load=async()=>{
      try{
        const data=await api('processes')
        if(!view.alive())return
        list.replaceChildren(...processRows(data[field],field,format))
      }catch{
        if(!view.alive())return
        list.replaceChildren(node('p','Could not read processes. Check your SSH connection.'))
      }
      setTimeout(()=>{if(view.alive())load()},5000)
    }
    load()
  }
}
