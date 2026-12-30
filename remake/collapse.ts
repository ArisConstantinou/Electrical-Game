import {DebrisJobs,type PieceMesh} from './debris-jobs'
import {unpackMesh,type PackedMesh} from './wall-sections'
import {fractureImpact,shardCount} from './impact-fracture'
import * as T from 'three'
import R from '@dimforge/rapier3d-compat'
import {Surface,grain,patchRows,type Bond} from './fracture'
import type {LooseUnit} from './bearing'
import type {Supplies} from './supplies'
import type {Wall} from './world'

type Rect={x:number,y:number,w:number,h:number,front:number,back:number}
type Falling={wall:Wall,unit:LooseUnit,origin:T.Vector3,velocity:T.Vector3,spin:T.Vector3}
type Block={pending?:boolean,mesh:T.Mesh,body:R.RigidBody,fall?:Falling,shard?:{safe:T.Vector3,limit:number}}

// Merge equal runs on successive scanlines. Hollow chambers inside a brick
// are sealed to the collider, but missing courses and torn edges stay open.
function rectangles(b:Bond,p?:LooseUnit,start=0,end=b.ny){
  const w=p?.w??b.nx,h=p?.h??end,result:Rect[]=[]
  const above:Rect[]=[]
  for(let y=start;y<h;y++){
    let last:Rect|undefined
    for(let x=0;x<=w;x++){
      const mask=x===w?0:p?p.bits[y*w+x]:b.solid(x,y)
      const front=31-Math.clz32(mask&-mask),back=32-Math.clz32(mask)
      if(last&&last.front===front&&last.back===back){last.w++;continue}
      if(last){
        const prev=above[last.x]
        if(prev&&prev.y+prev.h===y&&prev.w===last.w&&prev.front===last.front&&prev.back===last.back)prev.h++
        else {above[last.x]=last;result.push(last)}
      }
      last=mask?{x,y,w:1,h:1,front,back}:undefined
    }
  }
  return result
}

// Broken rims have many tiny teeth. Keep the principal volumes for
// contact and redistribute the entire mass over them. This avoids
// interlocking on single lattice cells and hundreds of contacts per chip.
function movingBoxes(b:Bond,p:LooseUnit){
  const boxes=rectangles(b,p)
  if(boxes.length<=18)return boxes
  const size=(r:Rect)=>r.w*r.h*(r.back-r.front)
  boxes.sort((a,b)=>size(b)-size(a))
  return boxes.slice(0,18)
}

function shape(b:Bond,r:Rect,inset:number){
  // Crumbled head joints leave lateral play. Without it a tiny initial
  // yaw locks a row of 400 mm blocks between the two jambs by friction.
  const lateral=inset?Math.min(r.w*b.dx*.2,b.upright?.005:.003):0
  return R.ColliderDesc.cuboid(r.w*b.dx/2-lateral,r.h*b.dy/2-inset,(r.back-r.front)*b.dz/2-inset)
    .setFriction(.67).setRestitution(.075)
}
function position(b:Bond,r:Rect,p?:LooseUnit){
  return new T.Vector3((r.x+(p?.x??0)+r.w/2)*b.dx-b.width/2,(r.y+(p?.y??0)+r.h/2)*b.dy,-(r.front+r.back)*b.dz/2)
}

// Use all the rendered tips. A coarse hull lets thin diagonal rims sink
// into the slab. Allow a small clearance where the broken faces meet.
function shardHull(g:T.BufferGeometry){
  const points=new Float32Array(g.getAttribute('position').array)
  for(let i=0;i<points.length;i++)points[i]*=.987
  return R.ColliderDesc.convexHull(points)
}

// Thin shells can have a very different centre and inertia from their
// convex collision envelope. Integrate the remaining clay on the three
// local axes, including the moment of each finite volume cell.
function clayMass(shape:R.ColliderDesc,b:Bond,p:LooseUnit,origin:T.Vector3){
  let x=0,y=0,z=0,xx=0,yy=0,zz=0
  for(let i=0;i<p.bits.length;i++)for(let m=p.bits[i];m;m&=m-1){
    const u=(p.x+i%p.w+.5)*b.dx-b.width/2-origin.x
    const v=(p.y+Math.floor(i/p.w)+.5)*b.dy-origin.y
    const w=-(31-Math.clz32(m&-m)+.5)*b.dz-origin.z
    x+=u;y+=v;z+=w;xx+=u*u;yy+=v*v;zz+=w*w
  }
  const n=p.count,mass=1650*b.dx*b.dy*b.dz*n
  x/=n;y/=n;z/=n
  xx=xx/n-x*x+b.dx*b.dx/12
  yy=yy/n-y*y+b.dy*b.dy/12
  zz=zz/n-z*z+b.dz*b.dz/12
  return shape.setMassProperties(mass,{x,y,z},{x:mass*(yy+zz),y:mass*(xx+zz),z:mass*(xx+yy)},new T.Quaternion())
}

