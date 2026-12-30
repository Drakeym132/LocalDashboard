// How solid each layer of glass is, and how much of the scene's color it takes on. The Appearance card has the sliders.
// The defaults come from glass.css, which keepGlass rewrites when running preview.py.
import {api} from '/shell/api.js'
import {on} from '/shell/hub.js'
import {save,settings} from '/shell/settings.js'

const root=document.documentElement
const usual={}
for(const layer of ['card','tile','pill','menu'])for(const kind of ['frost','tint']){
  const key=layer+'-'+kind
  usual[key]=Math.round(getComputedStyle(root).getPropertyValue('--'+key)*100)
}
export const level=key=>settings.glass?.[key]??usual[key]
export const setLevel=(key,value)=>save({glass:{...settings.glass,[key]:value}})
// The default for a level, and a way back to it.
export const usualLevel=key=>usual[key]
export function resetLevel(key){
  const {[key]:was,...rest}=settings.glass||{}
  save({glass:Object.keys(rest).length?rest:null})
}
export function applyGlass(){
  for(const key of Object.keys(usual))root.style.setProperty('--'+key,level(key)/100)
}
on('settings',keys=>{if(keys.includes('glass'))applyGlass()})
// Make the current levels the defaults.
export async function keepGlass(){
  const values=Object.fromEntries(Object.keys(usual).map(key=>[key,level(key)]))
  await api('glass',values)
  Object.assign(usual,values)
  save({glass:null})
}
