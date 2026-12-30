// What each metric is called, which history columns it charts, and how its values read.
import {live} from '/shell/live.js'
import {settings} from '/shell/settings.js'

export const percent=n=>+n.toFixed(1)+'%', gib=n=>(n/2**30).toFixed(1)+' GiB'
// The same without zeros at the end, for a sentence. Big disks are in TiB.
export const amount=n=>n<2**40?+(n/2**30).toFixed(1)+' GiB':+(n/2**40).toFixed(2)+' TiB'
export const size=n=>n<2**30?Math.round(n/2**20)+' MiB':gib(n)
export const degrees=n=>settings.temp==='F'?Math.round(n*9/5+32)+'°F':n+'°C'
export const temp=n=>n==null?'':' · '+degrees(n)
export function rate(n){
  if(n==null)return '—'
  if(n<1000)return n+' B/s'
  return n<1e6?+(n/1e3).toFixed(1)+' KB/s':+(n/1e6).toFixed(1)+' MB/s'
}
// A series is [name, column in a history row, color variable, short name]. facts are read from the latest reading.
export const METRICS={
  cpu:{title:'CPU',series:[['CPU',1,'--cpu']],format:percent,processes:['cpu',percent],facts:()=>[['Processor',live.stats.model+temp(live.stats.temp)]]},
  gpu:{title:'GPU',series:[['GPU',2,'--gpu']],format:percent,facts:()=>live.stats.gpu?[
    ['Graphics',live.stats.gpu.name+temp(live.stats.gpu.temp)],['GPU memory',live.stats.gpu.used+' / '+live.stats.gpu.total+' MiB']]:[['Graphics','Unavailable']]},
  memory:{title:'Memory',series:[['Memory',3,'--memory','Mem']],format:percent,processes:['memory',size],facts:()=>[
    ['In use',gib(live.stats.ram[0])],['Available',gib(live.stats.ram[1]-live.stats.ram[0])]]},
  storage:{title:'Storage',series:[],facts:()=>[
    ['Used',gib(live.stats.disk[0])],['Not used',gib(live.stats.disk[1]-live.stats.disk[0])],['Capacity',gib(live.stats.disk[1])],['Mount','/']]},
  network:{title:'Network',series:[['Download',4,'--down','Down'],['Upload',5,'--up','Up']],format:rate,facts:()=>[['Interface',live.stats.interface||'Unavailable']]}
}
// The Activity tile charts these together, all as percentages.
export const ACTIVITY={title:'Activity',series:[METRICS.cpu,METRICS.gpu,METRICS.memory].flatMap(m=>m.series),format:percent}
