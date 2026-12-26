import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { clamp, toLocal, type Plan, type Solid } from './plan'
import { fitUniform } from './uniform'
import { CrewPath, gap, type Traffic } from './crew-path'
import { CrewHands } from './crew-hands'
import type { CrewPose } from './crew-task'
import { release, SiteKit } from './site-kit'

const { cos, sin, hypot, PI, sqrt, abs } = Math
const { lerp, smoothstep, damp } = T.MathUtils
const V = T.Vector3, Q = T.Quaternion
const up = new V(0,1,0), across = new V(1,0,0)
const delta = (a:number,b:number) => Math.atan2(sin(b-a),cos(b-a))

// Work in the head bone's frame. The scan faces -Z, the head bone faces +Z.
function fitPPE(model:T.Object3D) {
  const kit = new SiteKit()
  const yellow = kit.material('Vented HDPE shell',0xffb413,.37)
  const black = kit.material('Suspension and spectacle frame',0x1b2022,.58)
  const shade = kit.material('Wraparound safety lenses',0x2d3e42,.17)
  shade.transparent = true
  shade.opacity = .68
  const shell = new T.LatheGeometry([[0,-.006],[.101,-.006],[.107,-.004],[.107,.002],[.102,.006],
    [.101,.038],[.097,.056],[.088,.074],[.072,.09],[.05,.101],[.024,.107],[0,.108]]
    .map(([r,y])=>new T.Vector2(r,y)),48)
  kit.add(shell.scale(1,1,1.22),yellow)
  kit.add(new T.CylinderGeometry(.098,.099,.009,48).scale(1,1,1.6).rotateX(.048).translate(0,-.003,.021),yellow)
  kit.add(new T.CylinderGeometry(.096,.094,.017,44).scale(1,1,1.17).translate(0,-.012,0),black)
  for(const s of [-1,1]) {
    const ridge = new T.CatmullRomCurve3([[-.103,.052],[-.064,.093],[0,.103],[.064,.093],[.103,.052]]
      .map(([z,y])=>new V(.034*s,y,z)))
    kit.add(new T.TubeGeometry(ridge,18,.005,7,false),yellow)
    kit.block(black,[.104*s,.015,0],[.008,.022,.04],.003)
    for(let i=-1;i<=1;i++) kit.block(black,[.097*s,.049,i*.019],[.003,.006,.014],.001,[0,0,.26*s])
    kit.block(shade,[s*.042,-.047,.098],[.087,.046,.006],.003,[.08,s*.4,0])
    kit.rod(black,[0,-.024,.118],[s*.08,-.024,.084],.004)
    kit.rod(black,[s*.08,-.024,.084],[s*.091,-.029,-.05],.004)
  }
  kit.flush()
  const shadow=new T.MeshBasicMaterial({map:kit.soft,color:0x201918,opacity:.78,transparent:true,depthWrite:false})
  const sole=new T.PlaneGeometry(.31,.59).rotateX(-PI/2).translate(0,0,-.098)
  for(const side of ['L','R']) {
    const contact=new T.Mesh(sole,shadow)
    contact.name='contact'+side
    model.add(contact)
  }
  kit.root.position.set(0,.154,.026)
  kit.root.rotation.x = -.079
  model.getObjectByName('head')!.add(kit.root)
  fitUniform(model)
}

// Capture the original bone roll before any articulation. A direction alone
// doesn't specify the axial twist of an elbow, shin or glove.
class Link {
  rest:T.Quaternion
  axis:T.Vector3
  q = new Q()
  constructor(readonly bone:T.Object3D, basis:T.Quaternion) {
    this.rest = bone.getWorldQuaternion(new Q()).premultiply(basis)
    this.axis = up.clone().applyQuaternion(this.rest)
  }
  aim(direction:T.Vector3, parent:T.Quaternion) {
    this.q.setFromUnitVectors(this.axis,direction.normalize()).multiply(this.rest)
    this.bone.quaternion.copy(parent).invert().multiply(this.q)
  }
}

