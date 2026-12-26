import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {buildTool,type Grip,type WorkingTool} from './tools'
import {FingerFit} from './grasp'
import {loosePipe} from './installation'
import {release} from './site-kit'
import type {CrewPose} from './crew-task'
import holds from '../src/player/hammerGripPoses.json'

const V=T.Vector3,Q=T.Quaternion,up=new V(0,1,0)
const {clamp,smoothstep:smooth,damp}=T.MathUtils
const {sin,PI}=Math

// buildTool owns moving pivots and the update closure. Pose one template
// at a time and copy its transforms into each worker's independent clone.
// The expensive geometries, printed textures and materials stay shared.
type Template={tool:WorkingTool,nodes:T.Object3D[],users:number}
const templates=new Map<string,Template>()
function nodes(root:T.Object3D){
  const list:T.Object3D[]=[]
  root.traverse(o=>{if(o!==root)list.push(o)})
  return list
}
class Prop{
  private source:Template
  private powder?:T.MeshStandardMaterial
  private nodes:T.Object3D[]
  root:T.Group
  end=new V()
  constructor(readonly id:string){
    let source=templates.get(id)
    if(!source){
      const tool=buildTool(id,true)
      templates.set(id,source={tool,nodes:nodes(tool.root),users:0})
    }
    source.users++;this.source=source
    this.root=source.tool.root.clone()
    this.root.name='Apprentice / '+id
    this.nodes=nodes(this.root)
    if(id==='shovel'){
      const load=this.root.getObjectByName('Sand · loose grains') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
      this.powder=load.material=load.material.clone()
    }
  }
  animate(p:CrewPose,pressure:number,time:number){
    const t=p.phase,{tool,nodes}=this.source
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
      gang:p.gang,placed:false,charge:pressure,bladeWidth:.05,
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
    this.end.copy(tool.end)
    return tool
  }
  dispose(){
    this.root.removeFromParent()
    this.powder?.dispose()
    if(--this.source.users===0){
      release(this.source.tool.root)
      templates.delete(this.id)
    }
  }
}

