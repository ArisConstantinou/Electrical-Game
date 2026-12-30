import {releaseCourses,type LooseUnit} from './bearing'
import {gravity,substeps,type ContactFrame} from './physics'
import * as T from 'three'
import {firedFaces,brokenGrain} from './fired-clay'
import {buildSections,sectionColumns,sectionRows,type InitialWall} from './wall-sections'
import {PatchDraw} from './patch-draw'
import { prepareImpact, takeImpact, verifiedMesh, type Patch, type prepareReplay, type ChasePreview } from './impact'
import { depthProbe } from './depth-index'
import { Bond, Surface, grain, type Edits, type Loss, type Strike } from './fracture'
import { dustCloud, fragments, Plates,type RubbleFrame } from './rubble'

// Nominal 30 × 10 × 20 cm horizontally perforated clay units.
// https://www.asyatoprak.com/en/urun/cyprus-brick-20/
// Cell strengths, blade energy and the fracture model are gameplay parameters.
type WallMesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial[]>
type WallSection = { surface: Surface, mesh: WallMesh, probe: ReturnType<typeof depthProbe> }
// All instances share the four baked maps across both renderers.
let stock:{face:ReturnType<typeof firedFaces>,body:ReturnType<typeof brokenGrain>,users:number}|undefined

type Chip = {
  frame:RubbleFrame
  position: T.Vector3, velocity: T.Vector3, spin: T.Vector3, size: T.Vector3,
  rotation: T.Quaternion, age: number, resting: boolean, rear: boolean, below:number, side:number
}

