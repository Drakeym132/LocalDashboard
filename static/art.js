// Draw a wide, layered mountain landscape at the display's native resolution.
(() => {
  const canvas = document.getElementById('landscape')
  function paint() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    const dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = w*dpr
    canvas.height = h*dpr
    const ctx = canvas.getContext('2d')
    const W = 1400, H = 240
    ctx.scale(canvas.width/W, canvas.height/H)
    let seed = 23489
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
    const gradient = (y1, y2, colors) => {
      const g = ctx.createLinearGradient(0, y1, 0, y2)
      colors.forEach((c,i) => g.addColorStop(i/(colors.length-1),c))
      return g
    }
    const polygon = (points, color) => {
      ctx.fillStyle = color
      ctx.beginPath()
      points.forEach(([x,y]) => ctx.lineTo(x,y))
      ctx.closePath()
      ctx.fill()
    }
    ctx.fillStyle = gradient(0, 180, ['#a3a3de','#d0b2df','#f6bcbe','#ffd29c','#ffdbb2'])
    ctx.fillRect(0,0,W,H)
    const aspect = (W/w)/(H/h)
    const sunX = w<650 ? 1090 : 935
    ctx.save()
    ctx.translate(sunX,100)
    ctx.scale(aspect,1)
    const glow = ctx.createRadialGradient(0,0,32,0,0,240)
    glow.addColorStop(0,'#fff2bbac')
    glow.addColorStop(.5,'#ffe2ad40')
    glow.addColorStop(1,'#ffe6aa00')
    ctx.fillStyle = glow
    ctx.fillRect(-240,-240,480,480)
    ctx.fillStyle = '#fffae5'
    ctx.beginPath()
    ctx.arc(0,0,34,0,Math.PI*2)
    ctx.fill()
    ctx.restore()
    for (let i=0;i<47;i++){
      const x = rand()*W, y=38+rand()*108, length=15+rand()*225
      const d = rand()*5
      polygon([[x,y],[x+length*.23,y-d*.24],[x+length*.4,y-d],[x+length*.5,y-d*.6],[x+length*.61,y-d*.72],[x+length,y+1]],'rgba(255,238,213,'+(.07+rand()*.23)+')')
    }
    function pine(x,y,size,shade) {
      const width = size * (.09+rand()*.074)*Math.min(1.6,aspect)
      const points = [[x,y-size]]
      for (let j=1;j<=13;j++) {
        const r=j/13
        points.push([x+r*width*(rand()*.5+.7),y-size*(1-r)], [x+r*width*.48,y-size*(1-r+.028)])
      }
      const left = points.slice(1).reverse().map(([a,b])=>[2*x-a,b+rand()*size*.033])
      polygon(points.concat(left),shade)
    }
    function ridge(anchors, roughness, top, bottom, trees=0, base=H) {
      const line=[]
      function segment(a,b,c,d) {
        if(c-a<2) { line.push([a,b]); return }
        const x=(a+c)/2, y=b===base&&d===base ? base : (b+d)/2+(rand()-.5)*roughness*Math.pow(c-a,.58)
        segment(a,b,x,y); segment(x,y,c,d)
      }
      for(let i=1;i<anchors.length;i++)segment(...anchors[i-1],...anchors[i])
      const shade=gradient(Math.min(...anchors.map(p=>p[1])),base,[top,bottom])
      polygon([...line,[W,base],[0,base]],shade)
      if (trees) for (const [x,y] of line) {
        if(y>base-2 || x<350)continue
        const size=trees*(.25+rand()**2)*(.35+Math.max(0,(x-970)/470))
        pine(x,y+3,size+3,shade)
      }
    }
    ridge([[0,108],[370,96],[460,131],[515,110],[565,121],[702,75],[800,132],[843,115],[915,145],[1030,112],[1100,123],[1240,69],[1400,87]],1.6,'#ac83ac','#fac3ac',0,182)
    ridge([[0,106],[400,124],[545,157],[650,140],[767,103],[861,143],[910,154],[995,136],[1130,84],[1190,91],[1310,45],[1400,77]],1.23,'#886fa5','#ebb0b3',0,183)
    ridge([[0,100],[394,137],[527,176],[673,133],[763,153],[844,164],[890,172],[991,152],[1070,127],[1190,88],[1265,109],[1400,65]],.97,'#726398','#d69eb1',0,184)
    ctx.fillStyle=gradient(181,H,['#ffcdac','#d599b3','#8a7ca6'])
    ctx.fillRect(0,181,W,H-181)
    for(let i=0;i<260;i++){
      const y=rand()*59
      ctx.fillStyle='rgba(255,234,186,'+(rand()*.7)+')'
      ctx.fillRect(sunX+(rand()-.5)*(90+y*5),181+y,rand()*49,.25+rand()*1.15)
    }
    ridge([[0,143],[400,150],[520,140],[595,156],[656,153],[745,174],[838,182],[862,188],[982,188],[1025,178],[1163,146],[1270,96],[1400,64]],.78,'#49427e','#9e79a3',8,188)
    ridge([[0,124],[301,198],[470,174],[559,178],[700,194],[770,205],[954,205],[1070,177],[1150,169],[1270,121],[1400,107]],.55,'#433965','#786092',16,205)
    ridge([[0,155],[250,211],[462,197],[589,204],[774,244],[882,254],[1040,222],[1203,182],[1400,136]],.68,'#403461','#514374',23)
    ridge([[0,210],[300,243],[1001,249],[1120,229],[1237,209],[1400,176]],.56,'#2e294f','#282642',45)
    for(let i=0;i<21;i++) {
      const x=1260+rand()*165
      pine(x,257,42+(x-1260)*rand()*.97,'#26233f')
    }
    const wash=ctx.createLinearGradient(0,0,w<650?1090:745,0)
    wash.addColorStop(0,'#e5e2fa')
    wash.addColorStop(.32,'#eee2f7f7')
    wash.addColorStop(.55,'#fae2e9d0')
    wash.addColorStop(1,'#ffd8da00')
    ctx.fillStyle=wash
    ctx.fillRect(0,0,W,H)
    if (w>640) for (const [x,y,s] of [[700,59,7],[723,45,9],[750,53,5],[779,37,5],[680,46,4]]) {
      ctx.beginPath()
      ctx.moveTo(x-s,y-s*.36)
      ctx.quadraticCurveTo(x-s*.25,y-s*.3,x,y+s*.3)
      ctx.quadraticCurveTo(x+s*.23,y-s*.25,x+s,y-s*.66)
      ctx.strokeStyle='#595170';ctx.lineWidth=1.6;ctx.stroke()
    }
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
    for (let i=0;i<pixels.data.length;i+=4) {
      const grain=(rand()-.5)*9
      for(let j=0;j<3;j++) pixels.data[i+j]+=grain
    }
    ctx.putImageData(pixels,0,0)
  }
  new ResizeObserver(paint).observe(canvas)
})()
