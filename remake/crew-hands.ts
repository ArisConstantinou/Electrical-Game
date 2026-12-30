import * as T from 'three'
import {buildTool,type Grip,type WorkingTool} from './tools'
import {batchCrewHammer} from './crew-batch'
import {CrewContact} from './crew-contact'
import {GloveHull} from './glove-hull'
import type {ToolClearance} from './tool-clearance'
import {TowerProp,handleHeight} from './tower-light'
import {BendProp} from './bend-stock'
import {SupplyHose} from './supply-hose'
import {cutStroke,makePipeCut} from './pipe-cut'
import {FingerFit} from './grasp'
import {loosePipe} from './installation'
import {finishTool} from './tool-finish'
import {release} from './site-kit'
import type {CrewPose} from './crew-task'
import holds from '../src/player/hammerGripPoses.json'

const V=T.Vector3,Q=T.Quaternion,up=new V(0,1,0)
const {clamp,smoothstep:smooth,damp}=T.MathUtils
const {sin,PI}=Math

// buildTool owns moving pivots and the update closure. Pose one template
// at a time and copy its transforms into each worker's independent clone.
// The expensive geometries, printed textures and materials stay shared.
type Template={tool:WorkingTool,nodes:T.Object3D[],users:number,cut?:ReturnType<typeof makePipeCut>}
const templates=new Map<string,Template>()
function nodes(root:T.Object3D,hammer:boolean){
  const list:T.Object3D[]=[]
  root.traverse(o=>{
    if(o===root)return
    if(!hammer||o.userData.hammerActuator)list.push(o)
    else if(o instanceof T.Mesh){
      // Static local transforms still inherit their moving parent's pose.
      o.updateMatrix()
      o.matrixAutoUpdate=false
    }
  })
  return list
}
class Prop{
  private source:Template
  private powder?:T.MeshStandardMaterial
  private hose?:{line:SupplyHose,mesh:T.Mesh,coupling:T.Object3D}
  private nodes:T.Object3D[]
  root:T.Group
  end=new V()
  constructor(readonly id:string){
    const hammer=id==='hammer'
    let source=templates.get(id)
    if(!source){
      const tool=buildTool(id)
      if(hammer)batchCrewHammer(tool.root)
      // Build the stock before indexing so each worker has independent
      // transforms and visibility for the held pipe and falling offcut.
      const cut=id==='cutter'?makePipeCut(tool):undefined
      templates.set(id,source={tool,nodes:nodes(tool.root,hammer),users:0,cut})
    }
    source.users++;this.source=source
    this.root=source.tool.root.clone()
    this.root.name='Apprentice / '+id
    this.nodes=nodes(this.root,hammer)
    if(id==='hose'){
      const mesh=this.root.getObjectByName('Hose · supply line') as T.Mesh
      const line=new SupplyHose()
      mesh.geometry=line.geometry
      mesh.add(line.shade)
      this.hose={mesh,line,coupling:this.root.getObjectByName('Hose · free coupling')!}
    }
    if(id==='shovel'){
      const load=this.root.getObjectByName('Sand · loose grains') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
      this.powder=load.material=load.material.clone()
    }
  }
  animate(p:CrewPose,pressure:number,time:number){
    const t=p.phase,{tool,nodes,cut}=this.source
    if(cut){
      const seconds=t*cutStroke.end
      tool.root.quaternion.copy(this.root.quaternion)
      cut(seconds)
      pressure=smooth(seconds,cutStroke.seated,cutStroke.closed)-smooth(seconds,cutStroke.reopen,.61)
    }
    const cement=p.action==='cement'||p.action==='tipCement'
    const tipping=p.action==='empty'||p.action==='tipCement'
    const digging=p.action==='scoop'||p.action==='cement'
    this.powder?.color.setHex(cement?0xb8bec3:0xffddaa)
    const toss=p.action==='bed'||p.action==='secure'
    const install=p.action==='fit'||p.action==='seat'
    tool.action({
      tool:this.id,time,moving:0,crouch:0,use:pressure>.2,pulse:pressure,
      distance:Math.hypot(p.target.x-p.x,p.target.z-p.z),grounded:true,tilt:0,
      roll:this.id==='hammer'?p.angle:0,level:p.angle*(1-pressure),
      // A point follows the paint. A 20 mm flat bit opens the box recess.
      gang:p.gang,placed:false,charge:pressure,bladeWidth:p.chisel ? .020 : .05,pointed:p.pointed,
      loaded:toss||p.action==='refill'?t<.7:p.action==='collect'&&t>=.7,
      flick:toss?Math.max(-1,(t-.7)*1.12+.145):-1,
      sand:tipping,dig:digging?smooth(t,.40,.96):0,
      tipOut:tipping?smooth(t,.42,.98):0
    },pressure)
    this.root.visible=tool.root.visible&&(!install||t<.70)
    for(let i=0;i<nodes.length;i++){
      const src=nodes[i],dst=this.nodes[i]
      dst.position.copy(src.position);dst.quaternion.copy(src.quaternion)
      dst.scale.copy(src.scale);dst.visible=src.visible
    }
    if(this.hose){
      // Clearance constrains the rigid nozzle. Route the flexible part in
      // the space below the resulting grip, separately from the housing.
      this.hose.mesh.visible=false
      this.hose.coupling.visible=false
    }
    this.end.copy(tool.end)
    return tool
  }
  connect(inlet:T.Vector3){
    if(!this.hose)return
    this.hose.line.update(this.root,inlet)
    this.hose.mesh.visible=true
  }
  dispose(){
    this.root.removeFromParent()
    this.powder?.dispose()
    this.hose?.line.dispose()
    if(--this.source.users===0){
      release(this.source.tool.root)
      templates.delete(this.id)
    }
  }
}

