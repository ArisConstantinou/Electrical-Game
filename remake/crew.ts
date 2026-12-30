import type {Grip} from './tools'
import type {Frame as WatchFrame} from './watch/sequence'
import type {GameRenderer} from './graphics'
import * as T from 'three'
import {workerModel} from './worker-model'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { clamp, solidLocal, toLocal, type Plan, type Solid } from './plan'
import { fitUniform } from './uniform'
import {batchCrew,shareCrewSkin} from './crew-batch'
import {prepareSkinBounds} from './skin-bounds'
import {registerCrewPalette} from './site-buffers'
import {registerCrewShadow,releaseCrewShadow} from './crew-shadow'
import {CrewIdentity} from './crew-identity'
export {apprenticeNames} from './crew-identity'
import { CrewPath, gap, type Traffic } from './crew-path'
import { CrewHands } from './crew-hands'
import {CrewLadder} from './crew-ladder'
import {CrewLadderGrip} from './crew-ladder-grip'
import {ToolClearance} from './tool-clearance'
import { chiselReach,type CrewPose } from './crew-task'
import { release, SiteKit } from './site-kit'

const { cos, sin, hypot, PI, sqrt, abs } = Math
const { lerp, smoothstep, damp } = T.MathUtils
const V = T.Vector3, Q = T.Quaternion
const up = new V(0,1,0), across = new V(1,0,0)
const delta = (a:number,b:number) => Math.atan2(sin(b-a),cos(b-a))

