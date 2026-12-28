// Display settings: scene, time of day, appearance and units. Each choice is saved in the browser.
import {$,node,pills} from '/shell/ui.js'
import {emit} from '/shell/hub.js'
import {look} from '/shell/look.js'
import {modal} from '/shell/modal.js'

$('prefs').onclick=()=>{
  const {root}=modal('Display settings')
  for(const [id,title,options] of [
    ['place','Scene',{lake:'Lake',desert:'Desert'}],
    ['scene','Time of day',{live:'Live',dawn:'Dawn',day:'Day',dusk:'Dusk',night:'Night'}],
    ['theme','Appearance',{scene:'Match scene',light:'Light',dark:'Dark',system:'System'}],
    ['hours','Time format',{'12':'12-hour','24':'24-hour'}],
    ['temp','Temperature',{C:'Celsius',F:'Fahrenheit'}]
  ]){
    const row=node('div','','setting')
    row.append(node('span',title),pills(title,options,options[localStorage[id]]||id==='scene'&&parseFloat(localStorage.scene)>=0?localStorage[id]:id==='hours'?'12':Object.keys(options)[0],key=>{
      localStorage[id]=key
      look()
      emit('redraw')
    }))
    root.append(row)
  }
}