type Step = {x:number,z:number,yaw:number}
const ankle = .0836 // 90 mm joint minus 6.2 mm below the scanned sole
const identity = new Q()
class Side {
  thigh:Link
  shin:Link
  boot:Link
  upper:Link
  fore:Link
  clavicle:T.Quaternion
  contact:T.Object3D
  knee=new V()
  hip=new V()
  foot=new V()
  offset=new V()
  angles=new Q()
  stride:Step
  pitch=0
  lift=0
  constructor(model:T.Object3D,readonly sign:number,start:Step) {
    const bone=(key:string)=>model.getObjectByName(key+(sign>0?'R':'L'))!
    const chest=model.getObjectByName('chest')!.getWorldQuaternion(new Q()).invert()
    this.contact=bone('contact')
    this.clavicle=bone('clavicle').getWorldQuaternion(new Q()).premultiply(chest)
    this.upper=new Link(bone('upper_arm'),chest)
    this.fore=new Link(bone('forearm'),chest)
    this.thigh=new Link(bone('thigh'),identity)
    this.shin=new Link(bone('shin'),identity)
    this.boot=new Link(bone('foot'),identity)
    this.stride={...start}
    for(const finger of ['middle','ring','little','index']) {
      bone(finger+'01').rotateX(finger==='index'?-.08:-.29)
      bone(finger+'02').rotateX(finger==='index'?-.12:-.43)
    }
  }
  arm(swing:number,inspect:number,time:number) {
    const raise = this.sign>0?inspect:0
    const pitch=lerp(-.135+swing,1.05+.06*sin(time*2.7),raise)
    const elbow=pitch+lerp(.34+.22*Math.max(0,swing),.88,raise)
    this.upper.aim(this.offset.set(-this.sign*.29,-cos(pitch),sin(pitch)),this.clavicle)
    this.fore.aim(this.offset.set(this.sign*(.012+raise*.28),-cos(elbow),sin(elbow)),this.upper.q)
  }
  // Keep the planted ankle fixed in world coordinates during both travel and
  // turns. The pelvis can descend to absorb a long stride, never stretch a leg.
  reach(pelvis:T.Object3D,body:Step,sway:number) {
    const angle=this.stride.yaw-body.yaw, dx=this.stride.x-body.x, dz=this.stride.z-body.z
    const lateral=this.sign*.117
    this.foot.set(lateral*cos(angle)+dx*cos(body.yaw)-dz*sin(body.yaw)-sway,ankle+this.lift,
      -lateral*sin(angle)+dx*sin(body.yaw)+dz*cos(body.yaw))
    this.contact.position.set(this.foot.x,.0015,this.foot.z)
    this.contact.rotation.y=angle-this.sign*.08
    this.contact.scale.setScalar(1-.8*smoothstep(this.lift,0,.09))
    this.hip.copy(this.thigh.bone.position).applyQuaternion(pelvis.quaternion).add(pelvis.position)
    this.hip.set(-this.hip.x,.012+this.hip.y,-this.hip.z)
    const lateralReach=this.hip.x-this.foot.x, d=this.hip.z-this.foot.z
    const span=this.shin.bone.position.y+this.boot.bone.position.y-.005
    return this.foot.y+sqrt(Math.max(0,span*span-lateralReach*lateralReach-d*d))-this.hip.y
  }
  pose(height:number,pelvisQ:T.Quaternion,heading:number) {
    this.hip.y+=height
    const v=this.offset.subVectors(this.foot,this.hip), d=v.length()
    const a=this.shin.bone.position.y, b=this.boot.bone.position.y
    const along=(a*a-b*b+d*d)/(2*d)
    v.normalize()
    this.knee.set(this.sign*.13,0,-1)
    this.knee.addScaledVector(v,-v.dot(this.knee)).setLength(sqrt(Math.max(0,a*a-along*along))).addScaledVector(v,along)
    v.multiplyScalar(d).sub(this.knee)
    this.thigh.aim(this.knee,pelvisQ)
    this.shin.aim(v,this.thigh.q)
    this.boot.bone.quaternion.copy(this.shin.q).invert()
      .multiply(this.angles.setFromAxisAngle(up,this.stride.yaw-heading-this.sign*.12))
      .multiply(this.angles.setFromAxisAngle(across,this.pitch)).multiply(this.boot.rest)
  }
}