// The long first-person cord is static in the player's view. In a full
// body pose the flex must leave the strain relief, sag under gravity, then
// return under the inline coupling clipped to the right trouser pocket.
class HammerLead{
  readonly root=new T.Group()
  private plug=new T.Group()
  private pelvis:T.Object3D
  private points=Array.from({length:7},()=>new V())
  private curve=new T.CatmullRomCurve3(this.points)
  private rings=48
  private sides=12
  private shape=new T.BufferGeometry()
  private path=Array.from({length:this.rings+1},()=>new V())
  private normal=new V()
  private tangent=new V()
  private binormal=new V()
  private radial=new V()
  private section=Array.from({length:this.sides},(_,i)=>new T.Vector2(Math.cos(i*2*PI/this.sides),sin(i*2*PI/this.sides)))
  constructor(model:T.Object3D){
    this.pelvis=model.getObjectByName('pelvis')!
    this.root.name='Hammer · hanging flex'
    const jacket=new T.MeshStandardMaterial({color:0x15191b,roughness:.72})
    const grip=new T.MeshStandardMaterial({color:0x383c3d,roughness:.54})
    const band=new T.MeshStandardMaterial({color:0xb53f24,roughness:.55})
    const count=(this.rings+1)*this.sides,ids:number[]=[]
    for(const name of ['position','normal'])this.shape.setAttribute(name,new T.BufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage))
    for(let i=0;i<this.rings;i++)for(let j=0;j<this.sides;j++){
      const a=i*this.sides+j,b=i*this.sides+(j+1)%this.sides
      ids.push(a,b,a+this.sides,b,b+this.sides,a+this.sides)
    }
    this.shape.setIndex(ids)
    const hose=new T.Mesh(this.shape,jacket)
    hose.name='H07 · flexible lead';hose.frustumCulled=false
    const clip=new T.Mesh(new RoundedBoxGeometry(.043,.064,.053,2,.006),grip)
    const foot=new T.Mesh(new T.CylinderGeometry(.010,.016,.028,16),jacket)
    const ring=new T.Mesh(new T.CylinderGeometry(.016,.016,.008,16),band)
    foot.position.y=.008;ring.position.y=.020;clip.position.y=.054
    this.plug.add(clip,foot,ring);this.root.add(hose,this.plug)
    this.root.traverse(o=>{if(o instanceof T.Mesh){
      o.raycast=()=>{};o.castShadow=o.receiveShadow=true
    }})
  }
  update(tool:T.Group,inv:T.Matrix4){
    const [a,b,c,d,e,f,g]=this.points
    a.set(0,-.191,.712).applyQuaternion(tool.quaternion).add(tool.position)
    b.set(0,-.232,.712).applyQuaternion(tool.quaternion).add(tool.position)
    this.pelvis.updateWorldMatrix(true,false)
    g.set(-.211,.002,.048).applyMatrix4(this.pelvis.matrixWorld).applyMatrix4(inv)
    this.plug.position.copy(g)
    const sag=clamp(.39-.32*a.distanceTo(g),.115,.31)
    c.copy(b);c.x+=.043;c.y-=.088;c.z+=.022
    d.lerpVectors(b,g,.46);d.x=Math.max(d.x+.072,.263)
    d.y=Math.max(.083,Math.min(c.y,g.y)-sag)
    e.set(.292,d.y+.015,g.z-.018)
    f.set(g.x+.014,g.y-.067,g.z)
    const p=this.shape.attributes.position,n=this.shape.attributes.normal
    this.normal.set(1,0,0)
    for(let i=0;i<=this.rings;i++)this.curve.getPoint(i/this.rings,this.path[i])
    for(let i=0;i<=this.rings;i++){
      const centre=this.path[i]
      this.tangent.subVectors(this.path[Math.min(this.rings,i+1)],this.path[Math.max(i-1,0)]).normalize()
      this.binormal.crossVectors(this.tangent,this.normal).normalize()
      this.normal.crossVectors(this.binormal,this.tangent).normalize()
      for(let j=0;j<this.sides;j++){
        const at=i*this.sides+j,r=this.section[j]
        this.radial.copy(this.normal).multiplyScalar(r.x).addScaledVector(this.binormal,r.y)
        n.setXYZ(at,this.radial.x,this.radial.y,this.radial.z)
        this.radial.multiplyScalar(.0055).add(centre)
        p.setXYZ(at,this.radial.x,this.radial.y,this.radial.z)
      }
    }
    p.needsUpdate=n.needsUpdate=true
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
  private idleUpper=new Q()
  private idleFore=new Q()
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
  private active=''
  constructor(model:T.Object3D,private name:'R'|'L'){
    const bone=(id:string)=>model.getObjectByName(id+name) as T.Bone
    this.side=name==='R'?1:-1
    this.clavicle=bone('clavicle');this.base=this.clavicle.quaternion.clone()
    this.upper=bone('upper_arm');this.fore=bone('forearm');this.hand=bone('hand')
    this.upperLength=this.fore.position.length()
    this.foreLength=this.hand.position.length()
    this.rest=this.hand.quaternion.clone()
    this.handNeutral=this.rest.clone().invert()
    this.foreNeutral=this.fore.quaternion.clone().invert()
    for(const key of Object.keys(holds[name==='R'?'R_rear':'L_rear'].fingers)){
      const b=model.getObjectByName(key.replaceAll('.','')) as T.Bone
      this.fingers.set(key,{b,rest:b.quaternion.clone()})
    }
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
    const limit=tool==='box'||tool==='cutter'?.18:tool==='hammer'?.54:tool==='level'?.84:1.55
    const prev=tool===this.active?this.twist:bias
    let best=Infinity,choice=bias
    for(let i=-5;i<=5;i++){
      const twist=bias+limit*i/5
      this.socketAt(prop,g,twist)
      this.neutral.multiplyQuaternions(this.palm,this.handNeutral)
      this.pole.copy(up).applyQuaternion(this.neutral)
      this.elbow.copy(this.wrist).addScaledVector(this.pole,-this.foreLength)
      const score=Math.abs(this.elbow.distanceTo(this.shoulder)-this.upperLength)
        +Math.max(0,.132-this.side*this.elbow.x)+Math.max(0,this.elbow.y-this.shoulder.y+.02)*.32
        +Math.max(0,this.elbow.z-this.shoulder.z-.075)+.008*Math.abs(twist-bias)+.008*Math.abs(twist-prev)
      if(score<best){best=score;choice=twist}
    }
    this.twist=tool===this.active?damp(prev,choice,25,dt):choice
    this.active=tool
    this.socketAt(prop,g,this.twist)
    // Rotate the collarbone in its bind frame to reach the wall. The
    // shoulder remains on the original clavicle arc, even while kneeling.
    this.ray.subVectors(this.wrist,this.shoulder).applyQuaternion(this.parent)
    const excess=this.ray.length()-this.upperLength-this.foreLength+.034
    if(excess>0){
      const offset=this.upper.position
      this.turn.setFromUnitVectors(this.tmp.copy(offset).normalize(),this.ray.add(offset).normalize())
      this.neutral.identity().rotateTowards(this.turn,Math.min(.57,excess/offset.length()))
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
  pose(prop:T.Group,g:Grip,twist:number,tool:string,pressure:number){
    this.socketAt(prop,g,twist)
    const a=this.upperLength,b=this.foreLength
    this.ray.subVectors(this.wrist,this.shoulder)
    const d=clamp(this.ray.length(),Math.abs(a-b)+.002,a+b-.0001)
    this.ray.normalize()
    const along=(a*a+d*d-b*b)/(2*d),radius=Math.sqrt(Math.max(0,a*a-along*along))
    this.neutral.multiplyQuaternions(this.palm,this.handNeutral)
    this.pole.copy(up).applyQuaternion(this.neutral).negate()
    this.pole.x+=this.side*.22;this.pole.y-=.28;this.pole.z+=.09
    this.pole.addScaledVector(this.ray,-this.pole.dot(this.ray)).normalize()
    this.elbow.copy(this.shoulder).addScaledVector(this.ray,along).addScaledVector(this.pole,radius)
    this.lowerQ.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),
      this.ray.subVectors(this.wrist,this.elbow).normalize()).multiply(this.neutral)
    this.neutral.multiplyQuaternions(this.lowerQ,this.foreNeutral)
    this.upperQ.setFromUnitVectors(this.tmp.copy(up).applyQuaternion(this.neutral),
      this.ray.subVectors(this.elbow,this.shoulder).normalize()).multiply(this.neutral)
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
    this.lastUpper.copy(this.upper.quaternion);this.lastFore.copy(this.fore.quaternion)
    this.lastHand.copy(this.hand.quaternion);this.engaged=true
  }
  relax(dt:number){
    if(!this.engaged)return
    const blend=damp(0,1,24,dt)
    this.active='';this.clavicle.quaternion.slerp(this.base,blend)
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
  private props=new Map<string,Prop>()
  private active?:Prop
  private flex?:HammerLead
  private flow?:BatchStream
  private run?:{path:T.Vector3[],group:T.Group}
  private inv=new T.Matrix4()
  private basis=new Q()
  private face=new Q()
  private offset=new V()
  private turn=new T.Euler(0,0,0,'YXZ')
  private time=0
  private lift=0
  constructor(private model:T.Object3D){
    this.right=new Reach(model,'R')
    this.left=new Reach(model,'L')
    // Prepare the first heavy two-handed prop while assembling the worker.
    // Later workers clone its template, preserving independent motion.
    this.props.set('hammer',new Prop('hammer'))
    this.flex=new HammerLead(model)
  }
  get hammer(){return this.props.get('hammer')?.root}
  update(dt:number,p:CrewPose|null,carrying=false){
    this.time+=dt
    if(this.flow)this.flow.mesh.visible=false
    if(this.run&&(p?.action!=='seat'||this.run.path!==p.pipe)){
      this.run.group.removeFromParent();release(this.run.group);this.run=undefined
    }
    if(this.active?.id!==p?.tool){
      this.active?.root.removeFromParent()
      this.flex?.root.removeFromParent()
      this.active=undefined;this.lift=0
    }
    if(!p){
      this.right.relax(dt);this.left.relax(dt)
      return
    }
    let item=this.props.get(p.tool)
    if(!item){item=new Prop(p.tool);this.props.set(p.tool,item)}
    const root=item.root
    if(!this.active){this.model.add(root);this.active=item}
    this.model.getWorldQuaternion(this.basis).invert()
    this.inv.copy(this.model.matrixWorld).invert()
    this.face.setFromAxisAngle(up,p.yaw).premultiply(this.basis)
    const height=.5*(this.right.prepare(this.inv,this.basis)+this.left.prepare(this.inv,this.basis))
    const t=clamp(p.phase,0,1),beat=smooth(t,.23,.69)-smooth(t,.75,1)
    const touch=smooth(t,.41,.69)-smooth(t,.75,.98)
    const tool=item.animate(p,beat,this.time)
    root.position.copy(p.target).applyMatrix4(this.inv)
    if(carrying){
      // Hold the loaded tool relative to the walking body, never to the
      // destination on the other side of the station.
      this.face.identity()
      if(p.tool==='shovel')root.position.set(-.04,height-.39,-1.06)
      else root.position.set(.19,height-.28,-.48)
    }
    const dy=root.position.y-height,low=clamp((-dy-.075)*4,0,1)
    let x=0,y=0,z=.012,pitch=0,yaw=0,roll=0,r=0,l=0
    this.lift=Math.min(1,this.lift+dt*(p.tool==='hammer'?8.5:4.5))
    const carry=1-smooth(this.lift,0,1)
    switch(carrying?'carry':p.action){
      case 'carry':
        yaw=.19;pitch=p.tool==='shovel'?-.095:-.02
        break
      case 'chisel':
        // Incline the long housing around the planted cutting edge. The
        // small percussion stroke is independent of the shoulder motion.
        yaw=.205
        pitch=clamp((dy+.08)*1.24,-.64,1.04)
        z=.001+.006*(1-touch)+carry*.075
        break
      case 'fit':
        z=.11-.144*beat;roll=p.angle*beat;y=low*.076*(1-beat)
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
            this.run={path:p.pipe,group:loosePipe(p.pipe,false)}
            root.add(this.run.group)
          }
          this.run.group.rotation.z=-roll
          for(const child of root.children)child.visible=child===this.run.group
        }else y=clamp(-dy+.14,-.58,0)+low*.11
        r=roll<0?1.12*roll:-.18*roll;l=-.63*roll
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
        x=.041+.066*(1-beat);y=-.12+.128*beat+.08*low
        z=.19-.088*beat;pitch=-.045-.11*snap-.33*low;yaw=.94+.2*beat;roll=.05-.48*snap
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
        // Dip the point below the wet surface, lifting the handle clear of the lip.
        z=.234*(1-beat)-.053*beat;y=.355*(1-beat)-.05*beat;yaw=.18;pitch=-.42-.33*beat
        break
      case 'refill':
        z=.09-.076*beat;y=.18-.12*beat;yaw=.23;pitch=-.26;roll=-1.24*beat
        break
      case 'scoop':case 'cement':case 'empty':case 'tipCement':{
        const pour=p.action==='empty'||p.action==='tipCement'?beat:0
        yaw=.24;pitch=clamp((dy+.14)*.91,-.9,.61)
        roll=-.72*pour;y=.113*(1-beat);z=.114-.105*beat
        if(p.action==='empty'||p.action==='tipCement')z-=.056*(1-beat)
        break
      }
    }
    y-=.053*carry*(1-low);z+=.019*carry
    root.position.add(this.offset.set(x,y,z).applyQuaternion(this.face))
    root.quaternion.setFromEuler(this.turn.set(pitch,yaw,roll,'YXZ')).premultiply(this.face)
    r=this.right.grasp(root,tool.right,p.tool,r,dt)
    if(tool.left)l=this.left.grasp(root,tool.left,p.tool,l,dt)
    for(let k=0;k<3;k++){
      this.right.constrain(root,tool.right,r)
      if(tool.left)this.left.constrain(root,tool.left,l)
    }
    this.right.pose(root,tool.right,r,p.tool,beat)
    if(tool.left)this.left.pose(root,tool.left,l,p.tool,beat)
    else this.left.relax(dt)
    if(!carrying&&((p.action==='water'&&t>.24&&t<.77)||
        (['empty','tipCement','refill'].includes(p.action)&&t>.56&&t<.74))){
      this.flow??=new BatchStream(this.model)
      this.flow.show(root,item.end,p,this.inv,this.face,this.time)
    }
    if(p.tool==='hammer'){
      this.flex??=new HammerLead(this.model)
      if(!this.flex.root.parent)this.model.add(this.flex.root)
      this.flex.update(root,this.inv)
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
    if(this.flex){this.flex.root.removeFromParent();release(this.flex.root);this.flex=undefined}
  }
}
