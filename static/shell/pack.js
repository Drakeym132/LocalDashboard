// Where each card goes on the grid, and how its neighbours trade space with it when it is resized.
//
// Cards go in order, each to the first place it fits, so a later card can fill a gap that an earlier one left.
// Where a gap is still there, the card to its left grows right into it, and then the card above grows down. So nothing is
// left empty where a card can grow into it. A card is shown at that size, which may be bigger than the one it saved.
export function pack(cards,columns){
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
  // All grow right before any grows down, so that a row is filled from the side first.
  for(const spot of spots){
    while(spot.x+spot.w<columns&&clear(spot.x+spot.w,spot.y,1,spot.h))spot.w++
    take(spot)
  }
  for(const spot of spots){
    while(spot.y+spot.h<rows.length&&clear(spot.x,spot.y+spot.h,spot.w,1))spot.h++
    take(spot)
  }
  return spots
}
// The shared edge that a resize of card i moves: its right edge for axis x, its bottom edge for axis y. before holds the
// cards that end on that line and after those that start on it, as far along as their edges overlap one another.
// whole is whether a bottom edge runs across the full page.
export function wall(spots,i,axis,columns){
  const [at,size,from,length]=axis==='x'?['x','w','y','h']:['y','h','x','w']
  const line=spots[i][at]+spots[i][size]
  let low=spots[i][from], high=low+spots[i][length], before, after, grew=true
  while(grew){
    const along=spot=>spot[from]<high&&spot[from]+spot[length]>low
    const found=test=>spots.flatMap((spot,k)=>test(spot)&&along(spot)?[k]:[])
    before=found(spot=>spot[at]+spot[size]===line)
    after=found(spot=>spot[at]===line)
    const touching=[...before,...after].map(k=>spots[k])
    const start=Math.min(low,...touching.map(spot=>spot[from]))
    const end=Math.max(high,...touching.map(spot=>spot[from]+spot[length]))
    grew=start<low||end>high
    low=start
    high=end
  }
  return {before,after,whole:axis==='y'&&low===0&&high===columns}
}
// The cards with new sizes, so that once packed, the neighbours of card i have traded space with it. size is the width
// (axis x) or height (axis y) wanted for card i. Changes start from the shown sizes, since those are what the user sees.
export function reshape(cards,spots,i,axis,size,{columns,least,shortest,tallest}){
  const next=cards.map(card=>({...card}))
  const {before,after,whole}=wall(spots,i,axis,columns)
  if(axis==='x'){
    size=Math.max(least,Math.min(columns-spots[i].x,size))
    let d=size-spots[i].w
    if(!d)return next
    if(!after.length){
      next[i].w=size
      // Room for another card at the end of the row lets the next one come up into it.
      if(-d>=least&&next[i+1])next[i+1].w=Math.min(next[i+1].w,-d)
      return next
    }
    // A neighbour too narrow to give up the space keeps its width, and drops to the next row instead.
    if(d>0&&after.some(k=>spots[k].w-d<least)){
      next[i].w=size
      return next
    }
    if(d<0)d=Math.max(d,least-Math.min(...before.map(k=>spots[k].w)))
    if(!d)return next
    for(const k of before)next[k].w=spots[k].w+d
    for(const k of after)next[k].w=spots[k].w-d
    return next
  }
  size=Math.max(shortest,Math.min(tallest,size))
  let e=size-spots[i].h
  if(!e)return next
  // An edge across the full page just moves the rows below it, so only one inside the page trades height.
  const nested=!whole&&after.length>0
  if(e>0&&!(nested&&after.every(k=>spots[k].h-e>=shortest))){
    next[i].h=size
    return next
  }
  if(e<0)e=Math.max(e,shortest-Math.min(...before.map(k=>spots[k].h)))
  if(!e)return next
  for(const k of before)next[k].h=Math.min(tallest,spots[k].h+e)
  if(nested)for(const k of after)next[k].h=Math.min(tallest,spots[k].h-e)
  return next
}
