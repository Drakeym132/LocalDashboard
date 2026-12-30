// Top processes: the busiest by CPU and the largest by memory, refreshed every 5 seconds.
import {build,node,pills} from '/shell/ui.js'
import {watch} from '/shell/stream.js'
import {METRICS} from '/apps/monitor/metrics.js'

// The server ranks processes only while a page is watching. data is null if it couldn't.
export const watchProcesses=fn=>watch('processes',fn)
// Behind each row is its share of the largest one.
export const processRows=(data,field,format)=>data?data[field].map(item=>{
  const row=node('p','','bubble-tile bubble-tile--soft process '+field), line=node('span','','line'), who=node('span','','who'), level=node('span','','level')
  level.style.width=100*item[field]/(data[field][0][field]||1)+'%'
  who.append(node('span',item.name,'cut'),node('small','PID '+item.pid))
  who.title=item.name
  line.append(who,node('b',format(item[field])))
  row.append(level,line)
  return row
}):[node('p','Could not read processes on the server.')]
const RANKS={cpu:['CPU','CPU'],memory:['Memory','Mem']}
export default {id:'processes',title:'Top processes',brief:'Processes',icon:'layers',className:'ranked',size:[6,3],mount(root,ctx){
  const ref=build(root,`
    <div class="rankings" data-ref="rankings">
      <div class="ranking"><h3>CPU</h3><div class="processes" data-ref="cpu"><p>Measuring…</p></div></div>
      <div class="ranking"><h3>Memory</h3><div class="processes" data-ref="memory"><p>Measuring…</p></div></div>
    </div>`)
  // A narrow card shows one of the two.
  let rank=ctx.recall('rank') in RANKS?ctx.recall('rank'):'cpu'
  const choose=key=>{
    rank=key
    ctx.keep({rank})
    show()
  }
  const switcher=pills('Rank by',RANKS,rank,choose)
  function show(){
    ref('rankings').dataset.rank=rank
    ctx.menu({'Rank by':Object.entries(RANKS).map(([key,[text]])=>[text,()=>{switcher.show(key);choose(key)},key===rank])})
  }
  ctx.heading.append(switcher)
  show()
  return watchProcesses(data=>{
    for(const {processes} of [METRICS.cpu,METRICS.memory])ref(processes[0]).replaceChildren(...processRows(data,...processes))
  })
}}
