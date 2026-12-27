import * as T from 'three'
import {wear} from './stock-wear'
import {SlabShade} from './slab-shade'
import {gravity,substeps,type ContactFrame} from './physics'
import type {Player} from './plan'

// Loose offcuts retain the tool's open bore and real dimensions. Only the
// short piece leaves the rig. The rest of the stock stays in the grip.
const limit=32
const up=new T.Vector3(0,1,0)
const axial=new T.Vector3(0,0,1)
type Body={
  mesh:T.Mesh,p:T.Vector3,q:T.Quaternion,v:T.Vector3,spin:T.Vector3,
  half:number,r:number,below:number,slope:number,rest:boolean,grounded:boolean
}
export class Offcuts {
  readonly root=new T.Group()
  private items:Body[]=[]
  private readonly shade=new SlabShade(limit)
  private direction=new T.Vector3()
  private normal=new T.Vector3()
  private pivot=new T.Vector3()
  private turn=new T.Quaternion()
  private revision=0
  private last=new T.Vector3(NaN,0,0)
  private looseMaterial=new T.MeshStandardMaterial({color:0xc2c0b7,vertexColors:true,roughness:.68})
  private scraps:T.BufferGeometry[]=[]

  constructor(scene:T.Scene,private frame:ContactFrame,stock:boolean){
    scene.add(this.root)
    this.root.add(this.shade)
    this.root.name='Loose PVC'
    if(stock){
      this.looseMaterial.map=this.looseMaterial.bumpMap=wear('polymer')
      this.looseMaterial.bumpScale=.00018
      for(const [x,z,length,yaw] of [[1.185,-1.16,.246,-.28],[1.077,-1.02,.211,-.42]]){
        const r=.0125,h=length/2
        const profile=[[-h,.0097],[-h,r],[h,r],[h,.0097],[h-.02,.0097],[0,.0097],[-h+.02,.0097],[-h,.0097]]
        const g=new T.LatheGeometry(profile.map(([z,r])=>new T.Vector2(r,z)),20).rotateX(Math.PI/2)
        const {position,uv}=g.attributes,shade=new T.BufferAttribute(new Float32Array(position.count*3),3)
        for(let i=0;i<position.count;i++){
          const n=i%profile.length,v=n===4||n===6?.19:n===5?.06:n===3||n===7?.65:.92
          shade.setXYZ(i,v,v,v)
          uv.setXY(i,position.getZ(i)/.27,uv.getX(i)*.29)
        }
        g.setAttribute('color',shade)
        this.scraps.push(g)
        const mesh=new T.Mesh(g,this.looseMaterial)
        mesh.position.set(x,r,z)
        mesh.rotation.y=yaw
        this.add(mesh,h,r,true)
      }
      this.contacts()
    }
  }
  private contacts(){
    this.shade.begin()
    for(const b of this.items){
      const {x,y,z}=b.p
      if(y-b.below>.065||y+b.below<0)continue
      const axis=this.direction.copy(axial).applyQuaternion(b.q)
      const span=Math.hypot(axis.x,axis.z)
      this.shade.pad(x,z,b.r*1.52,Math.max(b.r*2,b.half*2*span),Math.atan2(axis.x,axis.z),
        b.r*3.25,.84,y-b.r*span,0,axis.y/Math.max(.01,span))
    }
    this.shade.end()
  }
  private add(mesh:T.Mesh,half:number,r:number,rest:boolean){
    if(this.items.length===limit){
      const index=this.items.findIndex(b=>b.half<.03)
      this.items.splice(Math.max(0,index),1)[0].mesh.removeFromParent()
    }
    mesh.name='Loose PVC · offcut'
    mesh.castShadow=mesh.receiveShadow=true
    mesh.raycast=()=>{}
    this.root.add(mesh)
    const b={mesh,p:mesh.position,q:mesh.quaternion,v:new T.Vector3(),spin:new T.Vector3(),
      half,r,below:r,slope:0,rest,grounded:rest}
    this.items.push(b)
    return b
  }
  detach(tip:T.Mesh){
    // Share geometry/material with the cutter, never dispose its resources.
    const mesh=new T.Mesh(tip.geometry,tip.material)
    tip.getWorldQuaternion(mesh.quaternion)
    tip.localToWorld(mesh.position.set(0,0,.023))
    // Tip geometry extends along +Z from the blade. Keep the physics pivot
    // at its centre of mass while spinning.
    const b=this.add(mesh,.023,.010,false)
    b.p=mesh.position.clone()
    mesh.position.addScaledVector(this.direction.copy(axial).applyQuaternion(b.q),-b.half)
    b.spin.set(6,1.3,0).applyQuaternion(b.q)
    b.v.set(.16,.035,.13)
    b.below=this.extent(b)
  }
  private extent(b:Body){
    const y=this.direction.copy(axial).applyQuaternion(b.q).y
    return Math.abs(y)*b.half+b.r*Math.sqrt(Math.max(0,1-y*y))
  }
  private kick(b:Body,x:number,z:number,y:number,vx:number,vz:number){
    if(y>b.p.y+b.below+.04||b.p.y>y+.16)return
    const a=this.direction.copy(axial).applyQuaternion(b.q)
    const t=T.MathUtils.clamp((x-b.p.x)*a.x+(z-b.p.z)*a.z,-b.half,b.half)
    const dx=b.p.x+t*a.x-x,dz=b.p.z+t*a.z-z
    const distance=Math.hypot(dx,dz)
    if(distance>.135+b.r||distance<.00001)return
    const speed=((vx-b.v.x)*dx+(vz-b.v.z)*dz)/distance
    if(speed<=.08)return
    const impulse=Math.min(1.7,speed*.7)
    b.rest=false
    b.v.x+=dx*impulse/distance;b.v.z+=dz*impulse/distance
    // A boot may touch on several successive substeps. Limit the transfer
    // to the speed of a single kick rather than adding that speed each time.
    const scale=Math.min(1,1.7/Math.hypot(b.v.x,b.v.z))
    b.v.x*=scale;b.v.z*=scale
    b.spin.y=T.MathUtils.clamp(b.spin.y+2*t*(a.z*dx-a.x*dz)*impulse/(distance*b.half*b.half),-9,9)
  }
  private step(b:Body,dt:number){
    const {v,p,q,spin}=b
    const oldY=this.direction.copy(axial).applyQuaternion(q).y
    const base=p.y-b.r*Math.sqrt(Math.max(0,1-oldY*oldY))
    v.y-=gravity*dt
    p.addScaledVector(v,dt)
    const speed=spin.length()
    if(speed>1e-5)q.premultiply(this.turn.setFromAxisAngle(this.normal.copy(spin).divideScalar(speed),speed*dt)).normalize()
    if(b.grounded){
      const a=this.direction.copy(axial).applyQuaternion(q)
      const normal=this.normal.crossVectors(up,a)
      if(normal.lengthSq()<1e-9)normal.set(1,0,0)
      q.premultiply(this.turn.setFromAxisAngle(normal.normalize(),(Math.asin(T.MathUtils.clamp(a.y,-1,1))-Math.asin(b.slope))*(1-Math.exp(-22*dt))))
    }
    b.below=this.extent(b)
    const a=this.direction
    const radial=b.r*Math.sqrt(Math.max(0,1-a.y*a.y))
    let seat=-Infinity,left=0,right=0,centre=0
    // Probe both ends and centre, keeping a single rigid transform. A tip
    // cannot pass through a wall just because the centre is still clear.
    for(let i=-1;i<=1;i++){
      const point=this.pivot.copy(p).addScaledVector(a,i*b.half)
      const x=point.x,z=point.z
      const surface=this.frame.hit(point,v,b.r,radial,base+i*b.half*oldY,.32)
      p.x+=point.x-x;p.z+=point.z-z
      if(!i)centre=surface
      else if(i<0)left=surface
      else right=surface
      seat=Math.max(seat,surface+radial-i*b.half*a.y)
    }
    b.grounded=p.y<=seat
    if(!b.grounded)return
    p.y=seat
    // Match gentle grades. An overhanging end on a high ledge must
    // shed the piece toward its unsupported centre, not suspend it.
    const delta=right-left
    b.slope=centre>=(left+right)*.5+.001?0:T.MathUtils.clamp(delta/(2*b.half),-.85,.85)
    if(Math.abs(delta)>1.7*b.half&&centre<Math.max(left,right)-.001){
      v.addScaledVector(a,-Math.sign(delta)*gravity*dt*.5)
    }
    v.y=v.y<-.36?-v.y*.24:0
    const lateral=Math.hypot(v.x,v.z)
    const drag=Math.max(0,1-dt*1.35/Math.max(1e-8,lateral))
    v.x*=drag;v.z*=drag
    // Floor reaction damps the tumble independently of the rolling axis.
    const along=spin.dot(a),yaw=spin.y-a.y*along
    spin.copy(a).multiplyScalar(along)
    spin.y+=yaw*Math.exp(-dt*9)
    const roll=(a.x*v.z-a.z*v.x)/b.r
    spin.addScaledVector(a,(roll-spin.dot(a))*(1-Math.exp(-dt*35)))
    if(v.lengthSq()<.0001&&Math.abs(a.y-b.slope)<.0008&&spin.lengthSq()<.002){
      b.rest=true;v.set(0,0,0);spin.set(0,0,0)
    }
  }
  // Finite segments with rounded collision margins. Solve a pair only
  // once per substep, weighting the normal impulse by the tube lengths.
  private aAxis=new T.Vector3()
  private bAxis=new T.Vector3()
  private pair(a:Body,b:Body){
    const radii=a.r+b.r,reach=a.half+b.half+radii
    if(a.p.distanceToSquared(b.p)>reach*reach)return
    const u=this.aAxis.copy(axial).applyQuaternion(a.q)
    const w=this.bAxis.copy(axial).applyQuaternion(b.q)
    const n=this.normal.subVectors(a.p,b.p)
    const dot=u.dot(w),du=u.dot(n),dw=w.dot(n),denom=1-dot*dot
    let s=denom>1e-8?T.MathUtils.clamp((dot*dw-du)/denom,-a.half,a.half):0
    const t=T.MathUtils.clamp(dw+s*dot,-b.half,b.half)
    s=T.MathUtils.clamp(t*dot-du,-a.half,a.half)
    n.addScaledVector(u,s).addScaledVector(w,-t)
    if(n.lengthSq()>=radii*radii)return
    // On the floor the slab supplies the vertical reaction. Separate
    // sideways so the other tube isn't driven through its support.
    if(a.grounded&&b.grounded)n.y=0
    const distance=n.length()
    if(distance<1e-7){
      n.set(u.z,0,-u.x)
      if(n.lengthSq()<1e-10)n.set(1,0,0)
      else n.normalize()
    }
    else n.divideScalar(distance)
    const wa=b.half/(a.half+b.half),wb=1-wa
    const push=radii-distance+.00001
    a.p.addScaledVector(n,wa*push)
    b.p.addScaledVector(n,-wb*push)
    const impulse=Math.max(0,b.v.dot(n)-a.v.dot(n))*1.22
    a.v.addScaledVector(n,wa*impulse)
    b.v.addScaledVector(n,-wb*impulse)
    a.rest=b.rest=false
  }
  private previous=new WeakMap<object,T.Vector3>()
  private sweep(b:Body,body:{x:number,y:number,z:number},from:T.Vector3,dt:number,t:number){
    const dx=body.x-from.x,dz=body.z-from.z,d2=dx*dx+dz*dz
    if(d2>1e-8&&d2<=(dt*7)**2)this.kick(b,from.x+dx*t,from.z+dz*t,body.y,dx/dt,dz/dt)
  }
  update(dt:number,player:Player,crew?:readonly {model:T.Object3D}[]){
    if(dt<=0)return
    if(this.revision!==this.frame.revision){
      for(const b of this.items)b.rest=false
      this.revision=this.frame.revision
    }
    let moved=false
    const n=substeps(dt),h=dt/n
    for(let j=1;j<=n;j++){
      const t=j/n
      for(const b of this.items){
        this.sweep(b,player,this.last,dt,t)
        if(crew)for(const {model} of crew){
          const from=this.previous.get(model)
          if(from)this.sweep(b,model.position,from,dt,t)
        }
      }
      let active=false
      for(const b of this.items)if(!b.rest){
        active=moved=true
        this.step(b,h)
      }
      // Include bodies that just went to sleep on the same substep.
      if(active)for(let i=0;i<this.items.length;i++){
        for(let k=i+1;k<this.items.length;k++)this.pair(this.items[i],this.items[k])
      }
    }
    if(moved)this.contacts()
    for(const b of this.items){
      if(b.mesh.position!==b.p)b.mesh.position.copy(b.p).addScaledVector(this.direction.copy(axial).applyQuaternion(b.q),-b.half)
      b.mesh.updateMatrixWorld()
    }
    this.last.set(player.x,player.y,player.z)
    if(crew)for(const {model} of crew){
      const from=this.previous.get(model)
      if(from)from.copy(model.position)
      else this.previous.set(model,model.position.clone())
    }
  }
  state(){
    return this.items.map(b=>({x:b.p.x,y:b.p.y,z:b.p.z,length:b.half*2,rest:b.rest}))
  }
  dispose(){
    this.root.removeFromParent()
    for(const g of this.scraps)g.dispose()
    this.looseMaterial.map?.dispose()
    this.looseMaterial.dispose()
    this.shade.dispose()
    this.root.clear()
    this.scraps.length=0
    this.items.length=0
  }
}
