// Signals between the shell and the apps.
//   status(fresh)  the server answered with a new reading (fresh), or didn't answer
//   redraw         colors, units or sizes changed, so charts and readings need repainting
//   signedout      the server no longer accepts this page's session
//   lost           the stream of events from the server broke off
//   settings(keys) these settings changed, here or in another browser
//   day            the scene moved to another time of day
//   layout         the cards were moved, resized, added or removed
//   files          files on the server were changed from this page
//   shells         a shell was opened, closed or shown in another card
const listeners = {}
// Returns a function that stops listening.
export function on(name, fn) {
  const list = listeners[name] ||= []
  list.push(fn)
  return () => { list.splice(list.indexOf(fn),1) }
}
export function emit(name, ...args) {
  for (const fn of [...listeners[name] || []]) fn(...args)
}
// Listeners that end together, when their app or dialog closes. onclose adds something else to do then.
export function scope() {
  const offs = []
  return {on: (name, fn) => { offs.push(on(name, fn)) }, onclose: fn => { offs.push(fn) }, end: () => offs.splice(0).forEach(off => off())}
}
