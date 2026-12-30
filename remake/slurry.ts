import {gravity,substeps,type ContactFrame} from './physics'
import * as T from 'three'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {clamp} from './plan'
import {sandFinish, type DepthReader} from './mortar'
import {wetPaste,servingSpan} from './wet-paste'

type Skin=T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
const {min,max,round,exp,abs,hypot}=Math
const pitch=.0029, step=1/120
const key=(x:number,y:number)=>round(x/pitch)+round(y/pitch)*1024

// Finite-volume wall film. Each cell stores the amount in a column of
// the actual cut. Off-mask neighbours are impermeable (casing / PVC).
// Volumes are divided by a common cell area. Lengths are in metres.
export class Film {
  private nodes:Int32Array
  private original:Float32Array
  private faces:Uint32Array
  private edges:number[]=[]
  private grid=new Map<number,number>()
  private x:number[]=[]
  private y:number[]=[]
  private depth:number[]=[]
  private fill:Float64Array
  private feed:Float64Array
  private offset:Float32Array
  private blur:Float32Array
  private samples:Int32Array
  private weights:Float32Array
  private clock=0
  private rest=0
  private pending=0
  private speed=0
  private strength=0
  private total=0
  private capacity=0
  private wash=0
  private washX=0
  private washY=0
  private water=0
  private base:T.Color
  private tint=0
  private dirty=false
  constructor(public mesh:Skin,depth:DepthReader,initial=0,record?:number[]){
    const g=mesh.geometry,p=g.getAttribute('position')
    this.original=new Float32Array(p.array)
    this.nodes=new Int32Array(p.count)
    const backing:number[]=[]
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),id=key(x,y)
      let k=this.grid.get(id)
      if(k===undefined){
        k=this.grid.size
        this.grid.set(id,k)
        this.x.push(x);this.y.push(y)
        backing.push(depth(x,y))
        this.depth.push(.004)
      }
      // A closed surface can visit the underside of a cell first.
      this.depth[k]=max(this.depth[k],min(.036,backing[k]+p.getZ(i)))
      this.nodes[i]=k
    }
    const n=this.grid.size
    this.capacity=this.depth.reduce((a,b)=>a+b,0)
    this.fill=new Float64Array(n)
    this.feed=new Float64Array(n)
    this.offset=new Float32Array(n)
    this.blur=new Float32Array(n)
    this.samples=new Int32Array(p.count*4)
    this.weights=new Float32Array(p.count*4)
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)/pitch,v=p.getY(i)/pitch,x=Math.floor(u),y=Math.floor(v)
      for(let k=0;k<4;k++){
        const a=k&1,b=k>>1
        this.samples[i*4+k]=this.grid.get(x+a+1024*(y+b))??this.nodes[i]
        this.weights[i*4+k]=(a?u-x:1-u+x)*(b?v-y:1-v+y)
      }
    }
    for(const [id,i] of this.grid){
      for(const delta of [1,1024]){
        const j=this.grid.get(id+delta)
        if(j!==undefined)this.edges.push(i,j,delta===1?0:1)
      }
      this.fill[i]=this.depth[i]*(record?.length===n?clamp(record[i]/10000,0,1):initial)
      this.total+=this.fill[i]
    }
    // A snapshot stores rounded ratios. Use the exact gameplay volume for
    // accounting so quantisation never creates a nearly-full dead end.
    if(abs(this.total/this.capacity-initial)>.001)this.fill.forEach((_,i)=>this.fill[i]=this.depth[i]*initial)
    this.total=this.fill.reduce((a,b)=>a+b,0)
    this.faces=g.index?Uint32Array.from(g.index.array):Uint32Array.from({length:p.count},(_,i)=>i)
    g.setIndex(new T.BufferAttribute(new Uint32Array(this.faces.length),1).setUsage(T.DynamicDrawUsage))
    ;(p as T.BufferAttribute).setUsage(T.DynamicDrawUsage)
    this.base=mesh.material.color.clone()
    this.mesh.frustumCulled=false
    this.mesh.raycast=()=>{}
    this.sync()
  }
  get fraction(){return this.capacity-this.total<.00005*this.capacity?1:this.total/this.capacity}
  get applying(){return this.pending>0||this.rest>1.0}
  get moving(){return this.pending>0||this.rest>0||this.wash>0}
  get litres(){return this.total*pitch*pitch*1000}
  save(){return Array.from(this.fill,(m,k)=>round(10000*m/this.depth[k]))}
  // Aim at the nearest part of the unfilled perimeter when the ray goes
  // through the hollow box. A second load preferentially finds a dry gap.
  aim(x:number,y:number){
    let best=Infinity,at=0
    for(let i=0;i<this.fill.length;i++){
      const d=hypot(this.x[i]-x,this.y[i]-y)+.09*(this.fill[i]/this.depth[i])**2
      if(d<best){best=d;at=i}
    }
    return new T.Vector3(this.x[at],this.y[at],.002)
  }
  deposit(x:number,y:number,dose:number,power:number,wet:number){
    this.water=wet
    this.tint=1
    this.strength=power
    this.pending=min(this.capacity-this.total,this.pending+this.capacity*dose)
    this.speed=this.pending/(.32+.18*(1-power))
    // Impact distributes momentum across a finite patch. Its fringe reaches
    // the remaining void as the underlying columns become pressurised.
    // Trace an advancing front along the chipped rim. A Euclidean radius
    // would send the paste straight through the box and across the pipe.
    const target=this.grid.has(key(x,y))?{x,y}:this.aim(x,y)
    const queue=[key(target.x,target.y)],wave=new Int16Array(this.fill.length).fill(-1)
    wave[this.grid.get(queue[0])!]=0
    for(let i=0;i<queue.length;i++){
      const id=queue[i],dist=wave[this.grid.get(id)!]+1
      for(const delta of [1,-1,1024,-1024,1025,1023,-1023,-1025]){
        const j=this.grid.get(id+delta)
        if(j===undefined||wave[j]>=0)continue
        wave[j]=dist;queue.push(id+delta)
      }
    }
    for(let i=0;i<this.fill.length;i++){
      const dy=this.y[i]-y
      const distance=wave[i]>=0?wave[i]*pitch:hypot(this.x[i]-x,dy)+.032
      this.feed[i]=exp(-min(29,(distance+.105*dy)/(.0052+power*.0032)))*(.90+.1*Math.sin(i*12.934))
    }
    this.rest=1.42
  }
  rinse(x:number,y:number,dt:number){
    this.wash+=dt;this.washX=x;this.washY=y
    this.water=this.tint=1;this.rest=1.5
  }
  private solve(){
    const m=this.fill,d=this.depth
    this.rest=max(0,this.rest-step)
    if(this.pending>0){
      let left=min(this.pending,this.speed*step)
      // Partition the incoming volume by kernel weight. Redistribute only
      // what hit saturated columns, never discard or clone a remainder.
      for(let pass=0;left>1e-10&&pass<14;pass++){
        let weight=0
        for(let i=0;i<m.length;i++)weight+=(d[i]-m[i])*(pass===13?1:this.feed[i])
        if(weight<=0)break
        const share=left/weight
        for(let i=0;i<m.length;i++){
          const dm=(d[i]-m[i])*min(1,share*(pass===13?1:this.feed[i]))
          m[i]+=dm;this.total+=dm;left-=dm;this.pending-=dm
        }
      }
      if(this.pending<1e-9||this.capacity-this.total<1e-9)this.pending=0
    }
    const washing=this.wash>0
    if(washing){
      const time=min(this.wash,step);this.wash-=time
      for(let i=0;i<m.length;i++){
        const dx=this.x[i]-this.washX,dy=this.y[i]-this.washY
        const jet=exp(-(dx*dx+dy*dy)/.004)
        const out=min(m[i],time*d[i]*(.23+jet*2.7))
        m[i]-=out;this.total-=out
      }
      this.total=max(0,this.total)
    }
    const fresh=min(1,this.rest/.96)
    const gravity=(.054+.042*this.water)*(washing?2.8:1)
    const yieldStress=(.024+.20*(1-fresh))*(1-.46*this.water)
    const mobility=fresh*(.142+.049*this.water+.032*this.strength)
    // Each face transfers the same amount out of one column and into
    // its neighbour. Gravity acts along -Y. Small gradients stop flowing.
    const e=this.edges
    for(let j=0;j<e.length;j+=3){
      const a=e[j],b=e[j+1]
      const delta=m[a]/d[a]-m[b]/d[b]-e[j+2]*gravity
      if(abs(delta)<=yieldStress)continue
      const src=delta>0?a:b,dst=delta>0?b:a
      const q=min(m[src],d[dst]-m[dst],min(d[src],d[dst])*mobility*(abs(delta)-yieldStress))
      m[src]-=q;m[dst]+=q
    }
    this.dirty=true
  }
  tick(dt:number){
    this.clock+=dt
    while(this.clock>=step){
      this.clock-=step
      if(this.moving)this.solve()
    }
    if(this.dirty)this.sync()
    if(this.tint>0){
      this.tint=max(0,this.tint-dt*.075)
      const mat=this.mesh.material
      mat.color.copy(this.base).multiplyScalar(1-.42*this.tint)
      mat.roughness=.91-.54*this.tint
    }
  }
  private sync(){
    this.dirty=false
    const g=this.mesh.geometry,p=g.getAttribute('position'),index=g.index!
    this.mesh.visible=this.total>1e-7
    if(!this.mesh.visible){g.setDrawRange(0,0);return}
    const a=this.original
    for(let k=0;k<this.fill.length;k++){
      const f=this.fill[k]/this.depth[k]
      // The meniscus stands proud while pressure dissipates. The underside
      // stays inside the wall. Fine trowel marks return as the mix rests.
      const crest=min(1,this.rest)*(.004+.003*this.strength)*f*(1-.6*f)
      this.offset[k]=crest-(1-f)*this.depth[k]
    }
    const e=this.edges
    // Smooth only the displacement used for display. Mass remains in its
    // original cells. A hard step in column height would produce stripes.
    for(let pass=0;pass<6;pass++){
      this.blur.set(this.offset)
      for(let i=0;i<e.length;i+=3){
        const l=e[i],r=e[i+1],f=.21*(this.offset[r]-this.offset[l])
        this.blur[l]+=f;this.blur[r]-=f
      }
      this.offset.set(this.blur)
    }
    for(let i=0;i<this.nodes.length;i++){
      let offset=0
      for(let t=4*i;t<4*i+4;t++)offset+=this.offset[this.samples[t]]*this.weights[t]
      p.setZ(i,a[3*i+2]+offset)
    }
    let count=0
    const face=this.faces,idx=index.array
    for(let j=0;j<face.length;j+=3){
      const a=face[j],b=face[j+1],c=face[j+2]
      if(this.fill[this.nodes[a]]+this.fill[this.nodes[b]]+this.fill[this.nodes[c]]<.0011)continue
      idx[count++]=a;idx[count++]=b;idx[count++]=c
    }
    // computeVertexNormals visits even unused indices in a BufferGeometry.
    idx.fill(0,count)
    g.setDrawRange(0,count)
    p.needsUpdate=index.needsUpdate=true
    g.computeVertexNormals()
  }
}