// Work in the head bone's frame. The scan faces -Z, the head bone faces +Z.
function fitPPE(model:T.Object3D) {
  const kit = new SiteKit()
  const yellow = kit.material('Vented HDPE shell',0xffffff,.37)
  const black = kit.material('Suspension and spectacle frame',0x1b2022,.58)
  const shade = kit.material('Wraparound safety lenses',0xffffff,.17)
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
  private heel=0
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
  arm(swing:number,inspect:number,time:number,prepare:number,room:number) {
    const raise = this.sign>0?inspect:0
    const carry=lerp(-.135+swing,1.05+.06*sin(time*2.7),raise)
    const pitch=lerp(carry,this.sign>0?.19:.39,prepare)
    const elbow=pitch+lerp(lerp(.36+.24*Math.max(0,swing),.88,raise),1.04,prepare)
    this.upper.aim(this.offset.set(-this.sign*(.14+.115*room+.055*prepare),-cos(pitch),sin(pitch)),this.clavicle)
    this.fore.aim(this.offset.set(this.sign*(.012+raise*.28),-cos(elbow),sin(elbow)),this.upper.q)
  }
  // Keep the planted ankle fixed in world coordinates during both travel and
  // turns. The pelvis can descend to absorb a long stride, never stretch a leg.
  reach(pelvis:T.Object3D,body:Step,sway:number,heel:number,grade=0) {
    const angle=this.stride.yaw-body.yaw, dx=this.stride.x-body.x, dz=this.stride.z-body.z
    const lateral=this.sign*.117
    this.heel=heel
    this.foot.set(lateral*cos(angle)+dx*cos(body.yaw)-dz*sin(body.yaw)-sway,ankle+this.lift+heel+grade,
      -lateral*sin(angle)+dx*sin(body.yaw)+dz*cos(body.yaw))
    this.contact.position.set(this.foot.x,.0015+grade,this.foot.z)
    this.contact.rotation.y=angle-this.sign*.08
    this.contact.scale.setScalar(1-.8*smoothstep(this.lift,0,.09))
    this.hip.copy(this.thigh.bone.position).applyQuaternion(pelvis.quaternion).add(pelvis.position)
    this.hip.set(-this.hip.x,.012+this.hip.y,-this.hip.z)
    const lateralReach=this.hip.x-this.foot.x, d=this.hip.z-this.foot.z
    const span=this.shin.bone.position.y+this.boot.bone.position.y-.005
    return this.foot.y+sqrt(Math.max(0,span*span-lateralReach*lateralReach-d*d))-this.hip.y
  }
  pose(height:number,pelvisQ:T.Quaternion,heading:number,brace=0) {
    this.hip.y+=height
    const v=this.offset.subVectors(this.foot,this.hip), d=v.length()
    const a=this.shin.bone.position.y, b=this.boot.bone.position.y
    const along=(a*a-b*b+d*d)/(2*d)
    v.normalize()
    this.knee.set(this.sign*(.13+.44*brace),0,-1)
    this.knee.addScaledVector(v,-v.dot(this.knee)).setLength(sqrt(Math.max(0,a*a-along*along))).addScaledVector(v,along)
    v.multiplyScalar(d).sub(this.knee)
    this.thigh.aim(this.knee,pelvisQ)
    this.shin.aim(v,this.thigh.q)
    this.boot.bone.quaternion.copy(this.shin.q).invert()
      .multiply(this.angles.setFromAxisAngle(up,this.stride.yaw-heading-this.sign*.12))
      .multiply(this.angles.setFromAxisAngle(across,this.pitch-this.heel/.20)).multiply(this.boot.rest)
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
      })||solids.some(b=>{
        if(b.held||b.movable&&(b.top<=0||(b.base??0)>=1.8))return false
        const q=solidLocal(b,x,z)
        return abs(q.x)<b.w*.5+.43&&abs(q.z)<b.d*.5+.43
      })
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
  ladder:CrewLadder
  private rails:CrewLadderGrip
  private holdingRails=false
  order:CrewPose|null=null
  priority=0
  yielding?:{claim:CrewPose,at:Step}
  private returning=false
  private waiting=false
  private blocked=false
  private crouch=0
  private working=0
  private shortfall=0
  private missedContact=false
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
  private prepare=0
  private armSwing=0
  private overhead=0
  private leadShoulder=0
  private rise=0
  private gazePitch=0
  private home:Step
  constructor(readonly model:T.Object3D, readonly path:NonNullable<ReturnType<typeof lane>>,readonly id:number,private floor:CrewPath,private space:ToolClearance,plan:Plan,solids:Solid[]) {
    this.time=id*2.7
    this.direction=id===0?-1:1
    this.home={x:path.x,z:path.start,yaw:this.direction<0?0:PI}
    this.body={...this.home}
    this.feet=[new Side(model,-1,this.body),new Side(model,1,this.body)]
    this.pelvis=model.getObjectByName('pelvis')!
    this.chest=model.getObjectByName('chest')!
    this.head=model.getObjectByName('head')!
    this.collider={x:path.x,z:path.start,w:.4,d:.42,top:1.79}
    this.ladder=new CrewLadder(plan,solids,floor,this.collider,model)
    this.rails=new CrewLadderGrip(model)
    this.hands=new CrewHands(model,space)
    this.pose(0)
  }
  assign(p:CrewPose|null){
    if(this.order!==p){
      this.shortfall=0
      this.missedContact=false
      if(p?.action==='chisel'&&!this.ladder.request(p,0))this.floor.chiselStance(p,this.order)
      // A joined row can put the trowel just beyond the centre stance.
      // Keep the tool on its mark and use the same reach test as the chisel.
      if(p?.wallReach&&p.action==='bed'&&!this.floor.open(p.x,p.z)&&!this.ladder.request(p,0))
        this.floor.chiselStance(p,this.order)
      if(p?.action==='bendStock'&&!this.floor.open(p.x,p.z)){
        // A loose brick or a newly planted stand can occupy the normal
        // footprint. The blank is hand-held, so step back with both grips.
        for(let i=1;i<=9;i++){
          const x=p.x+sin(p.yaw)*i*.12,z=p.z+cos(p.yaw)*i*.12
          if(!this.floor.open(x,z))continue
          p.target.x+=x-p.x;p.target.z+=z-p.z
          p.x=x;p.z=z
          break
        }
      }
    }
    if(!!p!==!!this.order||p!==this.order&&(p?.action==='tower'||this.order?.action==='tower')){
      this.pause=0
      this.waiting=this.blocked=this.checking=false
      this.returning=!p
    }
    this.order=p
  }
  // Reserve the entire step. Later workers see the support, the current
  // centre and the landing point, including an upcoming turn in a doorway.
  reserve(out:Traffic[]){
    this.ladder.reserve(out)
    out.push({x:this.body.x,z:this.body.z,r:.62})
    const support=this.feet[1-this.next].stride
    if(this.duration)out.push({...this.to,r:.60})
    if(gap(support,this.body)>.01)out.push({...support,r:.60})
  }
  private settled(p:Step){
    const tolerance=this.ladder.walking||this.order?.action==='tower'||this.shortfall>.12?.018:.081
    return !this.duration&&gap(this.feet[0].stride,this.feet[1].stride)<.055&&gap(this.body,p)<tolerance&&abs(delta(this.body.yaw,p.yaw))<.05
  }
  private get squat(){
    return this.order?1-smoothstep(this.order.target.y-this.ladder.elevation,.64,1.22):0
  }
  private following(p:CrewPose){
    return p.action==='chisel'&&!(this.duration&&(this.reversing||this.roundCorner))&&
      gap(this.body,p)<.27&&abs(delta(this.body.yaw,p.yaw))<.55&&this.hands.canFollow(p)
  }
  get ready(){
    const p=this.order
    if(!p||this.waiting||this.blocked||this.working<=.8||abs(this.crouch-this.squat)>=.12)return false
    if(this.ladder.active||this.ladder.request(p,0))return this.ladder.working&&this.ladder.accepts(p)&&
      (p.action==='chisel'?this.hands.onTarget(p):!!p.wallReach)
    if(p.action==='chisel')return (this.settled(p)||this.following(p))&&this.hands.onTarget(p)
    return this.settled(p)
  }
  get status(){
    if(this.ladder.active&&!this.ladder.working&&!this.blocked)return this.ladder.label
    return !this.order?'Off duty':this.ready?'Ready':this.blocked?'Path blocked':this.shortfall>.55?'Out of reach':'Walking'
  }
  strike(p:CrewPose){
    if(this.order!==p||!this.ready)return null
    const hit=this.hands.strike(p)
    // The IK target can match the planned seat while the live cutting
    // edge misses the surface. Feed that miss into the same stance retry.
    this.missedContact=!hit
    return hit
  }
  private patrol():Step {
    const {lo,hi,x}=this.path
    return {x,z:this.direction>0?hi:lo,yaw:this.direction<0?0:[-2.22,PI/2,PI][this.id]}
  }
  private step(goal:Step,traffic:Traffic[]) {
    const near=gap(this.body,goal)
    const atStation=(!!this.order||this.ladder.walking)&&this.settled(goal)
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
    const short=(!!this.order||this.ladder.walking)&&via===goal&&(near<.93||this.ladder.walking)&&
      (abs(delta(this.body.yaw,goal.yaw))<.26||goal===this.order&&this.following(this.order))
    const cross=dx*cos(goal.yaw)-dz*sin(goal.yaw)
    // At the goal a sub-millimetre residual should never select the
    // leading foot again. Both boots still have to complete the turn.
    const side=!landed&&short&&abs(cross)>len*.55
    if(side&&gap(this.feet[0].stride,this.feet[1].stride)<.01){
      this.next=cross>0?1:0
      planted=this.feet[1-this.next].stride
    }
    const foot=this.feet[this.next]
    const facing=landed||short?goal.yaw:Math.atan2(-dx,-dz)
    const pivot=abs(delta(planted.yaw,facing))>.60
    const closing=side&&foot.sign*cross<0
    const yaw=planted.yaw+clamp(delta(planted.yaw,facing),-.72,.72)
    const run=this.order?.action==='tower'&&!this.ladder.active
    const stride=side?.245:short?.315:run?.524:.458
    const t=landed||pivot||closing?0:Math.min(1,stride/len)
    this.from={...foot.stride}
    this.to={x:planted.x+dx*t,z:planted.z+dz*t,yaw}
    this.roundCorner=!this.floor.clear(this.from,this.to,traffic)
    const distance=gap(this.from,this.to)
    this.duration=pivot?.23:short?.16+Math.min(.13,distance*.25):.21+Math.min(.235,distance*.245)
    if(run)this.duration*=pivot||short?.62:.449
    // Give each patrol its own cadence. Orders and work shuffles retain
    // their original clock and the same contact deadlines.
    if(!this.order&&!this.waiting&&!this.returning)this.duration*=1+(this.id-1)*.047+.008*sin(this.time)
    this.elapsed=0;this.reversing=false
  }
  update(dt:number,player:T.Vector3,traffic:Traffic[],standby:Step|null) {
    this.time+=dt
    this.pause=Math.max(0,this.pause-dt)
    const ladder=this.ladder
    const arrived=!!ladder.goal&&this.settled(ladder.goal)
    ladder.advance(dt,this.order,this.body,this.feet,arrived,player,this.shortfall,!!standby)
    if(ladder.locked){standby=null;this.blocked=false}
    this.waiting=!!standby
    const goal=standby??ladder.goal??this.order??(this.returning?this.home:this.patrol())
    if(!this.duration&&(!ladder.active||ladder.walking||standby)&&(!this.pause||standby&&!this.order))this.step(goal,traffic)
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
      // Roll off the toe, flex the knee early and bring the heel down
      // flatter. A reversed step retraces the same arc to its old support.
      const phase=this.reversing?1-u:u,roll=cos(PI*phase)
      const travel=(this.from.x-this.to.x)*sin(foot.stride.yaw)+(this.from.z-this.to.z)*cos(foot.stride.yaw)
      const drive=clamp((this.reversing?-travel:travel)/.78,-.52,1)
      foot.lift=(.017+(.064+.005*(this.id-1))*stride)*arch*arch*(1+.24*roll)
      if(this.order?.action==='tower'&&!this.ladder.active)foot.lift*=1.43
      foot.pitch=-.17*sin(2*PI*phase)*arch*drive*(.94+.28*roll)
      this.body.x=(support.x+lerp(a.x,b.x,t))*.5
      this.body.z=(support.z+lerp(a.z,b.z,t))*.5
      this.body.yaw=support.yaw+.5*delta(support.yaw,foot.stride.yaw)
      weight=-foot.sign*arch*(.72+.28*stride)*(1+.11*roll)
      if(u===1){
        this.duration=0
        if(!this.reversing)this.next=1-this.next
      }
    }
    ladder.carry(this.body,weight)
    const working=this.order&&!this.waiting&&!this.blocked&&(ladder.active?ladder.working&&ladder.accepts(this.order):
      !ladder.request(this.order,0)&&(this.settled(this.order)||this.following(this.order)))
    const close=this.order&&!this.waiting&&(ladder.working||gap(this.body,this.order)<.62)
    this.working=damp(this.working,working?1:0,10,dt)
    this.crouch=ladder.active&&!ladder.working?ladder.crouch:damp(this.crouch,close?this.squat:0,7,dt)
    const stride=this.duration?clamp(gap(this.from,this.to)/.63,0,1):0
    this.moving=damp(this.moving,stride,9,dt)
    this.look=damp(this.look,this.checking&&this.pause>.68?1:0,5,dt)
    // Lead a pivot with the eyes and shoulders, then settle the gaze on
    // the work before lifting the prop. No change to the actual tool pose.
    const approach=this.order&&!this.waiting&&!this.blocked&&(!ladder.active||ladder.working)?
      (1-smoothstep(gap(this.body,this.order),.15,.85))*(1-smoothstep(abs(delta(this.body.yaw,this.order.yaw)),.35,1.2)):0
    this.prepare=damp(this.prepare,approach,11,dt)
    const lead=this.duration&&!this.reversing?delta(this.body.yaw,this.to.yaw):0
    const gaze=Math.atan2(this.body.x-player.x,this.body.z-player.z)
    const near=hypot(this.body.x-player.x,this.body.z-player.z)<1.9
    const focus=!this.order&&near?clamp(delta(this.body.yaw,gaze),-.58,.58):0
    const target=abs(lead)>.075?clamp(lead*.9,-.60,.60):focus
    this.turn=damp(this.turn,target*(1-this.working),abs(lead)>.075?12:6,dt)
    this.pose(weight,dt)
    // The IK solver updates just the ancestors it reads. Three propagates
    // the final pose to the complete skin once, immediately before rendering.
    const action=this.order?.action
    const ready=action==='chisel'?working:this.ready
    const carrying=!ladder.active&&!ready&&(action==='empty'||action==='tipCement'||action==='refill'||action==='tower')
    this.hands.update(dt,ready||carrying?this.order:null,carrying)
    if(ladder.root&&(ladder.grip>0||this.holdingRails)){
      this.rails.pose(ladder.root,ladder.grip,ladder.step)
      this.holdingRails=ladder.grip>0
    }
    if(this.order&&working&&action==='chisel'&&(ladder.working||this.settled(this.order))&&this.working>.95&&
       this.hands.atAim(this.order)&&(this.missedContact||!this.hands.onTarget(this.order))){
      this.shortfall+=dt
    }else this.shortfall=0
    this.missedContact=false
  }
  sample(time:number,f:WatchFrame,grips?:readonly Grip[]){
    this.time=time+this.id*2.7
    this.body={...f.body}
    this.moving=f.moving;this.working=f.work;this.order=f.pose
    this.crouch=f.crouch;this.look=f.action==='inspect'?.68:0
    this.turn=0;this.prepare=f.work
    for(let i=0;i<2;i++){
      const foot=this.feet[i]
      foot.stride={...f.feet[i]}
      foot.lift=f.feet[i].lift
      foot.pitch=.15*Math.sin(foot.lift*17)
    }
    // Settle all damped channels at this sample. Footprints and tool
    // phases themselves are continuous functions of the playback time.
    this.pose(f.sway,4,f.sight,f.hinge,grips,f.feet,f.brace)
    this.hands.sample(time,f.pose,f.carrying,grips)
  }
  private torso=new V()
  private pose(weight:number,dt=0,sight=0,hinge=0,grips?:readonly Grip[],supports?:WatchFrame['feet'],brace=0) {
    const {time:t,body,feet,model,look,crouch,working}=this
    const a=feet[0].stride,b=feet[1].stride
    const swing=(b.z-a.z)*cos(body.yaw)+(b.x-a.x)*sin(body.yaw)
    const free=1-working,idle=(1-this.moving)*free
    const breath=sin(t*(1.7+.12*this.id)),shift=sin(t*.93+.57*sin(t*.71))
    this.armSwing=damp(this.armSwing,swing,17,dt)
    const grade=(foot:Side)=>{
      const recorded=supports?.[foot.sign<0?0:1].grade
      if(recorded!==undefined)return recorded
      const s=foot.stride
      return this.floor.elevation(s.x+cos(s.yaw)*foot.sign*.117,s.z-sin(s.yaw)*foot.sign*.117)
    }
    const l=grade(feet[0]),r=grade(feet[1]),base=(l+r)*.5
    const level=this.ladder.elevation+base
    let sway=this.ladder.locked?0:.035*weight+.026*shift*idle
    if(this.ladder.working&&this.order){
      const t=this.order.target
      sway=clamp(((t.x-body.x)*cos(body.yaw)-(t.z-body.z)*sin(body.yaw))*.36,-.069,.069)
    }
    if(!this.floor.open(body.x+cos(body.yaw)*sway,body.z-sin(body.yaw)*sway))sway=0
    model.rotation.y=body.yaw
    model.position.set(body.x+cos(body.yaw)*sway,level,body.z-sin(body.yaw)*sway)
    this.collider.x=model.position.x
    this.collider.z=model.position.z
    this.collider.base=base
    this.collider.top=level+1.79-.40*crouch
    this.pelvis.position.y=0
    const cut=this.order?.action==='chisel'?this.order.target:null
    // For skirting-height drops the normal squat is 10 cm short. Lower
    // the hips and hinge over the knees while both boots stay planted.
    const focus=grips?.length?grips[0].p.clone().lerp(grips[grips.length-1].p,.5):undefined
    const lowGrip=focus&&!hinge?1-smoothstep(focus.y,.47,.718):0
    const kneel=cut&&!this.ladder.active?(1-smoothstep(cut.y,.045,.36))*crouch*working:lowGrip*crouch
    const action=this.order?.action
    if(action==='scoop'||action==='cement')hinge=.10*crouch
    if(action==='collect')hinge=.21*crouch
    const lean=hinge+this.ladder.lean+.18*kneel+.13*lowGrip+(cut?clamp((gap(body,cut)-chiselReach(cut.y-level))*1.8,0,.26)*working:0)
    // Plant the hips towards the job and open the ribcage before the
    // wrists run out of reach. The head follows the target independently.
    // Ease down through the same posture if work ends above eye level.
    const high=this.order?smoothstep(this.order.target.y-level,1.56,2.25)*working:0
    this.overhead=damp(this.overhead,high,13,dt)
    // Turn the forward grip towards the work. On the hammer and shovel
    // this is the support hand, on a one-handed tool it is the right.
    const tool=this.order?.tool
    const lead=tool==='hammer'||tool==='shovel'||tool==='grinder'?1:
      tool==='pvc'||tool==='level'||tool==='spring'||tool==='bendStock'?0:-1
    this.leadShoulder=damp(this.leadShoulder,lead*high,13,dt)
    this.pelvis.rotation.set(.043+.073*crouch+lean+.067*this.overhead,-swing*.22,.022*weight+.017*idle*shift)
    // At the top of a long chase roll onto the toes, preserving the leg
    // lengths. Keep the stance low until the tip is above ordinary reach.
    this.rise=damp(this.rise,this.order ? .056*smoothstep(this.order.target.y-level,2.13,2.40)*working : 0,15,dt)
    const heel=this.rise
    // Absorb the landing with both knees before either leg hits its
    // extension limit. Reach remains the hard constraint on each ankle.
    const spread=Math.min(1.05,gap(a,b)/.458)
    let h=.884-.006*look+.002*breath-.411*crouch-.112*kneel+heel-.041*spread*spread*free
    for(const foot of feet)h=Math.min(h,foot.reach(this.pelvis,body,sway,heel,(foot.sign<0?l:r)-base))
    this.pelvis.position.y=h
    this.collider.top-=.137*kneel
    this.pelvisQ.setFromAxisAngle(up,PI).multiply(this.pelvis.quaternion)
    const target=this.order?.target??focus
    const pitch=target?clamp(Math.atan2(level+1.56-.41*crouch-target.y,
      Math.max(.37,gap(body,target))),-.68,.75)*(this.order?working:.76):0
    this.gazePitch=damp(this.gazePitch,sight||pitch,15,dt)
    const side=cut?clamp((cut.x-body.x)*cos(body.yaw)-(cut.z-body.z)*sin(body.yaw),-.34,.34)*working:0
    this.chest.rotation.set(.074+(this.order?.action==='tower'?.15:.05)*this.moving+.09*look+.012*breath+.26*this.gazePitch+.037*this.overhead,
      .42*swing+.08*look-.84*side+.22*this.turn*free-.094*this.leadShoulder,
      -.031*weight+.39*side-.023*idle*shift+.024*this.leadShoulder)
    const glance=.17*idle*sin(t*.82+.65*sin(t*1.43))
    this.head.rotation.set(-.022+.18*look+.024*breath*free+.64*this.gazePitch-.18*this.overhead,
      .78*this.turn-.16*swing+glance+.094*this.leadShoulder,-.05*look-.046*this.turn)
    // Delay the pre-lift until there is room for the wrist and fingers,
    // including while turning past a low window return.
    this.torso.copy(model.position).y+=h+.23
    const room=smoothstep(this.space.distance(this.torso),.46,.69)
    for(const foot of feet) {
      foot.pose(h,this.pelvisQ,body.yaw,brace)
      foot.contact.visible=this.ladder.step<0
      foot.arm(foot.sign*(this.armSwing*.74+.036*idle*breath)*(.35+.65*room),look*room,t,this.prepare*room,room)
    }
  }
}

