import * as T from 'three'
import type {Aim,Wall} from './world'

// Old shifts saved only the location and the colour of each dab.
export type Stroke={id:number,x:number,y:number,z:number,r:number,color:number,run?:number,back?:boolean,gang?:1|2}
type Dab=Stroke & {run:number,back:boolean}
export const sprayCapacity=2048
const lift=.003

// The spray tool and the clipboard project the same case stencil. Staging
// the dabs first lets a complete drawing be checked before live paint moves.
export function boxStencil(wall:Wall,back:boolean,x:number,y:number,gang:1|2,color:number,run:number){
  const half=gang===1?.037:.072,dabs:Dab[]=[]
  const ink=color===0xf75722?0xffbe15:color===0x008cd7?0x00c5ff:color
  const dot=(u:number,v:number,center=false)=>{
    const d=wall.body.contactDepth(u,v,back)
    const plaster=back?0:wall.frontAt?.(u,v)??0
    const z=plaster>0?plaster:back?d-wall.spec.depth:-d
    if(!Number.isFinite(z))return
    dabs.push({id:wall.spec.id,x:u,y:v,z:z+(back?-lift:lift),r:center?.008:.006,color:ink,run,back,...(center?{gang}:{})})
  }
  dot(x,y,true)
  if(!dabs.length)return dabs
  const nx=Math.ceil(half*2/.0045),ny=17
  for(const side of [-1,1]){
    for(let i=0;i<=nx;i++)dot(x+(2*i/nx-1)*half,y+side*.037)
    for(let j=1;j<ny;j++)dot(x+side*half,y+(2*j/ny-1)*.037)
  }
  return dabs
}

// Keep the chronological array for shift saves and route selection. One GPU
// instance per dab shares its geometry and material across wall rotations.
export class SprayPaint {
  readonly root=new T.Group()
  paint:Dab[]=[]
  revision=0
  private next=1
  private last?:Dab
  private mesh?:T.InstancedMesh
  private matrix=new T.Matrix4()
  private color=new T.Color()

  // Make both linear reflection and screen programs available to the
  // loading pass. No instances are submitted before the first dab.
  constructor(private readonly preview=false){
    this.mesh=this.batch()
    this.mesh.visible=false
  }

