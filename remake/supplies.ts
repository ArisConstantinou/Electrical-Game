import {headerPlans} from './villa'
import type {Earth,GroundTile} from './earth'
import * as T from 'three'
import R from '@dimforge/rapier3d-compat'
import {shadeSupply,type Supply} from './dressing'
import type {Player,Plan,Solid} from './plan'
import {gravity} from './physics'

const up=new T.Vector3(0,1,0),zero=new T.Vector3()
const yaw=(angle:number)=>new T.Quaternion().setFromAxisAngle(up,angle)
const tick=1/120
type Item=Supply & {body:R.RigidBody,velocity:T.Vector3,home:T.Vector3,orientation:T.Quaternion}
type Obstacle={body:R.RigidBody,seen:boolean,x:number,y:number,z:number,angle:number}
export type SupplySave={poses:number[][],hand?:number,turn?:number}

let init:Promise<void>|undefined
export const prepareSupplies=()=>init??=R.init()

// Positions and dimensions are metres, masses are approximate kg. A held
// body stays dynamic. Only the player's hand target ignores obstructions.
export class Supplies {
  readonly masonry=new Map<number,R.Collider[]>()
  readonly groundContacts=new Set<R.Collider>()
  afterStep?:()=>void
  falling=false
  readonly sim=new R.World({x:0,y:-gravity,z:0})
  private field=new Map<number,R.Collider>()
  private objects:Item[]=[]
  private obstacles=new Map<Solid,Obstacle>()
  private player:R.RigidBody
  private lastPlayer=new T.Vector3(NaN,NaN,NaN)
  private lastCrouch=NaN
  private direction=new T.Vector3()
  private goal=new T.Vector3()
  private velocity=new T.Vector3()
  private delta=new T.Vector3()
  private rotation=new T.Quaternion()
  private time=0
  private turn=0
  private gripTime=0
  private strain=0
  private dirty=false
  held?:Item
  impact?:{kind:Supply['kind'],gain:number}

