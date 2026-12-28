// Top processes: the busiest by CPU and the largest by memory, refreshed every 5 seconds.
import {build,node} from '/shell/ui.js'
import {watch} from '/shell/stream.js'
import {METRICS} from '/apps/monitor/metrics.js'

// The server ranks processes only while a page is watching. data is null if it couldn't.
export const watchProcesses=fn=>watch('processes',fn)
export const processRows=(data,field,format)=>data?data[field].map(item=>{
  const row=node('p','','bubble-tile bubble-tile--soft')
  row.append(node('span',item.name),node('small','PID '+item.pid),node('b',format(item[field])))
  return row
}):[node('p','Could not read processes on the server.')]
export default {id:'processes',title:'Top processes',icon:'layers',size:[6,3],mount(root){
  const ref=build(root,`
    <div class="rankings">
      <div><h3>CPU</h3><div class="processes" data-ref="cpu"><p>Measuring…</p></div></div>
      <div><h3>Memory</h3><div class="processes" data-ref="memory"><p>Measuring…</p></div></div>
    </div>`)
  return watchProcesses(data=>{
    for(const {processes} of [METRICS.cpu,METRICS.memory])ref(processes[0]).replaceChildren(...processRows(data,...processes))
  })
}}
