import * as T from 'three'
import {finishTool} from './tool-finish'
import type {Wall,World} from './world'
import {cutList,sleeveHalf,type CutList} from './pvc-stock'
import {pipeBed} from './mortar'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { clamp, widthOf, type Outlet, type WallPlan } from './plan'
import { halfChase, pipeRadius, pipeZ, route } from './route'

export interface Fit {
  placed: boolean
  angle: number
  mortar: number
  wet: number
  pipe: boolean
  bent: boolean
  cut: boolean
  secured: boolean
  cover?: boolean
  ports?: string[]
}

// Local tooling dimensions are in mm. One batch per finish, unique to this fit.
const half = Math.PI / 2, turn = 2 * Math.PI
const resin = 0xfaf8ef, bore = 0x29251e, brass = 0xe9b569
const throatZ = pipeZ * 1000
type Point = [number, number, number]
const vec = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
class Finish {
  private readonly parts: T.BufferGeometry[] = []
  constructor(private readonly recess = 0) {}
  add(g: T.BufferGeometry, tint: number, x = 0, y = 0, z = 0, rx = 0, rz = 0) {
    if (rx) g.rotateX(rx)
    if (rz) g.rotateZ(rz)
    g.translate(x, y, z)
    const p = g.getAttribute('position')
    if (!g.hasAttribute('color')) {
      const hue = new T.Color(tint)
      const colors = new T.BufferAttribute(new Float32Array(p.count * 3), 3)
      for (let i = 0; i < p.count; i++) {
        let light = 1
        if (this.recess) {
          const d = clamp((3 - p.getZ(i)) / 35, 0, 1)
          const edge = Math.min(this.recess - Math.abs(p.getX(i)), 37 - Math.abs(p.getY(i)))
          light = (1 - .52 * d) * (1 - .35 * d * clamp((10 - edge) / 9, 0, 1))
        }
        colors.setXYZ(i, hue.r * light, hue.g * light, hue.b * light)
      }
      g.setAttribute('color', colors)
    }
    g.deleteAttribute('uv')
    this.parts.push(g.index ? g.toNonIndexed() : g)
  }
  // Profiles run along the spindle from the base to the face, then down the bore.
  lathe(tint: number, pos: Point, profile: number[][], rx = half, sides = 28, rz = 0) {
    const section = profile.map(([r, z]) => new T.Vector2(r, z))
    this.add(new T.LatheGeometry(section, sides), tint, ...pos, rx, rz)
  }
  finish(parent: T.Group, name: string, angle: number, roughness: number, metalness = 0) {
    if (!this.parts.length) return
    const g = mergeGeometries(this.parts).scale(.001, .001, .001)
    const mesh = new T.Mesh(g, new T.MeshStandardMaterial({name, vertexColors: true, roughness, metalness}))
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.rotation.z = angle
    parent.add(mesh)
  }
}

function mould(path: T.Path, x: number, y: number, r: number) {
  path.moveTo(x, y - r)
  path.absarc(x - r, y - r, r, 0, half, false)
  path.absarc(-x + r, y - r, r, half, Math.PI, false)
  path.absarc(-x + r, -y + r, r, Math.PI, half * 3, false)
  path.absarc(x - r, -y + r, r, half * 3, turn, false)
  path.closePath()
  return path
}

function pressed(shape: T.Shape, depth: number, bevel = 0) {
  return new T.ExtrudeGeometry(shape, {depth, bevelEnabled: bevel > 0,
    bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6})
}