function freeSkin(model:T.Object3D) {
  releaseCrewShadow(model)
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
  readonly space=new ToolClearance()
  private workers:Apprentice[]=[]
  private source?:T.Object3D
  private disposed=false
  private identity?:CrewIdentity
  constructor(private scene:T.Scene,private plan:Plan,private solids:Solid[]=[],renderer?:GameRenderer) {
    this.floor=new CrewPath(plan,solids)
    this.space.bindPlan(plan)
    if(renderer)this.identity=new CrewIdentity(renderer)
    this.ready=workerModel('worker-apprentice-lod.glb').then(({scene})=>{
      if(this.disposed){freeSkin(scene);release(scene);return}
      this.source=scene
      fitPPE(scene)
      batchCrew(scene,true)
      prepareSkinBounds(scene)
      this.setCount(this.count)
      // Portrait readback is cosmetic. A slow GPU must not stall the crew.
      void this.identity?.prepare(scene,()=>!this.disposed).catch(error=>console.warn('Crew portraits unavailable.',error))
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
      worker.ladder.dispose()
      worker.hands.dispose()
      freeSkin(worker.model)
    }
    this.workers=this.workers.filter(w=>w.id<this.count)
    for(let i=0;i<this.count;i++) {
      if(this.workers.some(w=>w.id===i))continue
      const path=lane(this.plan,this.solids,i)
      if(!path)continue
      const model=clone(this.source)
      shareCrewSkin(model)
      this.identity?.dress(model,i)
      prepareSkinBounds(model)
      registerCrewShadow(model)
      model.traverse(o=>{
        if(o instanceof T.SkinnedMesh&&o.skeleton.boneMatrices)registerCrewPalette(o.skeleton.boneMatrices)
      })
      model.name='Site apprentice '+(i+1)
      const worker=new Apprentice(model,path,i,this.floor,this.space,this.plan,this.solids)
      this.scene.add(model)
      this.workers.push(worker)
      this.solids.push(worker.collider)
    }
  }
  isWorkerCollider(solid:Solid){return this.workers.some(w=>w.collider===solid)}
  get operators():readonly {id:number,model:T.Object3D,body:Step}[]{return this.workers}
  lightingFloor(yard?:import('./earth').Earth){
    this.floor.perimeter(yard)
    return this.floor
  }
  sample(id:number,time:number,frame:WatchFrame|null,grips?:readonly Grip[]){
    const w=this.workers.find(a=>a.id===id)
    if(!w)throw Error('Missing apprentice '+id)
    w.model.visible=!!frame
    if(frame)w.sample(time,frame,grips)
  }
  get firstHammer(){return this.workers[0]?.hands.hammer}
  // The elevation lens slices the scene just in front of the fittings.
  // Omit workers (including held tools and ladders) for that draw only,
  // otherwise the lens cuts through the operator and leaves a floating bit.
  private inspectionHidden:T.Object3D[]=[]
  inspectWall(draw:()=>void){
    const hidden=this.inspectionHidden
    for(const w of this.workers){
      if(w.model.visible){hidden.push(w.model);w.model.visible=false}
      const ladder=w.ladder.root
      if(ladder?.visible){hidden.push(ladder);ladder.visible=false}
    }
    try{draw()}finally{
      for(const root of hidden)root.visible=true
      hidden.length=0
    }
  }
  ladderStatus(id:number){return this.workers.find(w=>w.id===id)?.ladder.label??''}
  portrait(id:number){return this.identity?.portrait(id)}
  setPlatform(b?:Solid){this.floor.setPlatform(b)}
  refreshProps():void{this.floor.refreshProps()}
  canPlacePlatform(b:Solid){
    const reserved:Traffic[]=[]
    for(const worker of this.workers)worker.reserve(reserved)
    return !reserved.some(p=>{
      const q=solidLocal(b,p.x,p.z)
      return abs(q.x)<b.w*.5+.34&&abs(q.z)<b.d*.5+.34
    })
  }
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
  hammerStrike(id:number,pose:CrewPose){
    const worker=this.workers.find(w=>w.id===id)
    return worker?.strike(pose)??null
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
      const previous=worker.yielding
      const exchange=claims.find(q=>gap(q,worker.body)<(previous?.claim===q?1.7:.77)&&(!p||blockedGoal))
      const queueAt=busy&&p?p:exchange
      worker.yielding=undefined
      if(queueAt){
        const free=(q:Step)=>this.floor.open(q.x,q.z)&&!claims.some(b=>gap(b,q)<.78)&&!traffic.some(b=>gap(b,q)<b.r)
        // A short retreat can block the only doorway. Keep a safe waiting
        // spot through the exchange instead of cancelling it mid-stride.
        if(previous?.claim===queueAt&&free(previous.at))standby=previous.at
        if(!standby){
          const c=cos(queueAt.yaw),s=sin(queueAt.yaw)
          const side=busy&&p&&(p.x-busy.x)*c-(p.z-busy.z)*s<0?-1:1
          const passing=!busy&&queue.find(peer=>peer.order===queueAt)
          const passage:Traffic[]=[traffic[0]]
          if(passing)for(const peer of queue)if(peer!==worker&&peer!==passing)passage.push({...peer.body,r:.62})
          let fallback:Step|null=null
          for(const d of [1.46,1.14,.81]){
            for(const u of [.55,0,-.55]){
              const q={x:queueAt.x+s*d+c*u*side,z:queueAt.z+c*d-s*u*side,yaw:queueAt.yaw}
              if(!free(q))continue
              fallback??=q
              if(passing&&!this.floor.waypoint(passing.body,queueAt,[...passage,{...q,r:.62}]))continue
              standby=q;break
            }
            if(standby)break
          }
          standby??=fallback
        }
        if(standby)worker.yielding=previous?.at===standby?previous:{claim:queueAt,at:standby}
        else standby={...worker.body}
      }else if(p)claims.push(p)
      // Reserve a destination only on final approach. A distant worker
      // must not close a doorway, and someone already there can retreat
      // in either direction. Actual bodies and strides stay reserved.
      for(const claim of claims){
        if(claim===p||gap(claim,worker.body)<=.65)continue
        if(queue.some(peer=>peer.order===claim&&gap(peer.body,claim)<1.25))
          traffic.push({x:claim.x,z:claim.z,r:.63})
      }
      worker.update(dt,player,traffic,standby)
    }
  }
  dispose() {
    this.identity?.dispose()
    this.setCount(0)
    this.disposed=true
    if(this.source){freeSkin(this.source);release(this.source);this.source=undefined}
  }
}
