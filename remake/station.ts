import * as T from 'three'
import { SiteKit, sequence, type Point, type Solid } from './site-kit'
import type {CrewPose} from './crew-task'

const tau = Math.PI * 2
const tilt = -.94
const hub: Point = [-1.66, .872, 2.64]
const duration = 4
type Material = T.MeshStandardMaterial

function revolve(kit: SiteKit, mat: Material, profile: number[][], at: Point = [0,0,0], n = 48) {
  kit.add(new T.LatheGeometry(profile.map(([y,r]) => new T.Vector2(r,y)), n).translate(...at), mat)
}

function hoop(kit: SiteKit, mat: Material, center: Point, radius: number, gauge: number, axis: 'x'|'y'|'z') {
  const ring = new T.TorusGeometry(radius, gauge, 8, 48)
  if (axis === 'x') ring.rotateY(Math.PI/2)
  if (axis === 'y') ring.rotateX(Math.PI/2)
  kit.add(ring.translate(...center), mat)
}

// The wrap includes the side and top panels of the paper sack. The long streaks
// on the two vessels are drips of old mortar running down from the rolled lip.
function finish(kind: 'paper'|'drum'|'pail'|'grit') {
  if(typeof document==='undefined')return new T.Texture()
  const rng = sequence(3247 + kind.charCodeAt(0))
  const canvas = document.createElement('canvas')
  canvas.width = kind === 'grit' ? 256 : 768
  canvas.height = kind === 'grit' ? 256 : 512
  const w = canvas.width, h = canvas.height, c = canvas.getContext('2d')!
  c.fillStyle = {paper:'#ceb48a',drum:'#e96516',pail:'#143e50',grit:'#d6c6ad'}[kind]
  c.fillRect(0,0,w,h)
  if (kind === 'paper') {
    c.fillStyle = '#283f4a'
    for (const x of [68,654]) {
      c.fillRect(x,0,45,h)
      c.fillRect(x+48,0,5,h)
    }
    c.fillRect(117,351,537,67)
    c.textAlign = 'center'
    c.font = '900 64px Arial'
    c.fillText('CEM II',384,257)
    c.font = 'bold 26px Arial'
    c.fillText('PORTLAND   •   25 kg',384,297)
    c.fillStyle = '#e8d6b5'
    c.font = 'bold 35px Arial'
    c.fillText('CEM II   /   25 kg',384,396)
    for (let i=0;i<92;i++) {
      const x = rng() < .5 ? 46 : 716, y = rng()*h
      c.strokeStyle = i%2 ? '#f6e5bb52' : '#684e352a'
      c.beginPath()
      c.moveTo(x,y)
      c.lineTo(x + (384-x)*rng()*.64,y+30*(rng()-.5))
      c.stroke()
    }
  } else if (kind !== 'grit') {
    for (let i=0;i<210;i++) {
      const x=rng()*w, y=rng()**2*h, r=.6+4*rng()**3
      c.fillStyle = rng()<.5 ? '#bcb19eac' : '#605c53bf'
      c.beginPath()
      c.ellipse(x,y,r,r*(1+rng()**3*5),.09,0,tau)
      c.fill()
      if (i%3) continue
      c.strokeStyle = '#c9bdad7d'
      c.beginPath()
      c.moveTo(x,y)
      c.lineTo(x-3+rng()*6,y+100*rng()**3)
      c.stroke()
    }
    for (let i=0;i<108;i++) {
      const x=rng()*w, y=rng()*h
      c.strokeStyle = i%2 ? '#f4e3bf5c' : '#3f332d73'
      c.beginPath()
      c.moveTo(x,y)
      c.lineTo(x+38*rng(),y+10*(rng()-.5))
      c.stroke()
    }
  }
  const pixels = c.getImageData(0,0,w,h)
  for (let i=0;i<pixels.data.length;i+=4) {
    const grain = (rng()+rng()-1)*(kind==='grit'?80:20)
    for (let j=i;j<i+3;j++) pixels.data[j]+=grain
  }
  c.putImageData(pixels,0,0)
  const map = new T.CanvasTexture(canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  map.colorSpace = T.SRGBColorSpace
  return map
}

// A pressed paper tube with flattened gussets and crimped ends. Top, sides
// and underside are continuous so the printing follows the folds.
function sacks(grit:T.Texture) {
  const kit = new SiteKit()
  const kraft = kit.material('Folded cement bags',0xffffff,.93)
  kraft.map = finish('paper')
  const seam = kit.material('Sealed paper folds',0xb19369,.98)
  const rng = sequence(533)
  const curve = (x:number) => Math.sign(x)*Math.abs(x)**.48
  for (let bag=0;bag<4;bag++) {
    const x = (rng()-.5)*.043, y = .060 + .101*bag, z = (rng()-.5)*.016
    const yaw = (rng()-.5)*.11
    const g = new T.PlaneGeometry(1,1,44,32)
    const p = g.attributes.position, uv = g.attributes.uv
    for (let i=0;i<p.count;i++) {
      const s = uv.getX(i)*2-1, a = (1-uv.getY(i))*tau-Math.PI
      const wing = Math.abs(s)**6
      const crimp = Math.sin(17*s + Math.cos(a)*5 + bag)*.004*wing
      const height = (.057-.047*wing) * curve(Math.cos(a))
      p.setXYZ(i,
        s*(.311-.014*Math.sin(a)**2),
        height + crimp + .003*Math.sin(13*s+bag),
        (.163-.026*wing+crimp) * curve(Math.sin(a))*(1-.05*wing*Math.cos(2*a)))
      uv.setXY(i,(1-s)/2,a/tau+.5)
    }
    g.computeVertexNormals()
    kit.add(g.rotateY(yaw).translate(x,y,z),kraft,.88+.04*bag)
    for (const side of [-1,1]) {
      kit.block(seam,[x+side*.306*Math.cos(yaw),y,z-side*.306*Math.sin(yaw)],
        [.013,.019,.283],.004,[0,yaw,0])
    }
  }
  kit.contact(0,0,0,.7,.426)
  kit.flush()
  // A torn opening on the top bag gives the scoop a real contact surface.
  const core = new T.Mesh(new T.CircleGeometry(1,36).rotateX(-Math.PI/2),
    new T.MeshStandardMaterial({color:0xb8bec3,roughness:1,map:grit,bumpMap:grit,bumpScale:.001}))
  core.name='Open cement sack'
  core.scale.set(.115,1,.083)
  core.position.set(-.080,.43,-.02)
  core.receiveShadow=true
  const lip=new T.RingGeometry(1,1.22,36,2).rotateX(-Math.PI/2)
  const pos=lip.attributes.position
  for(let i=0;i<pos.count;i++){
    const r=Math.floor(i/37)
    const crease=Math.sin(6*(i%37)*tau/36)*.006+rng()*.009
    pos.setXYZ(i,pos.getX(i)*.115,r===2?-.022:r===1?.011+crease:-.002,pos.getZ(i)*.083)
  }
  lip.computeVertexNormals()
  const edge=new T.Mesh(lip,new T.MeshStandardMaterial({color:0xd9c298,roughness:.96,side:T.DoubleSide}))
  edge.position.copy(core.position)
  edge.castShadow=edge.receiveShadow=true
  kit.root.add(core,edge)
  kit.root.name = 'Cement · folded ends'
  kit.root.position.set(-.711,0,2.877)
  return kit.root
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
    const y=.003+(1-s**1.25)*(.222+.02*Math.sin(4*a)*s+Math.sin(7*a)*.012*s)
      +Math.sin(s*Math.PI)*(ripples+.011*(rng()-.5))
    const shade=(.74+.26*rng())*(.73+.27*y/.24)
    p.push(x,y,z)
    scoop.push(y*Math.exp(-((x+.036)**2/.006 + (z+.079)**2/.012)))
    uv.push(x*3.1,z*3.1)
    colors.push(shade,shade,shade)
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

function bucket(grit:T.Texture) {
  const kit = new SiteKit()
  const blue = kit.material('Scuffed builders’ pail',0xffffff,.73)
  blue.map = finish('pail')
  const edge = kit.material('Moulded ribs',0x1d4b5c,.73)
  const handle = kit.material('Galvanized wire',0x9b988e,.44,1,undefined,undefined,1,.62)
  revolve(kit,blue,[[0,0],[0,.126],[.006,.131],[.225,.158],[.263,.16],[.27,.161]])
  revolve(kit,edge,[[.27,.161],[.269,.153],[.24,.152],[.021,.124],[.019,0]])
  for(const y of [.231,.246,.268]) hoop(kit,edge,[0,y,0],.16,.005,'y')
  for(const x of [-.161,.161]) {
    kit.block(edge,[x,.218,0],[.015,.046,.039],.005)
    kit.rod(handle,[x*.98,.217,0],[x*1.08,.217,0],.007)
  }
  const arc = Array.from({length:21},(_,i) => new T.Vector3(
    .173*Math.cos(i*Math.PI/20), .217-.178*Math.sin(i*Math.PI/20),-.022*Math.sin(i*Math.PI/20)))
  // Folded bail rests on the forward wall of the pail.
  for(const v of arc) {
    const drop=.217-v.y
    v.y=.217-.49*drop
    v.z=-.9*drop
  }
  kit.add(new T.TubeGeometry(new T.CatmullRomCurve3(arc),24,.003,6),handle)
  kit.rod(edge,[-.052,.133,-.158],[.052,.133,-.158],.011,12)
  kit.contact(0,0,0,.401,.394)
  kit.flush()
  const g = new T.CircleGeometry(1,44).rotateX(-Math.PI/2)
  const fill = new T.Mesh(g,new T.MeshStandardMaterial({
    color:0x9b998e,map:grit,bumpMap:grit,bumpScale:.002,roughness:.48
  }))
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

function machine() {
  const frame = new SiteKit(), rotor = new SiteKit()
  const paint = frame.material('Enamelled frame',0xc44a0f,.52)
  const black = frame.material('Tyres and grips',0x242526,.89)
  const steel = frame.material('Weathered steel',0x706f69,.49,1,undefined,undefined,1,.62)
  const iron = frame.material('Cast iron',0x43423c,.65,1,undefined,undefined,1,.45)
  const orange = rotor.material('Drum · worn enamel',0xffffff,.49)
  orange.map=finish('drum')
  const liner = rotor.material('Drum · abraded steel',0x746e64,.77)
  const outer = [[-.331,0],[-.33,.102],[-.311,.14],[-.25,.236],[-.219,.267],[-.144,.305],
    [-.09,.318],[-.049,.32],[.008,.32],[.081,.302],[.115,.289],[.29,.209],[.313,.205],[.322,.205]]
  revolve(rotor,orange,outer)
  revolve(rotor,liner,[[.322,.205],...inner.slice().reverse()])
  hoop(rotor,steel,[0,.318,0],.2,.009,'y')
  hoop(rotor,paint,[0,.111,0],.289,.006,'y')
  revolve(rotor,iron,[[-.081,.316],[-.081,.33],[-.034,.33],[-.034,.316]])
  for(let i=0;i<80;i++) {
    const a=tau*i/80
    rotor.block(steel,[.332*Math.sin(a),-.058,.332*Math.cos(a)],[.013,.044,.014],0,[0,a,0])
  }
  for (let i=0;i<3;i++) {
    const start=i*tau/3
    const blade = new T.PlaneGeometry(1,1,1,inner.length-3)
    const p = blade.attributes.position
    for (let k=0;k<p.count;k++) {
      const [y,r]=inner[1+(k>>1)], inset=k%2
      const a=start+1.31*y+.16*inset
      const radius=r+.002-inset*(.053+.018*Math.cos(y*7))
      p.setXYZ(k,radius*Math.sin(a),y,radius*Math.cos(a))
    }
    blade.computeVertexNormals()
    rotor.add(blade,steel)
    for (const [y,r] of [[-.147,.31],[.018,.318],[.197,.253]]) {
      const a=start+1.31*y
      rotor.rod(iron,[(r-.02)*Math.sin(a),y,(r-.02)*Math.cos(a)],
        [(r+.008)*Math.sin(a),y,(r+.008)*Math.cos(a)],.011,6)
    }
  }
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
    hoop(frame,black,[-.39,.128,z],.095,.032,'z')
    frame.rod(black,[-.39,.128,z-.025],[-.39,.128,z+.025],.092,36)
    frame.rod(paint,[-.39,.128,z-.031],[-.39,.128,z+.031],.071,32)
    frame.rod(iron,[-.39,.128,z-.039],[-.39,.128,z+.039],.036,24)
    frame.rod(steel,[-.39,.128,z-.045],[-.39,.128,z+.045],.022,6)
    for(let i=0;i<30;i++) {
      const a=tau*i/30
      frame.block(black,[-.39+.125*Math.cos(a),.128+.125*Math.sin(a),z],[.006,.014,.042],0,[0,0,a])
    }
    frame.rod(paint,[-.39,.389,0],[-.39,.128,s*.244],.026)
    frame.rod(paint,[.381,.39,0],[.381,.035,s*.235],.022)
    frame.block(iron,[.381,.014,s*.235],[.084,.028,.093],.004)
    frame.contact(-.39,0,z,.214,.164)
    frame.contact(.381,0,s*.235,.166,.162)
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
  const mains=new T.CatmullRomCurve3([
    [-.514,.55,.143],[-.516,.41,.154],[-.562,.14,.204],[-.596,.014,.249],
    [-.715,.009,.336],[-.893,.009,.347],[-1.02,.009,.509],[-1.11,.009,.786]
  ].map(([x,y,z])=>new T.Vector3(x,y,z)))
  frame.add(new T.TubeGeometry(mains,50,.0075,10),black)
  frame.rod(black,[-1.11,.009,.786],[-1.134,.028,.855],.019,16)
  frame.rod(paint,[-1.134,.028,.855],[-1.182,.028,.986],.028,20)
  frame.rod(black,[-1.182,.028,.986],[-1.335,.01,1.43],.008,12)
  // Engine shroud, ventilation slots, rubber switch boot and recessed buttons.
  frame.block(iron,[-.47,.73,.021],[.2,.278,.365],.025)
  frame.block(paint,[-.474,.726,.021],[.187,.296,.351],.022)
  frame.block(paint,[-.469,.738,.022],[.178,.243,.39],.021)
  frame.block(black,[-.472,.743,-.177],[.139,.089,.015],.007)
  const on=frame.material('Run lamp',0x478154,.36)
  const off=frame.material('Stop',0xad2618,.42)
  frame.block(on,[-.439,.743,-.19],[.048,.052,.016],.004)
  frame.block(off,[-.506,.743,-.193],[.048,.052,.022],.004)
  for(let j=0;j<7;j++)frame.block(black,[-.571,.659+.022*j,.018],[.006,.009,.221],.002)
  for (const x of [-.54,-.401]) for(const y of [.659,.817]) {
    frame.rod(steel,[x,y,-.177],[x,y,-.168],.006,6)
  }
  hoop(frame,iron,[.47,.833,.016],.186,.012,'x')
  for(let i=0;i<4;i++) {
    const a=tau*i/4+.44
    frame.rod(iron,[.47,.833,.016],[.47,.833+.186*Math.sin(a),.016+.186*Math.cos(a)],.009)
  }
  frame.rod(steel,[.447,.833,.016],[.489,.833,.016],.031,6)
  frame.rod(black,[.469,.751,-.151],[.555,.751,-.151],.016,12)
  frame.contact(0,0,0,1.08,.87)
  frame.flush()
  frame.root.position.set(hub[0],0,hub[2])
  frame.root.name='Mixer · chassis'
  return {frame:frame.root,drum:rotor.root,on}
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
  const fill = (y:number,color:number) => {
    const p=g.attributes.position
    const s=Math.sin(tilt),c=Math.cos(tilt)
    const widths:number[][]=[]
    for (let i=0;i<=128;i++) {
      const z=-.37+.74*i/128, axis=y*c+z*s, cross=z*c-y*s
      const j=inner.findIndex(([a])=>a>=axis)
      if(j<1)continue
      const [a0,r0]=inner[j-1], [a1,r1]=inner[j]
      const r=r0+(r1-r0)*(axis-a0)/(a1-a0)
      if (r>Math.abs(cross)) widths.push([z,Math.sqrt(r*r-cross*cross)+.002])
    }
    for (let i=0;i<p.count;i++) {
      const [z,w]=widths[Math.round((i/9|0)*(widths.length-1)/56)]
      const x=w*(i%9/4-1)
      p.setXYZ(i,x,y+.002*Math.sin(x*92+z*13)*Math.cos(z*38),z)
    }
    p.needsUpdate=true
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
    {x:-.711,z:2.409,w:.794,d:.529,top:.228},
    {x:-.711,z:2.877,w:.662,d:.372,top:.415}
  ]
  running=false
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
  // The initial practice pail is available for manual work. Apprentice
  // installations require mortar actually mixed at this station.
  get needsMix(){return !this.mixed||this.servings<=0}
  private ready=false
  private remaining=0
  private previous=-1
  private readonly raycaster=new T.Raycaster()
  private readonly grit=finish('grit')
  private readonly mixer=machine()
  private readonly stock=sand(this.grit)
  private readonly pail=bucket(this.grit)
  private readonly cement=sacks(this.grit)
  private readonly charge=mixture(this.grit)
  private readonly root=new T.Group()

  constructor(scene:T.Scene) {
    this.root.name='Mortar station'
    this.root.add(this.mixer.frame,this.mixer.drum,this.stock.heap,this.cement,this.pail.group,this.charge.mesh)
    scene.add(this.root)
    this.reset()
  }

  moveTo(x:number){
    for(const s of this.solids)s.x+=x-this.root.position.x
    this.root.position.x=x
    this.root.updateMatrixWorld(true)
  }
  save(){
    const {running,loaded,workerLoad,dry,ready,remaining,cemented,collecting,mixed,servings}=this
    return {running,loaded,workerLoad,dry,ready,remaining,cemented,collecting,mixed,servings}
  }
  restore(s:ReturnType<Station['save']>){
    this.running=!!s.running;this.loaded=!!s.loaded;this.dry=!!s.dry
    this.ready=!!s.ready;this.remaining=s.remaining
    this.workerLoad=!!s.workerLoad
    // Older shifts treated the sand in the drum as premixed dry mortar.
    this.cemented=s.cemented??this.dry
    this.collecting=this.ready&&!!s.collecting
    this.mixed=!!s.mixed
    this.servings=s.servings??this.servings
    this.stock.dig(this.carrying||this.dry||this.running||this.ready ? .63 : 0)
    this.mixer.on.emissive.setHex(this.running?0x20ac39:0)
    this.charge.fill(-.216,0xaaa79e)
    if(this.dry)this.charge.fill(this.cemented?-.106:-.121,this.cemented?0xbdb9ad:0xe7bd7e)
    if(this.running||this.ready){
      this.charge.fill(-.092,0x89765a)
      this.charge.mesh.material.roughness=.54
      if(this.ready)this.charge.mesh.material.color.copy(wet)
    }
    this.update(0)
    this.root.updateMatrixWorld(true)
  }

  reset() {
    this.running=this.loaded=this.workerLoad=this.dry=this.ready=false
    this.cemented=this.collecting=this.mixed=false
    this.remaining=0
    this.previous=-1
    this.servings=8
    this.stock.dig(0)
    this.mixer.drum.rotation.y=0
    this.mixer.on.emissive.setHex(0)
    this.charge.fill(-.216,0xaaa79e)
    this.update(0)
    this.root.updateMatrixWorld(true)
  }

  private nextSupply(){
    if(this.running)return 'mix'
    if(this.ready)return this.collecting?'refill':'collect'
    if(this.cemented)return 'water'
    if(this.dry)return this.carrying?'tipCement':'cement'
    return this.carrying?'empty':'scoop'
  }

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
    return {action,tool,x,z,yaw:Math.atan2(x-target.x,z-target.z),target,phase:0,gang:1,angle:0}
  }

  supplyAct(action:string):boolean {
    // Revalidate the action when the hand reaches its target. The player
    // may have supplied an ingredient while the apprentice was walking.
    if(!this.needsMix||this.running||action!==this.nextSupply())return false
    const p=this.supplyPose(),eye=new T.Vector3(p.x,1.56,p.z)
    const ray=new T.Ray(eye,p.target.clone().sub(eye).normalize())
    this.transfer(p.tool,ray,true)
    return this.nextSupply()!==action
  }

  act(tool:string,ray:T.Ray):string|null {
    return this.transfer(tool,ray,false)
  }

  private transfer(tool:string,ray:T.Ray,crew:boolean):string|null {
    this.raycaster.ray.copy(ray)
    this.raycaster.far=tool==='hose'?4.2:tool==='shovel'?2.15:tool==='trowel'?2.05:1.85
    this.mixer.drum.updateMatrixWorld(true)
    const hit=this.raycaster.intersectObject(this.root,true).find(h=>h.object.visible)
    // A sightline through the empty opening can miss the far inner
    // wall of the drum at the very same reach as the front lip.
    let atMouth=false
    if(tool==='shovel'&&this.carrying||tool==='trowel'&&this.ready){
      const center=this.mixer.drum.localToWorld(new T.Vector3(0,.318,0))
      const normal=new T.Vector3(0,1,0).transformDirection(this.mixer.drum.matrixWorld)
      const point=ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(normal,center),new T.Vector3())
      atMouth=!!point&&ray.direction.dot(normal)<0&&point.distanceTo(center)<.195&&
        ray.origin.distanceTo(point)<=Math.min(this.raycaster.far,hit?.distance??Infinity)
    }
    if(!hit&&!atMouth)return null
    if(this.running)return 'Mixing · '+Math.ceil(this.remaining)+' s'
    const target=atMouth?this.mixer.drum:hit!.object
    const pail=target.parent===this.pail.group
    const sand=target===this.stock.heap
    const sacks=target.parent===this.cement
    const machine=!sand&&!sacks&&!pail
    if(this.ready) {
      if(tool!=='trowel'||(!machine&&!pail))return 'Mortar ready · use the trowel at the mixer or pail'
      if(this.servings>=8&&this.mixed)return 'Pail full · use some mortar first'
      if(crew&&!this.collecting){
        if(!machine)return 'Collect mortar from the drum first'
        this.collecting=true
        return 'Loaded · carry wet mortar to the pail'
      }
      if(crew&&!pail)return 'Transfer the mortar into the pail'
      this.collecting=false
      this.mixed=true
      this.servings=8
      this.ready=false
      this.charge.fill(-.216,0xaaa79e)
      this.stock.dig(0)
      this.update(0)
      return 'Pail refilled · 8 portions'
    }
    if(this.cemented) {
      if(tool!=='hose'||!machine)return 'Add water · aim the hose at the mixer'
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
      return 'Cement loaded · tip it into the mixer'
    }
    if(sand&&tool==='shovel') {
      this.workerLoad=crew;this.loaded=!crew
      this.stock.dig(.63)
      return 'Shovel loaded · tip it into the mixer'
    }
    return sacks?'Add sand before cement':'Use the shovel on the sand pile'
  }

  update(dt:number) {
    if(this.previous!==this.servings) {
      const height=.025+.206*T.MathUtils.clamp(this.servings/8,0,1)
      this.pail.fill.position.y=height
      this.pail.fill.scale.setScalar(.122+.128*height)
      this.pail.fill.visible=this.servings>0
      this.previous=this.servings
    }
    if(!this.running)return
    this.remaining=Math.max(0,this.remaining-dt)
    const elapsed=duration-this.remaining
    // Integrate a short start and coast so the stopping angle is frame-rate independent.
    const ramp=.42
    const distance=elapsed<ramp ? elapsed*elapsed/(2*ramp)
      : this.remaining<ramp ? duration-ramp-this.remaining**2/(2*ramp) : elapsed-ramp/2
    this.mixer.drum.rotation.y=distance*2.35
    this.charge.mesh.material.color.setHex(0x89765a).lerp(wet,elapsed/duration)
    if(!this.remaining){
      this.running=false
      this.ready=true
      this.mixer.on.emissive.setHex(0)
      this.mixer.drum.updateMatrixWorld(true)
    }
  }
}

const wet=new T.Color(0x9b998e)