  constructor(items:Supply[],plan:Plan,private solids:Solid[],private ground:(x:number,z:number)=>number,
    terrain?:T.Object3D,save?:SupplySave,structure:T.Object3D[]=[],earth?:Earth){
    const sim=this.sim
    sim.timestep=tick
    sim.numSolverIterations=8
    sim.integrationParameters.allowedLinearError=.00025
    const box=(x:number,y:number,z:number,w:number,h:number,d:number,angle=0)=>{
      return sim.createCollider(R.ColliderDesc.cuboid(w/2,h/2,d/2).setTranslation(x,y,z).setRotation(yaw(angle)).setFriction(.73))
    }
    this.groundContacts.add(box(0,-.12,0,10,.24,8))
    box(0,2.93,0,10,.26,8)
    if(earth){
      for(const tile of earth.collisionTiles())this.replaceGround(tile)
    }else if(terrain instanceof T.Mesh&&terrain.geometry.index){
      const g=terrain.geometry
      this.groundContacts.add(sim.createCollider(R.ColliderDesc.trimesh(g.attributes.position.array,new Uint32Array(g.index.array)).setFriction(.87)))
    }
    // Structural batches keep per-member bounds in site coordinates. Catch
    // the projecting sill, lintels and beams, leaving doorways open.
    for(const batch of structure){
      for(const {box:bounds} of batch.userData.pieces as {box:T.Box3}[]){
        const {min,max}=bounds
        if(max.y<.2||min.y>2.79||min.y<.1&&max.y<.72)continue
        const w=max.x-min.x,h=max.y-min.y,d=max.z-min.z
        if(Math.min(w,h,d)<.03||Math.max(w,h,d)<.18)continue
        box(min.x+w/2,min.y+h/2,min.z+d/2,w,h,d)
      }
    }
    for(const w of plan.walls){
      this.masonry.set(w.id,[box(w.x-Math.sin(w.yaw)*w.depth/2,w.height/2,w.z-Math.cos(w.yaw)*w.depth/2,w.width,w.height,w.depth,w.yaw)])
    }
    for(const {spec:w,base} of headerPlans(plan)){
      this.masonry.set(w.id,[box(w.x-Math.sin(w.yaw)*w.depth/2,base+w.height/2,w.z-Math.cos(w.yaw)*w.depth/2,w.width,w.height,w.depth,w.yaw)])
    }
    for(const s of solids){
      if(s.movable||s.platform||s.bearing==='deck')continue
      const base=s.base??ground(s.x,s.z)
      if(s.top>base)box(s.x,(base+s.top)/2,s.z,s.w,s.top-base,s.d,s.yaw)
    }
    this.player=sim.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(plan.spawn.x,1,plan.spawn.z))
    sim.createCollider(R.ColliderDesc.capsule(.54,.18),this.player)
    this.objects=items.map((s,i)=>this.create(s,save?.poses?.[i]))
    const hand=save?.hand
    if(hand!==undefined&&Number.isInteger(hand)&&this.objects[hand]){
      this.hold(this.objects[hand])
      this.turn=Number.isFinite(save?.turn)?save!.turn!:0
    }
    sim.updateSceneQueries()
  }
  replaceGround({key,position,index}:GroundTile){
    const previous=this.field.get(key)
    if(previous){
      this.groundContacts.delete(previous)
      this.sim.removeCollider(previous,true)
    }
    const next=this.sim.createCollider(R.ColliderDesc.trimesh(position,index).setFriction(.87))
    this.groundContacts.add(next)
    this.field.set(key,next)
    if(previous)this.dirty=true
  }
  dispose(){this.sim.free()}

  private create(s:Supply,pose?:number[]):Item{
    const {root,kind,width,height,depth}=s
    s.solid.held=false
    const home=root.position.clone(),orientation=root.quaternion.clone()
    const saved=Array.isArray(pose)&&pose.length===13&&pose.every(Number.isFinite)&&
      Math.max(Math.abs(pose[0]),Math.abs(pose[2]))<=26&&Math.abs(pose[1]-this.ground(pose[0],pose[2]))<20&&
      Math.abs(Math.hypot(...pose.slice(3,7))-1)<.01&&pose.slice(7).every(n=>Math.abs(n)<40)
    if(saved){
      root.position.fromArray(pose)
      root.quaternion.fromArray(pose,3).normalize()
    }
    const p=root.position
    const body=this.sim.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.x,p.y,p.z).setRotation(root.quaternion)
      .setLinearDamping(.12).setAngularDamping(.72).setCanSleep(true).setCcdEnabled(true))
    const part=(shape:R.ColliderDesc,kg:number)=>{
      this.sim.createCollider(shape.setMass(kg).setFriction(kind==='bag'?.89:.64).setRestitution(kind==='bag'?.025:.12),body)
    }
    if(kind==='coil'){
      // Bind the turns to one body, keeping the bore open even on its side.
      for(let i=0;i<20;i++){
        const a=i*Math.PI/10
        part(R.ColliderDesc.cuboid(.0395,height/2,.052)
          .setTranslation(.246*Math.sin(a),0,.246*Math.cos(a)).setRotation(yaw(a)),.11)
      }
      const tail=[[0,.287],[-.066,.298],[-.149,.316],[-.251,.315],[-.34,.285],[-.405,.224]]
      for(let i=1;i<tail.length;i++){
        const [x,z]=tail[i-1],[u,v]=tail[i]
        part(R.ColliderDesc.capsule(Math.hypot(u-x,v-z)/2,.0125)
          .setTranslation((x+u)/2,-.0279,(z+v)/2)
          .setRotation(new T.Quaternion().setFromUnitVectors(up,new T.Vector3(u-x,0,v-z).normalize())),.009)
      }
    }else if(kind==='bag'){
      part(R.ColliderDesc.roundCuboid(.201,.107,.116,.012),4.6)
      part(R.ColliderDesc.cuboid(.19,.059,.019).setTranslation(0,-.008,.144),.17)
      part(R.ColliderDesc.roundCuboid(.065,.012,.033,.006).setTranslation(0,.239,0),.08)
      part(R.ColliderDesc.cuboid(.031,.058,.038).setTranslation(.18,.17,.035),.16)
    }else{
      part(R.ColliderDesc.cuboid(width/2,height/2,depth/2),kind==='pipes'?3.8:width*height*depth*760)
    }
    if(saved){
      body.setLinvel(new T.Vector3().fromArray(pose,7),true)
      body.setAngvel(new T.Vector3().fromArray(pose,10),true)
    }else body.sleep()
    const item={...s,body,home,orientation,velocity:new T.Vector3().copy(body.linvel())}
    this.publish(item)
    return item
  }

  save():SupplySave{
    return {poses:this.objects.map(({root,body})=>{
      const v=body.linvel(),a=body.angvel()
      return [...root.position.toArray(),...root.quaternion.toArray(),v.x,v.y,v.z,a.x,a.y,a.z]
    }),hand:this.held?this.objects.indexOf(this.held):undefined,turn:this.turn}
  }

  target(camera:T.Camera){
    const eye=camera.position,dir=camera.getWorldDirection(this.direction)
    const hit=this.sim.castRay(new R.Ray(eye,dir),2.42,true,undefined,undefined,undefined,this.player)
    if(!hit)return
    const body=hit.collider.parent()
    const direct=this.objects.find(o=>o.body===body)
    if(direct)return direct
    // A crosshair in the open centre also selects the coil, unless a
    // nearer object (including a brick inside the ring) obstructs the ray.
    const coil=this.objects.find(o=>o.kind==='coil')
    if(!coil)return
    const n=this.delta.copy(up).applyQuaternion(coil.root.quaternion)
    const t=this.goal.subVectors(coil.root.position,eye).dot(n)/dir.dot(n)
    if(t>0&&t<=hit.toi&&this.goal.addScaledVector(dir,-t).lengthSq()<.20**2)return coil
  }

  private hold(item:Item){
    this.held=item
    item.solid.held=true
    item.body.wakeUp()
    this.dirty=true
    this.turn=this.strain=this.gripTime=0
  }
  pick(camera:T.Camera){
    if(this.held)return false
    const item=this.target(camera)
    if(!item)return false
    this.hold(item)
    return true
  }
  rotate(degrees:number){
    this.turn=(this.turn+degrees*Math.PI/180)%(2*Math.PI)
  }
  drop(){
    if(!this.held)return
    this.held.solid.held=false
    this.held.body.wakeUp()
    this.held=undefined
    this.dirty=true
  }

  // Guide the load with bounded velocity changes. The solver still
  // resolves every wall and body contact before the next correction.
  private guide(p:Player){
    const item=this.held!,b=item.body,long=item.kind==='pipes'
    const angle=p.yaw+this.turn+(long?Math.PI/2:0)
    const lower=item.kind==='bag'?.225:long?.138:.15
    const forward=Math.max(item.kind==='coil'?.50:.34,.59*Math.cos(p.pitch)+lower*Math.sin(p.pitch))
    const across=long?-.35*Math.sin(this.turn):0
    const c=Math.cos(p.yaw),s=Math.sin(p.yaw)
    this.goal.set(p.x-forward*s+across*c,p.eye+.59*Math.sin(p.pitch)-lower*Math.cos(p.pitch),
      p.z-forward*c-across*s)
    const q=b.translation()
    const offset=this.delta.set(this.goal.x-q.x,this.goal.y-q.y,this.goal.z-q.z)
    this.gripTime+=tick
    if(this.gripTime>.85&&offset.lengthSq()>.86**2)this.strain+=tick
    else this.strain=0
    if(this.strain>.24){this.drop();return}
    const v=b.linvel()
    const velocity=this.velocity.set(v.x,v.y,v.z)
    // Lift clear of the other supplies before pulling the load across them.
    if(this.gripTime<.14){offset.x*=.14;offset.z*=.14}
    offset.multiplyScalar(15).clampLength(0,long?4.8:5.6)
    offset.sub(velocity).multiplyScalar(.35).clampLength(0,tick*(long?32:44))
    velocity.add(offset)
    velocity.y+=gravity*tick
    b.setLinvel(velocity,true)
    const r=b.rotation(),a=b.angvel()
    const rot=this.rotation.set(r.x,r.y,r.z,r.w).invert()
    rot.premultiply(yaw(angle))
    const axis=this.delta.set(rot.x,rot.y,rot.z)
    const rate=2*Math.atan2(axis.length(),Math.abs(rot.w))*10
    axis.normalize().multiplyScalar(Math.sign(rot.w||1)*Math.min(long?2.45:5,rate))
    if(this.gripTime<.13)axis.set(0,0,0)
    velocity.set(a.x,a.y,a.z)
    b.setAngvel(velocity.add(axis.sub(velocity).clampLength(0,tick*(long?20:52))),true)
  }

  private move(body:R.RigidBody,x:number,y:number,z:number,steps:number){
    const t=body.translation()
    this.goal.set(x,y,z)
    // Reset/spawn is a discontinuity, not a high-speed sweep across the room.
    if(Math.hypot(x-t.x,y-t.y,z-t.z)>.45)body.setTranslation(this.goal,true)
    else if(steps>1)this.goal.lerp(t,1-1/steps)
    body.setNextKinematicTranslation(this.goal)
  }
  private actors(worker:(s:Solid)=>boolean){
    let changed=false
    for(const entry of this.obstacles.values())entry.seen=false
    for(const s of this.solids){
      const deck=s.platform||s.bearing==='deck'
      if(!deck&&!s.tower&&!worker(s))continue
      // Rapier stores each target in f32. Breathing and stance easing can
      // continue below that precision for seconds after a worker stops.
      const x=Math.fround(s.x),y=Math.fround(s.top-(deck?.013:s.tower?1.095:.75)),z=Math.fround(s.z)
      const angle=deck?s.yaw??0:0
      let entry=this.obstacles.get(s)
      if(!entry){
        // Temporary decks and workers enter and leave the site at runtime.
        const body=this.sim.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(s.x,y,s.z))
        this.sim.createCollider(deck?R.ColliderDesc.cuboid(.2575,.013,.1555):s.tower?R.ColliderDesc.cylinder(1.095,.178):R.ColliderDesc.capsule(.54,.18),body)
        entry={body,seen:true,x,y,z,angle}
        this.obstacles.set(s,entry)
        if(deck)body.setNextKinematicRotation(yaw(angle))
        changed=true
      }else if(entry.x!==x||entry.z!==z||entry.y!==y||entry.angle!==angle){
        if(entry.angle!==angle)entry.body.setNextKinematicRotation(yaw(angle))
        entry.x=x;entry.y=y;entry.z=z;entry.angle=angle
        changed=true
      }
      entry.seen=true
    }
    for(const [key,entry] of this.obstacles)if(!entry.seen){
      this.sim.removeRigidBody(entry.body)
      this.obstacles.delete(key)
      changed=true
    }
    return changed
  }

  // The walker, footstep, tool and fragment systems use a yawed footprint.
  // Project all three tilted axes onto it instead of leaving the spawn box.
  private publish(o:Item){
    const {root,solid:b,body}=o
    const t=body.translation(),r=body.rotation()
    root.position.set(t.x,t.y,t.z)
    root.quaternion.set(r.x,r.y,r.z,r.w)
    root.updateWorldMatrix(true,true)
    const m=root.matrixWorld.elements
    const angle=Math.atan2(m[8],m[10]),c=Math.cos(angle),s=Math.sin(angle)
    const {abs}=Math
    b.w=abs(c*m[0]-s*m[2])*o.width+abs(c*m[4]-s*m[6])*o.height+abs(c*m[8]-s*m[10])*o.depth
    b.d=abs(s*m[0]+c*m[2])*o.width+abs(s*m[4]+c*m[6])*o.height+abs(s*m[8]+c*m[10])*o.depth
    const h=(abs(m[1])*o.width+abs(m[5])*o.height+abs(m[9])*o.depth)/2
    b.base=t.y-h;b.top=t.y+h;b.x=t.x;b.z=t.z;b.yaw=angle
    b.hole=o.kind==='coil'&&abs(m[5])>.98?.196:undefined
    if(b.base>.065||b.top<0||abs(t.x)>5+b.w+b.d||abs(t.z)>4+b.w+b.d)o.shadow.visible=false
    else shadeSupply(o)
  }

  update(dt:number,p:Player,worker:(s:Solid)=>boolean){
    this.impact=undefined
    this.time+=dt
    if(this.time<tick)return false
    const changedActors=this.actors(worker)
    const last=this.lastPlayer,steps=Math.floor(this.time/tick)
    // Nothing in this isolated Rapier world can wake the sleeping loads
    // until a player, worker, platform or grip changes. Consume the ticks
    // even while idle, so the first move never has to catch up.
    if(!this.falling&&!changedActors&&!this.held&&!this.dirty&&last.x===p.x&&last.y===p.y&&last.z===p.z&&
       this.lastCrouch===p.crouch&&this.objects.every(item=>item.body.isSleeping())){
      this.time-=steps*tick
      return false
    }
    last.set(p.x,p.y,p.z)
    this.lastCrouch=p.crouch
    const torso=this.player.collider(0),height=.54-.32*p.crouch
    if(Math.abs(torso.halfHeight()-height)>.001)torso.setHalfHeight(height)
    for(let n=steps;n>0;n--){
      // Interpolate kinematic motion so a long display frame cannot turn
      // the player's entire walk into a single high-speed impact.
      this.move(this.player,p.x,p.y+1-.32*p.crouch,p.z,n)
      for(const [s,{body}] of this.obstacles){
        const y=s.top-(s.platform||s.bearing==='deck'?.013:.75)
        this.move(body,s.x,y,s.z,n)
      }
      if(this.held)this.guide(p)
      this.sim.step()
      this.afterStep?.()
      this.time-=tick
    }
    for(const item of this.objects){
      const b=item.body,t=b.translation()
      if(Math.abs(t.x)>24||Math.abs(t.z)>24||t.y<this.ground(t.x,t.z)-2){
        if(item===this.held)this.drop()
        b.setTranslation(item.home,true);b.setRotation(item.orientation,true)
        b.setLinvel(zero,true);b.setAngvel(zero,true)
      }
      // Only a sudden loss of momentum makes a sound. Ignore the grip
      // motor, rolling contacts, and sleeping bodies entirely.
      if(item!==this.held&&!b.isSleeping()){
        const v=b.linvel()
        const loss=item.velocity.length()-Math.hypot(v.x,v.y,v.z)
        const gain=Math.min(1,(loss-.75)*.32)/(1+.20*Math.hypot(t.x-p.x,t.z-p.z))
        if(gain>(this.impact?.gain??.06))this.impact={kind:item.kind,gain}
        item.velocity.copy(v)
      }else item.velocity.set(0,0,0)
      const q=item.root.position,r=b.rotation()
      if(q.x===t.x&&q.y===t.y&&q.z===t.z&&item.root.quaternion.x===r.x&&item.root.quaternion.y===r.y&&
        item.root.quaternion.z===r.z&&item.root.quaternion.w===r.w)continue
      this.publish(item)
      if(item!==this.held)this.dirty=true
    }
    const changed=this.dirty
    this.dirty=false
    return changed
  }
}
