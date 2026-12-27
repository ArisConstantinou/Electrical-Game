import * as T from 'three'
import {FingerFit} from './grasp'
import holds from '../src/player/hammerGripPoses.json'

const V=T.Vector3,Q=T.Quaternion,up=new V(0,1,0)
const {clamp,smoothstep}=T.MathUtils

// The walk cycle rewrites the arm each tick, but resting fingers and
// clavicles can retain the previous pose. Only remove our own contribution.
class Joint {
  base=new Q()
  last=new Q()
  target=new Q()
  private posed=false
  constructor(readonly bone:T.Bone){}
  restore(){
    const q=this.bone.quaternion
    if(this.posed&&q.equals(this.last))q.copy(this.base)
    this.base.copy(q)
    this.posed=false
  }
  blend(k:number){
    this.last.copy(this.bone.quaternion.copy(this.base).slerp(this.target,k))
    this.posed=true
  }
}

class RailArm {
  private socket=new V()
  private grip=new Q()
  private clavicle:Joint
  private upper:Joint
  private fore:Joint
  private hand:Joint
  private joints:Joint[]
  private handInverse=new Q()
  private foreInverse=new Q()
  private parent=new Q()
  private turn=new Q()
  private rotation=new Q()
  private neutral=new Q()
  private lower=new Q()
  private shoulder=new V()
  private wrist=new V()
  private direction=new V()
  private elbow=new V()
  private tmp=new V()
  private active=false
  constructor(model:T.Object3D,private side:1|-1){
    const suffix=side>0?'R':'L'
    const joint=(name:string)=>new Joint(model.getObjectByName(name+suffix) as T.Bone)
    this.clavicle=joint('clavicle')
    this.upper=joint('upper_arm')
    this.fore=joint('forearm')
    this.hand=joint('hand')
    this.handInverse.copy(this.hand.bone.quaternion).invert()
    this.foreInverse.copy(this.fore.bone.quaternion).invert()
    this.joints=[this.clavicle,this.upper,this.fore,this.hand]

    // The clear part of the near upright is 74 mm down from the hinge
    // when open. Work in that moving rail's coordinates, including when
    // the platform is partly folded or the worker turns with it in hand.
    const hold=side>0?holds.R_auxiliary:holds.L_auxiliary
    const fit=new FingerFit(),r=.032
    fit.origin.fromArray(hold.wrist).add(this.tmp.set(side*(r-.016),.012,-.002))
    fit.rotation.fromArray(hold.rotation)
    this.turn.setFromAxisAngle(up,-.32*side)
    this.socket.set(.235*side,-.074/Math.cos(.254),0).add(this.tmp.copy(fit.origin).applyQuaternion(this.turn))
    this.grip.multiplyQuaternions(this.turn,fit.rotation)
    // Fit once to the wide section. Retain the rig's resting fingers and
    // only blend toward the wrapped pose while the worker bears weight.
    const digits=new Map<string,{b:T.Bone,digit:Joint}>()
    for(const [name,q] of Object.entries(hold.fingers)){
      const bone=model.getObjectByName(name.replaceAll('.','')) as T.Bone
      if(!bone)continue
      const digit=new Joint(bone)
      this.joints.push(digit)
      const b=new T.Bone()
      b.position.copy(bone.position)
      b.quaternion.fromArray(q)
      digits.set(name,{b,digit})
    }
    if(digits.size===15)fit.wrap(digits,suffix,{pose:'auxiliary',thickness:r,p:new V(),q:new Q()},'ladder',1)
    for(const {b,digit} of digits.values())digit.target.copy(b.quaternion)
  }

  update(rail:T.Object3D|undefined,orientation:T.Quaternion,weight:number){
    if(!this.active&&!weight)return
    for(const j of this.joints)j.restore()
    this.active=false
    if(!rail||!weight)return

    const {upper,fore,hand,clavicle,shoulder,wrist,direction,elbow,neutral,tmp}=this
    const a=fore.bone.position.length(),b=hand.bone.position.length()
    wrist.copy(this.socket).applyMatrix4(rail.matrixWorld)
    upper.bone.getWorldPosition(shoulder)
    direction.subVectors(wrist,shoulder)
    const advance=Math.max(0,direction.length()-(a+b-.032))
    clavicle.target.copy(clavicle.base)
    if(advance>0){
      // Protract the shoulder on its own arc. The glove releases as
      // the hips rise past the first step, never stretching either bone.
      clavicle.bone.getWorldQuaternion(this.parent).invert()
      tmp.copy(direction).setLength(advance).applyQuaternion(this.parent).add(upper.bone.position).normalize()
      this.turn.setFromUnitVectors(direction.copy(upper.bone.position).normalize(),tmp)
      clavicle.target.multiply(this.rotation.identity().rotateTowards(this.turn,.55))
      clavicle.bone.quaternion.copy(clavicle.target)
      upper.bone.getWorldPosition(shoulder)
      direction.subVectors(wrist,shoulder)
    }
    const distance=direction.length()
    // During pickup and release, guide the wrist toward the rail even
    // before contact is possible. A distance gate would snap both arms
    // forward as the worker bends into the final few centimetres.
    const d=clamp(distance,Math.abs(a-b)+.004,a+b-.002)
    const along=(a*a+d*d-b*b)/(2*d),bend=Math.sqrt(Math.max(0,a*a-along*along))
    direction.normalize()
    wrist.copy(shoulder).addScaledVector(direction,d)
    hand.target.multiplyQuaternions(orientation,this.grip)
    neutral.multiplyQuaternions(hand.target,this.handInverse)
    elbow.copy(up).applyQuaternion(neutral).negate()
    elbow.add(tmp.set(.38*this.side,-.31,.08).applyQuaternion(orientation))
    elbow.addScaledVector(direction,-direction.dot(elbow)).setLength(bend)
      .addScaledVector(direction,along).add(shoulder)
    this.lower.setFromUnitVectors(tmp.copy(up).applyQuaternion(neutral),
      direction.subVectors(wrist,elbow).normalize()).multiply(neutral)
    neutral.multiplyQuaternions(this.lower,this.foreInverse)
    this.rotation.setFromUnitVectors(tmp.copy(up).applyQuaternion(neutral),
      direction.subVectors(elbow,shoulder).normalize()).multiply(neutral)
    upper.target.multiplyQuaternions(clavicle.bone.getWorldQuaternion(this.parent).invert(),this.rotation)
    fore.target.copy(this.rotation).invert().multiply(this.lower)
    hand.target.premultiply(this.lower.invert())
    for(const j of this.joints)j.blend(weight)
    this.active=true
  }
}

export class CrewLadderGrip {
  private arms:RailArm[]=[]
  private rail?:T.Object3D
  private orientation=new Q()
  constructor(model:T.Object3D){
    for(const side of [-1,1] as const){
      const suffix=side>0?'R':'L'
      if(['clavicle','upper_arm','forearm','hand'].every(name=>model.getObjectByName(name+suffix)))
        this.arms.push(new RailArm(model,side))
    }
  }
  pose(frame:T.Group,weight:number,step:number){
    if(this.rail?.parent!==frame)
      this.rail=frame.children.find(node=>node.name==='Flanged rails and three nonslip steps'&&node.position.z>0)
    const grip=clamp(weight,0,1)*(1-smoothstep(step,.55,1.42))
    if(grip&&this.rail)this.rail.getWorldQuaternion(this.orientation)
    for(const arm of this.arms)arm.update(this.rail,this.orientation,grip)
  }
}
