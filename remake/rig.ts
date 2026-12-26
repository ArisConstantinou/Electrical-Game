import * as T from 'three'
import {FingerFit} from './grasp'
import {ToolClearance} from './tool-clearance'
import {fitWorkwear} from './workwear'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import holds from '../src/player/hammerGripPoses.json'
import { buildTool, type Grip, type ToolInput, type WorkingTool } from './tools'

const V=T.Vector3, Q=T.Quaternion, clamp=T.MathUtils.clamp
const Y=new V(0,1,0)
const smooth=(a:number,b:number,x:number)=>T.MathUtils.smoothstep(x,a,b)
const damp=(a:number,b:number,rate:number,dt:number)=>T.MathUtils.damp(a,b,rate,dt)

// Work in view space, with the original upper arm, forearm and finger lengths.
// The wrist is a hard socket on the tool. A two-link elbow solves around an
// outward pole, and the shoulder follows reach instead of stretching the bones.
class Arm {
  private pads=new FingerFit()
  readonly upper:T.Bone
  readonly fore:T.Bone
  readonly hand:T.Bone
  readonly upperLength:number
  readonly foreLength:number
  readonly carrier:T.Matrix4
  readonly parentRotation:T.Quaternion
  readonly handNeutral:T.Quaternion
  readonly elbowNeutral:T.Quaternion
  readonly fingers=new Map<string,{b:T.Bone,rest:T.Quaternion}>()
  readonly axis=new V()
  readonly elbow=new V()
  readonly wrist=new V()
  readonly shoulder=new V()
  readonly pole=new V()
  readonly neutral=new Q()
  readonly turn=new Q()
  readonly upperQ=new Q()
  readonly foreQ=new Q()
  readonly handQ=new Q()
  readonly socket=new Q()
  readonly aim=new V()
  constructor(bones:Map<string,T.Bone>,readonly side:'R'|'L') {
    this.upper=bones.get('upper_arm.'+side)!
    this.fore=bones.get('forearm.'+side)!
    this.hand=bones.get('hand.'+side)!
    this.upperLength=this.fore.position.length()
    this.foreLength=this.hand.position.length()
    this.carrier=this.upper.parent!.matrixWorld.clone().invert()
    this.parentRotation=this.upper.parent!.getWorldQuaternion(new Q()).invert()
    this.handNeutral=this.hand.quaternion.clone().normalize().invert()
    this.elbowNeutral=this.fore.quaternion.clone().normalize().invert()
    for(const n of Object.keys(holds[(side+'_rear') as keyof typeof holds].fingers)) {
      const b=bones.get(n)!
      this.fingers.set(n,{b,rest:b.quaternion.clone()})
    }
  }

  private align(out:T.Quaternion,reference:T.Quaternion,to:T.Vector3,from:T.Vector3) {
    this.aim.copy(to).sub(from).normalize()
    this.turn.setFromUnitVectors(this.axis.copy(Y).applyQuaternion(reference),this.aim)
    out.multiplyQuaternions(this.turn,reference).normalize()
  }

