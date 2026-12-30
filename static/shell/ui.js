// Small pieces of interface shared by the shell and the apps.
import {live} from '/shell/live.js'

export const $ = id => document.getElementById(id)
const paths = {
  cpu:'M7 5h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2V7q0-2 2-2M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  gpu:'M2 4v15m0-13h18q2 0 2 2v7q0 2-2 2H2m6 0v2h8v-2M12 11.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0m3-1.5h4m-4 3h4',
  memory:'M2 6h20v10h-20zM6 10v2m4-2v2m4-2v2m4-2v2M5 16v3m4-3v3m6-3v3m4-3v3',
  disk:'M2 14l3-9h14l3 9v5H2zM2 14h20M6 16.5h.2m3 0h.2',
  network:'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 19h.1',
  fan:'M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 10C9.5 7 10 3 13.5 3S18 7.5 13.7 11M13.7 13c3.8-.7 7 1.7 5.3 4.8s-6.7 1.5-6.6-3.8M10.3 13C9 16.7 5.3 18.2 3.5 15.2S6 9.7 10.3 11',
  activity:'M2 12h5l3-9 4 18 3-9h5',
  pulse:'M12 21 3.5 12a5.7 5.7 0 0 1 8.5-7 5.7 5.7 0 0 1 8.5 7ZM5 13h4l2-4 2 6 2-3h5',
  layers:'M2 7 12 2l10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  sliders:'M4 7h9m4 0h3M4 17h3m4 0h9M17 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5m0-4v.25',
  terminal:'M4 5l7 7-7 7m9-1h8',
  history:'M3 12a9 9 0 1 1 2 6M3 6v6h6M12 7v5l3 2',
  shield:'M12 2c3 2 6 3 8 3v7q0 6-8 10-8-4-8-10V5c2 0 5-1 8-3Zm-3 10 2 2 4-4',
  services:'M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M5.6 18.4l2.1-2.1m8.6-8.6 2.1-2.1M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  folder:'M3 7q0-2 2-2h4l2 2.5h8q2 0 2 2V17q0 2-2 2H5q-2 0-2-2Z',
  file:'M6 3h8l5 5v11q0 2-2 2H7q-2 0-2-2V4q0-1 1-1M14 3v5h5',
  undo:'M4 12a8 8 0 1 0 2.5-5.8M4 3v5h5',
  refresh:'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5',
  download:'M12 4v11m-5-5 5 5 5-5M4 20h16',
  upload:'M12 16V5M7 10l5-5 5 5M4 20h16',
  more:'M5 12h.1M12 12h.1M19 12h.1',
  plus:'M12 4v16M4 12h16', up:'M12 20V4m-7 7 7-7 7 7', down:'M12 4v16m-7-7 7 7 7-7',
  chevron:'M6 9l6 6 6-6', back:'M15 6l-6 6 6 6',
  close:'M5 5l14 14M5 19 19 5', stop:'M6 6h12v12H6z'
}
export function icon(el, name) {
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
}
// Draw the icon each data-icon element under root names.
export function icons(root) {
  root.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon))
}
export function node(tag, text, cls) {
  const el = document.createElement(tag)
  el.textContent = text
  if(cls) el.className = cls
  return el
}
// Add an app's own markup to root and draw its icons. Returns a lookup for its data-ref elements,
// which an app uses in place of IDs so that it can be open more than once.
export function build(root, markup) {
  root.insertAdjacentHTML('beforeend',markup)
  icons(root)
  return name=>root.querySelector('[data-ref="'+name+'"]')
}
// Words with a shorter form for narrow cards: spans of which style.css shows one. text can also be plain.
export const worded=text=>Array.isArray(text)?[node('span',text[0],'full'),node('span',text[1],'brief')]:[node('span',text)]
// Buttons of which one is chosen. choose(key) is called when that is another, and show(key) on the group marks one as chosen.
// An option's text can be [text, short text], and narrow cards show the short one. The group is one track unless cls names another style.
export function pills(label,options,value,choose,cls='track'){
  const group=node('div','',cls)
  group.setAttribute('role','group')
  group.setAttribute('aria-label',label)
  const select=key=>{
    for(const btn of group.children){
      btn.dataset.active=btn.dataset.key===key
      btn.setAttribute('aria-pressed',btn.dataset.active)
    }
  }
  for(const [key,text] of Object.entries(options)){
    const btn=node('button','')
    btn.append(...worded(text))
    btn.dataset.key=key
    btn.onclick=()=>{select(key);choose(key)}
    group.append(btn)
  }
  select(value)
  group.show=select
  return group
}
// A day in few words, in the server's time zone: Today, Yesterday, Dec 28, or with the year if it is another.
export function since(time){
  const now=Date.now()+live.offset, day=(ms,extra)=>new Date(ms).toLocaleDateString('en-US',{timeZone:live.stats?.zone,month:'short',day:'numeric',...extra})
  const full=ms=>day(ms,{year:'numeric'}), then=time*1000
  if(full(then)===full(now))return 'Today'
  if(full(then)===full(now-864e5))return 'Yesterday'
  return full(then).slice(-4)===full(now).slice(-4)?day(then):full(then)
}
export function fact(name,value){
  const row=node('p',name)
  row.append(node('b',value))
  return row
}