// Airborne paste and small splashes share a light mesh. Weld the polyhedron
// before shaping so adjacent faces share their normals across the UV seam.
export function clod(){
  const shell=new T.IcosahedronGeometry(1,4)
  shell.deleteAttribute('normal');shell.deleteAttribute('uv')
  const g=mergeVertices(shell),p=g.getAttribute('position')
  shell.dispose()
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const r=1+.088*Math.sin(5*x+3*y)*Math.cos(7*z-y)+.048*Math.sin(12*y+5*z+2*x)
    p.setXYZ(i,r*x,r*y,r*z)
  }
  g.scale(.024,.017,.032)
  g.computeVertexNormals()
  const uv=new T.BufferAttribute(new Float32Array(p.count*2),2)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    uv.setXY(i,.5+(x+.41*y)/servingSpan,.5+(z-.23*y)/servingSpan)
  }
  g.setAttribute('uv',uv)
  const mat=wetPaste(true)
  mat.vertexColors=false
  sandFinish(mat)
  const glob=new T.Mesh(g,mat)
  glob.raycast=()=>{}
  glob.castShadow=glob.receiveShadow=true
  return glob
}

type Flight={from:T.Vector3,to:T.Vector3,time:number,duration:number,body:Skin,onHit:()=>void}
type Drop={p:T.Vector3,v:T.Vector3,age:number,scale:number,rest:boolean,revision:number}

