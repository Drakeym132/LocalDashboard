// Where each card goes on the grid. CSS could fill a gap with a later card, but not with a part of the card above it.
//
// Cards go in order, each to the first place it fits, so a later card can fill a gap that an earlier one left.
// If a gap is still there with more cards under it, the card above grows down to fill it. The space at the end of the page
// stays, and so does space beside a card. free is the index of a card to leave at its
// own height, such as while it is being resized.
export function pack(cards,columns,free=-1){
  const rows=[]  // For each row, which columns are taken.
  const clear=(x,y,w,h)=>{
    for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++)if(rows[row]?.[col])return false
    return true
  }
  const take=({x,y,w,h})=>{for(let row=y;row<y+h;row++)(rows[row]||=[]).fill(true,x,x+w)}
  const spots=cards.map(({w,h})=>{
    for(let y=0;;y++)for(let x=0;x+w<=columns;x++)if(clear(x,y,w,h)){
      const spot={x,y,w,h}
      for(let row=0;row<y+h;row++)rows[row]||=Array(columns).fill(false)
      take(spot)
      return spot
    }
  })
  spots.forEach((spot,i)=>{
    if(i===free)return
    let h=spot.h
    while(spot.y+h<rows.length&&clear(spot.x,spot.y+h,spot.w,1))h++
    if(spot.y+h===rows.length)return
    spot.h=h
    take(spot)
  })
  return spots
}