  private released:number[]=[]
  allocateRun(){return this.next++}
  commitRun(run:number){this.end();this.reserve(run);this.released.push(run)}
  takeReleased(){
    if(!this.released.length)return
    return this.released.splice(0)
  }
  end(){
    if(this.last)this.released.push(this.last.run)
    this.last=undefined
  }
  stamp(hit:Aim,gang:1|2,color:number){
    const {wall,back,local:{x,y}}=hit,half=gang===1?.037:.072
    const {width,height}=wall.spec
    if(Math.abs(x)+half+.004>width/2||y<.042||y>height-.042)return false
    this.end()
    const run=this.next++
    this.reserve(run)
    const marks=boxStencil(wall,back,x,y,gang,color,run)
    if(!marks.length||this.preview&&this.paint.length+marks.length>sprayCapacity)return false
    for(const dab of marks)this.append(dab,wall)
    this.released.push(run)
    return true
  }
  reserve(run:number){
    if(Number.isSafeInteger(run)&&run>=this.next)this.next=run+1
    if(this.last?.run===run)this.end()
  }
  restore(strokes:Stroke[],walls:Wall[]){
    this.end()
    this.released=[]
    if(this.paint.length)this.revision++
    this.paint=[]
    if(this.mesh){this.mesh.count=0;this.mesh.visible=false}
    const byId=new Map(walls.map(w=>[w.spec.id,w]))
    // Import explicit run IDs first so a legacy stroke cannot take one.
    for(const s of strokes)if(s.run!==undefined)this.reserve(s.run)
    for(const s of strokes.slice(-sprayCapacity)){
      const wall=byId.get(s.id)
      if(wall)this.add(s,wall)
    }
  }
  add(stroke:Stroke,wall:Wall){
    const {id,x,y,z,r,color}=stroke
    if(![x,y,z,r,color].every(Number.isFinite)||r<=0)return
    const back=stroke.back??(z< -wall.spec.depth*.5)
    let run=stroke.run
    if(run===undefined||!Number.isSafeInteger(run)||run<1){
      const prev=this.paint.at(-1)
      run=prev&&prev.id===id&&prev.color===color&&prev.back===back&&Math.hypot(x-prev.x,y-prev.y)<.025?prev.run:this.next
    }
    this.reserve(run)
    this.append({id,x,y,z,r,color,run,back,...(stroke.gang?{gang:stroke.gang}:{})},wall)
  }
  mark(hit:Aim,color:number){
    const {wall,local:p,back}=hit,id=wall.spec.id,prev=this.last
    const gap=prev&&prev.id===id&&prev.back===back&&prev.color===color?Math.hypot(p.x-prev.x,p.y-prev.y):Infinity
    if(gap<.007)return
    // A fast horizontal sweep may cover more than 32 cm between frames.
    // Preserve the single trigger stroke until release, lost contact or
    // a change of wall face. Intermediate dabs are projected below.
    const start=Number.isFinite(gap)?prev:undefined
    const n=start?Math.ceil(gap/.011):1
    if(!start)this.end()
    for(let i=1;i<=n;i++){
      // A pending order must never silently evict an earlier order's paint.
      if(this.preview&&this.paint.length===sprayCapacity)return
      const x=start?start.x+(p.x-start.x)*i/n:p.x
      const y=start?start.y+(p.y-start.y)*i/n:p.y
      let z=p.z
      if(i<n){
        // A fast drag can cross a joint, a raised coat or an empty hole.
        // Project intermediate dabs onto the actual visible side.
        const depth=wall.body.contactDepth(x,y,back)
        const coat=back?0:wall.frontAt?.(x,y)??0
        z=back?depth-wall.spec.depth:coat>0?Math.max(coat,-depth):-depth
        if(!Number.isFinite(z)){this.end();continue}
      }
      const run=this.last?.run??this.next++
      const dab={id,x,y,z:z+(back?-lift:lift),r:.016+Math.random()*.003,color,run,back}
      this.append(dab,wall)
      this.last=dab
    }
  }
  private batch(){
    const m=new T.InstancedMesh(new T.CircleGeometry(1,14),new T.MeshStandardMaterial({
      roughness:.9,transparent:true,opacity:.83,polygonOffset:true,polygonOffsetFactor:-2
    }),sprayCapacity)
    m.name='Spray · wall markings'
    m.count=0
    m.raycast=()=>{}
    // Submit edits from dirty() only, including across reflection passes.
    m.instanceMatrix.setUsage(T.StreamDrawUsage)
    m.setColorAt(0,this.color)
    m.instanceColor!.setUsage(T.StreamDrawUsage)
    // Dabs span different walls, so the first dab's bounds cannot be reused.
    m.frustumCulled=false
    m.boundingSphere=new T.Sphere(new T.Vector3(),Infinity)
    this.root.add(m)
    return m
  }
  private append(dab:Dab,wall:Wall){
    const m=this.mesh??=this.batch()
    if(this.paint.length===sprayCapacity){
      this.paint.shift()
      m.instanceMatrix.array.copyWithin(0,16)
      m.instanceColor!.array.copyWithin(0,3)
      m.count--
      this.dirty(0)
    }
    const {x,y,z,r,back,color}=dab
    this.matrix.makeScale(back?-r:r,r,back?-1:1).setPosition(x,y,z).premultiply(wall.root.matrixWorld)
    m.setMatrixAt(m.count,this.matrix)
    m.setColorAt(m.count,this.color.setHex(color))
    m.count=this.paint.push(dab)
    m.visible=true
    this.dirty(m.count-1)
    this.revision++
  }
  private dirty(start:number){
    const m=this.mesh!
    for(const a of [m.instanceMatrix,m.instanceColor!]){
      // Merge edits before the next render, including multiple crew impacts.
      const first=Math.min(start*a.itemSize,a.updateRanges[0]?.start??Infinity)
      a.clearUpdateRanges()
      if(m.count*a.itemSize>first)a.addUpdateRange(first,m.count*a.itemSize-first)
      a.needsUpdate=true
    }
  }
  clearRun(run:number){
    if(this.last?.run===run)this.end()
    this.erase(dab=>dab.run===run)
  }
  cut(hit:Aim,r:number){
    const {wall,local,back}=hit,r2=(r+.009)**2
    // A simultaneous strike must not remove a corner from a stroke before
    // its ordered trace can be captured on release.
    const drawing=this.last?.run
    this.erase(dab=>dab.run!==drawing&&dab.id===wall.spec.id&&dab.back===back&&(dab.x-local.x)**2+(dab.y-local.y)**2<r2)
  }
  private erase(remove:(dab:Dab)=>boolean){
    const m=this.mesh
    if(!m||!m.count)return
    const first=this.paint.findIndex(remove)
    if(first<0)return
    // A cut usually erases adjacent dabs. Slide each surviving span once.
    let write=first,span=first+1
    for(let i=span;i<=m.count;i++){
      if(i<m.count&&!remove(this.paint[i]))continue
      if(i>span){
        this.paint.copyWithin(write,span,i)
        m.instanceMatrix.array.copyWithin(write*16,span*16,i*16)
        m.instanceColor!.array.copyWithin(write*3,span*3,i*3)
        write+=i-span
      }
      span=i+1
    }
    this.paint.length=m.count=write
    m.visible=write>0
    if(write>first)this.dirty(first)
    this.revision++
  }
}