export class Throws {
  contacts?:ContactFrame
  private casts:Flight[]=[]
  private drops:Drop[]=[]
  private spots:T.InstancedMesh
  root=new T.Group()
  constructor(){
    const template=clod()
    this.spots=new T.InstancedMesh(template.geometry,template.material,96)
    this.spots.count=0;this.spots.frustumCulled=false
    this.spots.raycast=()=>{};this.spots.castShadow=true
    this.root.add(this.spots)
  }
  clear(){
    for(const c of this.casts)this.root.remove(c.body)
    this.casts=[];this.drops=[];this.spots.count=0
  }
  get busy(){return this.casts.length>0}
  launch(from:T.Vector3,to:T.Vector3,power:number,delay:number,onHit:()=>void){
    const body=new T.Mesh(this.spots.geometry,this.spots.material as T.MeshStandardMaterial)
    body.castShadow=body.receiveShadow=true
    body.visible=false;body.raycast=()=>{}
    this.root.add(body)
    const duration=clamp(.057+from.distanceTo(to)/(1.5+power*2.7),.095,.41)
    this.casts.push({body,from,to,time:-delay,duration,onHit})
  }
  splash(p:T.Vector3,normal:T.Vector3,count:number,power:number){
    for(let i=0;i<count;i++){
      const v=new T.Vector3(Math.random()-.5,Math.random()-.34,Math.random()-.5)
      v.addScaledVector(normal,-v.dot(normal)).multiplyScalar(.38+power*.59)
      v.addScaledVector(normal,.025+Math.random()*.15)
      this.drops.push({p:p.clone(),v,age:0,rest:false,revision:0,scale:.06+Math.random()*.13})
    }
    if(this.drops.length>96)this.drops.splice(0,this.drops.length-96)
  }
  tick(dt:number){
    for(let i=this.casts.length-1;i>=0;i--){
      const c=this.casts[i],b=c.body
      c.time+=dt
      if(c.time<0)continue
      const t=min(1,c.time/c.duration)
      b.visible=true;b.position.lerpVectors(c.from,c.to,t)
      b.position.y+=gravity*.5*c.duration*c.duration*t*(1-t)
      b.rotation.set(t*2.9,t*1.3,t*.7)
      const s=1-max(0,t-.76)*3.25
      b.scale.set(1+.28*t,s,1.14*s)
      if(t>=1){
        this.root.remove(b);this.casts.splice(i,1)
        c.onHit()
      }
    }
    const m=new T.Object3D()
    for(let i=this.drops.length-1;i>=0;i--){
      const d=this.drops[i]
      d.age+=dt
      if(d.age>12){this.drops.splice(i,1);continue}
      const h=.0036*d.scale,revision=this.contacts?.revision??0
      if(d.revision!==revision){d.rest=false;d.revision=revision}
      if(!d.rest){
        const count=substeps(dt),step=dt/count
        for(let j=0;j<count&&!d.rest;j++){
          const previous=d.p.y-h
          d.v.y-=gravity*step
          d.p.addScaledVector(d.v,step)
          const floor=this.contacts?.hit(d.p,d.v,.012*d.scale,h,previous,0)??0
          if(d.p.y<=floor+h){d.p.y=floor+h;d.v.set(0,0,0);d.rest=true}
        }
      }
      const s=d.scale*min(1,12-d.age)
      m.position.copy(d.p)
      if(d.rest)m.scale.set(1.45*s,.21*s,1.25*s)
      else m.scale.set(.84*s,s*(1+abs(d.v.y)*.15),s)
      m.updateMatrix();this.spots.setMatrixAt(i,m.matrix)
    }
    this.spots.count=this.drops.length
    if(this.drops.length)this.spots.instanceMatrix.needsUpdate=true
  }
}