type Lane = {x:number,lo:number,hi:number}
// Trim a walking lane against the actual edited wall faces and equipment.
// Stay on the slab. The widest continuous clear run wins for a changed layout.
function lane(plan:Plan,solids:Solid[],id:number) {
  const [preferred,lo,hi]=[[-3.13,-2.17,1.65],[3.23,-2.14,2.96],[.31,-.85,2.57]][id]
  let best:Lane|undefined, score=-1
  for(const shift of [0,.45,-.45,.87,-.87]) {
    const x=preferred+shift
    let start=lo
    for(let i=0;i<=Math.ceil((hi-lo)/.05);i++) {
      const z=Math.min(hi,lo+i*.05)
      const blocked=plan.walls.some(w=>{
        const q=toLocal(w,x,z)
        return abs(q.x)<w.width*.5+.43 && q.z<.43 && q.z>-.43-w.depth
      })||solids.some(b=>abs(x-b.x)<b.w*.5+.43&&abs(z-b.z)<b.d*.5+.43)
      if(blocked) start=z+.05
      const weight=z-start-abs(shift)
      if(z-start>.84 && weight>score) {best={x,lo:start,hi:z};score=weight}
    }
    if(best && score>hi-lo-.02) break
  }
  if(!best)return
  const tx=best.x-(id===1?.63:0)
  const tz=id===0?best.lo-.63:id===1?best.hi:best.hi+.63
  const inspect=plan.walls.some(w=>{
    const q=toLocal(w,tx,tz)
    return abs(q.x)<w.width*.5 && w.height>1.45 && Math.min(abs(q.z),abs(q.z+w.depth))<.021
  })
  let start=lerp(best.lo,best.hi,[.52,.34,.57][id])
  if(hypot(start-plan.spawn.z,best.x-plan.spawn.x)<.8)
    start=plan.spawn.z>(best.lo+best.hi)*.5?best.lo:best.hi
  return {...best,inspect,start}
}

