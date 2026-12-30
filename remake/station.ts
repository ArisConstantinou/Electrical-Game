import * as T from 'three'
import {wear} from './stock-wear'
import {mineral,vessel} from './mix-finish'
import {sacks,spill,stationFloor} from './mix-stock'
import { SiteKit, sequence, type Point, type Solid } from './site-kit'
import type {CrewPose} from './crew-task'
import type {LivePour} from './live-pour'

const tau = Math.PI * 2
const tilt = -.94
const hub: Point = [-1.66, .872, 2.64]
const inlet:Point=[-.531,.107,-.24]
const duration = 4
type Material = T.MeshStandardMaterial

// Arc-length UVs on turned surfaces keep runs of old slurry vertical.
// A point on a rolled lip receives the same texel scale as the shoulder.
function revolve(kit:SiteKit,mat:Material,profile:number[][],at:Point=[0,0,0],n=72,
  tint?:(y:number,r:number,a:number,k:number)=>number){
  const g=new T.LatheGeometry(profile.map(([y,r])=>new T.Vector2(r,y)),n)
  const {uv}=g.attributes,offset=[0]
  for(let i=1;i<profile.length;i++)offset.push(offset[i-1]+Math.hypot(
    profile[i][0]-profile[i-1][0],profile[i][1]-profile[i-1][1]))
  const color=new T.BufferAttribute(new Float32Array(uv.count*3),3)
  for(let j=0;j<uv.count;j++){
    const i=j%profile.length,[y,r]=profile[i],u=uv.getX(j)
    const v=offset[i]/offset[profile.length-1]
    uv.setXY(j,u,profile[0][0]>profile[profile.length-1][0]?1-v:v)
    const value=tint?tint(y,r,u*tau,i):1
    color.setXYZ(j,value,value,value)
  }
  g.setAttribute('color',color)
  kit.add(g.translate(...at),mat)
}

function hoop(kit:SiteKit,mat:Material,center:Point,radius:number,gauge:number,axis:'x'|'y'|'z'){
  const ring=new T.TorusGeometry(radius,gauge,10,radius>.17?88:56)
  if(mat.map){
    const uv=ring.attributes.uv,tile=mat.userData.tile
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*tau*radius/tile,uv.getY(i)*tau*gauge/tile)
  }
  if(axis==='x')ring.rotateY(Math.PI/2)
  if(axis==='y')ring.rotateX(Math.PI/2)
  kit.add(ring.translate(...center),mat)
}

function sand(grit:T.Texture) {
  const rings=28, steps=72, rng=sequence(219)
  const p:number[]=[], uv:number[]=[], colors:number[]=[], faces:number[]=[]
  const scoop:number[]=[]
  for (let r=0;r<=rings;r++) for (let k=0;k<=steps;k++) {
    const s=r/rings, a=tau*k/steps
    const rr=s*(.956+.024*Math.sin(3*a)+.019*Math.cos(7*a)+.015*Math.sin(13*a))
    const x=.407*rr*Math.cos(a)-.039*(1-s), z=.274*rr*Math.sin(a)+.045*(1-s)
    const ripples = Math.sin(47*x+16*z)*.005+Math.cos(30*z+5*x)*.004
    const y=.0005+(1-s**1.25)*(.222+.02*Math.sin(4*a)*s+Math.sin(7*a)*.012*s)
      +Math.sin(s*Math.PI)*(ripples+.011*(rng()-.5))
    const shade=(.88+.19*rng())*(.57+.44*T.MathUtils.smoothstep(y,0,.138))
    const start=r*(steps+1)
    p.push(x,k===steps?p[start*3+1]:y,z)
    scoop.push(k===steps?scoop[start]:y*Math.exp(-((x+.036)**2/.006 + (z+.079)**2/.012)))
    uv.push(x*3.1,z*3.1)
    const c=k===steps?colors[start*3]:shade
    colors.push(c,c,c)
    if (r&&k) {
      const d=r*(steps+1)+k, b=d-steps-1
      faces.push(b-1,b,d-1,d-1,b,d)
    }
  }
  const g = new T.BufferGeometry()
  g.setIndex(faces)
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.computeVertexNormals()
  const heap = new T.Mesh(g,new T.MeshStandardMaterial({
    color:0xffddaa,map:grit,bumpMap:grit,bumpScale:.0015,roughness:1,vertexColors:true
  }))
  heap.castShadow=heap.receiveShadow=true
  heap.name='Sand · shovel furrow'
  heap.position.set(-.711,0,2.409)
  const dig = (depth:number) => {
    const pos=g.attributes.position
    for(let i=0;i<pos.count;i++) pos.setY(i,p[3*i+1]-depth*scoop[i])
    pos.needsUpdate=true
    g.computeVertexNormals()
    g.computeBoundingSphere()
  }
  // Two points on the actual sand surface. The outer one is accessible
  // when the station is moved to the far side of the utility room wall.
  const pickup=(outside:boolean)=>{
    // Use a face centroid so a steep shovel ray cannot miss on a seam.
    const vertex=outside?17*(steps+1)+42:11*(steps+1)+54
    const point=new T.Vector3(),v=new T.Vector3()
    for(const i of [vertex,vertex-1,vertex-steps-1])point.add(v.fromBufferAttribute(g.attributes.position,i))
    return heap.localToWorld(point.multiplyScalar(1/3))
  }
  return {heap, dig, pickup}
}

