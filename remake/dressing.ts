import * as T from 'three'
import {boxUV,wear} from './stock-wear'
import {cutBlock} from './clay-scrap'
import {SlabShade} from './slab-shade'
import {stockRack} from './villa'
import {stockLength} from './pvc-stock'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { SiteKit, sequence, type Point, type Solid } from './site-kit'

const { PI, sin, cos } = Math
const tau = PI * 2
const up = new T.Vector3(0, 1, 0)
const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
const frame = (origin: T.Vector3, axis: T.Vector3) =>
  new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().setFromUnitVectors(up, axis.clone().normalize())).setPosition(origin)

// A short repeating bump profile keeps the ribs visible up close and lets
// mipmapping filter the thousands of grooves at the entrance to the room.
function ribs() {
  const size = 64, bytes = new Uint8Array(size * size * 4), random = sequence(81)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const wave = cos(tau * x / size)
    const v = 152 + 79*Math.tanh(2*wave)+17*random()+6*sin(y*tau*7/size)
    bytes.set([v, v*.99, v*.94, 255], (x + y * size) * 4)
  }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy=8
  map.needsUpdate = true
  return map
}

export type Supply={
  kind:'pipes'|'brick'|'bag'|'coil', name:string, root:T.Group,
  solid:Solid, width:number, depth:number, height:number, shadow:SlabShade
}

const tailPath=[[0,.287],[-.066,.298],[-.149,.316],[-.251,.315],[-.34,.285],[-.405,.224]]
const segment=new T.Matrix4()

export function shadeSupply({root,shadow,kind,width,height,depth}:Supply){
  const m=root.matrixWorld,e=m.elements
  shadow.begin()
  if(kind==='coil'){
    const base=e[13]-height/2
    if(Math.abs(e[5])>.998){
      const weight=1-T.MathUtils.smoothstep(base,0,.065)
      if(weight>0)shadow.ring(e[12],e[14],.196,.298,.128,weight)
    }else{
      // The hole stays open on a rolled coil. Test the same support
      // segments as the physics body instead of shading its bounding box.
      for(let i=0;i<20;i++){
        const a=i*PI/10
        segment.makeRotationY(a).setPosition(.246*sin(a),0,.246*cos(a)).premultiply(m)
        shadow.box(segment,.077,height,.104,.082)
      }
    }
    for(let i=1;i<tailPath.length;i++){
      const [x,z]=tailPath[i-1],[u,v]=tailPath[i]
      segment.makeRotationY(Math.atan2(u-x,v-z)).setPosition((x+u)/2,-.0279,(z+v)/2).premultiply(m)
      shadow.box(segment,.019,.025,Math.hypot(u-x,v-z)-.009,.036)
    }
  }else if(kind==='bag'&&e[5]>.98){
    shadow.box(m,.426,height,.249,.223)
  }else{
    shadow.box(m,width,height,depth,kind==='pipes'?.064:kind==='brick'?.137:.16)
  }
  shadow.end(m)
}

// Keep one batch per material per movable item. The original component
// bounds and vertices stay in the same local space for wet surface hits.
export class Dressing {
  private kit = new SiteKit()
  private skin=this.kit.material('Pressed earthenware · scraps',0xffffff,.90)
  private core=this.kit.material('Broken clay · exposed webs',0xffffff,.96)
  // Reuse loaded wall scans (including their mip chains). The walls own
  // them, so disconnect the references before disposing this kit.
  matchMasonry(wall?:T.MeshStandardMaterial[]){
    this.skin.map=wall?.[0]?.map??null
    this.skin.normalMap=wall?.[0]?.normalMap??null
    this.core.map=wall?.[1]?.map??null
    this.core.normalMap=wall?.[1]?.normalMap??null
    this.core.normalScale.set(.66,.66)
  }
  get fixedRoot(){return this.kit.root}
  readonly solids: Solid[] = this.kit.solids
  readonly supplies:Supply[]=[]