class Apprentice {
  body:Step
  feet:Side[]
  pelvis:T.Object3D
  chest:T.Object3D
  head:T.Object3D
  collider:Solid
  time:number
  hands:CrewHands
  order:CrewPose|null=null
  priority=0
  private returning=false
  private waiting=false
  private blocked=false
  private crouch=0
  private working=0
  private pelvisQ=new Q()
  private moving=0
  private next=0
  private duration=0
  private elapsed=0
  private roundCorner=false
  private reversing=false
  private from!:Step
  private to!:Step
  private direction:number
  private pause=0
  private look=0
  private checking=false
  private turn=0
  private home:Step
  constructor(readonly model:T.Object3D, readonly path:NonNullable<ReturnType<typeof lane>>,readonly id:number,private floor:CrewPath) {
    this.time=id*2.7
    this.direction=id===0?-1:1
    this.home={x:path.x,z:path.start,yaw:this.direction<0?0:PI}
    this.body={...this.home}
    this.feet=[new Side(model,-1,this.body),new Side(model,1,this.body)]
    this.pelvis=model.getObjectByName('pelvis')!
    this.chest=model.getObjectByName('chest')!
    this.head=model.getObjectByName('head')!
    this.collider={x:path.x,z:path.start,w:.4,d:.42,top:1.79}
    this.hands=new CrewHands(model)
    this.pose(0)
  }
  assign(p:CrewPose|null){
    if(!!p!==!!this.order){
      this.pause=0
      this.waiting=this.blocked=this.checking=false
      this.returning=!p
    }
    this.order=p
  }
  // Reserve the entire step. Later workers see the support, the current
  // centre and the landing point, including an upcoming turn in a doorway.
  reserve(out:Traffic[]){
    out.push({x:this.body.x,z:this.body.z,r:.62})
    if(this.duration){
      out.push({...this.to,r:.60},{...this.feet[1-this.next].stride,r:.60})
    }
  }
  private settled(p:Step){
    return !this.duration&&gap(this.feet[0].stride,this.feet[1].stride)<.055&&gap(this.body,p)<.081&&abs(delta(this.body.yaw,p.yaw))<.05
  }
  private get squat(){
    return this.order?1-smoothstep(this.order.target.y,.64,1.22):0
  }
  get ready(){
    return !!this.order&&!this.waiting&&!this.blocked&&this.settled(this.order)&&abs(this.crouch-this.squat)<.12&&this.working>.8
  }
  get status(){
    return !this.order?'Off duty':this.ready?'Ready':this.blocked?'Path blocked':'Walking'
  }
  private patrol():Step {
    const {lo,hi,x}=this.path
    return {x,z:this.direction>0?hi:lo,yaw:this.direction<0?0:[-2.22,PI/2,PI][this.id]}
  }
  private step(goal:Step,traffic:Traffic[]) {
    const near=gap(this.body,goal)
    const atStation=!!this.order&&this.settled(goal)
    this.blocked=false
    if(atStation||this.waiting&&this.settled(goal))return
    if(!this.order&&near<.025&&this.settled(goal)){
      if(this.returning){this.returning=false;this.pause=.35;return}
      this.pause=3.7+.35*this.id
      this.checking=this.path.inspect && (this.id===0?this.direction<0:this.direction>0)
      this.direction*=-1
      return
    }
    let planted=this.feet[1-this.next].stride
    const landed=gap(planted,goal)<.018
    const via=landed?goal:this.floor.waypoint(planted,goal,traffic)
    if(!via){
      this.pause=.24+.035*this.id
      if(!this.order&&!this.returning&&!this.waiting){
        this.direction*=-1
        this.pause=.7
      }else this.blocked=!this.waiting
      return
    }
    const dx=via.x-planted.x,dz=via.z-planted.z,len=hypot(dx,dz)
    // Shuffle along a wall, or step back to change tools. Keep the toes
    // and trunk facing the work while the leading foot opens the stance.
    const short=!!this.order&&via===goal&&near<.93&&abs(delta(this.body.yaw,goal.yaw))<.26
    const cross=dx*cos(goal.yaw)-dz*sin(goal.yaw)
    const side=short&&abs(cross)>len*.55
    if(side&&gap(this.feet[0].stride,this.feet[1].stride)<.01){
      this.next=cross>0?1:0
      planted=this.feet[1-this.next].stride
    }
    const foot=this.feet[this.next]
    const facing=landed||short?goal.yaw:Math.atan2(-dx,-dz)
    const pivot=abs(delta(planted.yaw,facing))>.60
    const closing=side&&foot.sign*cross<0
    const yaw=planted.yaw+clamp(delta(planted.yaw,facing),-.72,.72)
    const stride=side?.245:short?.315:.458
    const t=landed||pivot||closing?0:Math.min(1,stride/len)
    this.from={...foot.stride}
    this.to={x:planted.x+dx*t,z:planted.z+dz*t,yaw}
    this.roundCorner=!this.floor.clear(this.from,this.to,traffic)
    const distance=gap(this.from,this.to)
    this.duration=pivot?.23:short?.16+Math.min(.13,distance*.25):.21+Math.min(.235,distance*.245)
    this.elapsed=0;this.reversing=false
  }
  update(dt:number,player:T.Vector3,traffic:Traffic[],standby:Step|null) {
    this.time+=dt
    this.pause=Math.max(0,this.pause-dt)
    this.waiting=!!standby
    const goal=standby??this.order??(this.returning?this.home:this.patrol())
    if(!this.duration&&(!this.pause||standby&&!this.order))this.step(goal,traffic)
    let weight=0
    if(this.duration) {
      const foot=this.feet[this.next]
      // If the player walks into a committed step, bring the raised boot
      // back along the same arc before looking for a way round them.
      const distance=gap(this.body,player)
      if(!this.reversing&&distance<.625&&gap(this.to,player)<distance-.015&&gap(this.from,player)>distance+.02){
        const prev=this.from
        this.from=this.to;this.to=prev
        this.elapsed=this.duration-this.elapsed
        this.reversing=true
      }
      this.elapsed+=dt
      const u=Math.min(1,this.elapsed/this.duration), arch=sin(PI*u)
      const reach=gap(this.from,this.to),stride=clamp(reach/.82,.22,1)
      // The centre of mass and swinging leg cannot take a shortcut
      // through a jamb between two otherwise safe foot placements.
      const support=this.feet[1-this.next].stride
      const a=this.roundCorner&&u>=.5?support:this.from
      const b=this.roundCorner&&u<.5?support:this.to
      const t=this.roundCorner?(u<.5?u*2:u*2-1):u
      foot.stride.x=lerp(a.x,b.x,smoothstep(t,0,1))
      foot.stride.z=lerp(a.z,b.z,smoothstep(t,0,1))
      foot.stride.yaw=this.from.yaw+delta(this.from.yaw,this.to.yaw)*smoothstep(u,0,1)
      foot.lift=(.017+.082*stride)*arch*arch
      foot.pitch=-.173*sin(2*PI*u)*arch*stride
      this.body.x=(support.x+lerp(a.x,b.x,t))*.5
      this.body.z=(support.z+lerp(a.z,b.z,t))*.5
      this.body.yaw=support.yaw+.5*delta(support.yaw,foot.stride.yaw)
      weight=-foot.sign*arch
      if(u===1){
        this.duration=0
        if(!this.reversing)this.next=1-this.next
      }
    }
    const working=this.order&&!this.waiting&&!this.blocked&&this.settled(this.order)
    const close=this.order&&!this.waiting&&gap(this.body,this.order)<.62
    this.working=damp(this.working,working?1:0,10,dt)
    this.crouch=damp(this.crouch,close?this.squat:0,7,dt)
    this.moving=damp(this.moving,this.duration>.30?1:0,7,dt)
    this.look=damp(this.look,this.checking&&this.pause>.68?1:0,5,dt)
    const gaze=Math.atan2(this.body.x-player.x,this.body.z-player.z)
    const near=hypot(this.body.x-player.x,this.body.z-player.z)<1.9
    this.turn=damp(this.turn,!this.order&&near?clamp(delta(this.body.yaw,gaze),-.68,.68):0,4,dt)
    this.pose(weight)
    // The IK solver updates just the ancestors it reads. Three propagates
    // the final pose to the complete skin once, immediately before rendering.
    const action=this.order?.action
    const ready=this.ready,carrying=!ready&&(action==='empty'||action==='tipCement'||action==='refill')
    this.hands.update(dt,ready||carrying?this.order:null,carrying)
  }
  private pose(weight:number) {
    const {time:t,body,feet,model,look,crouch,working}=this
    const a=feet[0].stride,b=feet[1].stride
    const swing=(b.z-a.z)*cos(body.yaw)+(b.x-a.x)*sin(body.yaw)
    let sway=.034*weight+.022*sin(t*1.52)*(1-this.moving)*(1-working)
    if(!this.floor.open(body.x+cos(body.yaw)*sway,body.z-sin(body.yaw)*sway))sway=0
    model.rotation.y=body.yaw
    model.position.set(body.x+cos(body.yaw)*sway,0,body.z-sin(body.yaw)*sway)
    this.collider.x=model.position.x
    this.collider.z=model.position.z
    this.collider.top=1.79-.40*crouch
    this.pelvis.position.y=0
    this.pelvis.rotation.set(.043+.073*crouch,-swing*.22,.016*weight)
    let h=.884-.006*look+.002*sin(t*2.3)-.411*crouch
    for(const foot of feet)h=Math.min(h,foot.reach(this.pelvis,body,sway))
    this.pelvis.position.y=h
    this.pelvisQ.setFromAxisAngle(up,PI).multiply(this.pelvis.quaternion)
    const pitch=this.order?clamp(Math.atan2(1.56-.41*crouch-this.order.target.y,
      Math.max(.37,gap(body,this.order.target))),-.68,.75)*working:0
    this.chest.rotation.set(.074+.05*this.moving+.09*look+.009*sin(t*2.25)+.26*pitch,.42*swing+.08*look,-.026*weight)
    this.head.rotation.set(-.022+.18*look+.047*sin(t*1.65)+.64*pitch,this.turn-.12*swing+.13*sin(t*.87)*(1-working),-.05*look)
    for(const foot of feet) {
      foot.pose(h,this.pelvisQ,body.yaw)
      foot.arm(foot.sign*(swing*.63+.035*sin(t*1.7)),look,t)
    }
  }
}