function bucket(grit:T.Texture,alloy:T.Texture,plastic:T.Texture){
  const kit=new SiteKit()
  const blue=kit.material('Scuffed builders’ pail',0xffffff,.75)
  vessel(blue,'pail')
  const edge=kit.material('Moulded ribs',0x2a5261,.73,.19)
  edge.map=edge.bumpMap=plastic;edge.bumpScale=.00025
  const handle=kit.material('Galvanized wire',0xbab9af,.47,.18,undefined,undefined,1,.62)
  handle.map=handle.bumpMap=alloy;handle.bumpScale=.00021
  const dark=kit.material('Pail · rubber grip',0x272a29,.87,.17)
  dark.map=dark.bumpMap=plastic;dark.bumpScale=.00031
  revolve(kit,blue,[[0,.121],[0,.126],[.002,.13],[.007,.131],[.015,.131],[.027,.132],
    [.074,.138],[.174,.151],[.211,.156],[.221,.157],[.229,.158],[.246,.16],[.27,.161]],
    [0,0,0],72,(y,_r,a)=>.56+.44*T.MathUtils.smoothstep(y,0,.048)+.05*Math.cos(8*a)-.24*T.MathUtils.smoothstep(y,.21,.23))
  revolve(kit,edge,[[.27,.161],[.271,.155],[.269,.153],[.24,.152],[.221,.15],[.16,.144],
    [.076,.132],[.022,.124],[.019,.117],[.019,0]],[0,0,0],72,(y)=>.18+.82*(y/.27)**3)
  for(const y of [.231,.246,.268])hoop(kit,edge,[0,y,0],.16,.005,'y')
  hoop(kit,dark,[0,.004,0],.127,.0038,'y')
  for(const x of [-.161,.161]){
    kit.block(edge,[x,.218,0],[.018,.046,.039],.005)
    kit.rod(dark,[x*.98,.217,0],[x*1.065,.217,0],.012,24)
    kit.rod(handle,[x*1.06,.217,0],[x*1.10,.217,0],.007,20)
  }
  // Folded wire bail, with the revolving sleeve touching the near side.
  const arc=Array.from({length:41},(_,i)=>{
    const a=i*Math.PI/40
    return new T.Vector3(.175*Math.cos(a),.217-.086*Math.sin(a),-.16*Math.sin(a))
  })
  kit.add(new T.TubeGeometry(new T.CatmullRomCurve3(arc),40,.0031,10),handle)
  kit.rod(dark,[-.052,.133,-.158],[.052,.133,-.158],.011,24)
  for(const s of [-1,1])kit.rod(edge,[s*.049,.133,-.158],[s*.053,.133,-.158],.0125,24)
  for(let i=-5;i<=5;i++)kit.rod(dark,[i*.008-.001,.133,-.158],[i*.008+.001,.133,-.158],.0117,20)
  kit.flush()

  // A scoop leaves a central hollow and a curled, higher rim. Positions
  // are relative to the fill radius, so the top fits all eight levels.
  const rings=21,steps=80,tri:number[]=[],pos:number[]=[],tint:number[]=[],uv:number[]=[]
  for(let i=0;i<=rings;i++)for(let j=0;j<steps;j++){
    const r=i/rings,a=j*tau/steps,x=r*Math.cos(a),z=r*Math.sin(a)
    const furrow=Math.exp(-((x+.1)**2*4.4+(z+.31)**2*11))
    const streak=x+.15*z+.53*z*z+.017*Math.sin(11*z)
    const fold=.55*Math.sin(26*streak)+.45*Math.sin(12*z+9*x+.3*Math.cos(21*z))
    const rim=Math.exp(-((streak-.32)**2*81+z*z*2.7))
    const h=.034*r**7-.060*furrow+.046*rim+.016*fold+.005*Math.sin(59*x+7*z)*Math.cos(31*z)
    const c=(.9+.072*fold-.31*furrow+.077*rim)*(1-.55*r**8)
    pos.push(x,h,z);uv.push(x*.75,z*.75);tint.push(c,c,c)
    if(i===rings)continue
    const u=i*steps+j,v=i*steps+(j+1)%steps
    if(i)tri.push(u,v,u+steps)
    tri.push(v,v+steps,u+steps)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('color',new T.Float32BufferAttribute(tint,3))
  g.setIndex(tri);g.computeVertexNormals()
  const fill=new T.Mesh(g,new T.MeshStandardMaterial({color:wet,map:grit,bumpMap:grit,
    bumpScale:.00053,roughness:.62,vertexColors:true}))
  fill.name='Mortar pail · trowelled surface'
  fill.receiveShadow=true
  kit.root.add(fill)
  kit.root.name='Mortar pail'
  kit.root.position.set(-1.56,0,2.33)
  return {group:kit.root,fill}
}

// Drum coordinates use local +Y along the shaft. Only the shell, crown and
// helical lifters rotate. The yoke, trunnions and tilt wheel stay fixed.
const inner = [[-.306,0],[-.29,.129],[-.23,.235],[-.13,.294],[-.074,.304],
  [.01,.304],[.092,.284],[.282,.197],[.322,.191]]

function machine(alloy:T.Texture,plastic:T.Texture) {
  const frame = new SiteKit(), rotor = new SiteKit()
  const paint = frame.material('Enamelled frame',0xc44a0f,.52)
  const black = frame.material('Tyres and grips',0x242526,.89)
  const steel = frame.material('Weathered steel',0x706f69,.49,1,undefined,undefined,1,.62)
  const iron = frame.material('Cast iron',0x43423c,.65,1,undefined,undefined,1,.45)
  const orange = rotor.material('Drum · worn enamel',0xffffff,.49)
  vessel(orange,'drum')
  const liner = rotor.material('Drum · abraded steel',0xffffff,.77)
  vessel(liner,'liner')
  for(const m of [steel,iron,paint,black]){
    m.userData.tile=m===black?.16:.285
    m.map=m.bumpMap=m===black||m===paint?plastic:alloy
    m.bumpScale=m===black?.00049:.00031
  }
  const outer = [[-.331,0],[-.33,.102],[-.311,.14],[-.25,.236],[-.219,.267],[-.144,.305],
    [-.09,.318],[-.049,.32],[.008,.32],[.081,.302],[.115,.289],[.29,.209],[.313,.205],[.322,.205]]
  revolve(rotor,orange,outer,[0,0,0],96,(y,r,a)=>
    (.96+.038*Math.cos(8*a+13*y))*(1-.33*Math.exp(-((y+.054)**2)/.0027))*(r<.2?.82:1))
  revolve(rotor,liner,[[.322,.205],...inner.slice().reverse()],[0,0,0],96,(y,_r,a)=>{
    const visible=.11+.86*T.MathUtils.smoothstep(y,-.29,.34)
    const vane=1-.53*Math.max(0,Math.cos(3*(a-1.31*y)))**26
    return visible*vane
  })
  // Flush wear bands at the formed seams, independent of the drive gear.
  hoop(rotor,iron,[0,-.085,0],.318,.0028,'y')
  hoop(rotor,steel,[0,.307,0],.206,.0023,'y')
  hoop(rotor,steel,[0,.318,0],.2,.009,'y')
  hoop(rotor,paint,[0,.111,0],.289,.006,'y')
  revolve(rotor,iron,[[-.081,.316],[-.081,.33],[-.034,.33],[-.034,.316]])
  for(let i=0;i<80;i++) {
    const a=tau*i/80
    rotor.block(steel,[.332*Math.sin(a),-.058,.332*Math.cos(a)],[.013,.044,.014],0,[0,a,0])
  }
  for (let i=0;i<3;i++) {
    const start=i*tau/3
    // A folded edge catches the light on both sides of each steel paddle.
    // The continuously twisted section follows the inside contour as it spins.
    const corners:number[]=[],tri:number[]=[],uv:number[]=[],tint:number[]=[]
    for(let k=0;k<=24;k++){
      const t=1+6*k/24,idx=Math.floor(t),u=t-idx
      const [y0,r0]=inner[idx],[y1,r1]=inner[idx+1]
      const y=y0+u*(y1-y0),r=r0+u*(r1-r0)
      for(let edge=0;edge<4;edge++){
        const inset=edge===1||edge===2,thickness=edge>=2?.0036:0
        const a=start+1.31*y+(inset?.16:0)+thickness/r
        const radius=inset?r-.049-.018*Math.cos(y*7):r+.0006
        corners.push(radius*Math.sin(a),y,radius*Math.cos(a))
        uv.push(inset?.38:0,y*4.2)
        const bright=inset?.86:.33
        tint.push(bright,bright*.98,bright*.94)
        const n=k*4+edge,b=k*4+(edge+1)%4
        if(k<24)tri.push(n,b,n+4,n+4,b,b+4)
      }
    }
    tri.push(0,2,1,0,3,2,96,97,98,96,98,99)
    const paddle=new T.BufferGeometry()
    paddle.setAttribute('position',new T.Float32BufferAttribute(corners,3))
    paddle.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    paddle.setAttribute('color',new T.Float32BufferAttribute(tint,3))
    paddle.setIndex(tri);paddle.computeVertexNormals()
    rotor.add(paddle,steel)
    const rim=Array.from({length:25},(_,j)=>new T.Vector3().fromBufferAttribute(paddle.attributes.position,4*j+1))
    rotor.add(new T.TubeGeometry(new T.CatmullRomCurve3(rim),28,.0035,8),steel)
    for (const [y,r] of [[-.147,.31],[.018,.318],[.197,.253]]) {
      const a=start+1.31*y
      rotor.rod(iron,[(r-.02)*Math.sin(a),y,(r-.02)*Math.cos(a)],
        [(r+.008)*Math.sin(a),y,(r+.008)*Math.cos(a)],.011,6)
    }
  }
  rotor.rod(iron,[0,-.312,0],[0,-.284,0],.069,24)
  rotor.rod(steel,[0,-.285,0],[0,-.275,0],.027,6)
  steel.side=T.DoubleSide
  rotor.flush()
  rotor.root.name='Powered drum'
  rotor.root.rotation.order='XYZ'
  rotor.root.rotation.x=tilt
  rotor.root.position.set(...hub)

  // Folded steel base, axle and twin treaded wheels on the motor end.
  frame.block(paint,[0,.363,0],[.864,.065,.061],.006)
  frame.rod(steel,[-.39,.128,-.387],[-.39,.128,.387],.017,12)
  for(const s of [-1,1]) {
    const z=s*.312
    frame.section='tyre'+s
    hoop(frame,black,[-.39,.128,z],.095,.032,'z')
    frame.rod(black,[-.39,.128,z-.025],[-.39,.128,z+.025],.092,36)
    frame.rod(paint,[-.39,.128,z-.031],[-.39,.128,z+.031],.071,32)
    frame.rod(iron,[-.39,.128,z-.039],[-.39,.128,z+.039],.036,24)
    frame.rod(steel,[-.39,.128,z-.045],[-.39,.128,z+.045],.022,6)
    for(let i=0;i<30;i++) {
      const a=tau*i/30
      frame.block(black,[-.39+.125*Math.cos(a),.128+.125*Math.sin(a),z],[.006,.014,.042],0,[0,0,a])
    }
    frame.section=undefined
    frame.rod(paint,[-.39,.389,0],[-.39,.128,s*.244],.026)
    frame.rod(paint,[.381,.39,0],[.381,.035,s*.235],.022)
    frame.block(iron,[.381,.014,s*.235],[.084,.028,.093],.004)
    frame.rod(steel,[s*.398,.37,0],[s*.398,.835,.016],.026)
    frame.rod(paint,[s*.398,.37,0],[s*.398,.821,.016],.032)
    frame.rod(iron,[s*.348,.833,.016],[s*.458,.833,.016],.044,16)
    frame.rod(steel,[s*.356,.835,.016],[s*.356,.494,.171],.023)
    frame.rod(paint,[s*.14,.364,0],[s*.398,.607,0],.016)
  }
  frame.rod(iron,[.381,.034,-.248],[.381,.034,.248],.017)
  frame.rod(steel,[-.361,.494,.171],[.361,.494,.171],.024)
  frame.rod(iron,[0,.491,.17],[0,.661,.262],.046,20)
  frame.rod(steel,[0,.491,.17],[0,.595,.223],.063,20)
  // Pinion and bearing housing facing the cast crown at its left tangent.
  frame.rod(iron,[-.36,.782,.121],[-.36,.864,.006],.036,18)
  frame.rod(steel,[-.36,.796,.103],[-.36,.876,-.013],.014,12)

  // Fixed mixer supply and moulded cable gland, routed behind the axle.
  frame.rod(black,[-.514,.61,.143],[-.514,.545,.143],.017,18)
  for(let i=0;i<5;i++)frame.rod(iron,[-.514,.549+i*.007,.143],[-.514,.552+i*.007,.143],.018,16)
  frame.section='supply'
  const mains=new T.CatmullRomCurve3([
    [-.514,.55,.143],[-.516,.41,.154],[-.562,.14,.204],[-.596,.014,.249],
    [-.715,.009,.336],[-.893,.009,.347],[-1.02,.009,.509],[-1.11,.009,.786]
  ].map(([x,y,z])=>new T.Vector3(x,y,z)))
  frame.add(new T.TubeGeometry(mains,50,.0075,10),black)
  frame.rod(black,[-1.11,.009,.786],[-1.134,.028,.855],.019,16)
  frame.rod(paint,[-1.134,.028,.855],[-1.182,.028,.986],.028,20)
  frame.rod(black,[-1.182,.028,.986],[-1.335,.01,1.43],.008,12)
  // A low temporary water takeoff inside the existing machine footprint.
  // Its service face is also the endpoint used by the apprentice hose.
  const [tx,ty,tz]=inlet
  frame.rod(iron,[tx,0,tz+.088],[tx,.012,tz+.088],.034,24)
  frame.rod(steel,[tx,.012,tz+.088],[tx,ty,tz+.088],.0135,20)
  frame.rod(iron,[tx,ty-.028,tz+.088],[tx,ty+.023,tz+.088],.021,12)
  frame.rod(iron,[tx,ty,tz+.054],[tx,ty,tz+.106],.021,12)
  frame.rod(steel,[tx,ty,tz+.043],[tx,ty,tz+.059],.022,6)
  frame.rod(paint,[tx,ty,tz+.012],[tx,ty,tz+.046],.02,24)
  frame.rod(black,[tx,ty,tz-.004],[tx,ty,tz+.014],.0145,24)
  for(const d of [.017,.025,.033])hoop(frame,black,[tx,ty,tz+d],.0198,.0015,'z')
  frame.rod(steel,[tx,.127,tz+.088],[tx,.151,tz+.088],.006,16)
  frame.block(paint,[tx,.152,tz+.086],[.012,.011,.078],.003)
  frame.section=undefined
  // Engine shroud, ventilation slots, rubber switch boot and recessed buttons.
  frame.block(iron,[-.47,.73,.021],[.2,.278,.365],.025)
  frame.block(paint,[-.474,.726,.021],[.187,.296,.351],.022)
  frame.block(paint,[-.469,.738,.022],[.178,.243,.39],.021)
  frame.block(black,[-.472,.743,-.177],[.139,.089,.015],.007)
  const on=frame.material('Run lamp',0x478154,.36)
  const off=frame.material('Stop',0xad2618,.42)
  frame.block(on,[-.439,.743,-.19],[.048,.052,.016],.004)
  frame.block(off,[-.506,.743,-.193],[.048,.052,.022],.004)
  // Raised switch markings share the existing metal batch.
  frame.block(steel,[-.439,.743,-.1985],[.0036,.023,.0012],.00052)
  hoop(frame,steel,[-.506,.743,-.2045],.0103,.00165,'z')
  for(let j=0;j<7;j++)frame.block(black,[-.571,.659+.022*j,.018],[.006,.009,.221],.002)
  for (const x of [-.54,-.401]) for(const y of [.659,.817]) {
    frame.rod(steel,[x,y,-.177],[x,y,-.168],.006,6)
  }
  frame.flush()
  const wheelStart=frame.root.children.length
  frame.section='handwheel'
  hoop(frame,iron,[.47,.833,.016],.186,.012,'x')
  for(let i=0;i<4;i++) {
    const a=tau*i/4+.44
    frame.rod(iron,[.47,.833,.016],[.47,.833+.186*Math.sin(a),.016+.186*Math.cos(a)],.009)
  }
  frame.rod(steel,[.447,.833,.016],[.489,.833,.016],.031,6)
  frame.rod(black,[.469,.751,-.151],[.555,.751,-.151],.016,12)
  frame.flush()
  const wheel=frame.root.children.slice(wheelStart)
  frame.section=undefined
  // Crimped switch bezel, fixing washers and the hand wheel stop.
  for(const x of [-.439,-.506]){
    frame.block(iron,[x,.743,-.182],[.059,.063,.01],.004)
    frame.block(black,[x,.743,-.187],[.054,.057,.006],.003)
  }
  for(const s of [-1,1]){
    frame.rod(steel,[.381,.031,s*.28],[.381,.031,s*.253],.025,20)
    frame.rod(iron,[.381,.031,s*.287],[.381,.031,s*.279],.017,6)
    frame.section='tyre'+s
    for(let i=0;i<6;i++){
      const a=i*tau/6,x=-.39+.054*Math.sin(a),y=.128+.054*Math.cos(a)
      frame.rod(steel,[x,y,s*.343],[x,y,s*.349],.0068,6)
    }
    frame.section=undefined
  }
  frame.rod(iron,[.443,.833,.016],[.454,.833,.016],.078,48)
  for(let i=0;i<14;i++){
    const a=i*tau/14,y=.833+.061*Math.cos(a),z=.016+.061*Math.sin(a)
    frame.rod(black,[.454,y,z],[.455,y,z],.0078,12)
  }
  frame.flush()
  // Powder settles on upward-facing tubes, hubs and the bottom brace.
  // Bake it into this chassis only, never onto the moving lamp.
  for(const part of frame.root.children){
    if(!(part instanceof T.Mesh)||part.material===on||part.material===off)continue
    const {position:p,normal,color}=part.geometry.attributes
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i),ny=normal.getY(i)
      const feet=1-T.MathUtils.smoothstep(y,.012,.22)
      const stain=.49+.24*Math.cos(41*x+51*y)+.23*Math.sin(187*x+141*z+57*y)
      const dust=(.12+.31*feet+.21*Math.max(0,ny))*stain
      const light=(.88+.12*ny-.27*feet)*(1-dust)
      const c=part.material.color
      color.setXYZ(i,light+.36*dust/(c.r+.034),light+.31*dust/(c.g+.034),light+.23*dust/(c.b+.034))
    }
  }
  frame.root.position.set(hub[0],0,hub[2])
  frame.root.name='Mixer · chassis'
  return {frame:frame.root,drum:rotor.root,on,wheel}
}