function backBox(parent: T.Group, h: number, f: Fit) {
  const body = new Finish(h), metal = new Finish(h)
  const back = new T.Shape(), rim = new T.Shape()
  mould(back, h, 37, 5)
  body.add(pressed(back, 2.4), 0xccc6b7, 0, 0, -35)
  mould(rim, h - .38, 36.62, 4.62)
  rim.holes.push(mould(new T.Path(), h - 3.2, 33.8, 2.2))
  body.add(pressed(rim, 3.5, .38), resin, 0, 0, -.88)

  // Each straight wall is pierced before extrusion. Rounded corner webs stop
  // exactly at the tangent points, so no hidden shell closes the knockouts.
  for (let i = 0; i < 4; i++) {
    const a = i * half, corner = new T.Shape()
    const cx = (i === 0 || i === 3 ? 1 : -1) * (h - 5), cy = i < 2 ? 32 : -32
    corner.absarc(cx, cy, 5, a, a + half, false)
    corner.absarc(cx, cy, 2.6, a + half, a, true)
    corner.closePath()
    body.add(pressed(corner, 31.75), resin, 0, 0, -32.6)
  }

  // Part-scored knockout disks, relieved rings and narrow bridges for the punch.
  function knockout(p: Point, rx = half, rz = 0) {
    body.lathe(0x736e60, p, [[10.5, 0], [10.5, .24], [8, .24]], rx, 28, rz)
    body.lathe(0xd6d0be, p, [[9.55, .1], [9.5, .69], [8.9, .92], [8.3, .92],
      [8, .5], [7, .33], [0, .33]], rx, 28, rz)
    for (const side of [-1, 1]) {
      body.add(new T.BoxGeometry(1.7, 2.4, .75), resin,
        p[0] + side * 10 * Math.cos(rz), p[1] + side * 10 * Math.sin(rz), p[2], rx - half, rz)
    }
  }

  const open = new Set(f.ports)
  if (f.pipe) open.add('T14')
  const across = h > 40 ? [-48, -14, 14, 48] : [-14, 14]
  for (const face of ['T', 'B', 'L', 'R']) {
    const horizontal = face === 'T' || face === 'B'
    const angle = face === 'T' ? 0 : face === 'B' ? Math.PI : face === 'L' ? half : -half
    const c = Math.cos(angle), s = Math.sin(angle)
    const extent = (horizontal ? h : 37) - 5, edge = horizontal ? 37 : h
    const plate = new T.Shape()
    plate.moveTo(-extent, -32.6)
    plate.lineTo(extent, -32.6)
    plate.lineTo(extent, -.85)
    plate.lineTo(-extent, -.85)
    plate.closePath()
    for (const offset of horizontal ? across : [-17, 17]) {
      // Keys use the casing's +X (top/bottom) or +Y (sides) before levelling.
      const u = face === 'B' || face === 'R' ? -offset : offset
      const center: Point = [c * u - s * (edge - 2.4), s * u + c * (edge - 2.4), throatZ]
      // Two circular bosses on each face. Side pairs are complementary,
      // not parallel 20 mm pipe entries. The outer knockouts on a 2G stay flush.
      const boss=!horizontal||Math.abs(offset)===14
      const socket=horizontal||((face==='R')===(offset>0))
      if(boss&&!open.has(face+offset)){
        const r=socket?10:8, length=socket?14:13
        const base:Point=[c*u-s*edge,s*u+c*edge,throatZ]
        body.lathe(resin,base,[[r+.92,-.1],[r+.92,.7],[r,1.35],[r,length-.3],
          [r-.32,length],[r-1.42,length],[r-1.74,length-.4],[r-1.74,0]],0,36,angle)
        body.lathe(0x958f82,base,[[r-1.7,.04],[0,.04]],0,32,angle)
        const hole=new T.Path()
        hole.absarc(u,throatZ,r-1.75,0,turn,true)
        plate.holes.push(hole)
        continue
      }
      if (!open.has(face + offset)) {
        knockout(center, Math.PI, angle)
        continue
      }
      const hole = new T.Path()
      hole.absarc(u, throatZ, 10.55, 0, turn, true)
      plate.holes.push(hole)
      // A low moulded retaining lip surrounds the pipe, leaving its full
      // diameter clear. The 6 mm insertion extends beyond the lip into air.
      body.lathe(resin, center, [[11.2, -.09], [11.2, .37], [10.94, .73], [10.52, .78],
        [10.32, .56], [10.32, -.08]], Math.PI, 40, angle)
    }
    const panel = new T.ExtrudeGeometry(plate, {depth: 2.4, bevelEnabled: false, curveSegments: 20})
    body.add(panel, resin, -s * edge, c * edge, 0, half, angle)
  }
  // Raised oblong press-outs and reinforcing rings in the white moulding.
  for(const s of [-1,1])for(const axis of [0,1]){
    const oval=new T.Shape()
    mould(oval,6.1,3.8,3.7)
    oval.holes.push(mould(new T.Path(),4.4,2.1,2))
    body.add(pressed(oval,1.6,.18),resin,axis?0:s*(h-24),axis?s*11:0,-32.55,0,axis?half:0)
  }
  for (const gang of h > 40 ? [-34, 34] : [0]) {
    for (const y of [-24,24]) {
      const knock=new T.Shape()
      mould(knock,7,3.5,3.2)
      body.add(pressed(knock,.8,.2),0xccc8bb,gang,y,-32.6)
    }
    for (const x of [-16, 16]) {
      const slot = new T.Shape()
      mould(slot, 5, 2.2, 2.18)
      body.add(pressed(slot, .42), bore, gang + x, 0, -32.6)
    }
  }
  for (const s of [-1, 1]) {
    const x = s * (h > 40 ? 60.3 : 30.15)
    const width = h - Math.abs(x) + 3.8
    body.add(new RoundedBoxGeometry(width, 10.2, 31, 1, 1.5), 0xdfd9ca,
      s * (h - 1 - width / 2), 0, -17.25)
    for (const y of [-5.1, 5.1]) {
      body.add(new RoundedBoxGeometry(width - 1, 1.1, 27, 1, .42), resin,
        s * (h - 1.8 - width / 2), y, -19)
    }
    body.lathe(resin, [x, 0, -3.2], [[5, 0], [5, 3.2], [4.5, 3.7], [3.1, 3.7]])
    metal.lathe(brass, [x, 0, -1.6], [[4, 0], [4, 2.55], [3.4, 2.95], [1.9, 2.95],
      [1.62, 2.58], [1.62, 0]], half, 6)
    body.lathe(bore, [x, 0, -1.68], [[1.75, 0], [0, 0]], half, 16)
    for (const z of [-1, -.4, .2, .8])
      metal.lathe(0xb77b38, [x, 0, z], [[1.75, 0], [1.39, .16], [1.77, .31]], half, 16)
  }
  if(f.cover){
    const lid=new T.Shape(),w=h>40?46:17
    mould(lid,h-1,36,3)
    lid.holes.push(mould(new T.Path(),w,15,7))
    body.add(pressed(lid,2,.36),resin,0,0,2.8)
    const well=new T.Shape(),bottom=new T.Shape()
    mould(well,w+1,16,8)
    well.holes.push(mould(new T.Path(),w,15,7))
    body.add(pressed(well,10),resin,0,0,-7)
    mould(bottom,w,15,7)
    body.add(pressed(bottom,1),0xd8d4c7,0,0,-7)
    body.add(new RoundedBoxGeometry(1.6,30,10,2,.48),resin,0,0,-1)
  }
  body.finish(parent, 'Moulded back box · knockout webs', f.angle, .64)
  metal.finish(parent, 'Threaded brass inserts', f.angle, .36, .68)
}