export class Collapse{
  private blocks:Block[]=[]
  private jobs=new DebrisJobs()
  private ready:(()=>void)[]=[]
  private byBody=new Map<R.RigidBody,Block>()
  private masonry=new Set<R.Collider>()
  private hits=new Map<Block,{speed:number,point:T.Vector3,penetration:number}>()
  private sim:R.World
  private fixed:Map<number,R.Collider[]>
  private bands=new Map<number,Map<string,R.Collider>[]>()
  private time=0
  private ground:Set<R.Collider>
  impact=0
  constructor(private scene:T.Scene,walls:Wall[],private supplies?:Supplies){
    const sim=this.sim=supplies?.sim??new R.World({x:0,y:-9.81,z:0})
    this.fixed=supplies?.masonry??new Map()
    this.ground=supplies?.groundContacts??new Set()
    if(supplies)supplies.afterStep=()=>this.afterStep()
    else{
      sim.timestep=1/120
      this.ground.add(sim.createCollider(R.ColliderDesc.cuboid(12,.12,12).setTranslation(0,-.12,0)))
    }
    for(const colliders of this.fixed.values())for(const c of colliders)this.masonry.add(c)
    for(const wall of walls){
      if(wall.overhead){
        const {width,depth}=wall.spec
        const c=wall.root.localToWorld(new T.Vector3(0,-.004,-depth/2))
        sim.createCollider(R.ColliderDesc.cuboid(width/2+.12,.004,depth/2+.029)
          .setRotation(wall.root.quaternion).setTranslation(c.x,c.y,c.z))
      }
      if(!supplies||wall.body.field.changes.size)this.sync(wall)
    }
  }
  // A repeated chisel blow edits only a few rows. Keep unchanged seats
  // (and their sleeping contacts) instead of rebuilding the whole wall.
  sync(wall:Wall,rows?:Set<number>){
    const id=wall.spec.id,b=wall.body.field
    const discard=(c:R.Collider)=>{
      this.masonry.delete(c)
      this.sim.removeCollider(c,true)
    }
    let bands=this.bands.get(id)
    if(!bands){
      for(const c of this.fixed.get(id)??[])discard(c)
      bands=[]
      this.bands.set(id,bands)
      rows=undefined
    }
    for(let i=0;i<b.rows;i++){
      if(rows&&!rows.has(i))continue
      const old=bands[i],next=new Map<string,R.Collider>()
      for(const r of rectangles(b,undefined,i*patchRows,Math.min(b.ny,(i+1)*patchRows))){
        const key=[r.x,r.y,r.w,r.h,r.front,r.back].join(',')
        let collider=old?.get(key)
        if(collider)old.delete(key)
        else{
          const c=wall.root.localToWorld(position(b,r))
          collider=this.sim.createCollider(shape(b,r,0).setTranslation(c.x,c.y,c.z).setRotation(wall.root.quaternion))
          this.masonry.add(collider)
        }
        next.set(key,collider)
      }
      old?.forEach(discard)
      bands[i]=next
    }
    this.fixed.set(id,bands.flatMap(band=>Array.from(band.values())))
    if(this.supplies)this.supplies.falling=true
  }
  drop(wall:Wall,pieces:LooseUnit[],rear:boolean,rows?:Set<number>){
    this.sync(wall,rows)
    const b=wall.body.field,q=wall.root.quaternion
    for(const p of pieces){
      // Dust and very small splinters belong to the impact effect.
      if(p.count*b.dx*b.dy*b.dz<.000008)continue
      const block=this.spawn(wall,p,wall.root.position,q,false)
      const {body}=block
      // A small eccentric release, with most of the motion from gravity.
      const k=grain(p.x,p.y,b.seed)-.5
      body.setLinvel(new T.Vector3(.05*k,0,(rear?-1:1)*(.22+.34*k)).applyQuaternion(q),true)
      const twist=b.upright?.25:1
      body.setAngvel(new T.Vector3(k*.95,.18*k*twist,-.6*k*twist).applyQuaternion(q),true)
    }
  }
  private spawn(wall:Wall,p:LooseUnit,base:T.Vector3,q:T.Quaternion,shard:boolean,packed?:PackedMesh){
    const b=wall.body.field
    const preview=!shard&&this.jobs.active&&p.count>1400
    const g=packed?unpackMesh(packed):new Surface(b).loose(p,preview)
    if(!g.boundingBox)g.computeBoundingBox()
    const origin=g.boundingBox!.getCenter(new T.Vector3())
    g.translate(-origin.x,-origin.y,-origin.z)
    const mesh=new T.Mesh(g,wall.body.materials)
    mesh.name=shard?'Fractured masonry':'Fallen masonry'
    mesh.position.copy(origin).applyQuaternion(q).add(base)
    mesh.quaternion.copy(q)
    mesh.castShadow=mesh.receiveShadow=true
    this.scene.add(mesh)
    const {x,y,z}=mesh.position
    const body=this.sim.createRigidBody(R.RigidBodyDesc.dynamic().setRotation(q).setTranslation(x,y,z)
      .setLinearDamping(.07).setAngularDamping(.24).setCcdEnabled(true))
    const hull=shard?shardHull(g):null
    if(hull){
      this.sim.createCollider(clayMass(hull,b,p,origin).setFriction(.71).setRestitution(.09),body)
    }else{
      const boxes=movingBoxes(b,p)
      const cells=boxes.reduce((n,r)=>n+r.w*r.h*(r.back-r.front),0)
      for(const r of boxes){
        const c=position(b,r,p).sub(origin)
        this.sim.createCollider(shape(b,r,.0011).setTranslation(c.x,c.y,c.z)
          .setMass(1650*b.dx*b.dy*b.dz*p.count*r.w*r.h*(r.back-r.front)/cells),body)
      }
    }
    const block:Block={mesh,body}
    if(!shard)block.fall={wall,unit:p,origin,velocity:new T.Vector3(),spin:new T.Vector3()}
    this.blocks.push(block)
    this.byBody.set(body,block)
    if(preview)this.jobs.prepare(b,p,origin,1,parts=>{
      if(!this.byBody.has(body)||block.pending)return
      mesh.geometry=parts?unpackMesh(parts[0].mesh):new Surface(b).loose(p)
      mesh.geometry.translate(-origin.x,-origin.y,-origin.z)
      g.dispose()
    })
    return block
  }
  // Sample every physics tick. Looking only once per rendered frame loses
  // the incoming velocity when the bounce happened between two frames.
  private record(block:Block,hit:R.Vector,speed:number,penetration:number){
    if(speed<2||block.pending||speed<=(this.hits.get(block)?.speed??0))return
    const fall=block.fall!
    if(shardCount(fall.wall.body.field,fall.unit,speed)>1)
      this.hits.set(block,{speed,penetration,point:new T.Vector3().copy(hit)})
  }
  private afterStep(){
    for(let i=this.blocks.length-1;i>=0;i--){
      const block=this.blocks[i],{body,fall}=block
      if(body.isSleeping())continue
      if(!fall){
        // Convex rims can briefly overlap when a cluster breaks together.
        // Keep separation impulses within the incoming energy budget.
        const shard=block.shard!
        const current=body.translation(),v=body.linvel(),omega=body.angvel()
        const limit=shard.limit
        if(shard.safe.distanceToSquared(current)>(limit*this.sim.timestep*2)**2){
          body.setTranslation(shard.safe,true)
        }else shard.safe.copy(current)
        if(v.x*v.x+v.y*v.y+v.z*v.z>limit*limit)body.setLinvel(new T.Vector3().copy(v).setLength(limit),true)
        if(omega.x*omega.x+omega.y*omega.y+omega.z*omega.z>32*32)body.setAngvel(new T.Vector3().copy(omega).setLength(32),true)
        continue
      }
      const {velocity,spin}=fall
      if(velocity.lengthSq()<1&&spin.lengthSq()<16)continue
      const center=body.worldCom()
      for(let j=0;j<body.numColliders();j++){
        const collider=body.collider(j)
        this.sim.contactPairsWith(collider,other=>{
          const ground=this.ground.has(other)
          const parent=other.parent(),partner=parent?this.byBody.get(parent):undefined
          if(!ground&&!this.masonry.has(other)&&!partner?.fall)return
          this.sim.contactPair(collider,other,(m,flipped)=>{
            if(!m.numSolverContacts())return
            const normal=new T.Vector3().copy(m.normal())
            // Point from the other surface into this one.
            if(!flipped)normal.negate()
            for(let k=0;k<m.numSolverContacts();k++){
              const gap=m.solverContactDist(k)
              if(gap>.0005)continue
              const hit=m.solverContactPoint(k)
              const v=new T.Vector3().copy(hit).sub(center).cross(spin).negate().add(velocity)
              if(partner?.fall){
                const otherV=new T.Vector3().copy(hit).sub(partner.body.worldCom())
                  .cross(partner.fall.spin).negate().add(partner.fall.velocity)
                // Relative closing speed at the contact, including rotation.
                // Two freely falling neighbours have no energy to dissipate.
                const closing=-v.sub(otherV).dot(normal)
                if(closing<=0)continue
                const a=body.mass(),b=partner.body.mass()
                this.record(block,hit,closing*Math.sqrt(b/(a+b)),0)
                this.record(partner,hit,closing*Math.sqrt(a/(a+b)),0)
              }else this.record(block,hit,-v.dot(normal),ground?Math.max(0,-gap):0)
            }
          })
        })
      }
    }
    // Both sides must read the same pre-solver velocities, even when one
    // brick is asleep. Defer body removal until all manifolds are visited.
    for(const {body,fall} of this.blocks)if(fall){
      if(body.isSleeping()){fall.velocity.setScalar(0);fall.spin.setScalar(0)}
      else{fall.velocity.copy(body.linvel());fall.spin.copy(body.angvel())}
    }
    for(const [block,{point,speed,penetration}] of this.hits){
      const {wall,unit,origin}=block.fall!,{body}=block
      const count=shardCount(wall.body.field,unit,speed)
      const local=point.sub(body.translation()).applyQuaternion(new T.Quaternion().copy(body.rotation()).invert()).add(origin)
      this.impact=Math.max(this.impact,Math.min(1,speed*.14))
      block.pending=true
      this.jobs.prepare(wall.body.field,unit,local,count,parts=>{
        if(parts)this.ready.push(()=>this.breakAt(block,local,speed,count,0,parts))
        else this.breakAt(block,local,speed,count,penetration)
      })
    }
    this.hits.clear()
  }
  private breakAt(block:Block,local:T.Vector3,speed:number,count:number,penetration:number,prepared?:PieceMesh[]){
    const index=this.blocks.indexOf(block)
    if(index<0)return
    const {wall,unit,origin,velocity,spin}=block.fall!
    const {body}=block
    const q=new T.Quaternion().copy(body.rotation()),center=new T.Vector3().copy(body.worldCom())
    const base=new T.Vector3().copy(body.translation()).sub(origin.clone().applyQuaternion(q))
    const parts=prepared??fractureImpact(wall.body.field,unit,local,count).map(unit=>({unit,mesh:undefined}))
    if(parts.length<2){block.pending=false;return}
    this.remove(index)
    base.y+=penetration
    for(const [i,{unit:p,mesh}] of parts.entries()){
      const shard=this.spawn(wall,p,base,q,true,mesh)
      shard.shard={safe:shard.mesh.position.clone(),limit:Math.max(2.5,speed*.54)}
      const child=shard.body
      const arm=new T.Vector3().copy(child.worldCom()).sub(center)
      const k=grain(p.count,i,wall.body.field.seed)
      const scatter=arm.clone().setY(0).normalize().multiplyScalar(speed*(.06+.095*k))
      const v=new T.Vector3().crossVectors(spin,arm).add(velocity).multiplyScalar(.52).clampLength(0,speed*.32).add(scatter)
      v.y=Math.max(.07,Math.min(speed*.24,v.y+speed*(.04+.08*k)))
      child.setLinvel(v,true)
      child.setAngvel(new T.Vector3(scatter.z*5,(k-.5)*speed,-scatter.x*5).addScaledVector(spin,.36).clampLength(0,10),true)
    }
  }
  private remove(i:number){
    const {mesh,body}=this.blocks[i]
    mesh.removeFromParent()
    mesh.geometry.dispose()
    this.byBody.delete(body)
    this.sim.removeRigidBody(body)
    this.blocks.splice(i,1)
  }
  update(dt:number){
    if(!this.supplies){
      if(!this.blocks.length)return
      this.time+=dt
      while(this.time>=1/120){this.sim.step();this.afterStep();this.time-=1/120}
    }
    // Limit mesh uploads and Rapier hull creation in one display frame.
    if(this.ready.length){
      const until=performance.now()+3
      do{this.ready.shift()!()}while(this.ready.length&&performance.now()<until)
    }
    let awake=false
    for(let i=this.blocks.length-1;i>=0;i--){
      const {mesh,body}=this.blocks[i]
      mesh.position.copy(body.translation())
      mesh.quaternion.copy(body.rotation())
      if(mesh.position.y< -4||this.blocks.length>120&&body.isSleeping()&&i<this.blocks.length-100){
        this.remove(i)
      }else if(!body.isSleeping())awake=true
    }
    if(this.supplies)this.supplies.falling=awake
  }
  dispose(){
    this.jobs.stop()
    this.ready.length=0
    this.byBody.clear()
    for(const {mesh} of this.blocks){
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    if(this.supplies)this.supplies.afterStep=undefined
    else this.sim.free()
  }
}