// Cross-sections of a horizontal material surface through the inclined drum.
// Solve for the width at each depth from the inside radius, independent of spin.
function mixture(grit:T.Texture) {
  const g = new T.PlaneGeometry(1,1,8,56)
  const mat = new T.MeshStandardMaterial({map:grit,bumpMap:grit,bumpScale:.0018,roughness:.93})
  const m = new T.Mesh(g,mat)
  m.position.set(...hub)
  m.receiveShadow=true
  m.name='Mixer · charge'
  const fill = (y:number,color:number,angle=tilt) => {
    const p=g.attributes.position
    const s=Math.sin(angle),c=Math.cos(angle)
    const widths:number[][]=[]
    for (let i=0;i<=128;i++) {
      const z=-.37+.74*i/128, axis=y*c+z*s, cross=z*c-y*s
      const j=inner.findIndex(([a])=>a>=axis)
      if(j<1)continue
      const [a0,r0]=inner[j-1], [a1,r1]=inner[j]
      const r=r0+(r1-r0)*(axis-a0)/(a1-a0)
      if (r>Math.abs(cross)) widths.push([z,Math.sqrt(r*r-cross*cross)+.002])
    }
    if(!widths.length)return
    for (let i=0;i<p.count;i++) {
      const [z,w]=widths[Math.round((i/9|0)*(widths.length-1)/56)]
      const x=w*(i%9/4-1)
      p.setXYZ(i,x,y+.003*Math.sin(x*92+z*13)*Math.cos(z*38),z)
      g.attributes.uv.setXY(i,x*5,z*5)
    }
    p.needsUpdate=g.attributes.uv.needsUpdate=true
    g.computeVertexNormals()
    g.computeBoundingSphere()
    mat.color.setHex(color)
    mat.roughness=.93
  }
  return {mesh:m,fill}
}