  pose(model:T.Group,g:Grip,input:ToolInput,pressure:number,swing:number,down:number) {
    const s=this.side==='R'?1:-1
    const hold=holds[(this.side+'_'+g.pose) as keyof typeof holds]
    this.socket.multiplyQuaternions(model.quaternion,g.q)
    // Pronation is around the spindle. Keep the centre constrained when
    // the hammer swings obliquely or the worker rolls the PVC upright.
    let turn=0
    if(input.tool==='hammer'){
      const depth=this.axis.set(0,0,1).applyQuaternion(model.quaternion).z
      turn=-(s>0?1.69:1.75)*(1-smooth(.26,s>0?.96:.81,depth))
    }else if(input.tool==='pvc'){
      const roll=model.rotation.z
      turn=s>0?(roll<0?1.12*roll:-.18*roll):-.63*roll
    }
    if(turn)this.socket.multiply(this.turn.setFromAxisAngle(Y,turn))
    this.wrist.fromArray(hold.wrist)
    // The scan's middle knuckle is at y=0. Centre all four fingers
    // on each usable length, including the recess inside a D handle.
    this.wrist.y+=.012
    this.wrist.x+=s*(g.thickness-(g.pose==='rear'?.017:.016))
    this.wrist.z-=.002
    this.pads.origin.copy(this.wrist)
    this.wrist.applyQuaternion(this.socket).add(this.aim.copy(g.p).applyQuaternion(model.quaternion)).add(model.position)
    this.pads.rotation.fromArray(hold.rotation)
    this.handQ.multiplyQuaternions(this.socket,this.pads.rotation)
    this.shoulder.set(s*(.19+.016*down),-.205-.024*input.crouch-.03*down,.055+s*swing*.013)
    if(input.tool==='hammer'){
      // Fold the stance back as the head leans in, keeping the elbows
      // behind the handles without rotating the chisel away from the aim.
      this.shoulder.z+=clamp(.956+model.position.z,0,.75)
    }
    const foreRest=this.neutral.multiplyQuaternions(this.handQ,this.handNeutral)
    // The neutral hand determines a preferred elbow. Allow clavicle
    // protraction before solving the two fixed segments. This prevents
    // forcing all of the reach error into a bend at the wrist.
    this.pole.copy(Y).applyQuaternion(foreRest).negate()
    this.elbow.copy(this.wrist).addScaledVector(this.pole,this.foreLength)
    this.elbow.x=s*Math.max(.151,s*this.elbow.x)
    this.elbow.y=Math.min(-.20-.06*down,this.elbow.y)
    this.elbow.z=Math.min(input.tool==='hammer'?this.shoulder.z+.041:.096,this.elbow.z)
    this.pole.subVectors(this.elbow,this.wrist).normalize()
    this.elbow.copy(this.wrist).addScaledVector(this.pole,this.foreLength)
    this.aim.subVectors(this.elbow,this.shoulder)
    const gap=this.aim.length()-this.upperLength
    this.shoulder.addScaledVector(this.aim.normalize(),clamp(gap*.85,-.071,.11))
    this.axis.subVectors(this.wrist,this.shoulder)
    const span=this.axis.length()
    this.axis.normalize()
    const l=this.upperLength, r=this.foreLength
    const d=clamp(span,Math.abs(l-r)+.045,l+r-.009)
    this.shoulder.addScaledVector(this.axis,span-d)
    const advance=(d*d+l*l-r*r)/(2*d)
    const bend=Math.sqrt(Math.max(0,l*l-advance*advance))
    // Favour a straight wrist while keeping the elbow below the shoulder.
    this.pole.x+=s*.086
    this.pole.y-=.107
    this.pole.z+=.018
    this.pole.addScaledVector(this.axis,-this.axis.dot(this.pole)).normalize()
    this.elbow.copy(this.shoulder).addScaledVector(this.axis,advance).addScaledVector(this.pole,bend)
    this.align(this.foreQ,foreRest,this.wrist,this.elbow)
    // At very close contact, draw the shoulder round the ribcage
    // instead of folding a wrist back on itself. Keep both bone lengths.
    const strain=this.foreQ.angleTo(foreRest)
    if(strain>.62){
      this.foreQ.slerp(foreRest,Math.min(.50,strain-.62)/strain)
      this.elbow.copy(this.wrist).addScaledVector(this.axis.copy(Y).applyQuaternion(this.foreQ),-r)
      this.aim.subVectors(this.shoulder,this.elbow).normalize()
      this.shoulder.copy(this.elbow).addScaledVector(this.aim,l)
    }
    this.neutral.multiplyQuaternions(this.foreQ,this.elbowNeutral)
    this.align(this.upperQ,this.neutral,this.elbow,this.shoulder)
    this.upper.position.copy(this.shoulder).applyMatrix4(this.carrier)
    this.upper.quaternion.multiplyQuaternions(this.parentRotation,this.upperQ)
    this.fore.quaternion.copy(this.upperQ).invert().multiply(this.foreQ)
    this.hand.quaternion.copy(this.foreQ).invert().multiply(this.handQ)
    for (const [name,{b,rest}] of this.fingers) {
      b.quaternion.fromArray((hold.fingers as Record<string,number[]>)[name])
      const index=name.startsWith('index.')
      const trigger=s===1&&['hammer','drill','driver','hose','spray'].includes(input.tool)
      let spread=clamp((g.thickness-.021)*10,-.12,.18)
      if(index&&trigger)spread+=(1-pressure)*.11
      if(input.tool==='cutter')spread+=.10*(1-pressure)
      if(input.tool==='box'&&input.placed)spread=.76
      if(model.name==='Resting hand')spread=.63
      b.quaternion.slerp(rest,spread)
    }
    if(model.name!=='Resting hand')this.pads.wrap(this.fingers,this.side,g,input.tool,pressure)
  }
}

