// Where each card goes on the grid, and how its neighbours make way for it when it is resized.
//
// Cards go in order, each to the first place it fits, so a later card can fill a gap that an earlier one left. No card is
// ever shown bigger than its size to fill a gap: space that no card fits in stays empty.
// least is the narrowest a card can show in this window. A card saved narrower shows at that width.
export function pack(cards,columns,least=1){
  const rows=[]  // For each row, which columns are taken.
  const clear=(x,y,w,h)=>{
    for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++)if(rows[row]?.[col])return false
    return true
  }
  return cards.map(card=>{
    const w=Math.max(least,card.w), h=card.h
    for(let y=0;;y++)for(let x=0;x+w<=columns;x++)if(clear(x,y,w,h)){
      for(let row=y;row<y+h;row++)(rows[row]||=Array(columns).fill(false)).fill(true,x,x+w)
      return {x,y,w,h}
    }
  })
}
// The cards with card i at a new width (axis x) or height (axis y). spots is where the cards show now.
// A card that shrinks leaves the others at their sizes. One that grows moves the cards beside or below it along into empty
// space, and once there is none, they give up some of their size. If they can't give up enough, they keep their sizes and
// go wherever they fit next.
export function reshape(cards,spots,i,axis,size,{columns,least,shortest,tallest}){
  const spot=spots[i], alone=()=>cards.map((card,k)=>k===i?{...card,[side]:size}:{...card})
  const [at,side,from,length]=axis==='x'?['x','w','y','h']:['y','h','x','w']
  const [low,high]=axis==='x'?[least,columns]:[shortest,tallest]
  size=Math.max(low,Math.min(high,size))
  if(size===spot[side])return cards.map(card=>({...card}))
  const line=spot[at]+spot[side]
  // How far the cards after this one can move along: to the end of the row, or in a stack, to the bottom of the taller cards
  // beside it. Where no taller card is beside it, the rows below just move down.
  const limit=axis==='x'?columns:Math.max(...spots.filter(other=>other.y<line).map(other=>other.y+other.h))
  if(size<spot[side]||spot[at]+size>limit)return alone()
  const next=alone()
  const others=spots.flatMap((other,k)=>other[at]>=line&&other[at]+other[side]<=limit
    &&other[from]<spot[from]+spot[length]&&other[from]+other[length]>spot[from]?[k]:[])
  // Go along each row the card is in (or in a stack, each column), and where the others no longer fit, make the biggest smaller.
  for(let n=spot[from];n<spot[from]+spot[length];n++){
    const along=others.filter(k=>spots[k][from]<=n&&spots[k][from]+spots[k][length]>n)
    const shown=k=>Math.max(low,next[k][side])
    for(let over=spot[at]+size+along.reduce((sum,k)=>sum+shown(k),0)-limit;over>0;over--){
      const most=along.reduce((most,k)=>shown(k)>shown(most)?k:most)
      if(shown(most)===low)return alone()
      next[most][side]=shown(most)-1
    }
  }
  // Check that they do all keep their places, or else they would have made way for nothing.
  const kept=pack(next,columns,least).every((to,k)=>to[from]===spots[k][from]&&(others.includes(k)||to[at]===spots[k][at]))
  return kept?next:alone()
}