export class Station {
  readonly solids: Solid[] = [
    {x:-1.675,z:2.646,w:1.116,d:.826,top:1.237},
    {x:-1.56,z:2.33,w:.338,d:.34,top:.27},
    {x:-.711,z:2.409,w:.794,d:.529,top:.228,stockpile:true},
    {x:-.711,z:2.877,w:.662,d:.372,top:.415,stockpile:true}
  ]
  running=false
  private spinning=false
  private startAngle=0
  get motorOn(){return this.running||this.spinning}
  get paused(){return this.remaining>0&&!this.running}
  pour?:LivePour
  private litres=0
  private turn=0
  private crank=new T.Vector3(.47,.833,.016)
  private lip=new T.Vector3()
  private handTime=0
  private handKind?:'wheel'|'start'|'stop'
  private held=false
  private pushed=false
  get handling(){return !!this.handKind}
  // Full-flow landing zone, measured from the trunnion at empty and
  // filled tray heights. This is only a parking cue, never a catch test.
  landingZone(out:T.Vector3){
    return out.copy(this.mixer.drum.position).add(this.root.position)
  }
  pourView(out:T.Vector3){
    return this.mixer.frame.localToWorld(out.set(.24,.715,-.26))
  }
  get turning(){return this.handKind==='wheel'}
  get grip(){
    return T.MathUtils.smoothstep(this.handTime,0,.32)*(1-T.MathUtils.smoothstep(this.handTime,.43,.78))
  }
  handTarget(out:T.Vector3){
    if(this.turning){
      out.set(.049,-.082,-.167).applyAxisAngle(xAxis,-this.turn).add(this.crank)
    }else{
      const start=this.handKind==='start'
      out.set(start?-.439:-.506,.743,start?-.20:-.206)
    }
    return this.mixer.frame.localToWorld(out)
  }
  operate(target:'drum'|'start'|'stop'|'wheel'){
    if(this.handling)return
    if(target==='wheel'&&(this.motorOn||this.paused||this.dry||this.carrying||this.collecting||!this.pour))
      return this.motorOn?'Stop mixer first':'Finish mixing before tipping'
    this.handKind=target==='drum'?(this.motorOn?'stop':'start'):target
    this.handTime=0;this.pushed=false;this.held=target==='wheel'
  }
  releaseWheel(){this.held=false}
  private setTurn(turn:number){
    this.turn=turn
    for(const mesh of this.mixer.wheel){
      mesh.rotation.x=-turn
      mesh.position.copy(this.crank).applyQuaternion(mesh.quaternion).negate().add(this.crank)
    }
    const angle=this.mixer.drum.rotation.x=tilt-turn*.624
    this.lip.set(0,.319,-.195).applyAxisAngle(xAxis,angle).add(this.mixer.drum.position)
    if(this.ready)this.pourSurface(angle,this.lip.y-hub[1],1-this.litres/16)
    // The stream centre leaves above the lower steel lip by its radius.
    this.lip.y+=.058
    this.root.localToWorld(this.lip)
    this.mixer.frame.updateMatrixWorld(true)
  }
  animateControls(dt:number){
    const kind=this.handKind
    if(!kind)return
    this.handTime+=dt
    if(kind==='wheel'){
      const target=this.held&&this.handTime>=.32?.79:0
      const prev=this.turn
      this.setTurn(T.MathUtils.clamp(target,prev-1.42*dt,prev+1.05*dt))
      if(this.held||this.turn>0)this.handTime=Math.min(.42,this.handTime)
    }else if(!this.pushed&&this.handTime>=.32){
      this.pushed=true
      return this.power(kind)
    }
    if(this.handTime>=.78)this.handKind=undefined
  }
  // Only the visible machine accepts power commands. The sacks, pail
  // and loose sand belong to the same scene graph but have other uses.
  control(ray:T.Ray,limit=1.85){
    const base=this.mixer.frame.position
    if(Math.abs(ray.origin.x-base.x-this.root.position.x)>2.6||Math.abs(ray.origin.z-base.z)>2.6)return
    this.raycaster.ray.copy(ray)
    this.raycaster.far=Math.min(1.85,limit)
    const hit=this.raycaster.intersectObject(this.root,true).find(h=>h.object.visible)
    // Include the gaps between spokes when looking along the axle.
    const centre=this.mixer.frame.localToWorld(this.crank.clone())
    const t=(centre.x-ray.origin.x)/ray.direction.x
    if(t>0&&t<=Math.min(this.raycaster.far,(hit?.distance??Infinity)+.035)&&
      ray.at(t,new T.Vector3()).distanceTo(centre)<.202)return 'wheel'
    if(!hit)return
    if(this.mixer.wheel.includes(hit.object))return 'wheel'
    let part=hit.object
    while(part.parent&&part.parent!==this.root)part=part.parent
    if(part!==this.mixer.frame&&part!==this.mixer.drum&&part!==this.charge.mesh)return
    // Include the raised metal I/O symbols and the boot around each button.
    const p=this.mixer.frame.worldToLocal(hit.point)
    if(p.z<-.174&&Math.abs(p.y-.743)<.047&&Math.abs(p.x+.472)<.073)
      return p.x>-.472?'start':'stop'
    return 'drum'
  }
  power(target:'start'|'stop'|'drum'){
    const start=target==='drum'?!this.motorOn:target==='start'
    if(!start){
      this.spinning=this.running=false
      this.mixer.on.emissive.setHex(0)
      return this.remaining?'Mixer paused · start to resume':'Mixer stopped'
    }
    if(this.ready)return 'Mortar ready · empty the drum first'
    this.running=this.remaining>0
    this.spinning=!this.running
    this.mixer.on.emissive.setHex(0x20ac39)
    return this.running?'Mixing · '+Math.ceil(this.remaining)+' s':
      this.cemented?'Mixer on · add water with the hose':this.carrying?'Mixer on · tip in the shovel':
      this.dry?'Mixer on · shovel in cement':'Mixer on · shovel in sand'
  }
  servings=8
  // The player's rig listens for changes to loaded. A working apprentice
  // carries their own powder, so their stroke must not animate the player.
  loaded=false
  private workerLoad=false
  private get carrying(){return this.loaded||this.workerLoad}
  private dry=false
  private cemented=false
  private collecting=false
  private mixed=false
  // Explicit batches may be ordered with a full pail. Preserve the existing
  // supply and decant the next eight portions when the pail is exhausted.
  private reserve=0
  // A partial pour can leave less than a whole two-litre trowel dose.
  private residue=0
  receiveMortar(){
    this.servings++
    this.mixed=true
    this.update(0)
  }
  get sparePortions(){return this.reserve}
  // The initial practice pail is available for manual work. Apprentice
  // installations require mortar actually mixed at this station.
  get needsMix(){return !this.mixed||this.servings<=0}
  private ready=false
  private remaining=0
  private previous=-1
  private readonly raycaster=new T.Raycaster()
  private readonly grit=mineral()
  private readonly alloy=wear('alloy')
  private readonly plastic=wear('polymer')
  private readonly mixer=machine(this.alloy,this.plastic)
  private readonly stock=sand(this.grit)
  private readonly pail=bucket(this.grit,this.alloy,this.plastic)
  private readonly cement=sacks(this.grit)
  private readonly powder=(this.cement.getObjectByName('Open cement sack') as T.Mesh).geometry
  private readonly original=this.powder.getAttribute('position').clone()
  private powderCut=-1
  private cutPowder(depth:number){
    if(depth===this.powderCut)return
    this.powderCut=depth
    const p=this.powder.attributes.position,rest=this.original
    for(let i=0;i<p.count;i++){
      const x=rest.getX(i)+.08,z=rest.getZ(i)+.02
      const f=Math.max(0,1-(x/.099)**2-(z/.058)**2)
      p.setY(i,rest.getY(i)-depth*.049*f*f)
    }
    p.needsUpdate=true
    this.powder.computeVertexNormals();this.powder.computeBoundingSphere()
  }
  blade?:{point:T.Vector3,elapsed:number,cement:boolean}
  get digging(){return this.blade?this.blade.elapsed/.93:0}
  get cementLoad(){return this.carrying&&this.dry||this.cemented}
  private readonly charge=mixture(this.grit)
  private readonly root=new T.Group()
  // SunCasters tracks drum rotation, bucket fill and the sand buffer's
  // position version. Only resting parts stay in the saved depth map.
  get trackedCasters(){return this.root}
  // Keep the wet surface horizontal while the drum tilts. At the end
  // of the pour the last thin residue drops back under the rim.
  pourSurface(angle:number,lip:number,poured:number){
    const y=Math.min(-.092,lip+.049-.037*poured)-.054*T.MathUtils.smoothstep(poured,.86,1)
    this.charge.fill(y,0x837965,angle)
    this.charge.mesh.material.roughness=.54
  }