  constructor(scene: T.Scene,villa=false) {
    const k = this.kit, random = sequence(935)
    const plastic = k.material('Cut PVC, tape and rubber', 0xffffff, .48)
    const worn = k.material('Work bag · dusty canvas and webbing', 0xffffff, .91)
    const steel = k.material('Masonry bits and strap fittings', 0xffffff, .38, 1, undefined, undefined, 1, .72)
    const flex = k.material('Red corrugated conduit', 0xffffff, .68)
    flex.bumpMap=flex.map=ribs()
    flex.bumpScale=.00067
    worn.bumpMap=worn.map=wear('canvas')
    worn.bumpScale=.00049
    plastic.bumpMap=plastic.map=plastic.roughnessMap=wear('polymer')
    plastic.bumpScale=.00018
    plastic.roughness=.76
    let swatch=0
    k.root.name = 'Window bay · first fix supplies'

    const finish=(kind:Supply['kind'],name:string,solid:Solid,yaw=solid.yaw??0)=>{
      const start=k.root.children.length
      k.flush()
      const root=new T.Group()
      root.name=name
      root.position.set(solid.x,solid.top/2,solid.z)
      root.rotation.y=yaw
      root.updateMatrix()
      const local=root.matrix.clone().invert()
      const parts=k.root.children.slice(start)
      for(const mesh of parts){
        mesh.applyMatrix4(local)
        root.add(mesh)
      }
      k.root.add(root)
      if(villa){
        if(kind==='pipes'){
          root.position.set(stockRack.x,root.position.y,stockRack.z)
          solid.yaw=root.rotation.y=stockRack.yaw
        }else {root.position.x+=2;root.position.z-=1.39}
        solid.x=root.position.x;solid.z=root.position.z
      }
      solid.movable=true
      this.solids.push(solid)
      const shadow=new SlabShade(kind==='coil'?25:1)
      root.add(shadow)
      const item={root,kind,name,solid,width:solid.w,depth:solid.d,height:solid.top,shadow}
      root.updateWorldMatrix(true,false)
      shadeSupply(item)
      this.supplies.push(item)
    }

    const dye = (g: T.BufferGeometry, mat: T.MeshStandardMaterial, tint: number, m: T.Matrix4,
      shade?: (x: number, y: number, z: number) => number) => {
      const p=g.attributes.position,normal=g.attributes.normal,color=new T.Color(tint)
      const rgb=new Float32Array(p.count*3)
      const e=m.elements
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
        // Dust, cavity shade and scuffs travel with the original part,
        // even after picking it up and turning it over.
        const h=e[1]*x+e[5]*y+e[9]*z+e[13]
        const up=e[1]*normal.getX(i)+e[5]*normal.getY(i)+e[9]*normal.getZ(i)
        const foot=1-T.MathUtils.smoothstep(h,0,mat===worn?.085:.034)
        const wash=.48+.27*sin(x*66+y*53+z*28)+.23*cos(z*151+x*63)
        const pocket=mat===worn&&Math.abs(z)<.098&&Math.abs(x)<.19&&y<.219
        const dust=(mat===steel?.015:mat===flex?.12:mat===worn?.064:.09)*
          (.56*foot+Math.max(0,up)+.4)*wash
        const f=(shade?shade(x,y,z):1)*(.92+.14*wash)*(1-.30*foot)*(pocket?.66:1)*(1-dust)
        rgb[i*3]=color.r*f+.49*dust
        rgb[i*3+1]=color.g*f+.34*dust
        rgb[i*3+2]=color.b*f+.21*dust
      }
      g.setAttribute('color', new T.BufferAttribute(rgb, 3))
      k.add(g.applyMatrix4(m), mat)
    }
    const box = (m: T.Matrix4, mat: T.MeshStandardMaterial, tint: number, at: Point, size: Point, radius = 0) => {
      const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new T.BoxGeometry(...size)
      boxUV(g,...size,mat===worn?.135:.26,++swatch)
      dye(g.translate(...at), mat, tint, m)
    }
    const sweep = (m: T.Matrix4, mat: T.MeshStandardMaterial, tint: number, path: T.Vector3[], r: number, n: number, closed = false) => {
      const curve = new T.CatmullRomCurve3(path, closed)
      const g=new T.TubeGeometry(curve,n,r,mat===flex?14:mat===worn?10:5,closed)
      const uv=g.attributes.uv,len=curve.getLength()
      if(mat===flex){
        const ribs=Math.round(len/.0068)
        for(let i=0;i<uv.count;i++)uv.setX(i,uv.getX(i)*ribs)
      }else for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*len/.15,uv.getY(i)*tau*r/.15)
      dye(g,mat,tint,m,mat===flex&&closed?(x,y,z)=>{
        const rad=Math.hypot(x,y)
        const open=Math.min(1,Math.max(0,(Math.abs(rad-.248)-.033)/.016))
        const top=T.MathUtils.smoothstep(z,.024,.038)
        return .47+.48*Math.max(top,open)
      }:undefined)
    }
    // Hollow cut end with an annular lip and an inner wall darkening into the bore.
    const bore = (m: T.Matrix4, radius: number, tint: number) => {
      const inner = radius * .78
      dye(new T.RingGeometry(inner, radius, 16).rotateX(-PI/2), plastic, tint, m)
      const g = new T.CylinderGeometry(inner, inner, .05, 16, 1, true).translate(0,-.025,0)
      g.scale(-1,1,1)
      const normals = g.attributes.normal
      for (let i = 0; i < normals.count; i++) normals.setXYZ(i,-normals.getX(i),0,-normals.getZ(i))
      dye(g, plastic, tint, m, (_,y) => .21 + 4*y)
      dye(new T.CircleGeometry(inner, 16).rotateX(-PI/2).translate(0,-.049,0), plastic, 0x160f0c, m)
    }
    // Sweep a tape band around the rounded rectangular section of each bundle.
    const band = (m: T.Matrix4, w: number, d: number, width: number, tint: number, r = .013) => {
      const shape = new T.Shape()
      shape.moveTo(-w+r,-d)
      shape.lineTo(w-r,-d); shape.quadraticCurveTo(w,-d,w,-d+r)
      shape.lineTo(w,d-r); shape.quadraticCurveTo(w,d,w-r,d)
      shape.lineTo(-w+r,d); shape.quadraticCurveTo(-w,d,-w,d-r)
      shape.lineTo(-w,-d+r); shape.quadraticCurveTo(-w,-d,-w+r,-d)
      const g = new T.ExtrudeGeometry(shape, { depth:width, curveSegments:3, bevelEnabled:false })
      // Only the perimeter wraps around the bundle. Remove the filled end faces.
      const side = g.groups[1]
      const strip = new T.BufferGeometry()
      for (const id of ['position','normal','uv']) {
        const a = g.attributes[id], s = a.itemSize
        strip.setAttribute(id,new T.Float32BufferAttribute(a.array.slice(side.start*s,(side.start+side.count)*s),s))
      }
      g.dispose()
      dye(strip.translate(0,0,-width/2).rotateX(-PI/2), plastic, tint, m)
    }

    // Full three-metre sticks cannot stand under a 2.8 m ceiling. Lay them
    // side by side, with the three tape wraps bearing directly on the slab.
    const rackX=2.238,startZ=-2.69,halfWidth=.1048,halfHeight=.0136
    const pipes=frame(V(rackX,halfHeight,startZ),V(0,0,1))
    const pipe = (m: T.Matrix4, length: number, both = false) => {
      const grey=random()>.5?0xc1bfb5:0xb6b8b2
      const g=new T.CylinderGeometry(.0125,.0125,length,20,6,true).translate(0,length/2,0)
      const uv=g.attributes.uv
      for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getY(i)*length/.28+m.elements[12]*6,uv.getX(i)*.27)
      dye(g,plastic,grey,m,(_,y,z)=>(.76+.24*y/length)*(.5+.5*T.MathUtils.smoothstep(-z,-.004,.012)))
      bore(m.clone().multiply(new T.Matrix4().makeTranslation(0,length,0)),.0125,0xd3cfc6)
      if (both) bore(m.clone().multiply(new T.Matrix4().makeRotationX(PI)),.0125,0xc1c4c0)
    }
    for(let i=0;i<8;i++){
      const m=pipes.clone().multiply(new T.Matrix4().makeTranslation((i-3.5)*.026,0,0))
      pipe(m,stockLength,true)
    }
    for(const h of [.236,1.44,2.68]){
      const wrap=(height:number)=>pipes.clone().multiply(new T.Matrix4().makeTranslation(0,height,0))
      band(wrap(h),.1041,.013,.044,0x283335)
      band(wrap(h+.006),halfWidth,halfHeight,.018,0x41494b)
    }
    const mid=startZ+stockLength/2
    finish('pipes','Pipe bundle',{x:rackX,z:mid,w:2*halfWidth,d:stockLength,top:2*halfHeight,bearing:true})

    // Store the coil on its ties, with the latches up and the free end
    // following the slab tangentially away from the outer turn.
    const coil=new T.Matrix4().makeRotationX(-PI/2).setPosition(1.80,.0404,-1.00)
    for (let row=0; row<3; row++) for (let col=0; col<4; col++) {
      const radius = .209 + col*.026
      const turn = Array.from({length:20},(_,i) => {
        const a = tau*i/20
        return V(radius*cos(a),radius*sin(a),.026*(row-1)+.0015*sin(3*a+col))
      })
      sweep(coil, flex, [0xab3829,0xbe4530,0xd05036][row], turn, .01245, 76, true)
    }
    for (const a of [.28,2.29,4.35]) {
      const tie = coil.clone().multiply(new T.Matrix4().makeRotationZ(a))
        .multiply(new T.Matrix4().makeTranslation(.248,0,0))
      band(tie,.0528,.0404,.021,0xe9dfbd)
      box(tie,plastic,0xcbb78c,[.018,0,.042],[.021,.024,.006])
      box(tie,plastic,0x99805d,[.018,0,.045],[.005,.017,.0009])
    }
    const tail=tailPath.map(([x,z])=>V(x,-z,-.0279))
    sweep(coil,flex,0xc8482c,tail,.0125,37)
    const end=tail[tail.length-1]
    bore(coil.clone().multiply(frame(end,end.clone().sub(tail[tail.length-2]))),.0125,0xf95a34)
    finish('coil','Conduit coil',{x:1.80,z:-1.00,w:.60,d:.60,top:.081,hole:.196,bearing:true})

    // Open canvas tote, rubber tray, folded pockets, webbing and bright piping.
    const bag = new T.Matrix4().makeRotationY(-1.43).setPosition(1.914,0,-.305)
    const navy = 0x42545b, edging = 0xe4aa5a, rubber = 0x323331
    box(bag,plastic,rubber,[0,.022,0],[.427,.044,.251],.014)
    box(bag,worn,0x151f25,[0,.069,0],[.391,.08,.19],.012)
    for (const sign of [-1,1]) {
      box(bag,worn,navy,[sign*.197,.125,0],[.024,.209,.222],.011)
      box(bag,worn,navy,[0,.128,sign*.109],[.412,.208,.027],.012)
      box(bag,worn,rubber,[0,.228,sign*.109],[.412,.019,.032],.009)
      box(bag,worn,rubber,[sign*.199,.228,0],[.021,.019,.231],.008)
      for (const x of [-.118,.118]) {
        box(bag,worn,rubber,[x,.14,sign*.125],[.033,.22,.009],.004)
        box(bag,steel,0xadada5,[x,.211,sign*.131],[.036,.022,.005],.002)
        box(bag,worn,rubber,[x,.211,sign*.134],[.023,.014,.003])
      }
      const handle = [V(-.118,.229,.124*sign),V(-.109,.306,.115*sign),V(-.066,.359,.04*sign),
        V(.068,.365,.036*sign),V(.106,.312,.106*sign),V(.118,.23,.124*sign)]
      sweep(bag,worn,rubber,handle,.0095,24)
      box(bag,plastic,0x272727,[0,.362,.038*sign],[.134,.026,.028],.011)
      sweep(bag,worn,edging,[V(-.204,.215,sign*.119),V(0,.214,.123*sign),V(.204,.215,.119*sign)],.0024,9)
    }
    // The soft lip dips between its two bar tacks. Model the inside of
    // the pocket too, so there is a dark opening rather than a solid pad.
    const pocket=(m:T.Matrix4,x:number,z:number,w:number,h:number,bulge:number,tint:number)=>{
      const g=new T.BoxGeometry(w*2,h,.004,12,6,1)
      const p=g.attributes.position,uv=g.attributes.uv
      const rim=(u:number,v:number)=>{
        const slack=1-u*u
        return V(x+w*u,.049+h*v-.009*slack*v,
          z+bulge*slack*(.36+.64*v)+.0022*sin(9*u+3*v)*slack)
      }
      for(let i=0;i<p.count;i++){
        const a=rim(p.getX(i)/w,p.getY(i)/h+.5)
        uv.setXY(i,a.x/.135,a.y/.135)
        p.setXYZ(i,a.x,a.y,a.z+p.getZ(i))
      }
      g.computeVertexNormals()
      dye(g,worn,tint,m,(_,y)=>.64+y*2.35)
      box(m,worn,0x2e3332,[x,.049,z+.13*bulge],[1.92*w,.004,bulge*.54],.0018)
      const outline=Array.from({length:11},(_,i)=>rim((i-5)/5,1))
      sweep(m,worn,edging,outline,.0028,15)
      for(const sign of [-1,1]){
        sweep(m,worn,0x69716a,[rim(sign,.025),rim(sign,.96)],.0018,2)
        box(m,steel,0xb7a68a,[x+sign*(w-.004),.044+h,z+.003],[.005,.005,.002])
      }
    }
    for(const x of [-.157,0,.157])pocket(bag,x,.128,x?.035:.09,.115,x?.018:.034,0x53646b)
    for(const sign of [-1,1]){
      const end=bag.clone().multiply(new T.Matrix4().makeRotationY(sign*PI/2))
      pocket(end,0,.209,.081,.099,.006,0x526066)
      box(end,worn,rubber,[0,.178,.209],[.101,.022,.006],.002)
      for(const x of [-.04,.04])box(end,steel,0xaba591,[x,.178,.212],[.006,.006,.003])
    }
    box(bag,worn,0xbaa37e,[.01,.102,.154],[.061,.026,.004])
    for(const sign of [-1,1])box(bag,worn,0x867358,[.01,.102+sign*.009,.156],[.054,.0011,.0006])
    // Helical flutes stop just below the carbide cutting edges.
    for (let i=0; i<5; i++) {
      const height = .214+.05*random(), r = .0047+i*.00073
      const bit = bag.clone().multiply(frame(V(.103+i*.014,.109,.071-.017*i),V(.12+i*.044,1,.009*i-.078)))
      dye(new T.CylinderGeometry(r*.79,r*.79,height,10).translate(0,height/2,0),steel,0x626568,bit)
      const helix = Array.from({length:47},(_,j) => V(.76*r*cos(j*.72),.061+(height-.066)*j/46,.76*r*sin(j*.72)))
      sweep(bit,steel,0xcac8bb,helix,r*.31,51)
      box(bit,steel,0xe6d9bb,[0,height,0],[r*2.35,.007,r*.78])
    }
    // A red carpenter's pencil.
    const pencil = bag.clone().multiply(frame(V(-.143,.106,.017),V(-.34,1,.126)))
    dye(new T.CylinderGeometry(.007,.007,.19,6).translate(0,.095,0),worn,0xd94725,pencil)
    dye(new T.CylinderGeometry(.0018,.007,.017,6).translate(0,.1985,0),worn,0xf4cf93,pencil)
    dye(new T.CylinderGeometry(.0006,.0018,.005,6).translate(0,.2095,0),plastic,0x272a29,pencil)
    finish('bag','Tool bag',{x:1.914,z:-.305,w:.427,d:.28,yaw:-1.43,top:.238,bearing:true})

    const block = (x:number,z:number,angle:number,length:number,cells:number) => {
      const m = new T.Matrix4().makeRotationY(angle).setPosition(x,0,z)
      const w=cells*.04+.008
      const {skin,core}=cutBlock(length,cells)
      k.add(skin.applyMatrix4(m),this.skin)
      k.add(core.applyMatrix4(m),this.core)
      finish('brick','Brick',{x,z,w,d:length,yaw:angle,top:.101,bearing:true})
    }
    block(1.313,-.364,-.68,.207,5)
    block(1.926,.163,-1.06,.161,4)
    block(1.62,.106,-.93,.137,3)
    const identity = new T.Matrix4()
    for (let i=0; i<47; i++) {
      const x = 1.48+random()*.26, z = i<32 ? -1.62+.23*random() : -.198+.143*random()
      const r = .004+.022*random()**3
      const chip = new T.DodecahedronGeometry(r).scale(.73,.18+.31*random(),1.42).rotateY(tau*random())
      chip.computeBoundingBox()
      dye(chip.translate(x,-chip.boundingBox!.min.y,z),worn,i%6 ? 0xdf8052 : 0xc4baa6,identity,() => .68+random()*.43)
      if (r>.008) k.contact(x,0,z,r*3.7,r*3.8)
    }
    k.flush()
    scene.add(k.root)
  }

  // Keep movable loads separate from the immovable reflection scenery.
  attachBodies(scene:T.Scene){
    for(const item of this.supplies)scene.add(item.root)
  }

  dispose() {
    for(const item of this.supplies)this.kit.root.add(item.root)
    this.matchMasonry()
    this.kit.dispose()
  }
}
