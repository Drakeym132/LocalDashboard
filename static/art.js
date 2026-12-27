'use strict'
// Paint a mountain lake behind the whole page, lit for the hour of the day.
// scene.set(hour) takes 0 to 24. The horizon sits at --horizon, set in style.css.
const scene = (() => {
  const canvas = document.getElementById('landscape')
  // Each ridge is [crest color, base color], from the farthest to the nearest.
  const night = {
    sky:['#0a0f26','#121a3a','#1d2650','#2d3566','#454677'],
    ridges:[['#363d6c','#4a4d7c'],['#2c3361','#41456f'],['#242a53','#363a63'],['#1a2044','#2a2f55'],['#151a39','#20264a'],['#10142d','#191e3c'],['#0b0e21','#12162e']],
    water:['#3b4070','#1f2750','#0f1531'], glow:'#aab8f0', disc:'#eef0ff', cloud:'#8d97cf', wash:'#0e1330'
  }
  const golden = {
    sky:['#a3a3de','#d0b2df','#f6bcbe','#ffd29c','#ffdbb2'],
    ridges:[['#ac83ac','#fac3ac'],['#886fa5','#ebb0b3'],['#726398','#d69eb1'],['#49427e','#9e79a3'],['#433965','#786092'],['#403461','#584a7a'],['#2e294f','#383158']],
    water:['#eab3bb','#c993b4','#8a7ca6'], glow:'#ffe9b0', disc:'#fffae5', cloud:'#ffeed5', wash:'#ece4fa'
  }
  const day = {
    sky:['#6ea8e2','#93c1ec','#b7d8f3','#d6e9f5','#eef3ee'],
    ridges:[['#93b3d2','#cfe0ea'],['#7a9fc4','#bdd4e2'],['#6189ae','#a5c3d3'],['#4a7590','#86aab8'],['#3b6675','#67929a'],['#2f5661','#4f7c80'],['#234650','#3a666b']],
    water:['#cfe6f0','#8fbcd6','#5f93b8'], glow:'#fffbe2', disc:'#fffef5', cloud:'#ffffff', wash:'#eaf4fc'
  }
  const keys = [[0,night],[5.25,night],[6.5,golden],[8.5,day],[16,day],[18,golden],[19.75,night],[24,night]]
  const channels = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16))
  const alpha = (hex,a) => 'rgba('+channels(hex)+','+a+')'
  function mix(a,b,t) {
    if (Array.isArray(a)) return a.map((v,i) => mix(v,b[i],t))
    const to = channels(b)
    return '#'+channels(a).map((v,i) => Math.round(v+(to[i]-v)*t).toString(16).padStart(2,'0')).join('')
  }
  function palette(hour) {
    const i = keys.findIndex(([t]) => t > hour), [t0,a] = keys[i-1], [t1,b] = keys[i]
    return Object.fromEntries(Object.keys(a).map(k => [k, mix(a[k],b[k],(hour-t0)/(t1-t0))]))
  }
  const isNight = hour => hour < 5.9 || hour >= 18.9

  let hour = 12, painted = ''
  function paint() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const key = [w,h,hour.toFixed(1)].join()
    if (key === painted) return
    painted = key
    const dark = isNight(hour), colors = palette(hour)
    const horizon = parseFloat(getComputedStyle(canvas).getPropertyValue('--horizon'))
    const dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = w*dpr
    canvas.height = h*dpr
    const ctx = canvas.getContext('2d')
    // Ridges are drawn on a 1400-wide stage whose waterline is y=205.
    const W = 1400, H = 205
    const scale = Math.max(w/W, horizon/245), lift = Math.min(scale,1.35)
    const left = (w-W*scale)*.72, first = -left/scale, last = first+w/scale
    const top = H-horizon/lift
    const stage = () => ctx.setTransform(scale*dpr,0,0,lift*dpr,left*dpr,(horizon-H*lift)*dpr)
    const page = () => ctx.setTransform(dpr,0,0,dpr,0,0)
    let seed = 23489
    const rand = () => (seed = seed*16807 % 2147483647)/2147483647
    const gradient = (y1,y2,stops) => {
      const g = ctx.createLinearGradient(0,y1,0,y2)
      stops.forEach((c,i) => g.addColorStop(i/(stops.length-1),c))
      return g
    }
    const polygon = (points,color) => {
      ctx.fillStyle = color
      ctx.beginPath()
      points.forEach(([x,y]) => ctx.lineTo(x,y))
      ctx.closePath()
      ctx.fill()
    }

    // Sky, stars, then the sun or moon on its arc.
    stage()
    ctx.fillStyle = gradient(top,H,colors.sky)
    ctx.fillRect(first,top,last-first,H-top+1)
    const depth = Math.max(0,Math.min(1,hour < 12 ? (6.3-hour)/1 : (hour-18.7)/1))
    for (let i=0;i<190;i++) {
      const x = first+rand()*(last-first), y = top+rand()**1.4*(H-top-40), r = .35+rand()**5*1.25
      ctx.fillStyle = 'rgba(236,240,255,'+(.2+rand()*.75)*depth+')'
      ctx.beginPath()
      ctx.ellipse(x,y,r,r*scale/lift,0,0,Math.PI*2)
      ctx.fill()
    }
    const share = dark ? ((hour+24-18.9)%24)/11 : (hour-5.9)/13
    const along = Math.max(0,Math.min(1,share))
    const x0 = Math.max(600,first+50), x1 = Math.min(1180,last-60)
    const sunX = x0+(x1-x0)*along, peak = H-(horizon-124)/lift, sunY = 122-Math.sin(along*Math.PI)*(122-peak)
    ctx.save()
    ctx.translate(sunX,sunY)
    ctx.scale(1,scale/lift)
    const glow = ctx.createRadialGradient(0,0,20,0,0,dark?170:250)
    glow.addColorStop(0,alpha(colors.glow,dark?.34:.7))
    glow.addColorStop(.5,alpha(colors.glow,dark?.1:.25))
    glow.addColorStop(1,alpha(colors.glow,0))
    ctx.fillStyle = glow
    ctx.fillRect(-250,-250,500,500)
    const radius = (dark?18:28)/Math.max(1,scale*.9)
    ctx.fillStyle = colors.disc
    ctx.beginPath()
    if (dark) {
      ctx.arc(0,0,radius,-1.95,1.25)
      ctx.arc(-radius*.52,radius*.2,radius*.86,1.02,-1.67,true)
    } else ctx.arc(0,0,radius,0,Math.PI*2)
    ctx.fill()
    ctx.restore()
    for (let i=0;i<47;i++) {
      const x = rand()*W, y = top+30+rand()*(H-top-85), length = 15+rand()*225, d = rand()*5
      polygon([[x,y],[x+length*.23,y-d*.24],[x+length*.4,y-d],[x+length*.5,y-d*.6],[x+length*.61,y-d*.72],[x+length,y+1]],
        alpha(colors.cloud,(.07+rand()*.23)*(dark?.35:1)))
    }

    function pine(x,y,size,shade) {
      const width = size*(.09+rand()*.074), points = [[x,y-size]]
      for (let j=1;j<=13;j++) {
        const r = j/13
        points.push([x+r*width*(rand()*.5+.7),y-size*(1-r)],[x+r*width*.48,y-size*(1-r+.028)])
      }
      const mirror = points.slice(1).reverse().map(([a,b]) => [2*x-a,b+rand()*size*.033])
      polygon(points.concat(mirror),shade)
    }
    function ridge(index,anchors,roughness,trees=0) {
      const line = []
      function segment(a,b,c,d) {
        if (c-a<2) { line.push([a,b]); return }
        const x = (a+c)/2, y = b===H&&d===H ? H : Math.min(H,(b+d)/2+(rand()-.5)*roughness*Math.pow(c-a,.58))
        segment(a,b,x,y); segment(x,y,c,d)
      }
      for (let i=1;i<anchors.length;i++) segment(...anchors[i-1],...anchors[i])
      const shade = gradient(Math.min(...anchors.map(p => p[1])),H,colors.ridges[index])
      polygon([...line,[W,H],[0,H]],shade)
      if (trees) for (const [x,y] of line) {
        if (y>H-2 || x<350) continue
        const size = trees*(.25+rand()**2)*(.35+Math.max(0,(x-970)/470))
        pine(x,y+3,size+3,shade)
      }
    }
    ridge(0,[[0,108],[370,96],[460,131],[515,110],[565,121],[702,75],[800,132],[843,115],[915,145],[1030,112],[1100,123],[1240,69],[1400,87]],1.6)
    ridge(1,[[0,106],[400,124],[545,157],[650,140],[767,103],[861,143],[910,154],[995,136],[1130,84],[1190,91],[1310,45],[1400,77]],1.23)
    ridge(2,[[0,100],[394,137],[527,176],[673,133],[763,153],[844,164],[890,172],[991,152],[1070,127],[1190,88],[1265,109],[1400,65]],.97)
    ridge(3,[[0,143],[400,150],[520,140],[595,156],[656,153],[745,178],[838,192],[862,H],[982,H],[1025,190],[1163,146],[1270,96],[1400,64]],.78,8)
    ridge(4,[[0,124],[301,192],[470,174],[559,178],[700,194],[770,H],[954,H],[1070,177],[1150,169],[1270,121],[1400,107]],.55,16)
    ridge(5,[[0,150],[250,196],[462,188],[589,197],[704,H],[1000,H],[1080,194],[1203,166],[1400,122]],.68,23)
    ridge(6,[[0,186],[240,H],[1100,H],[1160,198],[1260,176],[1400,142]],.56,40)

    // The lake: a stretched reflection under tinted water.
    const waterline = Math.round(horizon*dpr), below = canvas.height-waterline
    ctx.setTransform(1,0,0,-below/waterline,0,canvas.height)
    ctx.drawImage(canvas,0,0,canvas.width,waterline,0,0,canvas.width,waterline)
    page()
    const water = ctx.createLinearGradient(0,horizon,0,h)
    colors.water.forEach((c,i) => water.addColorStop(i/2,alpha(c,[.42,.55,.78][i])))
    ctx.fillStyle = water
    ctx.fillRect(0,horizon,w,h-horizon)
    const sunPx = left+sunX*scale
    for (let i=0;i<520;i++) {
      const y = rand()**1.5*(h-horizon), nearSun = i%3>0
      const length = (6+rand()*40)*(1+y/160)
      const x = nearSun ? sunPx+(rand()-.5)*(80+y*.8) : rand()*w
      ctx.fillStyle = alpha(nearSun?colors.disc:colors.cloud,rand()*(nearSun?.5:.22)*(dark?.5:1))
      ctx.fillRect(x-length/2,horizon+1+y,length,.5+rand()*(1+y/260))
    }

    // A soft haze behind the clock keeps its text readable.
    ctx.save()
    ctx.translate(w*.16,horizon*.62)
    ctx.scale(Math.max(w*.42,330),horizon*.72)
    const wash = ctx.createRadialGradient(0,0,0,0,0,1)
    wash.addColorStop(0,alpha(colors.wash,.86))
    wash.addColorStop(.5,alpha(colors.wash,.66))
    wash.addColorStop(1,alpha(colors.wash,0))
    ctx.fillStyle = wash
    ctx.fillRect(-1,-1,2,2)
    ctx.restore()

    if (!dark && w>640) {
      stage()
      ctx.strokeStyle = colors.ridges[4][0]
      ctx.lineWidth = 1.5
      for (const [x,y,s] of [[700,49,7],[723,35,9],[750,43,5],[779,27,5],[680,36,4]]) {
        ctx.beginPath()
        ctx.moveTo(x-s,y-s*.36)
        ctx.quadraticCurveTo(x-s*.25,y-s*.3,x,y+s*.3)
        ctx.quadraticCurveTo(x+s*.23,y-s*.25,x+s,y-s*.66)
        ctx.stroke()
      }
    }
    // Fine grain hides gradient banding.
    ctx.setTransform(1,0,0,1,0,0)
    const grain = document.createElement('canvas')
    grain.width = grain.height = 256
    const g = grain.getContext('2d'), pixels = g.createImageData(256,256)
    for (let i=0;i<pixels.data.length;i+=4) {
      pixels.data.fill(rand()<.5?0:255,i,i+3)
      pixels.data[i+3] = rand()*9
    }
    g.putImageData(pixels,0,0)
    ctx.fillStyle = ctx.createPattern(grain,'repeat')
    ctx.fillRect(0,0,canvas.width,canvas.height)
  }
  new ResizeObserver(paint).observe(canvas)
  return {isNight, set(value) { hour = value%24; paint() }}
})()