  constructor(scene:T.Scene) {
    this.root.name='Mortar station'
    this.root.add(this.mixer.frame,this.mixer.drum,this.stock.heap,this.cement,this.pail.group,this.charge.mesh,
      spill(this.grit),stationFloor())
    scene.add(this.root)
    this.reset()
  }

  moveTo(x:number){
    for(const s of this.solids)s.x+=x-this.root.position.x
    this.root.position.x=x
    this.root.updateMatrixWorld(true)
  }
  save(){
    const {running,loaded,workerLoad,dry,ready,remaining,cemented,collecting,mixed,servings,reserve}=this
    return {running,loaded,workerLoad,dry,ready,remaining,cemented,collecting,mixed,servings,reserve,
      spinning:this.spinning,angle:this.mixer.drum.rotation.y,startAngle:this.startAngle,
      litres:this.litres,turn:this.turn,stream:this.pour?.save()??[],residue:this.residue}
  }
  restore(s:ReturnType<Station['save']>){
    this.running=!!s.running;this.loaded=!!s.loaded;this.dry=!!s.dry
    this.ready=!!s.ready;this.remaining=s.remaining
    this.litres=this.ready?T.MathUtils.clamp(s.litres??16,0,16):0
    this.residue=T.MathUtils.clamp(s.residue??0,0,2)
    this.pour?.reset(s.stream)
    this.handKind=undefined;this.held=false
    this.spinning=!!s.spinning&&!this.remaining&&!this.ready
    this.startAngle=s.startAngle??0
    this.mixer.drum.rotation.y=s.angle??0
    this.workerLoad=!!s.workerLoad
    // Older shifts treated the sand in the drum as premixed dry mortar.
    this.cemented=s.cemented??this.dry
    this.collecting=this.ready&&!!s.collecting
    this.mixed=!!s.mixed
    this.servings=s.servings??this.servings
    this.reserve=Number.isSafeInteger(s.reserve)&&s.reserve>0?s.reserve:0
    this.blade=undefined
    this.stock.dig(this.carrying||this.dry||this.remaining||this.ready ? .63 : 0)
    this.cutPowder(this.cementLoad||this.remaining||this.ready?1:0)
    this.mixer.on.emissive.setHex(this.motorOn?0x20ac39:0)
    this.charge.fill(-.216,0xaaa79e)
    if(this.dry)this.charge.fill(this.cemented?-.106:-.121,this.cemented?0xbdb9ad:0xe7bd7e)
    if(this.remaining||this.ready){
      this.charge.fill(-.092,0x89765a)
      this.charge.mesh.material.roughness=.54
      if(this.ready)this.charge.mesh.material.color.copy(wet)
    }
    this.setTurn(T.MathUtils.clamp(s.turn??0,0,.79))
    this.update(0)
    this.root.updateMatrixWorld(true)
  }