function freeSkin(model:T.Object3D) {
  const skins=new Set<T.Skeleton>()
  model.traverse(o=>{if(o instanceof T.SkinnedMesh)skins.add(o.skeleton)})
  skins.forEach(s=>s.dispose())
  model.removeFromParent()
}

export class Crew {
  readonly ready:Promise<void>
  private count=1
  private sequence=0
  private floor:CrewPath
  private workers:Apprentice[]=[]
  private source?:T.Object3D
  private disposed=false
  constructor(private scene:T.Scene,private plan:Plan,private solids:Solid[]=[]) {
    this.floor=new CrewPath(plan,solids)
    this.ready=new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'assets/worker/worker-apprentice-lod.glb').then(({scene})=>{
      if(this.disposed){freeSkin(scene);release(scene);return}
      this.source=scene
      fitPPE(scene)
      this.setCount(this.count)
    })
    this.ready.catch(error=>console.error('Site apprentice failed to load',error))
  }
  setCount(count:number) {
    this.count=clamp(Math.round(count),0,3)
    if(!this.source||this.disposed)return
    for(const worker of this.workers) {
      if(worker.id<this.count)continue
      const i=this.solids.indexOf(worker.collider)
      if(i!==-1) this.solids.splice(i,1)
      worker.hands.dispose()
      freeSkin(worker.model)
    }
    this.workers=this.workers.filter(w=>w.id<this.count)
    for(let i=0;i<this.count;i++) {
      if(this.workers.some(w=>w.id===i))continue
      const path=lane(this.plan,this.solids,i)
      if(!path)continue
      const model=clone(this.source)
      model.name='Site apprentice '+(i+1)
      const worker=new Apprentice(model,path,i,this.floor)
      this.scene.add(model)
      this.workers.push(worker)
      this.solids.push(worker.collider)
    }
  }
  get firstHammer(){return this.workers[0]?.hands.hammer}
  direct(id:number,pose:CrewPose|null):boolean {
    const worker=this.workers.find(w=>w.id===id)
    if(!worker)return false
    if(pose&&!worker.order)worker.priority=++this.sequence
    worker.assign(pose)
    return worker.ready
  }
  status(id:number):string {
    return this.workers.find(w=>w.id===id)?.status??'Off duty'
  }
  tipWorld(id:number,out:T.Vector3):T.Vector3 {
    return this.workers.find(w=>w.id===id)?.hands.tipWorld(out)??out.set(0,0,0)
  }
  update(dt:number,player:T.Vector3) {
    // When chases converge, queue the later arrival away from the work
    // face. Avoid a deadlock where each worker occupies the other's goal.
    const queue=this.workers.slice().sort((a,b)=>a.order?(b.order?a.priority-b.priority:-1):b.order?1:0)
    const claims:CrewPose[]=[]
    for(const worker of queue){
      const traffic:Traffic[]=[{x:player.x,z:player.z,r:.62}]
      for(const other of queue)if(other!==worker)other.reserve(traffic)
      let standby:Step|null=null
      const p=worker.order
      // A direct exchange of two occupied stances needs one lateral
      // departure first. The same courtesy clears a paused patrol.
      const blockedGoal=p&&queue.some(peer=>peer!==worker&&gap(p,peer.body)<.68)
      const busy=claims.find(q=>p&&gap(q,p)<.68)
      const exchange=claims.find(q=>gap(q,worker.body)<.77&&(!p||blockedGoal))
      const queueAt=busy&&p?p:exchange
      if(queueAt){
        const c=cos(queueAt.yaw),s=sin(queueAt.yaw)
        const side=busy&&p&&(p.x-busy.x)*c-(p.z-busy.z)*s<0?-1:1
        // Keep the waiting position in the same room, well behind the
        // tip of the active tool. It may be close to a return wall.
        for(const d of [.81,1.14,1.46]){
          for(const u of [.55,0,-.55]){
            const x=queueAt.x+s*d+c*u*side,z=queueAt.z+c*d-s*u*side
            const q={x,z,yaw:queueAt.yaw}
            if(!this.floor.open(x,z)||claims.some(b=>gap(b,q)<.78)||traffic.some(b=>gap(b,q)<b.r))continue
            standby=q;break
          }
          if(standby)break
        }
        standby??={...worker.body}
      }else if(p)claims.push(p)
      for(const claim of claims)if(claim!==p)traffic.push({x:claim.x,z:claim.z,r:.63})
      worker.update(dt,player,traffic,standby)
    }
  }
  dispose() {
    this.setCount(0)
    this.disposed=true
    if(this.source){freeSkin(this.source);release(this.source);this.source=undefined}
  }
}