// Sample the two lips only while building a seated run. Narrow intact clay
// occludes more skylight than an over-cut section. Use the actual face (also
// for rear-wall work) and never darken a blank in the worker's hands.
function lipCover(wall:Wall,x:number,y:number,d:T.Vector3,side:number,rear:boolean) {
  const offset=(gap:number)=>{
    const u=x+side*d.y*gap,v=y-side*d.x*gap
    if(Math.abs(u)>wall.spec.width*.5||v<0||v>wall.spec.height)return 0
    const depth=wall.body.contactDepth?.(u,v,rear)??(!rear?wall.body.depthAt?.(u,v):undefined)
    return depth!==undefined&&Number.isFinite(depth)?clamp((.027-depth)/.025,0,1):0
  }
  return .69*offset(.021)+.31*offset(.038)
}

// One indexed sweep for both box-fed and free-form PVC. All measurements
// below are in millimetres. Keep the samples and their wall-local depth intact.
function conduit(parent: T.Group, samples: T.Vector3[], back?: boolean, floor=false, wall?:Wall,factory?:CutList) {
  const loose = back !== undefined
  const path: T.Vector3[] = []
  for (const sample of samples) {
    const p = sample.clone().sub(parent.position).multiplyScalar(1000)
    if (!path.length || p.distanceToSquared(path[path.length - 1]) > 1e-10) path.push(p)
  }
  if(path.length<2)return
  const stock=factory??cutList(samples)
  const collars=new Map<number,number>()
  if(stock.joints.length){
    // The replay selects stock with an integral female end. Its single
    // flare runs out to a lip over the inserted spigot. There is no loose
    // sleeve or central stop stripe. Existing custom installations keep
    // the profile used when their cut lists were saved.
    const half=sleeveHalf*1000
    const profile=factory?
      [[-11,0],[-8,.16],[-5,.82],[-2,1.49],[0,1.68],[half-1,1.68],[half-.2,1.54],[half,0]]:
      [[-half,0],[-half+.25,1.28],[-half+1,1.66],[-half+2.2,1.72],
        [-half+3,1.55],[-2,1.55],[-1.3,1.83],[1.3,1.83],[2,1.55],
        [half-3,1.55],[half-2.2,1.72],[half-1,1.66],[half-.25,1.28],[half,0]]
    const add=stock.joints.flatMap(s=>profile.map(([x,r])=>({at:s*1000+x,r})))
    const points=path.splice(0)
    path.push(points[0])
    let previous=0,next=0
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],end=previous+a.distanceTo(b)
      while(next<add.length&&add[next].at<=end){
        const {at,r}=add[next++]
        collars.set(path.length,r)
        path.push(a.clone().lerp(b,(at-previous)/(end-previous)))
      }
      if(next%profile.length===0&&Math.abs((add[next]?.at??Infinity)-end)>.001&&end-(add[next-1]?.at??-Infinity)>.001)path.push(b)
      previous=end
    }
  }
  const last = path.length - 1
  const frames = path.map((p, i) => {
    const d = path[Math.min(i + 1, last)].clone().sub(path[Math.max(0, i - 1)]).normalize()
    if (!d.lengthSq()) d.subVectors(path[i + 1], p).normalize()
    const x = vec(d.y, -d.x, 0)
    if (x.lengthSq() < 1e-10) x.set(1, 0, 0)
    x.normalize()
    return {p, d, x, z: x.clone().cross(d).normalize()}
  })
  // Parallel transport keeps a circular section on sloping or vertical paths.
  if (loose) {
    const turnTo = new T.Quaternion()
    for (let k = 1; k <= last; k++) {
      const current = frames[k], prior = frames[k - 1]
      turnTo.setFromUnitVectors(prior.d, current.d)
      current.x.copy(prior.x).applyQuaternion(turnTo)
      current.z.crossVectors(current.x, current.d).normalize()
    }
  }

  const outer = pipeRadius * 1000, inner = outer - 1.75, sides = 48
  const mouthRows = loose ? 4 : 2
  const rings = 2 * (frames.length + mouthRows)
  const positions = new Float32Array(rings * sides * 3)
  const colors = new Float32Array(positions.length)
  const index = new Uint32Array((rings - 4) * sides * 6)
  const radial = Array.from({length: sides}, (_, i) => {
    const a = -turn * i / sides
    return {cos: Math.cos(a), sin: Math.sin(a), cut: .09 * Math.cos(a + .7) + .038 * Math.sin(11 * a)}
  })
  const v = new T.Vector3(), tint = new T.Color()
  let row = 0, cursor = 0
  function ring(k: number, r: number, start: boolean, lip = false) {
    const {p, d, x, z} = frames[k]
    const end = k === 0 || k === last
    const cap = lip && r !== outer && r !== inner
    const outside = r === outer
    const collar=outside?collars.get(k)??0:0
    r+=collar
    const mark = !factory && (k === 4 || k === last - 3 || k === last - 5)
    const surface = loose ? 0xdcdfe0 : 0xe9e9df
    const rim = loose ? 0xf0f0eb : k ? 0xe8e5da : 0xb7b2a1
    tint.setHex(lip ? rim : collar && !factory ? collar>1.8?0xb3bcbd:0xf5f2ea : outside ? mark ? 0x879393 : surface : 0x78746b)
    let left=0,right=0
    if(wall&&outside&&!floor&&!lip){
      const u=p.x*.001+parent.position.x,v=p.y*.001+parent.position.y
      left=lipCover(wall,u,v,d,-1,!!back)
      right=lipCover(wall,u,v,d,1,!!back)
    }
    // Keep the worker's slightly oblique cut inside the measured endpoints.
    const inset = loose && end ? Math.min(1, p.distanceTo(path[k ? last - 1 : 1]) * .5) : 0
    for (let i = 0; i < sides; i++) {
      const {cos, sin, cut} = radial[i]
      const a = row * sides + i, b = row * sides + (i + 1) % sides
      v.copy(p).addScaledVector(x, r * cos).addScaledVector(z, r * sin)
      // Flat foot at the bottom of floor couplings. Preserve the open bore.
      if(floor&&collar&&v.y<0)v.y=0
      const facing = (back ? -1 : 1) * (v.z - p.z) / r
      if (inset) v.addScaledVector(d, (k ? -1 : 1) * inset * ((cap ? .14 : .34) + cut))
      v.toArray(positions, a * 3)
      let shade = lip ? 1 : outside ? (.74 + .26 * facing) * (!loose && k < 3 ? .61 : 1)
        : loose && end ? .82 : .48
      if(left||right){
        const across=(d.y*(v.x-p.x)-d.x*(v.y-p.y))/r
        const flank=across<0?left:right
        shade*=1-.142*(left+right)-.29*flank*across*across
      }
      colors[a * 3] = tint.r * shade
      colors[a * 3 + 1] = tint.g * shade
      colors[a * 3 + 2] = tint.b * shade
      if (start) continue
      index[cursor++] = a - sides; index[cursor++] = b - sides; index[cursor++] = a
      index[cursor++] = b - sides; index[cursor++] = b; index[cursor++] = a
    }
    row++
  }
  // Opposite winding illuminates the inside of the bore. Separate annular
  // strips leave both ends open and preserve a sharp break at each cut lip.
  for (let k = 0; k <= last; k++) ring(k, outer, k === 0)
  for (let k = last; k >= 0; k--) ring(k, inner, k === last)
  const mouth = loose ? [inner, inner + .16, outer - .18, outer] : [inner, outer]
  for (const k of [0, last]) {
    const profile = k ? mouth.slice().reverse() : mouth
    profile.forEach((r, i) => ring(k, r, i === 0, true))
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setIndex(new T.BufferAttribute(index, 1))
  geometry.scale(.001, .001, .001)
  geometry.computeVertexNormals()
  const name = '20 mm PVC · open bore'
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({name, vertexColors: true, roughness: .39}))
  mesh.name = name
  mesh.userData.stock=stock
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
}