  reset() {
    this.running=this.loaded=this.workerLoad=this.dry=this.ready=false
    this.litres=this.residue=0;this.handKind=undefined;this.held=false
    this.pour?.reset();this.setTurn(0)
    this.cemented=this.collecting=this.mixed=false
    this.remaining=0
    this.previous=-1
    this.servings=8
    this.reserve=0
    this.blade=undefined;this.stock.dig(0);this.cutPowder(0)
    this.spinning=false
    this.startAngle=this.mixer.drum.rotation.y=0
    this.mixer.on.emissive.setHex(0)
    this.charge.fill(-.216,0xaaa79e)
    this.update(0)
    this.root.updateMatrixWorld(true)
  }

  private nextSupply(){
    if(this.remaining)return 'mix'
    if(this.ready)return this.collecting?'refill':'collect'
    if(this.cemented)return 'water'
    if(this.dry)return this.carrying?'tipCement':'cement'
    return this.carrying?'empty':'scoop'
  }
  get supplyAction(){return this.nextSupply()}

  supplyPose():CrewPose {
    const action=this.nextSupply()
    const digging=action==='scoop'||action==='cement'
    const shovel=digging||action==='empty'||action==='tipCement'
    const tool=shovel?'shovel':action==='refill'||action==='collect'?'trowel':'hose'
    const outside=this.root.position.x<0
    const target=action==='scoop'?this.stock.pickup(outside):
      action==='cement'?this.cement.localToWorld(new T.Vector3(-.080,.43,-.02)):
      action==='collect'?this.charge.mesh.localToWorld(new T.Vector3(0,-.052,-.15)):
      action==='refill'?this.pail.group.localToWorld(new T.Vector3(0,.255,0)):
      this.mixer.drum.localToWorld(new T.Vector3(0,.318,0))
    // Offset the feet beyond the west wall when the workbench is outside.
    const x=target.x-(digging&&outside ? .39 : 0)
    // The lower sand face needs a shorter stance to keep both wrists on the shaft.
    const reach=action==='scoop' ? .94 : shovel ? 1.16 : action==='collect' ? .692 : .585
    const z=target.z-Math.sqrt(reach**2-(target.x-x)**2)
    const feed=tool==='hose'?this.mixer.frame.localToWorld(new T.Vector3(...inlet)):undefined
    return {action,tool,x,z,yaw:Math.atan2(x-target.x,z-target.z),target,inlet:feed,phase:0,gang:1,angle:0}
  }