type Digit={b:T.Bone,rest:T.Quaternion}
class Reach{
  private clavicle:T.Bone
  private base:T.Quaternion
  private upper:T.Bone
  private fore:T.Bone
  private hand:T.Bone
  private fingers=new Map<string,Digit>()
  private pads=new FingerFit()
  private rest:T.Quaternion
  private handNeutral:T.Quaternion
  private foreNeutral:T.Quaternion
  private shoulderRest:T.Quaternion
  private swing=new Q()
  private idleUpper=new Q()
  private idleFore=new Q()
  private lastClavicle=new Q()
  private lastUpper=new Q()
  private lastFore=new Q()
  private lastHand=new Q()
  private socket=new Q()
  private palm=new Q()
  private neutral=new Q()
  private lowerQ=new Q()
  private upperQ=new Q()
  private parent=new Q()
  private turn=new Q()
  private wrist=new V()
  private shoulder=new V()
  private elbow=new V()
  private pole=new V()
  private ray=new V()
  private tmp=new V()
  private gripCentre=new V()
  private foreLength:number
  private upperLength:number
  private side:number
  private engaged=false
  private twist=0
  private raise=0
  private active=''
  readonly glove:GloveHull[]
  constructor(model:T.Object3D,private name:'R'|'L'){
    this.glove=[new GloveHull(model,name)]
    const bone=(id:string)=>model.getObjectByName(id+name) as T.Bone
    this.side=name==='R'?1:-1
    this.clavicle=bone('clavicle');this.base=this.clavicle.quaternion.clone()
    this.upper=bone('upper_arm');this.fore=bone('forearm');this.hand=bone('hand')
    this.upperLength=this.fore.position.length()
    this.foreLength=this.hand.position.length()
    this.rest=this.hand.quaternion.clone()
    this.handNeutral=this.rest.clone().invert()
    this.foreNeutral=this.fore.quaternion.clone().invert()
    this.shoulderRest=this.upper.quaternion.clone()
    for(const key of Object.keys(holds[name==='R'?'R_rear':'L_rear'].fingers)){
      const b=model.getObjectByName(key.replaceAll('.','')) as T.Bone
      this.fingers.set(key,{b,rest:b.quaternion.clone()})
    }
  }
  resetGrip(){
    this.active='';this.engaged=false;this.raise=0;this.twist=0
    this.clavicle.quaternion.copy(this.base)
    this.hand.quaternion.copy(this.rest)
    for(const {b,rest} of this.fingers.values())b.quaternion.copy(rest)
  }
  prepare(inv:T.Matrix4,basis:T.Quaternion){
    this.clavicle.quaternion.copy(this.base)
    this.upper.updateWorldMatrix(true,false)
    this.shoulder.setFromMatrixPosition(this.upper.matrixWorld).applyMatrix4(inv)
    this.upper.parent!.getWorldQuaternion(this.parent).premultiply(basis).invert()
    return this.shoulder.y
  }
  socketAt(prop:T.Group,g:Grip,twist:number){
    const hold=holds[(this.name+'_'+g.pose) as keyof typeof holds]
    this.socket.multiplyQuaternions(prop.quaternion,g.q)
    this.socket.multiply(this.turn.setFromAxisAngle(up,twist))
    this.gripCentre.copy(g.p).applyQuaternion(prop.quaternion).add(prop.position)
    this.pads.origin.fromArray(hold.wrist)
    this.pads.origin.x+=this.side*(g.thickness-(g.pose==='rear'?.017:.016))
    this.pads.origin.y+=.012;this.pads.origin.z-=.002
    this.pads.rotation.fromArray(hold.rotation)
    this.wrist.copy(this.pads.origin).applyQuaternion(this.socket).add(this.gripCentre)
    this.palm.multiplyQuaternions(this.socket,this.pads.rotation)
  }
  // Choose pronation about the spindle, avoiding sharp reversals when the
  // neutral elbow falls outside the sphere reached by the upper arm.
  grasp(prop:T.Group,g:Grip,tool:string,bias:number,dt:number){
    const fixed=tool==='rail'
    const limit=fixed?PI:tool==='box'||tool==='cutter'?.18:tool==='hammer'?.54:tool==='level'?.84:1.55
    const prev=tool===this.active?this.twist:bias
    let best=Infinity,choice=bias
    const straight=tool==='shovel'
    const guided=tool==='trowel'&&bias>0
    // A rotating fixture can supply its calibrated hand orientation.
    // Keep that continuous roll instead of selecting a new rail grip
    // every ten degrees as the rim moves.
    const roll=fixed?g.roll:undefined
    const steps=roll!==undefined?0:fixed?18:straight||guided?0:5
    for(let i=-steps;i<=steps;i++){
      const twist=roll??(steps?bias+limit*i/steps:guided?bias:(this.side>0?-1.03:-.62))
      this.socketAt(prop,g,twist)
      this.neutral.multiplyQuaternions(this.palm,this.handNeutral)
      this.pole.copy(up).applyQuaternion(this.neutral)
      this.elbow.copy(this.wrist).addScaledVector(this.pole,-this.foreLength)
      const score=Math.abs(this.elbow.distanceTo(this.shoulder)-this.upperLength)
        +Math.max(0,.132-this.side*this.elbow.x)+Math.max(0,this.elbow.y-this.shoulder.y+.02)*.32
        +Math.max(0,this.elbow.z-this.shoulder.z-.075)+.008*Math.abs(twist-bias)+.008*Math.abs(twist-prev)
        // The wrist stays on the driver's end of a rail. A power-tool
        // grip has the opposite thumb direction on this nearly horizontal bar.
        +(fixed?2*Math.max(0,this.gripCentre.z-this.wrist.z)+1.2*Math.max(0,this.wrist.y-this.elbow.y)
          +.8*Math.max(0,this.shoulder.z-this.elbow.z-.045):0)
      if(score<best){best=score;choice=twist}
    }
    this.twist=tool===this.active?damp(prev,choice,25,dt):choice
    this.active=tool
    this.socketAt(prop,g,this.twist)
    // Rotate the collarbone in its bind frame to reach the wall. The
    // shoulder remains on the original clavicle arc, even while kneeling.
    this.ray.subVectors(this.wrist,this.shoulder)
    // Each shoulder starts to lift as its own palm passes chest level.
    // The hand on a high auxiliary handle leads the trigger hand. Combine
    // this with forward reach on one clavicle arc, keeping both link
    // lengths and leaving the final prop constraint in charge of contact.
    this.raise=damp(this.raise,smooth(this.ray.y,-.045,.39),16,dt)
    const excess=Math.max(0,this.ray.length()-this.upperLength-this.foreLength+.034)
    if(excess>0||this.raise>.001){
      const offset=this.upper.position
      this.ray.setLength(excess)
      this.ray.y+=.057*this.raise
      this.ray.z-=.023*this.raise
      this.ray.applyQuaternion(this.parent)
      this.turn.setFromUnitVectors(this.tmp.copy(offset).normalize(),this.ray.add(offset).normalize())
      this.neutral.identity().rotateTowards(this.turn,.57)
      this.clavicle.quaternion.multiply(this.neutral)
      this.shoulder.add(this.tmp.copy(offset).applyQuaternion(this.neutral).sub(offset).applyQuaternion(this.turn.copy(this.parent).invert()))
      this.parent.premultiply(this.neutral.invert())
    }
    return this.twist
  }
  // Project the whole prop into reach of both fixed shoulder joints.
  // Never lengthen an arm or move a hand independently of its handle.
  constrain(prop:T.Group,g:Grip,twist:number){
    this.socketAt(prop,g,twist)
    this.ray.subVectors(this.wrist,this.shoulder)
    const span=this.ray.length(),limit=this.upperLength+this.foreLength-.004
    if(span>limit)prop.position.addScaledVector(this.ray,limit/span-1)
  }
  private candidate=new V()
  private radial=new V()
  private sample=new V()
  private clearance(model:T.Object3D,space:ToolClearance,elbow:T.Vector3){
    let gap=space.distance(this.sample.copy(elbow).applyMatrix4(model.matrixWorld))-.091
    if(gap<0||gap>.18)return gap
    this.sample.lerpVectors(elbow,this.wrist,.5).applyMatrix4(model.matrixWorld)
    return Math.min(gap,space.distance(this.sample)-.073)
  }
  pose(prop:T.Group,g:Grip,twist:number,tool:string,pressure:number,model:T.Object3D,space?:ToolClearance){
    this.socketAt(prop,g,twist)
    const a=this.upperLength,b=this.foreLength
    this.ray.subVectors(this.wrist,this.shoulder)
    const d=clamp(this.ray.length(),Math.abs(a-b)+.002,a+b-.0001)
    this.ray.normalize()
    const along=(a*a+d*d-b*b)/(2*d),radius=Math.sqrt(Math.max(0,a*a-along*along))
    this.neutral.multiplyQuaternions(this.palm,this.handNeutral)
    this.pole.copy(up).applyQuaternion(this.neutral).negate()
    this.pole.x+=this.side*.22;this.pole.y-=.28;this.pole.z+=.09
    // Keep the support elbow outside the ribs and under the high side
    // grip. Rotate around the shoulder-wrist axis, never pull on the hand.
    const manual=tool==='rail'||tool==='trowel'||tool==='shovel'||tool==='tower'
    if(manual){
      // A wrist can roll around the handle without turning the elbow in
      // towards the ribs. Use the outward half of the two-link solution.
      const forward=smooth(-this.ray.z,.13,.86)
      this.pole.set(this.side*(tool==='rail'?.58:.93),-.34-.79*forward,.74-.45*forward)
    }
    if(tool==='hammer'&&this.side<0){
      const raised=smooth(this.wrist.y-this.shoulder.y,-.035,.16)
      this.pole.x-=.33*raised
      this.pole.y-=.71*raised
      this.pole.z+=.05*raised
    }
    this.pole.addScaledVector(this.ray,-this.pole.dot(this.ray)).normalize()
    this.elbow.copy(this.shoulder).addScaledVector(this.ray,along).addScaledVector(this.pole,radius)
    // With both ends fixed the elbow can swivel about the shoulder-to-
    // wrist axis. Prefer the smallest clear turn in either direction.
    let gap=space?this.clearance(model,space,this.elbow):0
    if(space&&gap<0&&radius>.001){
      this.radial.crossVectors(this.ray,this.pole)
      for(let i=1;i<=32&&gap<0;i++){
        const angle=i*PI/32
        this.candidate.copy(this.shoulder).addScaledVector(this.ray,along)
          .addScaledVector(this.pole,radius*Math.cos(angle)).addScaledVector(this.radial,radius*sin(angle))
        const other=this.tmp.copy(this.candidate).addScaledVector(this.radial,-2*radius*sin(angle))
        const first=this.clearance(model,space,this.candidate),second=this.clearance(model,space,other)
        if(Math.max(first,second)>gap){
          this.elbow.copy(first>second?this.candidate:other)
          gap=Math.max(first,second)
        }
      }
    }
    this.lowerQ.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),
      this.ray.subVectors(this.wrist,this.elbow).normalize()).multiply(this.neutral)
    this.neutral.multiplyQuaternions(this.lowerQ,this.foreNeutral)
    this.upperQ.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),
      this.ray.subVectors(this.elbow,this.shoulder).normalize()).multiply(this.neutral)
    if(manual){
      // Split pronation across shoulder, forearm and wrist. Passing the
      // complete palm rotation up the chain folds the sleeve inside out.
      // Swing first, then limit twist on that same bone axis. Both end
      // positions and the final hand orientation stay fixed.
      this.neutral.copy(this.parent).invert().multiply(this.shoulderRest)
      this.swing.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),this.ray)
        .multiply(this.neutral).rotateTowards(this.upperQ,.48)
      this.upperQ.copy(this.swing)
      this.neutral.copy(this.foreNeutral).invert().premultiply(this.upperQ)
      this.ray.subVectors(this.wrist,this.elbow).normalize()
      this.swing.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),this.ray)
        .multiply(this.neutral).rotateTowards(this.lowerQ,1.08)
      this.lowerQ.copy(this.swing)
    }
    if(!this.engaged){
      this.idleUpper.copy(this.upper.quaternion);this.idleFore.copy(this.fore.quaternion)
    }
    this.upper.quaternion.multiplyQuaternions(this.parent,this.upperQ)
    this.fore.quaternion.copy(this.upperQ).invert().multiply(this.lowerQ)
    this.hand.quaternion.copy(this.lowerQ).invert().multiply(this.palm)
    const hold=holds[(this.name+'_'+g.pose) as keyof typeof holds]
    for(const [key,{b,rest}] of this.fingers){
      const squeeze=(tool==='hammer'||tool==='hose')&&key.startsWith('index.')?.11*(1-pressure):0
      b.quaternion.fromArray((hold.fingers as Record<string,number[]>)[key])
      b.quaternion.slerp(rest,clamp((g.thickness-.021)*10,-.12,.18)+squeeze)
    }
    this.pads.wrap(this.fingers,this.name,g,tool,pressure)
    if(g.brick){
      const free=1-g.brick.weight
      this.clavicle.quaternion.slerp(this.base,free)
      this.upper.quaternion.slerp(this.idleUpper,free)
      this.fore.quaternion.slerp(this.idleFore,free)
      this.hand.quaternion.slerp(this.rest,free)
      for(const {b,rest} of this.fingers.values())b.quaternion.slerp(rest,1-g.brick.curl)
    }
    this.lastClavicle.copy(this.clavicle.quaternion)
    this.lastUpper.copy(this.upper.quaternion);this.lastFore.copy(this.fore.quaternion)
    this.lastHand.copy(this.hand.quaternion);this.engaged=true
  }
  private empty=new T.Group()
  private rotation=new Q()
  // Redirect a swinging arm at the shoulder after the walking animation
  // and any release blend. No finger is moved independently of the palm.
  avoid(model:T.Object3D,space:ToolClearance){
    this.hand.getWorldPosition(this.wrist)
    if(space.distance(this.wrist)>.25)return
    for(let i=0;i<3;i++){
      this.empty.position.set(0,0,0)
      const d=space.resolve(this.empty,model,undefined,0,this.glove)
      if(!d)break
      this.shoulder.setFromMatrixPosition(this.upper.matrixWorld)
      this.ray.setFromMatrixPosition(this.hand.matrixWorld).sub(this.shoulder)
      this.tmp.copy(this.empty.position).applyQuaternion(model.quaternion)
      this.tmp.multiplyScalar(1+.012/d).add(this.ray).normalize()
      this.upper.parent!.getWorldQuaternion(this.rotation).invert()
      this.turn.setFromUnitVectors(this.ray.normalize().applyQuaternion(this.rotation),this.tmp.applyQuaternion(this.rotation))
      this.upper.quaternion.premultiply(this.turn)
    }
  }

  relax(dt:number){
    this.raise=damp(this.raise,0,16,dt)
    if(!this.engaged)return
    const blend=damp(0,1,24,dt)
    this.active=''
    // prepare() measures from the bind pose even if a two-handed tool
    // was just exchanged for a single grip. Release from the last lift.
    this.clavicle.quaternion.copy(this.lastClavicle.slerp(this.base,blend))
    // The walking controller supplies fresh arm angles before each step.
    // Standalone previews without a gait use the pose saved at pickup.
    if(this.upper.quaternion.angleTo(this.lastUpper)<1e-5)this.upper.quaternion.copy(this.idleUpper)
    if(this.fore.quaternion.angleTo(this.lastFore)<1e-5)this.fore.quaternion.copy(this.idleFore)
    this.upper.quaternion.copy(this.lastUpper.slerp(this.upper.quaternion,blend))
    this.fore.quaternion.copy(this.lastFore.slerp(this.fore.quaternion,blend))
    this.hand.quaternion.copy(this.lastHand.slerp(this.rest,blend))
    for(const {b,rest} of this.fingers.values())b.quaternion.slerp(rest,blend)
    if(this.lastHand.angleTo(this.rest)<.002){
      if(this.lastUpper.angleTo(this.idleUpper)<.003)this.upper.quaternion.copy(this.idleUpper)
      if(this.lastFore.angleTo(this.idleFore)<.003)this.fore.quaternion.copy(this.idleFore)
      this.clavicle.quaternion.copy(this.base);this.hand.quaternion.copy(this.rest)
      for(const {b,rest} of this.fingers.values())b.quaternion.copy(rest)
      this.engaged=false
    }
  }
}