function shard() {
  // Two offset rings produce a flake with a sharp broken leading edge and
  // sloped sides. The same vertices are used to find the support point.
  const points = [
    -.52,-.30,-.20, -.13,-.41,-.49, .43,-.29,-.25, .48,-.35,.17, .08,-.42,.51, -.43,-.32,.24,
    -.35,.18,-.16, -.12,.52,-.38, .44,.38,-.20, .32,.19,.25, .01,.36,.33, -.37,.24,.21,
    0,-.5,0, .03,.42,-.01
  ]
  const indices: number[] = []
  for (let i = 0; i < 6; i++) {
    const n = (i + 1) % 6
    indices.push(12, i, n, 13, n + 6, i + 6, i, i + 6, n, n, i + 6, n + 6)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geo.setIndex(indices)
  const out = geo.toNonIndexed()
  out.computeVertexNormals()
  geo.dispose()
  return { points, geometry: out }
}

// Live walls share one prewarmed set of GPU batches. Physics stays in
// each piece's original wall coordinates, including elevated headers.
export class Breakout {
  private readonly stone = shard()
  private readonly mesh = new T.InstancedMesh(this.stone.geometry,
    new T.MeshStandardMaterial({ roughness: .96, flatShading: true }), 360)
  private readonly chips: Chip[] = []
  private readonly dust = dustCloud({
    transparent: true, depthWrite: false,
    vertexShader: `
      attribute float strength;
      attribute float diameter;
      varying float weight;
      varying float phase;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(530.*diameter*projectionMatrix[1][1]/max(.05,-p.z),1.,200.);
        weight=strength;
        phase=float(gl_VertexID)*.65;
      }`,
    fragmentShader: `
      varying float weight;
      varying float phase;
      void main(){
        vec2 p=gl_PointCoord*2.-1.;
        float wave=sin(p.x*8.+phase)*cos(p.y*11.-phase);
        float body=max(0.,1.-dot(p,p));
        gl_FragColor=vec4(.76,.49,.32,weight*body*body*(.83+.17*wave));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  private readonly centre=new T.Vector3()
  private readonly flecks: { frame:RubbleFrame,position: T.Vector3, velocity: T.Vector3, age: number, life: number }[] = []
  private readonly transform = new T.Matrix4()
  private readonly rotation = new T.Quaternion()
  private readonly delta = new T.Euler()
  private counter = 0
  private cloud = 0
  private serial = 0
  private readonly plates:Plates
  private seed=0
  private revision=0
  private contacts?:ContactFrame
  constructor(group:T.Object3D) {
    this.plates=new Plates(group)
    this.mesh.name = 'Fired clay and joint fragments'
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.mesh.setColorAt(0,new T.Color(0xffffff))
    this.mesh.count = 0
    this.mesh.frustumCulled = this.dust.frustumCulled = false
    this.mesh.raycast = this.dust.raycast = () => {}
    this.dust.name = 'Airborne mineral fines'
    const g = this.dust.geometry
    const instanced=g instanceof T.InstancedBufferGeometry
    const Attribute=instanced?T.InstancedBufferAttribute:T.BufferAttribute
    for (const [name, size] of [[instanced?'centre':'position', 3], ['strength', 1], ['diameter', 1]] as const) {
      g.setAttribute(name, new Attribute(new Float32Array(96 * size), size).setUsage(T.DynamicDrawUsage))
    }
    if(!instanced)g.setDrawRange(0, 0)
    group.add(this.mesh, this.dust)
  }
  private random() { return grain(++this.serial, this.seed, 451) }
  reset(){
    this.plates.reset()
    this.chips.length=this.flecks.length=this.mesh.count=0
    this.counter=this.cloud=this.serial=this.revision=0
    this.contacts=undefined
    const g=this.dust.geometry
    if(g instanceof T.InstancedBufferGeometry)g.instanceCount=0
    else g.setDrawRange(0,0)
  }
  emit(point:T.Vector3,radius:number,volume:number,rear:boolean,frame:RubbleFrame,loss?:Loss,side=0) {
    this.contacts=frame.contacts
    this.seed=frame.wall.seed
    const direction = rear ? -1 : 1
    const dustCount=Math.min(19,Math.ceil(Math.cbrt(volume)*295))
    const chips:{volume:number,mortar:boolean}[]=[]
    if(loss){
      const b=frame.wall
      for(const {cells,mortar,detached} of fragments(b,loss,radius)){
        const mass=cells.length*b.dx*b.dy*b.dz
        if(mass>=.000008||detached&&cells.length>=12)this.plates.emit(cells,mortar,rear,frame,side)
        else chips.push({volume:mass,mortar})
      }
    }else{
      // The separate render coat has no clay lattice.
      const count=Math.max(1,Math.ceil(dustCount*.55))
      for(let i=0;i<count;i++)chips.push({volume:volume/count,mortar:true})
    }
    for(const chip of chips){
      const i = this.counter++ % this.mesh.instanceMatrix.count
      const size = Math.min(radius * 1.24, Math.cbrt(chip.volume * 2.45))
      const offset = (this.random() - .5) * radius
      const speed = .34 + this.random() * .87
      this.chips[i] = {frame,
        position: new T.Vector3(point.x + offset, Math.max(size, point.y + (this.random() - .5) * radius),
          (rear ? -frame.wall.depth - .014 : .014) + direction * size),
        velocity: new T.Vector3((this.random() - .5) * 1.55, this.random() * 1.18 - .44, direction * speed),
        spin: new T.Vector3(this.random() - .5, this.random() - .5, this.random() - .5).multiplyScalar(8),
        rotation: new T.Quaternion().setFromEuler(this.delta.set(this.random() * 5, this.random() * 6, this.random() * 5)),
        size: new T.Vector3(size * 1.18, size * (.30 + this.random() * .43), size * (.62 + this.random() * .37)),
        age: 0, resting: false, rear, below:0,side
      }
      if(side){
        const {position,velocity}=this.chips[i]
        position.x=side*(frame.wall.width/2+size)
        position.z=point.z+offset
        velocity.z=velocity.x
        velocity.x=side*speed
      }
      this.mesh.setColorAt(i, new T.Color(chip.mortar ? 0xb9ac98 : 0xc8704a)
        .multiplyScalar(.62 + this.random() * .69))
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.mesh.count = this.chips.length
    for (let c = 0; c < dustCount + 2; c++) {
      this.flecks[this.cloud++ % 96] = {frame,
        position: new T.Vector3(side?side*(frame.wall.width/2+.021):point.x, point.y, side?point.z:rear ? -frame.wall.depth - .021 : .021),
        velocity: new T.Vector3(side?side*(.13+this.random()*.38):this.random() - .5, this.random() * .8 - .27, side?this.random()-.5:direction * (.13 + this.random() * .38)),
        age: 0, life: .26 + this.random() * .59
      }
    }
    this.update(0)
  }

  private step(p: Chip, dt: number) {
    const {frame}=p
    p.age += dt
    const previousBottom=p.position.y-p.below
    p.velocity.y -= gravity * dt
    p.position.addScaledVector(p.velocity, dt)
    this.rotation.setFromEuler(this.delta.set(p.spin.x * dt, p.spin.y * dt, p.spin.z * dt))
    p.rotation.multiply(this.rotation).normalize()
    // Calculate the actual vertical extreme of the tumbling shard.
    this.transform.compose(p.position, p.rotation, p.size)
    const m = this.transform.elements, vertices = this.stone.points
    let support = 0
    for (let i = 0; i < vertices.length; i += 3) {
      support = Math.max(support, -m[1] * vertices[i] - m[5] * vertices[i + 1] - m[9] * vertices[i + 2])
    }
    p.below=support
    const floor=frame.contacts?.hit(p.position,p.velocity,p.size.x*.53,support,previousBottom)??0
    if (p.position.y <= floor+support) {
      p.position.y = floor+support
      if (p.velocity.y < 0) p.velocity.y *= -.23
      p.velocity.x *= .66; p.velocity.z *= .66
      p.spin.multiplyScalar(.52)
      if ((p.velocity.lengthSq() < .013 && p.spin.lengthSq() < .7) || p.age > 3) p.resting = true
    }
    if(p.side){
      const limit=frame.wall.width/2+p.size.x*.5
      if(p.side*p.position.x<limit){p.position.x=p.side*limit;p.velocity.x*= -.24}
      return
    }
    const distance = (p.rear ? -frame.wall.depth - p.position.z : p.position.z) - .014
    if (distance < p.size.x * .5) {
      p.position.z = p.rear ? -frame.wall.depth - .014 - p.size.x * .5 : .014 + p.size.x * .5
      p.velocity.z *= -.24
    }
  }
  update(dt: number) {
    const steps = substeps(dt)
    const revision=this.contacts?.revision??0
    const wake=revision!==this.revision
    this.revision=revision
    if(dt>0)this.plates.update(dt,wake)
    let moving = false
    this.chips.forEach((p, i) => {
      if(wake)p.resting=false
      if (p.resting) return
      for (let k = 0; k < steps && !p.resting; k++) this.step(p, dt / steps)
      this.mesh.setMatrixAt(i, this.transform.compose(p.position, p.rotation, p.size).premultiply(p.frame.matrix))
      moving = true
    })
    if (moving) this.mesh.instanceMatrix.needsUpdate = true
    const g = this.dust.geometry
    const centres=g.attributes.centre??g.attributes.position
    let changed = false, active = false
    this.flecks.forEach((f, index) => {
      if (f.age >= f.life) return
      f.age += dt
      f.position.addScaledVector(f.velocity, dt)
      f.velocity.multiplyScalar(Math.exp(-dt * 3.18))
      f.velocity.y -= dt * .64
      const ratio = Math.min(1, f.age / f.life)
      const c=this.centre.copy(f.position)
      c.y=Math.max(-(f.frame.contacts?.base??0),c.y)
      c.applyMatrix4(f.frame.matrix)
      centres.setXYZ(index,c.x,c.y,c.z)
      g.attributes.strength.setX(index, .205 * (1 - ratio) ** 2)
      g.attributes.diameter.setX(index, .037 + .22 * ratio)
      changed = true
      if (ratio < 1) active = true
    })
    if (changed) {
      centres.needsUpdate=g.attributes.strength.needsUpdate=g.attributes.diameter.needsUpdate=true
      const count=active?this.flecks.length:0
      if(g instanceof T.InstancedBufferGeometry)g.instanceCount=count
      else g.setDrawRange(0,count)
    }
  }
  dispose() {
    this.plates.dispose()
    this.mesh.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.dust.geometry.dispose()
    this.dust.material.dispose()
    this.mesh.removeFromParent()
    this.dust.removeFromParent()
  }
}

export class Masonry {
  readonly group = new T.Group()
  readonly ready: Promise<unknown>
  private readonly bounds = new T.Box3()
  readonly field: Bond
  onCut?:(rows:Set<number>)=>void
  onFall?:(pieces:LooseUnit[],rear:boolean,rows:Set<number>)=>void
  readonly materials: T.MeshStandardMaterial[]
  private stock?:typeof stock
  private readonly intact: WallSection[] = []
  private readonly sections = new Map<number, WallSection[]>()
  private readonly draws=new PatchDraw()
  private readonly patched = new Map<number, WallMesh>()
  private readonly probes = new Map<number, ReturnType<typeof depthProbe>>()
  // A probe can overhang the nominal tile after a blow. Index the true
  // XY extents and keep every overlapping lip at cell boundaries.
  private patchCells = new Map<number, Set<number>>()
  // Only the fixed work-order footprints use this cache. Mouse or
  // free-placement samples never accumulate in it.
  // Tile addresses depend only on the bond. Reuse them across strikes,
  // but expire measured depths on every overlapping change.
  private samples = new Map<number, {revision:number, cols:Map<number, Map<number,{tile:number,revision:number,d:number}>>}>()
  private invalidate(key:number){
    const sample=this.samples.get(key)
    if(sample)sample.revision++
  }
  private sampleCell(key:number){
    let cell=this.samples.get(key)
    if(!cell)this.samples.set(key,cell={revision:0,cols:new Map()})
    return cell
  }
  // Recheck only cells affected by a mesh replacement. Each immutable
  // grid keeps the same ordered depths, including at a tile's overhangs.
  private grids=new WeakMap<Float64Array,()=>Float64Array>()
  surveyPath(points:Float64Array){
    let read=this.grids.get(points)
    if(!read){
      const groups=new Map<number,number[]>(),tiles=new Int32Array(points.length/2)
      const values=new Float64Array(tiles.length)
      for(let i=0;i<tiles.length;i++){
        const x=points[2*i],y=points[2*i+1],key=this.cell(x,y)
        let indices=groups.get(key)
        if(!indices)groups.set(key,indices=[])
        indices.push(i)
        tiles[i]=this.field.tileAt(x,y)
      }
      const blocks=Array.from(groups,([key,indices])=>({cell:this.sampleCell(key),revision:-1,indices}))
      read=()=>{
        for(const block of blocks){
          if(block.revision===block.cell.revision)continue
          for(const i of block.indices)values[i]=this.measure(points[2*i],points[2*i+1],tiles[i])
          block.revision=block.cell.revision
        }
        return values
      }
      this.grids.set(points,read)
    }
    return read()
  }
  surveyDepth(x:number,y:number){
    const cell=this.sampleCell(this.cell(x,y))
    let rows=cell.cols.get(x)
    if(!rows)cell.cols.set(x,rows=new Map())
    let point=rows.get(y)
    if(!point)rows.set(y,point={tile:this.field.tileAt(x,y),revision:-1,d:0})
    if(point.revision!==cell.revision){
      point.d=this.measure(x,y,point.tile)
      point.revision=cell.revision
    }
    return point.d
  }
  private occupied = new Map<number, number[]>()
  private cell(x:number, y:number){return Math.floor(x*8)*4096+Math.floor(y*8)}
  private indexPatch(tile:number, g:T.BufferGeometry){
    for(const key of this.occupied.get(tile)??[]){
      this.invalidate(key)
      const list=this.patchCells.get(key)!
      list.delete(tile)
      if(!list.size)this.patchCells.delete(key)
    }
    // Invalidate the nominal half-brick even if it vanished completely,
    // as well as overhangs of both the previous and current geometry.
    const b=this.field,box=b.boundsOf(tile)
    for(let i=Math.floor(box.x0*8);i<=Math.floor(box.x1*8);i++){
      for(let j=Math.floor(box.y0*8);j<=Math.floor(box.y1*8);j++)this.invalidate(i*4096+j)
    }
    const ids:number[]=[]
    const {min,max}=g.boundingBox!
    for(let i=Math.floor(min.x*8);i<=Math.floor(max.x*8);i++){
      for(let j=Math.floor(min.y*8);j<=Math.floor(max.y*8);j++){
        const key=i*4096+j
        this.invalidate(key)
        let list=this.patchCells.get(key)
        if(!list)this.patchCells.set(key,list=new Set())
        list.add(tile);ids.push(key)
      }
    }
    this.occupied.set(tile,ids)
  }
  private patchDepth(x:number,y:number,back:boolean){
    let d=Infinity
    const list=this.patchCells.get(this.cell(x,y))
    if(list)for(const id of list)d=Math.min(d,this.probes.get(id)!(x,y,back))
    return d
  }
  contacts?:ContactFrame
  private particles?: Breakout

  constructor(width: number, height: number, depth: number, seed: number, chase?:(x:number,y:number)=>number, edits?:Edits, prepared?:InitialWall) {
    this.group.name = 'Running bond · hollow clay and mortar'
    this.group.userData.raycastBounds = this.bounds
    this.field = new Bond(width, height, depth, seed)
    if(edits)this.field.restore(edits)
    else if(chase)this.field.chase(chase)
    if(typeof document!=='undefined'){
      this.stock=stock??={face:firedFaces(),body:brokenGrain(),users:0}
      this.stock.users++
    }
    const {face,body}=this.stock??{}
    this.ready=Promise.resolve()
    this.materials = [
      new T.MeshStandardMaterial({name:'Extruded terracotta',vertexColors:true,
        map:face?.colour??null,normalMap:face?.normal??null,roughness:.89}),
      new T.MeshStandardMaterial({name:'Clay webs and lime joints',vertexColors:true,
        map:body?.colour??null,normalMap:body?.normal??null,roughness:.97})
    ]
    this.build(chase||edits?undefined:prepared)
  }

  private mesh(g: T.BufferGeometry, name: string) {
    const m = new T.Mesh(g, this.materials)
    m.name = name
    m.castShadow = m.receiveShadow = true
    this.group.add(m)
    return m
  }
  private build(prepared?:InitialWall) {
    const b = this.field
    for(const {surface,geometry,fine} of buildSections(b,prepared)){
      // Preserve a separate depth probe for each weathered tile.
      for(const [tile,patch] of fine){
        this.probes.set(tile,depthProbe(patch,b.depth))
        this.indexPatch(tile,patch)
      }
      const mesh=this.mesh(geometry,'Fired masonry')
      const section = { surface, mesh, probe: depthProbe(mesh.geometry, b.depth) }
      this.intact.push(section)
      // Use the actual section bounds, including uneven joints and edge lips.
      this.bounds.union(mesh.geometry.boundingBox!)
      const {min,max}=mesh.geometry.boundingBox!
      for(let i=Math.floor(min.x*8);i<=Math.floor(max.x*8);i++){
        for(let j=Math.floor(min.y*8);j<=Math.floor(max.y*8);j++){
          const key=i*4096+j
          let sections=this.sections.get(key)
          if(!sections)this.sections.set(key,sections=[])
          sections.push(section)
        }
      }
    }
    this.rebuild()
  }
  private measuringPatches=false
  surfaceRevision=0
  private rebuild(prepared?:Patch[],preview?:(tile:number)=>T.BufferGeometry|undefined) {
    this.surfaceRevision++
    const b = this.field
    // The first excavation switches depthAt from the lattice to detailed
    // surfaces, including pre-existing weathering away from the contact.
    const detailed=b.changes.size>0
    if(detailed!==this.measuringPatches){
      this.measuringPatches=detailed
      for(const cell of this.samples.values())cell.revision++
    }
    for (const tile of b.dirty) {
      let geometry = preview?.(tile)??(prepared && verifiedMesh(b,tile,prepared))
      const bins=geometry&&prepared?.find(p=>p.tile===tile)?.bins
      if (!geometry) {
        const patch = new Surface(b)
        patch.patch(tile, true)
        geometry = patch.geometry()
      }
      this.probes.set(tile, depthProbe(geometry, b.depth, bins))
      this.bounds.union(geometry.boundingBox!)
      this.indexPatch(tile,geometry)
      const old = this.patched.get(tile)
      if (old) {
        const previous=old.geometry
        old.geometry=geometry
        this.draws.change(old,previous)
        previous.dispose()
      } else {
        const index = Math.floor(tile / b.across / sectionRows) * Math.ceil(b.across / sectionColumns)
          + Math.floor(tile % b.across / sectionColumns)
        const { mesh, surface } = this.intact[index]
        surface.cover(mesh.geometry, tile)
        const face=this.mesh(geometry, 'Fracture · shell and exposed webs')
        this.patched.set(tile,face)
        this.draws.change(face)
      }
    }
    this.draws.flush()
    b.dirty.clear()
    this.group.updateWorldMatrix(true, true)
  }

  sharedDebris?:Breakout
  private get debrisFrame():RubbleFrame{
    return {wall:this.field,contacts:this.contacts,matrix:this.sharedDebris?this.group.matrixWorld:new T.Matrix4()}
  }
  prepareDebris(){
    return this.sharedDebris??(this.particles??=new Breakout(this.group))
  }
  flake(point:T.Vector3,radius:number,volume:number){
    this.prepareDebris().emit(point,radius,volume,false,this.debrisFrame)
  }
  prepareStrike(slot:number, point:T.Vector3, radius:number, variants:number, direction?:T.Vector3, strike?:Strike) {
    prepareImpact(slot,this.field,point,radius,variants,direction,strike)
  }
  hit(point: T.Vector3, radius: number, energy: number,direction?:T.Vector3,strike?:Strike) {
    const b = this.field
    const rear = strike ? strike.back : -point.z > this.field.depth * .5 && -point.z > b.depthAt(point.x, point.y) + b.dz * .65
    const loss:Loss={crushed:[],detached:[]}
    const volume = b.hit(point, radius, energy,loss,direction,strike)
    if (volume) {
      const pieces=releaseCourses(b,loss)
      const rows=new Set<number>()
      if(this.onCut||pieces.length)for(const tile of b.dirty)rows.add(Math.floor(tile/b.across))
      this.rebuild(takeImpact(b,point))
        this.prepareDebris().emit(point,radius,volume,rear,this.debrisFrame,loss,strike?.side)
      if(pieces.length){
        this.onFall?.(pieces,rear,rows)
        return volume+pieces.reduce((sum,p)=>sum+p.count,0)*b.dx*b.dy*b.dz
      }
      this.onCut?.(rows)
    }
    return volume
  }
  // Signed metres inward from the selected nominal face. No clamping:
  // the tool can meet a proud brick before the plane or miss a through-hole.
  contactDepth(x: number, y: number, back: boolean): number {
    let d = Infinity
    const sections = this.sections.get(this.cell(x,y))
    if (sections) for (const section of sections) d = Math.min(d, section.probe(x, y, back))
    return Math.min(d,this.patchDepth(x,y,back))
  }
  depthAt(x: number, y: number) {
    return this.field.changes.size ? this.measure(x, y, this.field.tileAt(x, y)) : this.field.depthAt(x,y)
  }
  private measure(x:number,y:number,tile:number) {
    const b = this.field
    if (!b.changes.size || !this.probes.has(tile)) return b.depthAt(x,y)
    const d=Math.min(b.depth,this.patchDepth(x,y,false))
    return d < .003 ? 0 : d
  }
  update(dt: number) {
    if (Number.isFinite(dt) && dt > 0) this.particles?.update(Math.min(dt, 5))
  }
  timedChase(cache:ReturnType<typeof prepareReplay>,beds:ChasePreview['beds'],...args:Parameters<Bond['timedChase']>){
    const seek=this.field.timedChase(...args)
    const preview=cache.add(this.field,seek.cuts,beds)
    return (time:number)=>{if(seek(time))this.rebuild(undefined,preview)}
  }
  serialize() { return this.field.serialize() }
  restore(data: Edits) {
    this.clear()
    this.field.restore(data)
    this.build()
  }
  private clear() {
    for (const { mesh } of this.intact) { mesh.geometry.dispose(); mesh.removeFromParent() }
    for (const mesh of this.patched.values()) { mesh.geometry.dispose(); mesh.removeFromParent() }
    this.intact.length = 0
    this.sections.clear()
    this.bounds.makeEmpty()
    this.draws.dispose()
    this.patched.clear()
    this.probes.clear()
    this.patchCells.clear();this.occupied.clear();this.samples.clear();this.grids=new WeakMap()
    this.particles?.dispose()
    this.particles = undefined
  }
  dispose() {
    this.clear()
    this.group.removeFromParent()
    if(this.stock&&this.stock===stock&&--this.stock.users===0){
      for(const maps of [this.stock.face,this.stock.body]){
        maps.colour.dispose()
        maps.normal.dispose()
      }
      stock=undefined
    }
    this.stock=undefined
    this.materials.forEach(m => m.dispose())
  }
}