  supplyAct(action:string,requested=false):boolean {
    // Revalidate the action when the hand reaches its target. The player
    // may have supplied an ingredient while the apprentice was walking.
    if(this.turning||this.turn||(!requested&&!this.needsMix)||this.running||action!==this.nextSupply())return false
    const p=this.supplyPose(),eye=new T.Vector3(p.x,1.56,p.z)
    const ray=new T.Ray(eye,p.target.clone().sub(eye).normalize())
    this.transfer(p.tool,ray,true,requested)
    return this.nextSupply()!==action
  }

  act(tool:string,ray:T.Ray):string|null {
    return this.transfer(tool,ray,false)
  }

  private transfer(tool:string,ray:T.Ray,crew:boolean,requested=false):string|null {
    if(this.turning||this.turn)return 'Wait for the drum to return'
    this.raycaster.ray.copy(ray)
    this.raycaster.far=tool==='hose'?4.2:tool==='shovel'?2.15:tool==='trowel'?2.05:1.85
    this.mixer.drum.updateMatrixWorld(true)
    const hit=this.raycaster.intersectObject(this.root,true).find(h=>h.object.visible)
    // A sightline through the empty opening can miss the far inner
    // wall of the drum at the very same reach as the front lip.
    let atMouth=false
    if(tool==='shovel'&&this.carrying||tool==='trowel'&&this.ready||tool==='hose'&&this.cemented){
      const center=this.mixer.drum.localToWorld(new T.Vector3(0,.318,0))
      const normal=new T.Vector3(0,1,0).transformDirection(this.mixer.drum.matrixWorld)
      const point=ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(normal,center),new T.Vector3())
      atMouth=!!point&&ray.direction.dot(normal)<0&&point.distanceTo(center)<.195&&
        ray.origin.distanceTo(point)<=Math.min(this.raycaster.far,hit?.distance??Infinity)
    }
    if(!hit&&!atMouth)return null
    if(this.running)return 'Mixing · '+Math.ceil(this.remaining)+' s'
    if(this.remaining)return 'Mixer paused · press Start to resume'
    const target=atMouth?this.mixer.drum:hit!.object
    const pail=target.parent===this.pail.group
    const sand=target===this.stock.heap
    const sacks=target.parent===this.cement
    const machine=!sand&&!sacks&&!pail
    if(this.ready) {
      if(tool!=='trowel'||(!machine&&!pail))return 'Mortar ready · use the trowel at the mixer or pail'
      if(!requested&&this.servings>=8&&this.mixed)return 'Pail full · use some mortar first'
      if(crew&&!this.collecting){
        if(!machine)return 'Collect mortar from the drum first'
        this.collecting=true
        return 'Loaded · carry wet mortar to the pail'
      }
      if(crew&&!pail)return 'Transfer the mortar into the pail'
      this.collecting=false
      const portions=(this.litres+this.residue)/2
      this.residue=2*(portions-Math.floor(portions))
      const available=Math.floor(portions)+(this.mixed?this.servings:0)
      this.reserve+=Math.max(0,available-8)
      this.mixed=true
      this.servings=Math.min(8,available)
      this.litres=0
      this.ready=false
      this.charge.fill(-.216,0xaaa79e)
      this.stock.dig(0);this.cutPowder(0)
      this.update(0)
      return 'Pail refilled · '+this.servings.toFixed(1)+' portions'
    }
    if(this.cemented) {
      if(tool!=='hose'||!machine)return 'Add water · aim the hose at the mixer'
      this.startAngle=this.mixer.drum.rotation.y
      this.spinning=false
      this.running=true
      this.cemented=this.dry=false
      this.remaining=duration
      this.mixer.on.emissive.setHex(0x20ac39)
      this.charge.fill(-.092,0x89765a)
      this.charge.mesh.material.roughness=.54
      return 'Water added · mixing for 4 s'
    }
    if(this.carrying) {
      if(tool!=='shovel'||!machine)return 'Tip the shovel into the mixer'
      this.loaded=this.workerLoad=false
      this.blade=undefined
      if(this.dry){
        this.cemented=true
        this.charge.fill(-.106,0xbdb9ad)
        return 'Cement added · use the hose on the mixer'
      }
      this.dry=true
      this.charge.fill(-.121,0xe7bd7e)
      return 'Sand added · shovel cement from the open sack'
    }
    if(this.dry){
      if(tool!=='shovel'||!sacks)return 'Scoop cement from the open sack'
      this.workerLoad=crew;this.loaded=!crew
      if(crew)this.cutPowder(1)
      else this.blade={point:this.cement.localToWorld(new T.Vector3(-.080,.43,-.02)),elapsed:.001,cement:true}
      return 'Cement loaded · tip it into the mixer'
    }
    if(sand&&tool==='shovel') {
      this.workerLoad=crew;this.loaded=!crew
      if(crew)this.stock.dig(.63)
      else this.blade={point:hit!.point.clone(),elapsed:.001,cement:false}
      return 'Shovel loaded · tip it into the mixer'
    }
    return sacks?'Add sand before cement':'Use the shovel on the sand pile'
  }

  update(dt:number) {
    if(this.turn&&!this.turning)this.setTurn(Math.max(0,this.turn-1.42*dt))
    if(this.pour&&(this.turn||this.pour.active)){
      const flow=this.ready?T.MathUtils.smoothstep(this.turn,.44,.765)*Math.min(1,.32+this.litres/3):0
      this.litres-=this.pour.step(dt,this.lip,flow,this.litres)
      if(this.ready&&this.litres<1e-7){
        this.litres=0;this.ready=false
        this.charge.fill(-.216,0xaaa79e)
        this.stock.dig(0);this.cutPowder(0)
      }
    }
    if(this.blade){
      const cut=T.MathUtils.smoothstep(this.blade.elapsed+=dt,.29,.49)
      if(this.blade.cement)this.cutPowder(cut)
      else if(cut>0&&this.blade.elapsed<.49+dt)this.stock.dig(.63*cut)
      if(this.blade.elapsed>=.93)this.blade=undefined
    }
    if(this.servings<=0&&this.reserve){
      this.servings=Math.min(8,this.reserve)
      this.reserve-=this.servings
    }
    if(this.previous!==this.servings) {
      const height=.025+.206*T.MathUtils.clamp(this.servings/8,0,1)
      this.pail.fill.position.y=height
      this.pail.fill.scale.setScalar(.122+.128*height)
      this.pail.fill.visible=this.servings>0
      this.previous=this.servings
    }
    if(this.spinning)this.mixer.drum.rotation.y=(this.mixer.drum.rotation.y+dt*2.35)%tau
    if(!this.running)return
    this.remaining=Math.max(0,this.remaining-dt)
    const elapsed=duration-this.remaining
    // Integrate a short start and coast so the stopping angle is frame-rate independent.
    const ramp=.42
    const distance=elapsed<ramp ? elapsed*elapsed/(2*ramp)
      : this.remaining<ramp ? duration-ramp-this.remaining**2/(2*ramp) : elapsed-ramp/2
    this.mixer.drum.rotation.y=this.startAngle+distance*2.35
    this.charge.mesh.material.color.setHex(0x89765a).lerp(wet,elapsed/duration)
    if(!this.remaining){
      this.running=false
      this.ready=true
      this.litres=16
      this.mixer.on.emissive.setHex(0)
      this.mixer.drum.updateMatrixWorld(true)
    }
  }
}

const wet=new T.Color(0x837965)
const xAxis=new T.Vector3(1,0,0)