// A short stream from the held tip to the real mouth of the mixer or
// pail. Reuse one draw call for water, dry ingredients and wet mortar.
class BatchStream{
  readonly mesh=new T.InstancedMesh(new T.CylinderGeometry(1,1,1,7,1,true),new T.MeshStandardMaterial(),10)
  private start=new V()
  private end=new V()
  private before=new V()
  private at=new V()
  private direction=new V()
  private matrix=new T.Matrix4()
  private rotation=new Q()
  private scale=new V()
  constructor(model:T.Object3D){
    this.mesh.name='Mixer · material transfer'
    this.mesh.frustumCulled=false
    this.mesh.raycast=()=>{}
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    model.add(this.mesh)
  }
  show(root:T.Group,tip:T.Vector3,p:CrewPose,inv:T.Matrix4,face:T.Quaternion,time:number){
    const water=p.action==='water',wet=p.action==='refill'
    const mat=this.mesh.material
    mat.color.setHex(water?0x9ed4ee:wet?0x99978c:p.action==='tipCement'?0xc5c1b9:0xe9be7e)
    mat.roughness=water?.16:wet?.53:.97
    this.mesh.visible=true
    root.localToWorld(this.start.copy(tip)).applyMatrix4(inv)
    this.end.copy(p.target).applyMatrix4(inv)
    this.end.add(this.direction.set(0,wet?-.078:-.092,wet?0:-.103).applyQuaternion(face))
    this.before.copy(this.start)
    for(let i=0;i<10;i++){
      const u=(i+1)/10
      this.at.lerpVectors(this.start,this.end,u)
      this.at.y+=(water?.032:.067)*u*(1-u)*4
      const length=this.direction.subVectors(this.at,this.before).length()
      if(length>0)this.rotation.setFromUnitVectors(up,this.direction.normalize())
      const radius=(water?.006:wet?.018:.025)*(1-.24*u+.086*sin(time*31-13*u))
      this.matrix.compose(this.before.lerp(this.at,.5),this.rotation,this.scale.set(radius,length+.002,radius))
      this.mesh.setMatrixAt(i,this.matrix)
      this.before.copy(this.at)
    }
    this.mesh.instanceMatrix.needsUpdate=true
  }
  dispose(){
    this.mesh.removeFromParent()
    release(this.mesh)
  }
}