function isolateArms(scene:T.Group) {
  const bones=new Map<string,T.Bone>()
  const boneName=(s:string)=>s.replace(/(thumb|index|middle|ring|little)(0[1-3])([LR])$/,'$1.$2.$3').replace(/^(upper_arm|forearm|hand)([LR])$/,'$1.$2')
  scene.updateMatrixWorld(true)
  scene.traverse(o=>{
    if(o instanceof T.Bone)bones.set(boneName(o.name),o)
    if(!(o instanceof T.Mesh)) return
    if(!(o instanceof T.SkinnedMesh)){o.visible=false;return}
    const geo=o.geometry as T.BufferGeometry
    const joints=geo.getAttribute('skinIndex'), weights=geo.getAttribute('skinWeight')
    const armJoint=o.skeleton.bones.map((b:T.Bone)=>/^(upper_arm|forearm|hand|thumb|index|middle|ring|little)/.test(b.name))
    const valid=new Uint8Array(joints.count)
    // Keep only arm triangles and renormalise the shoulder seam. This prevents
    // torso vertices from pulling the sleeves through the near clipping plane.
    const normalized=new T.Float32BufferAttribute(new Float32Array(joints.count*4),4)
    for(let i=0;i<joints.count;i++) {
      let sum=0
      for(let j=0;j<4;j++) if(armJoint[joints.getComponent(i,j)]) sum+=weights.getComponent(i,j)
      if(sum<.63)continue
      valid[i]=1
      for(let j=0;j<4;j++) if(armJoint[joints.getComponent(i,j)]) normalized.setComponent(i,j,weights.getComponent(i,j)/sum)
    }
    const ids=geo.index?.array
    const kept:number[]=[]
    for(let i=0;i<(ids?.length??joints.count);i+=3) {
      const a=ids?.[i]??i,b=ids?.[i+1]??i+1,c=ids?.[i+2]??i+2
      if(valid[a]&&valid[b]&&valid[c])kept.push(a,b,c)
    }
    if(!kept.length){o.visible=false;return}
    geo.setIndex(kept)
    geo.setAttribute('skinWeight',normalized)
    o.raycast=()=>{}
    o.frustumCulled=false
    o.castShadow=true
    o.receiveShadow=true
  })
  return [new Arm(bones,'R'),new Arm(bones,'L')]
}

function release(g:T.Object3D) {
  const materials=new Set<T.Material>(),textures=new Set<T.Texture>()
  const skeletons=new Set<T.Skeleton>()
  g.traverse(o=>{
    if(o instanceof T.SkinnedMesh)skeletons.add(o.skeleton)
    if(!(o instanceof T.Mesh))return
    o.geometry.dispose()
    for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m)
  })
  for(const m of materials) {
    for(const x of Object.values(m))if(x instanceof T.Texture)textures.add(x)
    m.dispose()
  }
  for(const map of textures)map.dispose()
  for(const s of skeletons)s.dispose()
  g.removeFromParent()
}

const relaxed:Grip={p:new V(),q:new Q().setFromEuler(new T.Euler(-.94,-.32,-.32)),pose:'auxiliary',thickness:.031}

export class WorkerRig {
  readonly group=new T.Group()
  readonly ready:Promise<void>
  private arms:Arm[]=[]
  private models=new Map<string,WorkingTool>()
  private current?:WorkingTool
  private active=''
  private pressure=0
  private gait=0
  private speed=0
  private lift=0
  private swap=0
  private kick=0
  private lastPulse=0
  private landing=0
  private grounded=true
  private dead=false
  private free=new T.Group()
  private normal=new V()
  private faceNormal=new V()
  private relative=new Q()
  private workingPoint=new V()
  readonly clearance=new ToolClearance()
  atSurface=false
  private anchor=new V()
  private target=new V()
  private turn=new T.Euler(0,0,0,'YXZ')
  private lastInput?:ToolInput
  private scoop=0
  private unload=0
  private carried=false