// Fit meshes are rebuilt as ports open or a box is levelled. Their
// materials borrow the rig's texture, so replacing a fitting never allocates
// another GPU image or invalidates the tools still held by the player.
export function finishPlaced(group:T.Group,world:World){
  finishTool(group,'pvc',world.rig?.group??world.scene)
  world.waterTargets?.prepareObject(group)
}

export function loosePipe(path: T.Vector3[], back: boolean, floor=false, wall?:Wall,factory?:CutList): T.Group {
  const group = new T.Group()
  group.name = 'Chased PVC · ' + (back ? 'rear' : 'front')
  conduit(group, path, back, floor, wall,factory)
  return group
}

export function saddles(o:Outlet,w:WallPlan,spans:number[][]) {
  const path=route(o,w)
  return [.24,.54,.86].map((fraction,i)=>{
    const at=Math.round((path.length-1)*fraction),p=path[at]
    const axis=path[at+1].clone().sub(path[at-1]).normalize()
    const mesh=pipeBed(spans[i][0]||halfChase*2,spans[i][1]||halfChase*2,471+w.id*7+i)
    const spin=-Math.atan2(axis.x,axis.y)
    mesh.geometry.rotateZ(spin).translate(p.x-o.x,p.y-o.y,0)
    return mesh
  })
}

export function install(o: Outlet, f: Fit, w: WallPlan, wall?:Wall): T.Group {
  const group = new T.Group()
  group.name = 'First fix · ' + o.gang + 'G'
  group.position.set(o.x, o.y, 0)
  const h = widthOf(o) * 500
  if (f.placed) backBox(group, h, f)
  if (f.pipe) conduit(group, route(o, w),undefined,false,wall)
  return group
}