export class CrewHands{
  private right:Reach
  private left:Reach
  private props=new Map<string,Prop|BendProp|TowerProp>()
  private active?:Prop|BendProp|TowerProp
  private flow?:BatchStream
  private run?:{path:T.Vector3[],group:T.Group}
  private inv=new T.Matrix4()
  private basis=new Q()
  private face=new Q()
  private offset=new V()
  private turn=new T.Euler(0,0,0,'YXZ')
  private time=0
  private lift=0
  private aim=new V()
  private edge=new V()
  private seat=new V()
  private contact:CrewContact
  private planted?:CrewPose
  private both:GloveHull[]
  constructor(private model:T.Object3D,private space:ToolClearance){
    this.right=new Reach(model,'R')
    this.left=new Reach(model,'L')
    this.both=[...this.right.glove,...this.left.glove]
    // Prepare the first heavy two-handed prop while assembling the worker.
    // Later workers clone its template, preserving independent motion.
    const hammer=new Prop('hammer')
    this.props.set('hammer',hammer)
    this.contact=new CrewContact(hammer.root)
  }
  get hammer(){return this.props.get('hammer')?.root}
  canFollow(p:CrewPose){
    return this.active?.id==='hammer'&&this.aim.distanceToSquared(p.target)<.26*.26
  }
  atAim(p:CrewPose){return this.active?.id==='hammer'&&this.aim.distanceToSquared(p.target)<.000001}
  onTarget(p:CrewPose){
    // Recovery may follow a newly exposed face away from the original
    // target. It can finish the stroke but never authorise another blow.
    if(p.chisel&&p.phase>.70)return this.canFollow(p)
    if(!this.atAim(p))return false
    if(!p.chisel)return this.edge.distanceToSquared(p.target)<.012*.012
    const tolerance=p.phase===.70 ? .0016 : .010
    return this.lift===1&&this.edge.distanceToSquared(this.seat)<tolerance*tolerance
  }
  strike(p:CrewPose){
    if(!p.chisel||p.phase!==.70||p!==this.planted||!this.onTarget(p)||!this.model.visible)return null
    return this.contact.strike(p.chisel)
  }
  // Sample an absolute time without inheriting aim, collarbone lift or
  // pronation from the frame before a seek. Fixed grips use the same arm
  // lengths, finger poses and elbow clearance as handheld tools.
  private fixture=new T.Group()
  sample(time:number,p:CrewPose|null,carrying=false,grips?:readonly Grip[]){
    this.right.resetGrip();this.left.resetGrip()
    if(p?.action==='chisel')this.aim.copy(p.target)
    this.time=time-1
    this.update(1,p,carrying,true)
    if(!grips?.length)return
    this.model.getWorldQuaternion(this.basis).invert()
    this.inv.copy(this.model.matrixWorld).invert()
    this.fixture.position.setFromMatrixPosition(this.inv)
    this.fixture.quaternion.copy(this.basis)
    for(let i=0;i<grips.length;i++){
      const rest=p?.action==='collect'
      const grip=grips[i],hand=i||rest?this.left:this.right
      const height=hand.prepare(this.inv,this.basis)
      if(rest)grip.p.y=Math.max(grip.p.y,height-.37)
      const roll=hand.grasp(this.fixture,grip,'rail',0,1)
      hand.pose(this.fixture,grip,roll,'rail',1,this.model)
    }
  }
  update(dt:number,p:CrewPose|null,carrying=false,staged=false){
    this.time+=dt
    this.planted=undefined
    if(this.flow)this.flow.mesh.visible=false
    if(this.run&&(p?.action!=='seat'||this.run.path!==p.pipe)){
      this.run.group.removeFromParent();release(this.run.group);this.run=undefined
    }
    if(this.active?.id!==p?.tool){
      this.active?.root.removeFromParent()
      this.active=undefined;this.lift=0
    }
    if(!p){
      this.right.relax(dt);this.left.relax(dt)
      this.right.avoid(this.model,this.space);this.left.avoid(this.model,this.space)
      return
    }
    let item=this.props.get(p.tool)
    if(!item){item=p.tool==='bendStock'?new BendProp():p.tool==='tower'?new TowerProp():new Prop(p.tool);this.props.set(p.tool,item)}
    const root=item.root,cut=p.action==='chisel'
    if(cut){
      // Move the cutting edge along the face in world space. A foot's
      // lift, body sway and the next percussion cycle must not reset it.
      const goal=p.chisel&&!p.traversing&&p.phase>.70?this.contact.afterImpact(p.chisel):p.target
      const gap=this.aim.distanceTo(goal)
      if(!this.active||gap<=dt*.85)this.aim.copy(goal)
      else if(gap>0)this.aim.lerp(goal,dt*.85/gap)
    }
    if(!this.active){this.model.add(root);this.active=item}
    this.model.getWorldQuaternion(this.basis).invert()
    this.inv.copy(this.model.matrixWorld).invert()
    // While shuffling, aim from the current torso, not the next footprint.
    // The local contact below already includes the unfinished turn.
    if(cut)this.face.identity()
    else this.face.setFromAxisAngle(up,p.yaw).premultiply(this.basis)
    const height=.5*(this.right.prepare(this.inv,this.basis)+this.left.prepare(this.inv,this.basis))
    const t=clamp(p.phase,0,1),beat=smooth(t,.23,.69)-smooth(t,.75,1)
    const touch=smooth(t,.41,.69)-smooth(t,.75,.98)
    const tool=item.animate(p,beat,this.time)
    root.position.copy(cut?this.aim:p.target).applyMatrix4(this.inv)
    if(carrying){
      // Hold the loaded tool relative to the walking body, never to the
      // destination on the other side of the station.
      this.face.identity()
      if(p.tool==='shovel')root.position.set(-.04,height-.39,-1.06)
      else root.position.set(.19,height-.28,-.48)
    }
    const dy=root.position.y-height,low=clamp((-dy-.075)*4,0,1)
    let x=0,y=0,z=.012,pitch=0,yaw=0,roll=0,r=0,l=0,tuck=0
    this.lift=Math.min(1,this.lift+dt*(p.tool==='hammer'?8.5:4.5))
    const carry=1-smooth(this.lift,0,1)
    switch(carrying?'carry':p.action){
      case 'carry':
        yaw=p.tool==='trowel'?1.43:.19;pitch=-.02
        if(p.tool==='shovel'){
          this.offset.copy(this.model.position).y+=height-.28
          tuck=staged?0:1-smooth(this.space.distance(this.offset),.46,1.28)
          yaw=.52+.36*tuck
          pitch=-.27-1.09*tuck
        }
        break
      case 'chisel':
        // Incline the long housing around the planted cutting edge. The
        // small percussion stroke is independent of the shoulder motion.
        yaw=clamp(.205-1.32*root.position.x,-.52,.83)
        pitch=clamp((dy+.08)*1.24,-.91,.58)+.31*smooth(dy,.60,1)
        pitch+=.089*smooth(dy,.28,.62)
        // Swing the motor out past the right temple as the tool rises.
        // Pivot on the bit before seating it and solving both grips.
        yaw+=.35*smooth(dy,.36,.78)
        // Feed along the wall normal below, independent of stance yaw.
        z=p.chisel?carry*.075:.001+.003*(1-touch)+carry*.075
        break
      case 'fit':
        z=p.tool==='db'?.15-.25*beat:.11-.144*beat;roll=p.angle*beat;y=low*.076*(1-beat)
        break
      case 'level':
        z=.073-.069*beat;roll=p.angle*(1-touch);y=low*.08*(1-beat)
        break
      case 'seat':
        z=.12-.13*beat;roll=p.angle
        if(p.pipe&&p.pipe.length>=2){
          // The moulded run is already in wall axes. Only its centre
          // section, held between the hands, inherits the prop's roll.
          y=low*.17*(1-beat)
          if(!this.run){
            this.run={path:p.pipe,group:loosePipe(p.pipe,false,false,undefined,p.pipeStock)}
            finishTool(this.run.group,'pvc')
            root.add(this.run.group)
          }
          this.run.group.rotation.z=-roll
          for(const child of root.children)child.visible=child===this.run.group
        }else y=clamp(-dy+.14,-.58,0)+low*.11
        r=roll<0?1.12*roll:-.18*roll;l=-.63*roll
        break
      case 'bendStock':
        y=.065*sin(PI*t);z=.062-.038*beat;roll=.08*sin(2*PI*t)
        break
      case 'bend':
        x=.045;y=.055+.11*low+.024*beat;z=.14-.04*beat;roll=.19*sin(2*PI*t);pitch=-.4*low
        break
      case 'cut':
        y=.035*(1-touch)+low*.12;z=.076-.05*beat;roll=-.20;pitch=-.31*low
        break
      case 'bed':case 'secure':{
        // Draw the loaded blade down and across the body. Roll the wrist
        // on the upstroke so mortar leaves the edge near phase .70.
        const snap=smooth(t,.54,.73)-smooth(t,.74,.98)
        x=-.044+.044*beat;y=-.043+.084*beat+.085*low
        z=.086-.074*beat;pitch=-.15-.14*snap-.53*low;yaw=1.27+.11*beat;roll=.05-.48*snap
        break
      }
      case 'mix':
        x=.08;y=-.13;z=.21;pitch=-.4;yaw=.22
        break
      case 'water':
        x=.04;y=.02+.034*beat+.07*low;z=.15-.077*beat
        pitch=clamp(dy*.62,-.52,.46);yaw=.156
        break
      case 'collect':
        // Enter point first, draw the flat through the bed and level the
        // loaded blade on the way back. The lip passes under the tang.
        yaw=1.43+.094*beat;pitch=-.12-.82*beat+.34*smooth(t,.54,.75)-.24*smooth(t,.79,1)
        x=-.094+.11*smooth(t,.45,.72);z=-.032+.046*smooth(t,.44,.74)
        y=Math.max(-.029-.117*Math.min(1,(p.target.y-.446)/.16),-.006+.116*sin(pitch))
        if(staged)y=Math.max(y,.447-p.target.y)
        break
      case 'refill':
        z=.09-.076*beat;y=.18-.12*beat;yaw=.23;pitch=-.26;roll=-1.24*beat
        break
      case 'scoop':case 'cement':{
        // Drive the toe straight along the shaft, then lever the socket
        // back and clear the rim before turning towards the mixer.
        const sack=p.action==='cement',drive=smooth(t,.22,.59),lift=smooth(t,.66,.995)
        const bite=sack?.055:.073
        pitch=(sack?-1.067:-1.097)-.041*(1-drive)+.55*lift
        yaw=.32+.16*lift
        z=.099-.129*drive-.054*lift
        y=.14-(.14+bite)*drive+(sack?.35:.435)*lift
        x=.044*(1-drive)
        break
      }
      case 'empty':case 'tipCement':
        yaw=.24;pitch=clamp((dy+.14)*.91,-.9,.61)
        roll=-.72*beat;y=.113*(1-beat);z=.058-.049*beat
        break
    }
    y-=.053*carry*(1-low);z+=.019*carry
    root.position.add(this.offset.set(x,y,z).applyQuaternion(this.face))
    root.quaternion.setFromEuler(this.turn.set(pitch,yaw,roll,'YXZ')).premultiply(this.face)
    if(!carrying&&(p.action==='scoop'||p.action==='cement')){
      const lift=smooth(t,.69,.998)
      // Lift by the D handle and sweep out, without drawing a metre
      // of shaft backwards through the driver as it levels.
      this.offset.copy(tool.right.p).applyQuaternion(root.quaternion)
      this.seat.set(.191,height-.122,-.247).sub(this.offset)
      root.position.lerp(this.seat,lift)
    }
    if(p.tool==='trowel'&&(carrying||p.action==='collect')){
      // Establish the hand first. The tool origin is at the far point
      // of the blade, 34 cm beyond the centre of the wooden handle.
      const dip=carrying?0:smooth(t,.015,.52)-smooth(t,.72,.99)
      this.offset.copy(tool.right.p).applyQuaternion(root.quaternion)
      // A loaded blade travels across the body. Roll the hand only as
      // the point dips, preserving a straight wrist on the walk.
      r=.81-.38*dip
      this.seat.set(.232,height-.257,-.37).sub(this.offset)
      root.position.lerp(this.seat,1-dip)
    }
    if(p.tool==='tower'){
      // Set the feet down before extending the telescope. Keep both
      // grips on the fixed chassis during the entire vertical travel.
      const down=carrying?0:smooth(t,0,.24)
      root.position.copy(p.target).applyMatrix4(this.inv)
      root.position.y-=handleHeight
      root.position.lerp(this.offset.set(0,Math.max(.115,height-handleHeight-.31),-.412),1-down)
      root.quaternion.identity().slerp(this.face,down)
    }
    if(carrying&&p.tool==='shovel'){
      // Pivot the long shaft around the D grip as the worker approaches a
      // return. Pushing the blade straight back would put the grip behind
      // the shoulder, so the reach constraint would undo the correction.
      this.offset.copy(tool.right.p).applyQuaternion(root.quaternion)
      root.position.set(.154-.056*tuck,height-.19+.14*tuck,-.221+.09*tuck).sub(this.offset)
    }
    if(cut&&p.chisel){
      this.contact.seat(p.chisel,this.inv,.00045+.003*(1-touch))
      this.seat.copy(item.end).applyQuaternion(root.quaternion).add(root.position).applyMatrix4(this.model.matrixWorld)
    }
    r=this.right.grasp(root,tool.right,p.tool,r,dt)
    if(tool.left)l=this.left.grasp(root,tool.left,p.tool,l,dt)
    const planted=p.tool==='tower'&&!carrying&&t>=.24
    for(let k=0;k<3&&!planted;k++){
      this.right.constrain(root,tool.right,r)
      if(tool.left)this.left.constrain(root,tool.left,l)
    }
    const face=!carrying&&(cut||p.action==='fit'||p.action==='seat')?
      p.chisel?.wall.spec.id??this.space.workFace(p.target,p.yaw):undefined
    const gloves=tool.left?this.both:this.right.glove
    // Keep the sockets on the prop, including on the way to the mixer.
    // Re-evaluate the measured cutting edge only after the final correction.
    // Watch places the stock on a moving trolley. Its contact geometry
    // is in the recorded frame, not at the live shift's mixer position.
    const scripted=staged&&(p.tool==='shovel'||p.tool==='trowel'||p.tool==='hose')
    const obstacle=scripted?undefined:this.space
    for(let pass=0;pass<3;pass++){
      this.right.pose(root,tool.right,r,p.tool,beat,this.model,obstacle)
      if(tool.left)this.left.pose(root,tool.left,l,p.tool,beat,this.model,obstacle)
      if(pass===2||planted||scripted||!this.space.resolve(root,this.model,undefined,0,gloves,face))break
      this.right.constrain(root,tool.right,r)
      if(tool.left)this.left.constrain(root,tool.left,l)
    }
    if(!tool.left){this.left.relax(dt);this.left.avoid(this.model,this.space)}
    if(p.inlet&&item instanceof Prop)item.connect(p.inlet)
    if(cut){
      this.edge.copy(item.end).applyQuaternion(root.quaternion).add(root.position).applyMatrix4(this.model.matrixWorld)
      if(p.phase===.70)this.planted=p
    }
    if(!carrying&&((p.action==='water'&&t>.24&&t<.77)||
        (['empty','tipCement','refill'].includes(p.action)&&t>.56&&t<.74))){
      this.flow??=new BatchStream(this.model)
      this.flow.show(root,item.end,p,this.inv,this.face,this.time)
    }
  }
  tipWorld(out:T.Vector3){
    if(!this.active)return this.model.getWorldPosition(out)
    return this.active.root.localToWorld(out.copy(this.active.end))
  }
  dispose(){
    this.active=undefined
    for(const item of this.props.values())item.dispose()
    this.props.clear()
    this.flow?.dispose();this.flow=undefined
    if(this.run){this.run.group.removeFromParent();release(this.run.group);this.run=undefined}
  }
}
