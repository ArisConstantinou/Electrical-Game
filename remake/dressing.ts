import * as T from 'three'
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
function surface(ribbed: boolean) {
  const size = ribbed ? 32 : 128, bytes = new Uint8Array(size * size * 4), random = sequence(81)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const wave = cos(tau * x / size)
    const v = ribbed ? 159 + 92 * Math.tanh(2 * wave) :
      176 + 43 * random() + 16 * ((x + y) % 2) + 10 * sin((x + 2*y) * tau / size) + 8 * sin(7*x)
    bytes.set([v, v, v, 255], (x + y * size) * 4)
  }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Per-vertex dyes allow one draw for all rigid plastics, one for textiles
// and fragments, one for steel and one for the corrugated conduit.
export class Dressing {
  private kit = new SiteKit()
  readonly solids: Solid[] = this.kit.solids

  constructor(scene: T.Scene) {
    const k = this.kit, random = sequence(935)
    const plastic = k.material('Cut PVC, tape and rubber', 0xffffff, .48)
    const worn = k.material('Dusty twill and fired clay scraps', 0xffffff, .91)
    const steel = k.material('Masonry bits and strap fittings', 0xffffff, .38, 1, undefined, undefined, 1, .72)
    const flex = k.material('Red corrugated conduit', 0xffffff, .45)
    flex.bumpMap = flex.map = surface(true)
    flex.bumpScale = .00055
    worn.bumpMap = worn.map = surface(false)
    worn.bumpScale = .00036
    k.root.name = 'Window bay · first fix supplies'

    const dye = (g: T.BufferGeometry, mat: T.MeshStandardMaterial, tint: number, m: T.Matrix4,
      shade?: (x: number, y: number, z: number) => number) => {
      const p = g.attributes.position, color = new T.Color(tint)
      const rgb = new Float32Array(p.count * 3)
      for (let i=0; i<p.count; i++) {
        const f = shade ? shade(p.getX(i), p.getY(i), p.getZ(i)) : 1
        rgb[i*3] = color.r*f
        rgb[i*3+1] = color.g*f
        rgb[i*3+2] = color.b*f
      }
      g.setAttribute('color', new T.BufferAttribute(rgb, 3))
      k.add(g.applyMatrix4(m), mat)
    }
    const box = (m: T.Matrix4, mat: T.MeshStandardMaterial, tint: number, at: Point, size: Point, radius = 0) => {
      const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new T.BoxGeometry(...size)
      dye(g.translate(...at), mat, tint, m)
    }
    const sweep = (m: T.Matrix4, mat: T.MeshStandardMaterial, tint: number, path: T.Vector3[], r: number, n: number, closed = false) => {
      const curve = new T.CatmullRomCurve3(path, closed)
      const g = new T.TubeGeometry(curve, n, r, mat === flex ? 9 : 5, closed)
      if (mat === flex) {
        const uv = g.attributes.uv, ribs = Math.round(curve.getLength()/.0068)
        for(let i=0; i<uv.count; i++) uv.setX(i, uv.getX(i)*ribs)
      }
      dye(g, mat, tint, m)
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

    // Leaning stock, with the squared-off bottom of each pipe set on the slab.
    const pipes = frame(V(2.069,0,-2.576), V(.276,1.34,.298))
    const pipe = (m: T.Matrix4, length: number, both = false) => {
      const grey = random()>.5 ? 0xadb0ad : 0x979e9f
      dye(new T.CylinderGeometry(.0125,.0125,length,16,1,true).translate(0,length/2,0), plastic, grey, m,
        (_,y) => .68 + .32*y/length)
      bore(m.clone().multiply(new T.Matrix4().makeTranslation(0,length,0)),.0125,0xd3cfc6)
      if (both) bore(m.clone().multiply(new T.Matrix4().makeRotationX(PI)),.0125,0xc1c4c0)
    }
    for (const x of [-.013,.013]) for (let i=0; i<4; i++) {
      const z = (i-1.5)*.026
      const foot = V(x,0,z).applyMatrix4(pipes)
      const shift = (.0038-foot.y)/pipes.elements[5]
      pipe(pipes.clone().multiply(new T.Matrix4().makeTranslation(x,shift,z)), 1.388-random()*.08)
    }
    for (const h of [.236,1.034]) {
      const wrap = (height: number) => pipes.clone().multiply(new T.Matrix4().makeTranslation(0,height,0))
      band(wrap(h),.0265,.0525,.044,0x283335)
      band(wrap(h+.006).multiply(new T.Matrix4().makeRotationX(.05)),.0273,.0534,.018,0x41494b)
    }
    k.contact(2.07,0,-2.576,.25,.31)
    this.solids.push({x:2.195,z:-2.432,w:.318,d:.406,top:1.324})

    // Wind the coil in a tilted plane, tight to the low wall. The free end
    // peels away from the outer turn and curves out toward the worker.
    const coil = new T.Matrix4().makeRotationZ(-.215).multiply(new T.Matrix4().makeRotationY(-PI/2))
      .setPosition(2.261,.30228,-1.733)
    for (let row=0; row<3; row++) for (let col=0; col<4; col++) {
      const radius = .209 + col*.026
      const turn = Array.from({length:20},(_,i) => {
        const a = tau*i/20
        return V(radius*cos(a),radius*sin(a),.026*(row-1)+.0015*sin(3*a+col))
      })
      sweep(coil, flex, [0xb53721,0xdd4329,0xf34b2d][row], turn, .01245, 54, true)
    }
    for (const a of [.28,2.29,4.35]) {
      const tie = coil.clone().multiply(new T.Matrix4().makeRotationZ(a))
        .multiply(new T.Matrix4().makeTranslation(.248,0,0))
      band(tie,.0528,.0404,.021,0xe9dfbd)
      box(tie,plastic,0xcbb78c,[.018,0,.042],[.021,.024,.006])
      box(tie,plastic,0x99805d,[.018,0,.045],[.005,.017,.0009])
    }
    const tail = [V(-.22,.182,.04),V(-.28,.074,.058),V(-.261,-.103,.088),
      V(-.142,-.26,.105),V(.069,-.322,.131),V(.233,-.331,.175),V(.336,-.339,.212)]
    sweep(coil,flex,0xec4523,tail,.0125,37)
    const end = tail[tail.length-1]
    bore(coil.clone().multiply(frame(end,end.clone().sub(tail[tail.length-2]))),.0125,0xf95a34)
    k.contact(2.195,0,-1.733,.43,.65)
    k.contact(2.055,0,-1.52,.164,.55,-.33)
    this.solids.push({x:2.25,z:-1.733,w:.181,d:.537,top:.57})

    // Open canvas tote, rubber tray, folded pockets, webbing and bright piping.
    const bag = new T.Matrix4().makeRotationY(-1.43).setPosition(2.078,0,-1.035)
    const navy = 0x273b48, edging = 0xe7a041, rubber = 0x232526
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
    for (const x of [-.157,0,.157]) {
      const w = x ? .035 : .091
      const pocket = new RoundedBoxGeometry(2*w,.116,.039,1,.009)
      const p = pocket.attributes.position
      for (let i=0; i<p.count; i++) {
        const u = p.getX(i)/w, v = p.getY(i)/.058
        p.setZ(i,p.getZ(i)+.005*(1-u*u)*(v+1))
        p.setY(i,p.getY(i)-.009*(1-u*u))
      }
      pocket.computeVertexNormals()
      dye(pocket.translate(x,.107,.136),worn,0x4c6066,bag,(_,y) => .51+y*3.4)
      sweep(bag,worn,edging,[V(x-w,.162,.148),V(x,.155,.166),V(x+w,.162,.148)],.0038,9)
    }
    box(bag,worn,0xbaa37e,[.01,.102,.164],[.061,.026,.002])
    for (let j=0; j<16; j++) {
      const x = .18*random()-.09
      box(bag,worn,0x93806a,[x,.054+random()*.085,.157],[.003+random()*.015,.0009,.0006])
    }
    // Helical flutes stop just below the carbide cutting edges.
    for (let i=0; i<5; i++) {
      const height = .179+.05*random(), r = .0047+i*.00073
      const bit = bag.clone().multiply(frame(V(.103+i*.014,.144,.071-.017*i),V(.12+i*.044,1,.009*i-.078)))
      dye(new T.CylinderGeometry(r*.79,r*.79,height,10).translate(0,height/2,0),steel,0x626568,bit)
      const helix = Array.from({length:47},(_,j) => V(.76*r*cos(j*.72),.061+(height-.066)*j/46,.76*r*sin(j*.72)))
      sweep(bit,steel,0xcac8bb,helix,r*.31,51)
      box(bit,steel,0xe6d9bb,[0,height,0],[r*2.35,.007,r*.78])
    }
    // A red carpenter's pencil and a pair of freshly sawn offcuts.
    const pencil = bag.clone().multiply(frame(V(-.143,.106,.017),V(-.34,1,.126)))
    dye(new T.CylinderGeometry(.007,.007,.19,6).translate(0,.095,0),worn,0xd94725,pencil)
    dye(new T.CylinderGeometry(.0018,.007,.017,6).translate(0,.1985,0),worn,0xf4cf93,pencil)
    dye(new T.CylinderGeometry(.0006,.0018,.005,6).translate(0,.2095,0),plastic,0x272a29,pencil)
    k.contact(2.071,0,-1.035,.62,.807,.14)
    k.contact(1.973,0,-1.035,.23,.659,.14)
    this.solids.push({x:2.064,z:-1.035,w:.282,d:.416,top:.235})
    for (let i=0; i<2; i++) {
      const x = 1.805+.099*i, z = -1.279-.097*i
      pipe(frame(V(x,.0125,z),V(-.29-i*.16,0,1)),.246-i*.035,true)
      k.contact(x-.038,0,z+.108,.081,.427,-.32)
    }

    // Extrude the shell and internal webs of a cut block. The uneven break
    // passes continuously across adjacent cells, leaving the bores open.
    const block = (x: number,z: number,angle: number,length: number,cells: number) => {
      const m = new T.Matrix4().makeRotationY(angle).setPosition(x,0,z)
      const w = cells*.04+.008
      const cut = (u: number,v: number) => length/2+.011*cos(124*u-19*v)+.009*sin(73*u+76*v)-.29*v
      const a = Array.from({length:cells*2+2},(_,i) => Math.floor(i/2)*.04+(i%2)*.008-w/2)
      const b = [0,.008,.047,.054,.092,.1]
      for (let i=1;i<a.length;i++) for (let j=1;j<b.length;j++) {
        if (i%2===0 && j%2===0) continue
        const part = new T.BoxGeometry(a[i]-a[i-1],b[j]-b[j-1],length)
          .translate((a[i]+a[i-1])/2,(b[j]+b[j-1])/2,0)
        const p = part.attributes.position
        for (let n=0;n<p.count;n++) if (p.getZ(n)>0) p.setZ(n,cut(p.getX(n),p.getY(n)))
        part.computeVertexNormals()
        dye(part,worn,0xe5845b,m,(u,v,t) => t>0 ? .9+random()*.3 :
          v===0||v>.099||Math.abs(u)>w/2-.001 ? .88 : .115)
      }
      for(let u=-w/2+.006;u<w/2-.003;u+=.009) {
        const depth = cut(u,.1)+length/2-.004
        box(m,worn,0xbf603f,[u,.1007,(depth-length)/2],[.003,.0015,depth])
      }
      k.contact(x,0,z,w*1.98,length*2,angle)
      this.solids.push({x,z,w:Math.abs(cos(angle))*w+Math.abs(sin(angle))*length,
        d:Math.abs(sin(angle))*w+Math.abs(cos(angle))*length,top:.101})
    }
    block(2.224,-2.262,-.68,.207,5)
    block(1.911,-2.333,-1.06,.161,4)
    block(2.17,-.681,-.93,.137,3)
    const identity = new T.Matrix4()
    for (let i=0; i<47; i++) {
      const x = 1.708+random()*.413, z = i<32 ? -2.172+.257*random() : -.815+.221*random()
      const r = .004+.022*random()**3
      const chip = new T.DodecahedronGeometry(r).scale(.73,.18+.31*random(),1.42).rotateY(tau*random())
      chip.computeBoundingBox()
      dye(chip.translate(x,-chip.boundingBox!.min.y,z),worn,i%6 ? 0xdf8052 : 0xc4baa6,identity,() => .68+random()*.43)
      if (r>.008) k.contact(x,0,z,r*3.7,r*3.8)
    }
    k.flush()
    scene.add(k.root)
  }

  dispose() { this.kit.dispose() }
}
