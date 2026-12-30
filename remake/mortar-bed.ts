import * as T from 'three'
import {toLocal} from './plan'
import type {World,Wall} from './world'

// Mass lives in 32 mm columns. A continuous skin is sampled from their
// depths. The same columns support shovel cuts, old spills and fresh pours.
const dx=.032, stride=4096, kgPerMetre=1900*dx*dx
const {round,abs,min,max,hypot,sin,cos,sqrt}=Math
const key=(x:number,z:number)=>x+z*stride
const dirs=[1,-1,stride,-stride,stride+1,stride-1,1-stride,-1-stride]
type Column={x:number,z:number,floor:number,kg:number,delta:number}
export class MortarBed {
  private cells=new Map<number,Column>()
  private mesh:T.Mesh
  private dirty=false
  private time=0
  private remaining=0
  private point=new T.Vector3()
  private vertices=new Map<number,number>()
  private heights=new Float32Array()
  private faces=new Set<number>()
  private capacity=0
  private revision=-1
  constructor(private world:World,paste:T.MeshStandardMaterial,readonly face?:{wall:Wall,back:boolean,edge?:number}){
    this.mesh=new T.Mesh(new T.BufferGeometry(),paste)
    this.mesh.name='Spilled mortar · settled bed'
    this.mesh.castShadow=this.mesh.receiveShadow=true
    this.mesh.visible=false
    if(face){
      // The grid's local up points out of the selected face. Keep the
      // coating out of the wall raycaster and the wall material disposer.
      this.mesh.name='Trowelled mortar'
      this.mesh.rotation.set(Math.PI/2,face.edge?face.edge*Math.PI/2:face.back?Math.PI:0,0,'YXZ')
      this.mesh.position.set((face.edge??0)*face.wall.spec.width/2,0,face.edge?-face.wall.spec.depth/2:face.back?-face.wall.spec.depth:0)
      this.mesh.updateMatrix()
      this.mesh.applyMatrix4(face.wall.root.matrixWorld)
    }
    world.scene.add(this.mesh)
  }
  dispose(){this.mesh.removeFromParent();this.mesh.geometry.dispose()}
  private base(x:number,z:number){
    if(!this.face)return this.world.site.ground(x,z)
    const {wall,back,edge}=this.face,u=back?-x:x,v=-z
    if(edge){
      if(abs(x)>wall.spec.depth/2||v<0||v>wall.spec.height)return -Infinity
      const end=edge*(wall.spec.width/2-.008)
      return Number.isFinite(wall.body.contactDepth(end,v,back))?0:-Infinity
    }
    if(abs(u)>wall.spec.width*.5||v<0||v>wall.spec.height)return -Infinity
    const cover=back?0:wall.frontAt?.(u,v)??0
    return cover>0?cover:-wall.body.contactDepth(u,v,back)
  }
  refreshWall(){
    if(!this.face||this.revision===this.face.wall.body.surfaceRevision)return
    this.revision=this.face.wall.body.surfaceRevision
    for(const [id,c] of this.cells){
      const base=this.base(c.x*dx,c.z*dx)
      if(!Number.isFinite(base)||base<c.floor-.018)this.cells.delete(id)
      else c.floor=base
    }
    this.dirty=true;this.draw()
  }
  get active(){return this.remaining>0}
  get occupied(){return !!this.cells.size}
  get kilograms(){
    let kg=0
    for(const c of this.cells.values())kg+=c.kg
    return kg
  }
  save(){
    const a:number[][]=[]
    for(const c of this.cells.values())if(c.kg>0)a.push([c.x,c.z,c.kg])
    return a
  }
  clear(){
    this.cells.clear();this.mesh.visible=false
    this.remaining=this.time=0;this.dirty=false
  }
  private wake(){
    this.dirty=true;this.remaining=this.face?0:.85
  }
  private column(x:number,z:number){
    const id=key(x,z),present=this.cells.get(id)
    if(present)return present
    const floor=this.base(x*dx,z*dx)
    const c={x,z,floor,kg:0,delta:0}
    this.cells.set(id,c)
    return c
  }
  restore(x:number,z:number,kg:number){
    if(!Number.isInteger(x)||!Number.isInteger(z)||abs(x)>800||abs(z)>800||kg<=0)return
    if(!Number.isFinite(kg)||!Number.isFinite(this.base(x*dx,z*dx)))return
    this.column(x,z).kg+=kg
    this.wake()
  }
  terrain(){
    for(const c of this.cells.values())c.floor=this.world.site.ground(c.x*dx,c.z*dx)
    if(this.cells.size)this.wake()
  }
  blocked(x:number,y:number,z:number){
    for(const w of this.world.plan.walls){
      if(y>w.height)continue
      const p=toLocal(w,x,z)
      if(abs(p.x)<w.width*.5&&p.z>=-w.depth&&p.z<=0)return true
    }
    return false
  }
  impact(p:T.Vector3,v:T.Vector3,kg:number){
    const speed=hypot(v.x,v.z),a=Math.atan2(v.z,v.x),ca=cos(a),sa=sin(a)
    const radius=.066+Math.cbrt(kg/1900)*(.74+min(5,abs(v.y))*.18)
    const length=radius*(1+min(.62,speed*.3))
    const x0=p.x+v.x*.031,z0=p.z+v.z*.031
    const n=Math.ceil(length/dx)+1,ix=round(x0/dx),iz=round(z0/dx)
    let sum=0
    const wet:Column[]=[]
    for(let i=ix-n;i<=ix+n;i++)for(let j=iz-n;j<=iz+n;j++){
      const x=i*dx-x0,z=j*dx-z0
      const r=((x*ca+z*sa)/length)**2+((z*ca-x*sa)/radius)**2
      const w=1-r+.095*sin(i*.88+j*.37)+.067*cos(j*1.41-i*.23)
      if(w<=0||this.blocked(i*dx,p.y,j*dx)||this.blocked((i*dx+p.x)*.5,p.y,(j*dx+p.z)*.5))continue
      const c=this.column(i,j)
      if(c.floor>p.y+.06)continue
      c.delta=w*w;sum+=c.delta;wet.push(c)
    }
    if(!sum)this.column(round(p.x/dx),round(p.z/dx)).kg+=kg
    for(const c of wet){c.kg+=kg*c.delta/sum;c.delta=0}
    this.wake()
  }
  step(dt:number){
    if(!this.remaining)return
    this.remaining=max(0,this.remaining-dt)
    this.time+=dt
    if(this.time<1/30&&this.remaining)return
    this.time=0
    // Exchange only the excess over the paste's yield slope. The flux
    // leaves one cell and enters its neighbour in the same substep.
    for(let pass=0;pass<2;pass++){
      for(const [id,c] of this.cells){
        if(c.kg<.009)continue
        const yieldHeight=.34+.067*sin(c.x*.58+c.z*1.4)+.043*cos(c.x*.82-c.z*.34)
        for(let i=0;i<8;i++){
          const off=dirs[i],di=round(off/stride),x=c.x+off-di*stride,z=c.z+di
          let b=this.cells.get(id+off)
          if(!b){
            if(this.blocked(x*dx,c.floor+.012,z*dx))continue
            b=this.column(x,z)
          }
          const excess=c.kg-b.kg+kgPerMetre*(c.floor-b.floor-dx*yieldHeight*(i<4?1:Math.SQRT2))
          if(excess<.0002)continue
          const amount=min(c.kg*.12,excess*(i<4?.095:.055))
          c.delta-=amount;b.delta+=amount
        }
      }
      for(const c of this.cells.values()){c.kg+=c.delta;c.delta=0}
    }
    this.dirty=true
  }
  contact(ray:T.Ray){
    for(let d=.05;d<=2.75;d+=.018){
      const p=ray.at(d,this.point),c=this.cells.get(key(round(p.x/dx),round(p.z/dx)))
      if(c&&c.kg>0&&p.y<=c.floor+c.kg/kgPerMetre+.03&&p.y>=c.floor-.012)return p
    }
  }
  // A pass lays a rounded ribbon. Renormalise along edges so only the
  // paste that actually sticks to the surface is debited from the blade.
  spread(x:number,z:number,kg:number){
    const wet:Column[]=[],i=round(x/dx),j=round(z/dx),base=this.base(x,z)
    let sum=0
    if(!Number.isFinite(base))return 0
    for(let u=i-2;u<=i+2;u++)for(let v=j-2;v<=j+2;v++){
      const weight=1-((u*dx-x)**2+(v*dx-z)**2)/.069**2
      if(weight<=0||abs(this.base(u*dx,v*dx)-base)>.025)continue
      if(!this.face&&this.blocked(u*dx,base+.008,v*dx))continue
      const c=this.column(u,v)
      if(this.face&&c.kg>kgPerMetre*.021)continue
      c.delta=weight;sum+=weight;wet.push(c)
    }
    if(!sum)return 0
    let used=0
    for(const c of wet){
      const amount=min(kg*c.delta/sum,this.face?kgPerMetre*.025-c.kg:kg)
      c.kg+=amount;used+=amount;c.delta=0
    }
    this.wake()
    return used
  }
  collect(p:T.Vector3,capacity=3.5,radius=.225){
    const around=[...this.cells.values()].filter(c=>c.kg>0&&hypot(c.x*dx-p.x,c.z*dx-p.z)<radius)
    const dist=(c:Column)=>(c.x*dx-p.x)**2+(c.z*dx-p.z)**2
    around.sort((a,b)=>dist(a)-dist(b))
    let kg=0
    for(const c of around){
      const take=min(c.kg,capacity-kg)
      kg+=take;c.kg-=take
      if(!c.kg)this.cells.delete(key(c.x,c.z))
      if(kg>=capacity)break
    }
    this.wake()
    return kg
  }
  private allocate(size:number){
    if(size<=this.capacity)return
    this.capacity=2**Math.ceil(Math.log2(max(1024,size)))
    this.heights=new Float32Array(this.capacity)
    const g=new T.BufferGeometry()
    for(const name of ['position','normal','color','uv']){
      const n=name==='uv'?2:3
      g.setAttribute(name,new T.BufferAttribute(new Float32Array(this.capacity*n),n).setUsage(T.DynamicDrawUsage))
    }
    g.setIndex(new T.BufferAttribute(new Uint32Array(this.capacity*6),1).setUsage(T.DynamicDrawUsage))
    this.mesh.geometry.dispose();this.mesh.geometry=g
  }
  draw(){
    if(!this.dirty)return
    this.dirty=false
    const faces=this.faces,vertices=this.vertices
    faces.clear();vertices.clear()
    for(const [id,c] of this.cells){
      if(!c.kg){if(!this.active)this.cells.delete(id);continue}
      faces.add(id);faces.add(id-1);faces.add(id-stride);faces.add(id-stride-1)
      // Extend the skirt past the last wet column. Its intersection
      // with the floor defines the outline between grid samples.
      if(!this.cells.get(id-1)?.kg){faces.add(id-2);faces.add(id-stride-2)}
      if(!this.cells.get(id+1)?.kg){faces.add(id+1);faces.add(id-stride+1)}
      if(!this.cells.get(id-stride)?.kg){faces.add(id-2*stride);faces.add(id-2*stride-1)}
      if(!this.cells.get(id+stride)?.kg){faces.add(id+stride);faces.add(id+stride-1)}
    }
    this.mesh.visible=faces.size>0
    if(!faces.size)return
    for(const id of faces){
      for(const k of [id,id+1,id+stride,id+stride+1])if(!vertices.has(k))vertices.set(k,vertices.size)
    }
    this.allocate(vertices.size)
    const g=this.mesh.geometry,{position,color,uv,normal}=g.attributes,indices=g.index!
    const h=(id:number)=>(this.cells.get(id)?.kg??0)/kgPerMetre
    // A compact smoothing kernel rounds the shoulders and lips without
    // changing the stored mass or the location of shovel cuts.
    const depth=(id:number)=>this.heights[vertices.get(id)??-1]??0
    for(const [id,i] of vertices){
      const axis=h(id+1)+h(id-1)+h(id+stride)+h(id-stride)
      const corners=h(id+stride+1)+h(id-stride+1)+h(id+stride-1)+h(id-stride-1)
      this.heights[i]=(h(id)*4+axis*2+corners)/16
    }
    for(const [id,i] of vertices){
      const j=round(id/stride),k=id-stride*j
      const x=dx*(k+.14*sin(j*13+k*7)),z=dx*(j+.14*cos(k*17-j*3))
      const base=this.face?this.base(x,z):this.cells.get(id)?.floor??this.base(x,z)
      const level=depth(id)
      const grain=sin(x*60+z*32)*cos(z*71-x*19)
      const edge=min(1,level/.012)
      const rough=.003*grain+.004*sin(x*31+z*19)+.003*cos(x*14-z*40)
      // Recess the dry fringe below the clay ribs. A flat skirt otherwise
      // shows through the grooves as disconnected rectangular stripes.
      const skirt=this.face?.014*max(0,1-level/.0015):0
      const y=level*1.04-.0006+edge*edge*rough-skirt
      position.setXYZ(i,x,Number.isFinite(base)?base+y:-1,z)
      uv.setXY(i,x*1.36,z*1.36)
      const tint=.72+.23*edge+.065*grain
      color.setXYZ(i,tint*1.04,tint,tint*.95)
      const nx=depth(id-1)-depth(id+1)+.004*grain,nz=depth(id-stride)-depth(id+stride)+.004*sin(z*56+x*45)
      const l=1/sqrt(nx*nx+nz*nz+4*dx*dx)
      normal.setXYZ(i,nx*l,2*dx*l,nz*l)
    }
    let count=0
    for(const k of faces){
      const a=vertices.get(k)!,b=vertices.get(k+stride)!,c=vertices.get(k+1)!,d=vertices.get(k+stride+1)!
      if(this.face){
        if(max(this.heights[a],this.heights[b],this.heights[c],this.heights[d])<.0004)continue
        const heights=[position.getY(a),position.getY(b),position.getY(c),position.getY(d)]
        if(min(...heights)<-.45||max(...heights)-min(...heights)>.045)continue
      }
      indices.setXYZ(count,a,b,c);indices.setXYZ(count+3,b,d,c);count+=6
    }
    indices.needsUpdate=position.needsUpdate=uv.needsUpdate=color.needsUpdate=normal.needsUpdate=true
    g.setDrawRange(0,count);g.computeBoundingSphere()
  }
}