  constructor(private camera:T.PerspectiveCamera) {
    this.group.name='Working arms and tools'
    this.free.name='Resting hand'
    camera.add(this.group)
    this.ready=new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'assets/worker/worker.glb').then(({scene})=>{
      if(this.dead){release(scene);return}
      this.arms=isolateArms(scene)
      if(!this.current)this.equip('hammer')
      fitWorkwear(scene)
      this.fitEye(scene)
      this.group.add(scene)
      scene.name='Skinned work gloves and sleeves'
      if(this.lastInput)this.update(0,this.lastInput)
    })
    this.ready.catch(e=>console.error('Worker arms failed to initialise',e))
  }

  // Parallel off-axis perspective for the first-person meshes only. In
  // view space the second eye is displaced by (offset * convergence depth).
  // The frustum meets the sight at the true tip depth. Shadows, collision,
  // bone transforms and the world's camera remain untouched.
  private parallax={value:new V()}
  private frameAngle?:number
  private eyeAdvance={value:0}
  private fitEye(root:T.Object3D){
    const materials=new Set<T.Material>()
    root.traverse(o=>{
      if(!(o instanceof T.Mesh))return
      o.frustumCulled=false
      for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m)
    })
    for(const material of materials){
      const compile=material.onBeforeCompile.bind(material)
      const key=material.customProgramCacheKey()+'/worker-eye'
      material.customProgramCacheKey=()=>key
      material.onBeforeCompile=(shader,renderer)=>{
        compile(shader,renderer)
        shader.uniforms.workerEye=this.parallax
        shader.uniforms.workerAdvance=this.eyeAdvance
        shader.vertexShader='uniform vec3 workerEye; uniform float workerAdvance;\n'+shader.vertexShader.replace('#include <project_vertex>',`
          #include <project_vertex>
          gl_Position.xy += vec2(projectionMatrix[0][0],projectionMatrix[1][1])
                          * workerEye.xy * (mvPosition.z - workerEye.z);
          // A single perspective for the gloves, sleeves and entire tool.
          // Move its near plane with the eye to preserve depth at the
          // cutting edge and correct interpolation on the housing.
          if (workerAdvance > 0.) {
            float depth = gl_Position.w - workerAdvance;
            float scale = 1. + workerAdvance / workerEye.z;
            gl_Position.xy /= 1. + .85 * workerAdvance;
            gl_Position.zw = vec2(-projectionMatrix[2][2] * depth + projectionMatrix[3][2] * scale, depth);
          }
        `)
      }
    }
  }

  private equip(id:string) {
    if(this.current) this.current.root.removeFromParent()
    if(!this.models.has(id)){
      const tool=buildTool(id)
      if(id==='hammer')this.fitEye(tool.root)
      this.models.set(id,tool)
    }
    this.current=this.models.get(id)!
    this.group.add(this.current.root)
    this.active=id
    this.pressure=0
    this.kick=0
    this.lastPulse=0
    this.lift=0
  }

  update(dt:number,s:ToolInput) {
    this.atSurface=false
    if(this.dead)return
    this.lastInput=s
    const t=s.time
    if(!this.current)this.equip(s.tool)
    const swapping=this.active!==s.tool
    if(s.tool==='shovel'&&!!s.sand!==this.carried&&!swapping){
      this.scoop=s.sand?.001:0
      this.unload=s.sand?0:.001
    }
    this.carried=!!s.sand
    if(this.scoop>0)this.scoop=this.scoop+dt>=.93?0:this.scoop+dt
    if(this.unload>0)this.unload=this.unload+dt>=.82?0:this.unload+dt
    this.swap=clamp(this.swap+dt*(swapping?8:-6.6),0,1)
    if(this.swap>=1&&swapping)this.equip(s.tool)
    const item=this.current!
    const id=this.active
    if(s.tool!==id)s={...s,tool:id,use:false,placed:false,seat:undefined,charge:0,pulse:0}
    const hammer=id==='hammer', shovel=id==='shovel', drill=id==='drill'||id==='driver', grinder=id==='grinder'
    const range=shovel?1.48:drill?.86:grinder?.84:id==='trowel'?.85:.675
    const minReach=shovel?1.08:drill||grinder?.42:.22
    const contact=Number.isFinite(s.distance)&&s.distance>=minReach&&s.distance<=range
    const pressure=s.use&&!swapping
    const reach=s.distance
    const pulse=swapping?0:clamp(s.pulse,0,1)
    const hit=pulse>this.lastPulse+.05
    this.lastPulse=pulse
    if(hit&&!hammer)this.kick=1
    this.kick=damp(this.kick,0,20,dt)
    this.pressure=damp(this.pressure,pressure?1:0,pressure?28:15,dt)
    this.speed=damp(this.speed,clamp(s.moving,0,1),12,dt)
    this.gait+=dt*(7+3*this.speed)*this.speed
    if(!this.grounded&&s.grounded)this.landing=1
    this.grounded=s.grounded
    this.landing=damp(this.landing,0,13,dt)
    const swing=Math.sin(this.gait)*this.speed
    const step=Math.sin(this.gait*2)*this.speed
    const idle=Math.sin(t*1.94)
    const down=smooth(0,1,this.swap)
    const narrow=clamp(1-this.camera.aspect,0,.62)
    const load=hammer||shovel?1:.6
    const crouch=s.crouch*.008
    const drop=down*.52+this.landing*.045+(s.grounded?0:.044)
    const anticipate=id==='trowel'?clamp(s.charge,0,1):0
    const sheet=id==='box'||id==='level'
    const direct=hammer||shovel||drill||grinder||sheet||id==='trowel'||id==='cutter'
    const wanted=contact&&direct ? (pressure||hit?1:(1-smooth(range-.18,range,s.distance))*.70):0
    this.lift=damp(this.lift,wanted,pressure?26:13,dt)
    if(hit&&!hammer&&direct&&contact)this.lift=1
    const raised=smooth(0,1,this.lift)
    const rest=hammer?1.065:shovel?1.34:drill?(id==='driver'?.62:.736):grinder?.645:id==='trowel'?.64:id==='level'?.54:.465
    const yaw=hammer?.268:shovel?.21:drill?.21:grinder?.145:id==='box'?-.17:id==='trowel'?.32:.07
    const pitch=hammer?.24:shovel?.17:drill?.145:id==='trowel'?.13:grinder?.022:.04
    const recoil=this.kick*.013
    const cant=hammer?.24*clamp(s.tilt,-1,1):0
    const x=(hammer?.056:shovel?.065:id==='level'?.008:id==='spring'?.039:drill?.09:grinder?.065:id==='box'?.125:.126)*(1-narrow)
    const y=hammer?-.068:shovel?-.078:drill?-.066:id==='level'?-.133:id==='spring'?-.078:id==='spray'?-.038:grinder?-.114:-.106
    const sway=.013*swing+.002*idle*load
    this.anchor.set(x+sway,y+crouch+.010*step+.0035*idle*load,-rest+.012*step)
    if(id==='spray'||id==='hose')this.anchor.addScaledVector(this.target.set(-.048,.020,-.054),this.pressure)
    if(contact&&direct)this.anchor.z=Math.max(this.anchor.z,-reach+.025)
    this.target.set(0,0,-Math.min(range,Math.max(minReach,reach)))
    this.anchor.lerp(this.target,raised)
    this.anchor.y-=drop
    this.anchor.z+=down*.065
    this.turn.set(
      pitch+cant+.7*drop+.055*anticipate+(1-raised)*.016*step+recoil,
      yaw*(1-narrow*.49)+(1-raised)*.024*swing,
      (id==='level'?(s.level??s.roll):id==='cutter'?-.19:-.035)+.18*down+(1-raised)*.014*swing+(hammer?recoil:0),
      'YXZ')
    item.root.rotation.copy(this.turn)
    item.root.visible=true
    this.parallax.value.set(0,0,0)
    this.eyeAdvance.value=0
    if(hammer&&s.contactPose){
      const eye=s.contactPose.eyeOffset
      // Follow the physical cutting angle immediately. Ease the separate
      // eye framing through corners and holes without sweeping the chuck
      // across the reticle or restarting the pose on trigger release.
      const shaft=this.target.set(0,0,1).applyQuaternion(s.contactPose.rotation)
      const x=shaft.x/shaft.z,y=shaft.y/shaft.z
      const angle=Math.atan2(eye.x+x,-eye.y-y)
      const radius=Math.hypot(eye.x+x,eye.y+y)
      const prior=this.frameAngle??angle
      this.frameAngle=prior+Math.atan2(Math.sin(angle-prior),Math.cos(angle-prior))*(1-Math.exp(-dt*17))
      this.parallax.value.set(radius*Math.sin(this.frameAngle)-x,-radius*Math.cos(this.frameAngle)-y,s.contactPose.position.z)
      this.eyeAdvance.value=Math.max(0,-s.contactPose.position.z-.994)
      // The collision solver owns both the nose and the housing. The
      // independent internal striker never contributes a camera impulse.
      this.anchor.copy(s.contactPose.position)
      item.root.quaternion.copy(s.contactPose.rotation)
      item.root.visible=s.contactPose.visible
    }
    if(drill&&reach<.55){
      // Fold the rear of the tool out beside the camera at very close range.
      const close=1-smooth(.22,.55,reach)
      item.root.rotation.set(.145+.32*close+.62*drop,.21+.84*close,-.035-.16*close,'YXZ')
      if(reach<minReach)this.anchor.lerp(this.target.set(.008,-.072-drop,-reach+.044),1-smooth(.29,minReach,reach))
    }
    if(grinder){
      // Cant the battery away from the sight line while leaving the blade
      // and both hand anchors in one rigid frame. Roll presents the auxiliary
      // lug to the left hand and keeps the motor over the guarded half.
      const close=1-smooth(.34,.79,reach)
      const reachBlend=contact?raised:0
      const pitch=.29+.42*close+.24*drop
      const yaw=.37+.47*close+.02*swing
      item.root.rotation.set(pitch,yaw,1.40+.04*swing,'YXZ')
      const tip=this.target.set(.015+sway,-.072-drop-.09*close,-Math.min(.67,Math.max(.32,reach-.048)))
      this.anchor.copy(tip)
      if(Number.isFinite(reach)){
        const n=this.normal
        if(s.wallYaw!==undefined){
          n.set(Math.sin(s.wallYaw),0,Math.cos(s.wallYaw)).applyQuaternion(this.relative.copy(this.camera.quaternion).invert())
          if(n.z<0)n.negate()
        }else n.set(0,0,1)
        const local=this.faceNormal.copy(n).applyQuaternion(this.relative.copy(item.root.quaternion).invert())
        const len=Math.max(.001,Math.hypot(local.y,local.z))
        // In contact, put the tangent point of the 125 mm disc on the aim.
        const rim=.0625*(local.z-len)-.0018*Math.abs(local.x)
        const edge=this.target.set(0,-.0625*local.y/len,.0625*(1-local.z/len)).applyQuaternion(item.root.quaternion)
        edge.negate().z-=reach
        this.workingPoint.copy(edge)
        this.anchor.lerp(edge,reachBlend)
        // The support grip, gearbox and battery must stop against the same
        // face at oblique angles even when the tool is lowered between cuts.
        const plane=(x:number,y:number,z:number,r:number)=>local.x*x+local.y*y+local.z*z-r
        const bound=Math.min(rim,plane(.044,.188,.086,.026),plane(.044,.042,.086,.035),
          plane(.041,0,.066,.037),plane(.041,0,.38,.064),plane(.041,0,.456,.066))
        const penetration=this.anchor.dot(n)+reach*n.z+bound
        if(penetration<0)this.anchor.addScaledVector(n,-penetration)
      }
    }
    if(!hammer)this.frameAngle=undefined
    if(shovel){
      // Drive from the D-bar. The blade travels down and forward on
      // entry, then levers up as the load returns toward the body.
      const dig=this.scoop/.93,tip=this.unload/.82
      const plunge=smooth(0,.32,dig)-smooth(.38,.84,dig)
      const lift=smooth(.34,.61,dig)-smooth(.65,1,dig)
      const pour=smooth(0,.42,tip)-smooth(.55,1,tip)
      const load=(s.sand&&!dig?1:smooth(.38,.73,dig))+(tip?1-smooth(.3,.55,tip):0)
      // Turn the full-length shaft across the body near masonry.
      // Keep the crossbar and both hand sockets rigidly on the same tool.
      const space=s.wallDistance??Infinity
      const carry=Math.min(.289,Math.max(.15,space-.12))
      const aside=Math.acos(clamp((space-carry-.126)/1.04,-.15,1))
      const yaw=Math.max(.64-.436*plunge-.397*pour,aside)
      const pitch=-.119+.275*plunge+.108*lift+.089*load+.244*pour
      item.root.rotation.set(pitch,yaw,-.066+.035*swing+.78*pour,'YXZ')
      const pull=.043*plunge+.016*pour
      this.anchor.set(.171+sway+.014*load+.02*lift-.012*plunge,-.125-drop+.01*step-.015*load-.011*plunge+.038*lift+.022*pour,
        -carry-pull+.014*lift)
      this.anchor.sub(this.target.copy(item.right.p).applyQuaternion(item.root.quaternion))
      s={...s,dig,tipOut:tip}
    }
    if(id==='pvc'){
      const t=s.seat?.progress??1
      const feed=smooth(0,.52,t)-smooth(.6,1,t)
      const yaw=(.19-.14*feed)*clamp((s.distance-.2)/.4,0,1)
      const depth=Math.min(.48+.085*feed,Math.max(.15,s.distance-.2*Math.sin(yaw)-.064))
      // Both thumbs point towards the same end. Swap which pipe
      // end leads on a steep descent to keep the upper palm upright.
      const slope=s.seat?.roll??0
      const roll=(slope<-.96?slope+Math.PI:slope)*feed
      item.root.rotation.set(.075*(1-feed),yaw,roll,'YXZ')
      this.anchor.set(.039*(1-feed)+sway,-.146+.021*feed-drop+.008*step,-depth)
    }
    if(id==='trowel'){
      // The wrist is the pivot. Hold the loaded blade across the body and
      // level in world space, scoop up from the right, snap its edge and
      // recover. Aiming closer must never turn this into a straight jab.
      const t=s.flick??-1, active=t>=0
      const lift=active?smooth(.044,.239,t)-smooth(.258,.544,t):0
      const snap=active?smooth(.085,.200,t)-smooth(.222,.447,t):0
      const draw=active?(s.windup??0)*(1-smooth(0,.15,t)):anticipate
      const cock=draw*(1-.48*narrow)
      const reach=clamp(s.distance-.074,.37,.545)
      const horizon=clamp(-this.camera.rotation.x,-.55,.91)
      const gripX=(.232+.062*cock-.07*lift)*(1-.59*narrow)
      const gripY=-.144-.069*cock+.15*lift-.024*snap
      const gripZ=-reach+.107+.015*cock
      item.root.rotation.set(-.04-.11*snap-.09*cock,1.17+.12*cock+.22*lift,.05+.08*cock-.48*snap,'YXZ')
      item.root.quaternion.premultiply(new Q().setFromAxisAngle(new V(1,0,0),horizon))
      this.anchor.set(gripX+sway,gripY+.007*step-drop,gripZ)
      this.anchor.sub(this.target.copy(item.right.p).applyQuaternion(item.root.quaternion))
    }
    item.root.position.copy(this.anchor)
    item.action(s,this.pressure)
    // Resolve the complete held model before solving either wrist. No camera
    // motion, rescaling or independent movement of the hands is involved.
    const retraction=this.clearance.resolve(item.root,this.camera,hammer&&!swapping?s.contactPose?.cuttingFace:undefined)
    if(!swapping&&item.root.visible){
      if(hammer)this.atSurface=!!s.contactPose&&!s.contactPose.blocked&&retraction<.004
      if(contact&&drill)this.atSurface=item.root.position.distanceTo(this.target.set(0,0,-reach))<.010
      if(contact&&grinder)this.atSurface=item.root.position.distanceTo(this.workingPoint)<.016
    }
    this.free.position.set(-.276+.045*swing,-.497+.02*step-drop,-.193-.047*swing)
    for(const child of this.group.children)if(child!==item.root)child.visible=item.root.visible
    if(this.arms.length) {
      this.arms[0].pose(item.root,item.right,s,this.pressure,swing,down)
      this.arms[1].pose(item.left?item.root:this.free,item.left??relaxed,s,this.pressure,swing,down)
    }
  }

  tipWorld(target:T.Vector3) {
    if(!this.current)return this.camera.getWorldPosition(target)
    return this.current.root.localToWorld(target.copy(this.current.end))
  }

  dispose() {
    this.dead=true
    for(const item of this.models.values())release(item.root)
    this.models.clear()
    release(this.group)
    this.arms=[]
  }
}
