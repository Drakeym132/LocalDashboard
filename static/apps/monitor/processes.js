// Top processes: the busiest by CPU and the largest by memory, refreshed every 5 seconds.
import {build,node} from '/shell/ui.js'
import {api} from '/shell/api.js'
import {METRICS} from '/apps/monitor/metrics.js'

export const processRows=(items,field,format)=>items.map(item=>{
  const row=node('p','','bubble-tile bubble-tile--soft')
  row.append(node('span',item.name),node('small','PID '+item.pid),node('b',format(item[field])))
  return row
})
export default {id:'processes',title:'Top processes',icon:'layers',size:[6,3],mount(root){
  const ref=build(root,`
    <div class="rankings">
      <div><h3>CPU</h3><div class="processes" data-ref="cpu"><p>Measuring…</p></div></div>
      <div><h3>Memory</h3><div class="processes" data-ref="memory"><p>Measuring…</p></div></div>
    </div>`)
  let timer, alive=true
  async function rank(){
    if(!document.hidden)try{
      const data=await api('processes')
      for(const {processes} of [METRICS.cpu,METRICS.memory])ref(processes[0]).replaceChildren(...processRows(data[processes[0]],...processes))
    }catch{
      for(const id of ['cpu','memory'])ref(id).replaceChildren(node('p','Could not read processes. Check your SSH connection.'))
    }
    if(alive)timer=setTimeout(rank,5000)
  }
  rank()
  return ()=>{alive=false;clearTimeout(timer)}
}}
