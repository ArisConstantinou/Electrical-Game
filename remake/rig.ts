import {eyeTransforms} from './surface'
import * as T from 'three'
import {FingerFit} from './grasp'
import {castShovel} from './site-shovel'
import {ClipboardGrip} from './clipboard-grip'
import {StepBoots} from './step-boots'
import {HammerShadow,PlayerShadow} from './player-shadow'
import type {Player} from './plan'
import {stepGrip} from './step-frame'
import {CarryMotion} from './carry-motion'
import {PipeMotion} from './pipe-motion'
import {ToolClearance} from './tool-clearance'
import {GloveHull} from './glove-hull'
import {fitWorkwear} from './workwear'
import {workerModel} from './worker-model'
import {peen,poll,crown} from './brick-hammer'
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
  private readonly clipboard:ClipboardGrip
  private readonly palm=new Q()
  private readonly supports:{b:T.Bone,q:T.Quaternion}[][]=[]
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
    this.clipboard=new ClipboardGrip(side,this.fingers)
    const s=side==='R'?1:-1
    this.palm.setFromRotationMatrix(new T.Matrix4().makeBasis(
      new V(-.6,0,s*.8),new V(-s*.8,0,-.6),new V(0,-1,0)))
  }

  space?:ToolClearance
  camera?:T.PerspectiveCamera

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
    }else if(input.tool==='mason'&&s>0&&input.poll){
      turn=Math.PI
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
    this.solveArm(model,input.tool,input.crouch,swing,down,input.pit?.depth)
    for (const [name,{b,rest}] of this.fingers) {
      b.quaternion.fromArray((hold.fingers as Record<string,number[]>)[name])
      const index=name.startsWith('index.')
      const trigger=s===1&&['hammer','drill','driver','hose','spray'].includes(input.tool)
      let spread=clamp((g.thickness-.021)*10,-.12,.18)
      if(index&&trigger)spread+=(1-pressure)*.11
      if(input.tool==='ladder')spread+=.55*(1-pressure)
      if(input.tool==='cutter'&&s>0)spread+=.10*(1-pressure)
      if(input.tool==='box'&&input.placed)spread=.76
      if(model.name==='Resting hand')spread=.63
      b.quaternion.slerp(rest,spread)
    }
    if(model.name!=='Resting hand')this.pads.wrap(this.fingers,this.side,g,input.tool,pressure)
  }

  holdPage(board:T.Group,anchor:T.Vector3,tilt?:T.Quaternion,extend=0,pinch=0){
    const grip=this.clipboard
    this.wrist.copy(grip.wrist)
    this.handQ.copy(board.quaternion)
    if(tilt){
      this.wrist.applyQuaternion(tilt)
      this.handQ.multiply(tilt)
    }
    this.wrist.add(anchor).applyQuaternion(board.quaternion).add(board.position)
    this.handQ.multiply(grip.rotation)
    this.solveArm(board,'clipboard',0,0,0)
    grip.apply(extend,pinch)
  }

  // The fingers support a flat underside, with the thumb bracing the
  // outside edge. In this frame +Y is up and +X is the right-hand edge.
  support(edge:T.Group,thin:boolean){
    const s=this.side==='R'?1:-1
    const pose=this.supports[thin?1:0]??=this.fitSupport(thin)
    this.wrist.set(s*.096,-.024,.070).applyQuaternion(edge.quaternion).add(edge.position)
    this.handQ.multiplyQuaternions(edge.quaternion,this.palm)
    this.solveArm(edge,'carry',0,0,0)
    for(const {b,q} of pose)b.quaternion.copy(q)
  }

  press(button:T.Group){
    // Measure the extended fingertip in wrist space on the loaded skeleton.
    this.axis.set(0,0,0)
    this.neutral.identity()
    for(let i=1;i<=3;i++){
      const {b,rest}=this.fingers.get('index.0'+i+'.R')!
      this.axis.add(this.aim.copy(b.position).applyQuaternion(this.neutral))
      this.neutral.multiply(rest)
    }
    this.axis.add(this.aim.copy(Y).multiplyScalar(.021).applyQuaternion(this.neutral))
    this.handQ.setFromUnitVectors(this.aim.copy(this.axis).normalize(),this.pole.set(0,0,-1))
    this.handQ.premultiply(this.turn.setFromAxisAngle(this.pole,-.65))
    this.wrist.copy(button.position).sub(this.axis.applyQuaternion(this.handQ))
    this.solveArm(button,'carry',0,0,0)
    for(const [name,{b,rest}] of this.fingers){
      if(name.startsWith('index.'))b.quaternion.copy(rest)
      else b.quaternion.fromArray((holds.R_rear.fingers as Record<string,number[]>)[name]).slerp(rest,.27)
    }
  }

  private fitSupport(thin:boolean){
    const s=this.side==='R'?1:-1
    const pose:{b:T.Bone,q:T.Quaternion}[]=[]
    // Fit each phalanx from its actual base on the scanned skeleton. Keep
    // the thumb under the pipe bundle so it can also slide along the tubes.
    for(const digit of ['thumb','index','middle','ring','little']){
      this.neutral.copy(this.palm)
      this.axis.set(s*.096,-.024,.070)
      for(let j=1;j<=3;j++){
        const {b,rest}=this.fingers.get(digit+'.0'+j+'.'+this.side)!
        this.axis.add(this.aim.copy(b.position).applyQuaternion(this.neutral))
        this.turn.multiplyQuaternions(this.neutral,rest)
        if(digit==='thumb'){
          if(j===1)this.aim.set(s*.043,thin?-.016:.014,thin?.010:.026)
          else if(j===2)this.aim.set(s*.012,thin?-.012:.030,thin?.001:.013)
          else this.aim.set(s*(thin?-.012:.010),thin?-.011:.056,-.004)
          this.aim.sub(this.axis)
        }else{
          const length=j===1?.032:j===2?.028:.022
          const pad=j===1?.012:j===2?.010:.009
          this.aim.set(-s*.8*length,-pad-this.axis.y,-.6*length)
        }
        this.pole.copy(Y).applyQuaternion(this.turn)
        this.upperQ.setFromUnitVectors(this.pole,this.aim.normalize())
        this.turn.premultiply(this.upperQ).normalize()
        pose.push({b,q:this.neutral.clone().invert().multiply(this.turn)})
        this.neutral.copy(this.turn)
      }
    }
    return pose
  }

  private solveArm(model:T.Group,tool:string,crouch:number,swing:number,down:number,depth=0){
    const s=this.side==='R'?1:-1
    this.shoulder.set(s*(.19+.016*down),-.205-.024*crouch-.03*down,.055+s*swing*.013)
    if(tool==='ladder')this.shoulder.set(s*.26,-.094,.04)
    const sideGrip=tool==='cutter'&&s>0
    // The clavicle follows an elevated working wrist in body space. Bring
    // it forward and up, then convert that socket back to view space before
    // solving the scanned, fixed-length bones. A spare hand and the ladder
    // have independent anchors; never lift them with the operator's gaze.
    const pitch=this.camera?.rotation.x??0
    const c=Math.cos(pitch),sn=Math.sin(pitch)
    const height=this.wrist.y*c-this.wrist.z*sn
    const raise=tool==='ladder'||tool==='clipboard'||tool==='carry'||model.name==='Resting hand'?0:
      smooth(.025,1.05,pitch)*smooth(-.18,.34,height)
    if(raise){
      const y=this.shoulder.y+.112*raise,z=this.shoulder.z-.127*raise
      this.shoulder.x-=s*.021*raise
      this.shoulder.y+=(y*c+z*sn-this.shoulder.y)*raise
      this.shoulder.z+=(-y*sn+z*c-this.shoulder.z)*raise
    }
    if(tool==='hammer'){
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
    this.elbow.y=Math.min(-.20-.06*down+(sideGrip?0:.063*raise),this.elbow.y)
    this.elbow.z=Math.min(tool==='hammer'?this.shoulder.z+.041:.096,this.elbow.z)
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
    // The short cutter folds close to the chest. Guide the elbow down
    // and out so it cannot flip through the sightline as the grip retracts.
    this.pole.x+=s*(sideGrip?.36:.086)
    this.pole.y-=sideGrip?.50:.107
    this.pole.z+=.018
    this.pole.addScaledVector(this.axis,-this.axis.dot(this.pole)).normalize()
    this.elbow.copy(this.shoulder).addScaledVector(this.axis,advance).addScaledVector(this.pole,bend)
    this.align(this.foreQ,foreRest,this.wrist,this.elbow)
    // At very close contact, draw the shoulder round the ribcage
    // instead of folding a wrist back on itself. Keep both bone lengths.
    const strain=this.foreQ.angleTo(foreRest)
    const limit=tool==='clipboard'?.35:tool==='cutter'?.46:.62
    if(strain>limit){
      // Let the writing elbow tuck under the board on far-right reaches.
      const follow=tool==='clipboard'&&s<0?.77:sideGrip?1.1:tool==='cutter'?.97:tool==='spring'?.78:
        tool==='hammer'?.50+.43*smooth(1.09,1.43,pitch):.50
      this.foreQ.slerp(foreRest,Math.min(follow,strain-limit)/strain)
      this.elbow.copy(this.wrist).addScaledVector(this.axis.copy(Y).applyQuaternion(this.foreQ),-r)
      this.aim.subVectors(this.shoulder,this.elbow).normalize()
      this.shoulder.copy(this.elbow).addScaledVector(this.aim,l)
    }
    if(tool==='ladder'||tool==='clipboard'||tool==='cutter'||tool==='spring'||tool==='carry'){
      // Keep the shoulder outside the eye frustum on long diagonal reaches.
      // Swing only the upper arm around the solved elbow, keeping both
      // segment lengths, the glove contact and the wrist bend unchanged.
      const risk=1-smooth(.09,.25,s*this.shoulder.x+1.8*this.shoulder.z)
      this.aim.subVectors(this.shoulder,this.elbow).normalize()
      this.axis.set(s*.51,-.26,.89).normalize()
      this.aim.lerp(this.axis,risk).normalize()
      this.shoulder.copy(this.elbow).addScaledVector(this.aim,l)
    }
    if(tool==='shovel'&&depth>.15){
      // Keep both forearms inside the cut while looking down.
      const tuck=smooth(.15,.82,depth)*smooth(.68,1.34,-pitch)
      this.aim.set(s*.19,-.135,-.065).sub(this.wrist).normalize()
      this.axis.subVectors(this.elbow,this.wrist).normalize().lerp(this.aim,.76*tuck).normalize()
      this.elbow.copy(this.wrist).addScaledVector(this.axis,r)
      this.align(this.foreQ,foreRest,this.wrist,this.elbow)
      this.aim.set(s*.32,-.48,.78).normalize()
      this.axis.subVectors(this.shoulder,this.elbow).normalize().lerp(this.aim,tuck).normalize()
      this.shoulder.copy(this.elbow).addScaledVector(this.axis,l)
    }
    if(model.name==='Wheelbarrow grip'){
      // The cart's own rails touch the palms by design. Keep the elbow
      // below the grip and the shoulder out of the near plane.
      this.aim.set(s*.23,-clamp(.28+this.wrist.y+.245,.11,.86),.92).normalize()
      this.elbow.copy(this.wrist).addScaledVector(this.aim,r)
      this.align(this.foreQ,foreRest,this.wrist,this.elbow)
      this.aim.set(s*.42,-.19,.96).normalize()
      this.shoulder.copy(this.elbow).addScaledVector(this.aim,l)
    }else if(this.camera&&this.space&&tool!=='hammer'&&tool!=='clipboard'){
      if(this.space.bend(this.camera,this.wrist,this.elbow,r,.084,.048)){
        this.align(this.foreQ,foreRest,this.wrist,this.elbow)
        this.aim.subVectors(this.shoulder,this.elbow).normalize()
        this.shoulder.copy(this.elbow).addScaledVector(this.aim,l)
      }
      this.space.bend(this.camera,this.elbow,this.shoulder,l,.09)
    }
    this.neutral.multiplyQuaternions(this.foreQ,this.elbowNeutral)
    this.align(this.upperQ,this.neutral,this.elbow,this.shoulder)
    this.upper.position.copy(this.shoulder).applyMatrix4(this.carrier)
    this.upper.quaternion.multiplyQuaternions(this.parentRotation,this.upperQ)
    this.fore.quaternion.copy(this.upperQ).invert().multiply(this.foreQ)
    this.hand.quaternion.copy(this.foreQ).invert().multiply(this.handQ)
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
  shadowActive=false
  private bodyShadow?:PlayerShadow
  private readonly hammerShadow=new HammerShadow()
  private skin?:T.Group
  private carrySkeletons=new Set<T.Skeleton>()
  readonly ready:Promise<void>
  private arms:Arm[]=[]
  private gloves:GloveHull[]=[]
  private rightGlove:GloveHull[]=[]
  private leftGlove:GloveHull[]=[]
  private models=new Map<string,WorkingTool>()
  private current?:WorkingTool
  private active=''
  private pressure=0
  private carry=new CarryMotion()
  readonly pipeMotion=new PipeMotion()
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
  private pitchFrame=new Q()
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
    this.ready=workerModel('worker.glb').then(({scene})=>{
      if(this.dead){release(scene);return}
      this.skin=scene
      this.bodyShadow=new PlayerShadow(scene)
      this.camera.add(this.bodyShadow.mesh)
      this.boots=new StepBoots(scene)
      this.arms=isolateArms(scene)
      for(const arm of this.arms){arm.space=this.clearance;arm.camera=this.camera}
      if(!this.current)this.equip('hammer')
      fitWorkwear(scene)
      // The first-person shoulder follows the view and can move behind
      // the head. Only the anatomical sleeve should cast onto the site.
      scene.traverseVisible(o=>{
        if(!(o instanceof T.SkinnedMesh))return
        this.carrySkeletons.add(o.skeleton)
        if(o.material.name==='Scanned graphite work glove')o.onBeforeShadow=this.hammerShadow.cast
        else o.castShadow=false
      })
      this.rightGlove=[new GloveHull(scene,'R')]
      this.leftGlove=[new GloveHull(scene,'L')]
      this.gloves=[...this.rightGlove,...this.leftGlove]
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
  private bitAxis={value:new V(0,0,1)}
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
      eyeTransforms.set(material,{eye:this.parallax.value,axis:this.bitAxis.value,advance:this.eyeAdvance})
      const compile=material.onBeforeCompile.bind(material)
      const key=material.customProgramCacheKey()+'/worker-eye'
      material.customProgramCacheKey=()=>key
      material.onBeforeCompile=(shader,renderer)=>{
        compile(shader,renderer)
        shader.uniforms.workerEye=this.parallax
        shader.uniforms.workerAdvance=this.eyeAdvance
        shader.uniforms.bitAxis=this.bitAxis
        shader.vertexShader='uniform vec3 workerEye,bitAxis; uniform float workerAdvance;\n'+shader.vertexShader.replace('#include <project_vertex>',`
          #include <project_vertex>
          vec4 physical = gl_Position;
          gl_Position.xy += vec2(projectionMatrix[0][0],projectionMatrix[1][1])
                          * workerEye.xy * (mvPosition.z - workerEye.z);
          // A single perspective for the gloves, sleeves and entire tool.
          // Move its near plane with the eye to preserve depth at the
          // cutting edge and correct interpolation on the housing.
          if (abs(workerAdvance) > 0.00001) {
            float depth = gl_Position.w - workerAdvance;
            float scale = 1. + workerAdvance / workerEye.z;
            gl_Position.xy /= 1. + .85 * max(0., workerAdvance);
            gl_Position.zw = vec2(-projectionMatrix[2][2] * depth + projectionMatrix[3][2] * scale, depth);
          }
          // Keep the edge at the masonry's true scale and depth. Match
          // the centreline of both projections before blending the radius
          // along the shaft. Otherwise the steel bends near the chuck.
          if (workerEye.z < 0. && mvPosition.z - workerEye.z < .22) {
            vec3 relative = mvPosition.xyz - vec3(0., 0., workerEye.z);
            float along = dot(relative, bitAxis);
            vec2 sight = bitAxis.xy + workerEye.xy * bitAxis.z;
            float zoom = 1. + .85 * max(0., workerAdvance);
            physical.xy += vec2(projectionMatrix[0][0],projectionMatrix[1][1]) * along
                         * (sight * physical.w / (zoom * gl_Position.w) - bitAxis.xy);
            gl_Position = mix(physical, gl_Position, smoothstep(.016, .18, along));
          }
          // Supply this same view vector to the material. Using the world
          // eye here puts specular highlights on the back of near grips.
          mvPosition.z += workerAdvance;
          mvPosition.xy -= workerEye.xy * (workerEye.z + workerAdvance);
        `)
      }
    }
  }

  // Allow the loading phase to compile a tool without equipping it.
  prepareTool(id:string){
    let tool=this.models.get(id)
    if(!tool){
      tool=buildTool(id,false,this.group)
      if(id==='hammer'){
        this.fitEye(tool.root)
        tool.root.traverse(o=>{if(o instanceof T.Mesh)o.onBeforeShadow=this.hammerShadow.cast})
      }
      this.models.set(id,tool)
    }
    return tool
  }

  prepareHeld(id:string){
    if(id!=='spring'&&id!=='cutter')return this.prepareTool(id)
    // The toolbox shows bare tools. Keep their in-hand stock separate.
    const key='in-hand/'+id
    let tool=this.models.get(key)
    if(!tool){
      tool=buildTool(id,true,this.group)
      this.pipeMotion.prepare(id,tool)
      this.models.set(key,tool)
    }
    return tool
  }

  private equip(id:string) {
    if(this.current) this.current.root.removeFromParent()
    this.current=this.prepareHeld(id)
    if(id==='spring'||id==='cutter')this.pipeMotion.mount(id,this.current)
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
    if(s.tool==='shovel'&&s.soil)this.scoop=this.unload=0
    else if(s.tool==='shovel'&&!!s.sand!==this.carried&&!swapping){
      this.scoop=s.sand?.001:0
      this.unload=s.sand?0:.001
    }
    this.carried=!!s.sand
    if(this.scoop>0)this.scoop=this.scoop+dt>=.93?0:this.scoop+dt
    if(this.unload>0)this.unload=this.unload+dt>=.82?0:this.unload+dt
    this.swap=clamp(this.swap+dt*(swapping?14:-11),0,1)
    if(this.swap>=1&&swapping)this.equip(s.tool)
    const item=this.current!
    const id=this.active
    if(s.tool!==id)s={...s,tool:id,use:false,placed:false,seat:undefined,charge:0,pulse:0,cutPipe:false,bendPipe:0}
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
    this.carry.advance(dt,s)
    if(!this.grounded&&s.grounded)this.landing=1
    this.grounded=s.grounded
    this.landing=damp(this.landing,0,13,dt)
    const {swing,rise}=this.carry
    const idle=Math.sin(t*1.94)
    const down=smooth(0,1,this.swap)
    const narrow=clamp(1-this.camera.aspect,0,.62)
    const load=hammer||shovel?1:.6
    const crouch=s.crouch*.008
    const drop=down*.52+this.landing*.045+(s.grounded?0:.044)
    const anticipate=id==='trowel'?clamp(s.charge,0,1):0
    const sheet=id==='box'||id==='db'||id==='level'
    const cutter=id==='cutter'
    const direct=hammer||shovel||drill||grinder||sheet||id==='trowel'||cutter
    const wanted=contact&&direct ? (pressure||hit?1:(1-smooth(range-.18,range,s.distance))*.70):0
    this.lift=damp(this.lift,wanted,pressure?26:13,dt)
    if(hit&&!hammer&&direct&&contact)this.lift=1
    const raised=smooth(0,1,this.lift)
    const rest=hammer?1.065:shovel?1.34:drill?(id==='driver'?.62:.736):grinder?.645:id==='trowel'?.64:id==='level'?.54:.465
    const yaw=id==='db'?0:hammer?.268:shovel?.21:drill?.21:grinder?.145:id==='box'?-.17:id==='trowel'?.32:.07
    const pitch=hammer?.24:shovel?.17:drill?.145:id==='trowel'?.13:grinder?.022:.04
    const recoil=this.kick*.013
    const cant=hammer?.24*clamp(s.tilt,-1,1):0
    const x=(id==='db'?0:hammer?.056:shovel?.065:id==='level'?.008:drill?.09:grinder?.065:id==='box'?.125:.126)*(1-narrow)
    const y=id==='db'?-.147:hammer?-.068:shovel?-.078:drill?-.066:id==='level'?-.133:id==='spray'?-.038:grinder?-.114:-.106
    const sway=.002*idle*load
    const pipe=cutter||id==='spring'
    const squeeze=pipe?this.pipeMotion.advance(s,dt,this.pressure):this.pressure
    if(pipe){
      this.pipeMotion.pose(id,this.anchor,this.turn,narrow,sway,drop,1-smooth(.22,.38,reach))
      this.anchor.y+=crouch+.002*idle
    }else this.anchor.set(x+sway,y+crouch+.0035*idle*load,-rest)
    if(id==='spray'||id==='hose')this.anchor.addScaledVector(this.target.set(-.048,.020,-.054),this.pressure)
    if(contact&&direct)this.anchor.z=Math.max(this.anchor.z,-reach+.025)
    this.target.set(0,0,-Math.min(range,Math.max(minReach,reach)))
    this.anchor.lerp(this.target,raised)
    this.anchor.y-=drop
    this.anchor.z+=down*.065
    if(!pipe)this.turn.set(
      pitch+cant+.7*drop+.055*anticipate+recoil,
      yaw*(1-narrow*.49),
      (id==='level'?(s.level??s.roll):-.035)+.18*down+(hammer?recoil:0),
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
      // The collision solver owns both the nose and the housing. The
      // independent internal striker never contributes a camera impulse.
      this.anchor.copy(s.contactPose.position)
      item.root.quaternion.copy(s.contactPose.rotation)
      item.root.visible=s.contactPose.visible
    }
    // Centre the actual pipe seat on the working ray as the jaws close.
    if(cutter)this.anchor.addScaledVector(this.target.copy(item.end).applyQuaternion(item.root.quaternion),-raised)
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
      const yaw=.37+.47*close
      item.root.rotation.set(pitch,yaw,1.40,'YXZ')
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
      const dig=s.soil?s.dig??0:this.scoop/.93,tip=s.soil?s.tipOut??0:this.unload/.82
      const plunge=smooth(0,.32,dig)-smooth(.38,.84,dig)
      const lift=smooth(.34,.61,dig)-smooth(.65,1,dig)
      const pour=smooth(0,.42,tip)-smooth(.55,1,tip)
      const load=(s.sand&&!dig?1:smooth(.38,.73,dig))+(tip?1-smooth(.3,.55,tip):0)
      // Turn the full-length shaft across the body near masonry.
      // Keep the crossbar and both hand sockets rigidly on the same tool.
      const space=s.wallDistance??Infinity
      const carry=Math.min(.349,Math.max(.15,space-.12))
      const aside=Math.acos(clamp((space-carry-.126)/1.04,-.15,1))
      const yaw=Math.max(.64-.214*plunge-.289*pour,aside)
      const pitch=-.237-.113*plunge+.075*lift+.065*load+.072*pour
      item.root.rotation.set(pitch,yaw,.14+.725*pour,'YXZ')
      const pull=.043*plunge+.016*pour
      this.anchor.set(.171+sway+.014*load+.02*lift-.012*plunge,-.095-drop-.015*load-.011*plunge+.038*lift-.012*pour,
        -carry-pull+.014*lift)
      this.anchor.sub(this.target.copy(item.right.p).applyQuaternion(item.root.quaternion))
      if(s.soil){
        if(s.soilPoint&&plunge){
          // Move both hand sockets with the rigid shaft. Align the actual
          // cutting lip with the selected piece of earth at contact.
          const contact=this.target.copy(s.soilPoint).applyMatrix4(this.camera.matrixWorldInverse)
          const drive=smooth(.3,.385,dig)-smooth(.39,.55,dig)
          contact.z-=drive*(s.grain==='cement'?.049:.072)
          item.root.rotation.set(-.22+.10*plunge,.64-.548*plunge,.14-.13*plunge,'YXZ')
          this.anchor.lerp(contact,plunge)
        }else if(tip){
          castShovel(tip,s.cast??{carry,loft:0,narrow:0},this.anchor,item.root.quaternion)
        }
      }
      if(s.pit){
        // A metre of shaft carried across the view cannot fit in a
        // narrow cut. Stand it up beside the boots in the player's yaw
        // frame. Keep the two hand sockets and blade on one rigid tool.
        const tuck=smooth(.15,.82,s.pit.depth)*(1-plunge)*(1-pour)
        this.pitchFrame.setFromAxisAngle(this.normal.set(1,0,0),-this.camera.rotation.x)
        this.relative.setFromEuler(this.turn.set(-1.46,.56,-.19,'YXZ')).premultiply(this.pitchFrame)
        this.target.copy(s.pit.foot).applyMatrix4(this.camera.matrixWorldInverse)
          .add(this.normal.set(-.045,.21-.12*s.crouch,-.076).applyQuaternion(this.pitchFrame))
        this.anchor.lerp(this.target,tuck)
        item.root.quaternion.slerp(this.relative,tuck)
      }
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
      // Turn the full stick parallel to the visible wall before feeding it
      // between the hands. A 3 m stick cannot pivot like a short offcut.
      if(s.wallYaw!==undefined&&!s.seat){
        const along=this.normal.set(Math.cos(s.wallYaw),0,-Math.sin(s.wallYaw))
          .applyQuaternion(this.relative.copy(this.camera.quaternion).invert())
        if(along.x<0)along.negate()
        this.relative.setFromUnitVectors(this.faceNormal.set(1,0,0),along)
        item.root.quaternion.slerp(this.relative,1-smooth(1.48,2.1,s.distance))
      }
      this.anchor.set(.039*(1-feed)+sway,-.146+.021*feed-drop,-depth)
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
      this.anchor.set(gripX+sway,gripY-drop,gripZ)
      this.anchor.sub(this.target.copy(item.right.p).applyQuaternion(item.root.quaternion))
      const scoop=s.scoop
      if(scoop){
        const t=scoop.elapsed,reach=smooth(.055,.399,t)-smooth(.58,.938,t)
        const draw=smooth(.35,.594,t),level=smooth(.43,.673,t)
        // Pitch the toe into the bed while the handle remains above the rim,
        // draw through the contact and level the blade on the way out.
        this.relative.setFromEuler(this.turn.set(-.83+.73*level,1.35,0,'YXZ'))
        this.relative.premultiply(new Q().setFromAxisAngle(this.normal.set(1,0,0),-this.camera.rotation.x))
        item.root.quaternion.slerp(this.relative,reach)
        this.target.copy(scoop.point).applyMatrix4(this.camera.matrixWorldInverse)
        this.target.add(this.normal.set(0,0,-.116+.102*draw).applyQuaternion(this.relative))
        this.anchor.lerp(this.target,reach)
        s={...s,loaded:scoop.loaded,paste:scoop.paste,flick:-1,windup:0,charge:0}
      }
      if(s.skim){
        const {point,rotation,reach}=s.skim
        this.relative.copy(this.camera.quaternion).invert().multiply(rotation)
        item.root.quaternion.slerp(this.relative,reach)
        this.target.copy(point).applyMatrix4(this.camera.matrixWorldInverse)
        this.target.sub(this.normal.set(0,0,.082).applyQuaternion(this.relative))
        this.anchor.lerp(this.target,reach)
      }
    }
    if(id==='mason'){
      const t=s.strikeTime??-1
      const draw=smooth(0,.132,t)-smooth(.132,.225,t)
      const strike=smooth(.132,.225,t)-smooth(.24,.49,t)
      // Swing in the wrist frame. Flipping the head before the swing
      // reverses the wind-up and sends the poll through the wrist.
      // When looking up, level the head about its contact point. Pitching
      // the entire handle with the camera puts the knuckles into the wall
      // before the short square poll can touch.
      const level=Math.max(0,this.camera.rotation.x)*strike
      item.root.rotation.set(.13+.69*draw-.13*strike-level,.94*(1-strike),
        -.20*(1-strike)-.17*draw,'YXZ')
      if(s.poll)item.root.rotateY(Math.PI)
      const depth=Math.min(.46,Math.max(.275,reach-.12))
      this.anchor.set(.185*(1-.46*narrow)+sway+.036*draw,-.153+.068*draw-drop,-depth+.085*draw)
      this.target.set(0,crown+(s.poll?.0005:-.0115),s.poll?poll:-peen).applyQuaternion(item.root.quaternion)
      this.target.negate().z-=clamp(reach,.25,.84)
      this.anchor.lerp(this.target,strike)
    }
    item.root.position.copy(this.anchor)
    if(pipe)this.pipeMotion.update(item,s,squeeze)
    else item.action(s,this.pressure)
    this.carry.apply(item,s,down,this.pressure)
    if(item.stock)this.clearance.slideStock(item.root,item.stock)
    // The unused glove swings at the hip. Counter the pitch of the eye
    // so looking up does not lift that hand to the chest or behind the
    // back. Keep the glove on its normal clearance path at a doorway.
    this.free.rotation.x=-this.camera.rotation.x
    this.free.position.set(-.208+.032*swing,-.728+.018*rise-.024*down,-.146-.073*swing)
      .applyQuaternion(this.free.quaternion)
    // A held hand moves with the entire assembly. Resolve the spare hand
    // separately so its swing cannot drag a planted tool off the target.
    const holding=this.arms.length&&item.root.visible&&!hammer
    if(holding){
      this.arms[0].pose(item.root,item.right,s,squeeze,swing,down)
      this.arms[1].pose(item.left?item.root:this.free,item.left??relaxed,s,squeeze,swing,down)
    }
    const moved=this.clearance.resolve(item.root,this.camera,hammer&&!swapping?s.contactPose?.cuttingFace:undefined,
      cutter&&contact&&!swapping?raised:0,holding?(item.left?this.gloves:this.rightGlove):undefined,undefined,shovel&&!!s.soilPoint&&!!s.dig&&s.dig>.16&&s.dig<.5,
      id==='trowel'&&s.scoop&&s.scoop.elapsed>.19&&s.scoop.elapsed<.79?s.scoop.tray:undefined)
    const freeMoved=holding&&!item.left&&this.clearance.resolve(this.free,this.camera,undefined,0,this.leftGlove)
    if(hammer&&s.contactPose&&item.root.visible){
      // A wall right under the eye puts the rear handle behind the near
      // plane. Let the tool eye retreat with the shoulders. Keep the bit
      // at its resolved depth so it still meets the masonry exactly.
      const distance=Math.max(.10,-item.root.position.z)
      this.parallax.value.z=-distance
      // Fix the shoulder view at the mouth, leaving the full distance
      // travelled into a broken brick visible in the hands and housing.
      const mouth=distance-s.contactPose.penetration
      this.bitAxis.value.set(0,0,1).applyQuaternion(item.root.quaternion)
      this.eyeAdvance.value=mouth-clamp(mouth,.90,.994)-.35*Math.max(0,mouth-.994)
      // Transfer weight around a planted bit. Fade with trigger pressure
      // and the same distance at which free carry starts to take over.
      const braced=(1-this.pressure)*(1-smooth(1.30,1.60,reach))
      this.parallax.value.x+=.018*swing*braced
      this.parallax.value.y+=.012*rise*braced
      this.clearance.frameHammer(item.root,this.camera,this.parallax.value,this.eyeAdvance.value,this.bitAxis.value)
    }
    if(cutter)this.pipeMotion.release()
    if(!swapping&&item.root.visible){
      if(hammer)this.atSurface=!!s.contactPose?.touches(item.root.position,item.root.quaternion,item.end.z)
      if(id==='mason')this.atSurface=this.target.copy(item.end).applyQuaternion(item.root.quaternion)
        .add(item.root.position).distanceTo(this.normal.set(0,0,-reach))<.021
      if(contact&&drill)this.atSurface=item.root.position.distanceTo(this.target.set(0,0,-reach))<.010
      if(contact&&grinder)this.atSurface=item.root.position.distanceTo(this.workingPoint)<.016
    }
    for(const child of this.group.children)if(child!==item.root)child.visible=item.root.visible
    if(this.arms.length){
      if(!holding||moved)this.arms[0].pose(item.root,item.right,s,squeeze,swing,down)
      if(!holding||(item.left?moved:freeMoved))this.arms[1].pose(item.left?item.root:this.free,item.left??relaxed,s,squeeze,swing,down)
    }
  }

  // Anchors share the board's frame, even when the pencil lifts off the page.
  holdClipboard(board:T.Group,edge:T.Vector3,tip:T.Vector3,tilt?:T.Quaternion,extend=0,pinch=0){
    if(!this.arms.length)return
    this.atSurface=false
    this.parallax.value.set(0,0,0)
    this.eyeAdvance.value=0
    for(const child of this.group.children)child.visible=child!==this.current?.root
    this.arms[0].holdPage(board,edge)
    this.arms[1].holdPage(board,tip,tilt,extend,pinch)
  }

  private propEdge=new T.Group()
  private propHandle:Grip={p:new V(),q:new Q().setFromAxisAngle(new V(0,0,1),Math.PI/2),pose:'auxiliary',thickness:.014}
  private propInput:ToolInput={tool:'carry',crouch:0,use:false,moving:0,pulse:0,distance:0,time:0,charge:0,grounded:true,tilt:0,roll:0}

  // The collision solver owns the load. Transform its final pose into the
  // view once, then solve both arms without displacing either contact.
  holdProp(camera:T.Camera,root:T.Group,kind:'pipes'|'brick'|'coil'|'bag',width:number,depth:number):void{
    this.atSurface=false
    this.group.visible=false
    if(!this.arms.length)return
    root.updateWorldMatrix(true,false)
    const edge=this.propEdge
    edge.matrix.multiplyMatrices(camera.matrixWorldInverse,root.matrixWorld)
    edge.matrix.decompose(this.anchor,this.relative,edge.scale)
    if(this.anchor.z>-.13||this.anchor.lengthSq()>1.1)return
    this.parallax.value.set(0,0,0)
    this.eyeAdvance.value=0
    for(const child of this.group.children)child.visible=child!==this.current?.root

    // Intersect screen right with the bottom rim so the hands slide around
    // a corner as the player turns a block, without exchanging wrists.
    const right=this.normal.set(1,0,0).applyQuaternion(edge.quaternion.copy(this.relative).invert())
    right.y=0
    if(right.lengthSq()<.0001)right.set(1,0,0)
    right.normalize()
    const yaw=Math.atan2(-right.z,right.x)
    // The ends of a three-metre pipe are beyond reach. Slide the open
    // palms under the bundle instead of chasing its ends as it turns.
    const rim=Math.min(width/Math.abs(right.x),depth/Math.abs(right.z))*.5
    const radius=kind==='coil'?.299:kind==='pipes'?Math.min(.225,rim):rim
    const base=kind==='coil'?.0404:kind==='bag'?.118:kind==='pipes'?.0136:.0505
    for(const sign of [1,-1] as const){
      const arm=this.arms[sign===1?0:1]
      if(kind==='bag'&&sign===1){
        // Pick the nearer webbing handle, favouring the right one end-on.
        const face=this.faceNormal.set(0,0,1).applyQuaternion(this.relative)
        const near=face.z+.4*face.x>=0?1:-1
        edge.position.set(0,.244,near*.038)
        edge.quaternion.setFromAxisAngle(Y,near===1?0:Math.PI)
      }else{
        edge.quaternion.setFromAxisAngle(Y,yaw)
        edge.position.set(sign*radius,-base,0).applyQuaternion(edge.quaternion)
      }
      edge.position.applyQuaternion(this.relative).add(this.anchor)
      edge.quaternion.premultiply(this.relative)
      if(kind==='bag'&&sign===1)arm.pose(edge,this.propHandle,this.propInput,1,0,0)
      else arm.support(edge,kind==='pipes')
      if(arm.wrist.z>-.085||this.target.set(sign*.19,-.205,.055).distanceToSquared(arm.wrist)>.94*.94)return
    }
    this.group.visible=true
    // The WebGPU skinning pass can reuse a previous tool pose during
    // multiple simulation steps in a single animation frame.
    this.group.updateMatrixWorld(true)
    for(const skeleton of this.carrySkeletons)skeleton.update()
  }

  // Match the same world-space sockets that drive the hinged ladder. Resolve
  // both wrists in camera space after the player has moved for this frame.
  private railHand=new T.Group()
  private railGrip:Grip={p:new V(),q:new Q(),pose:'auxiliary',thickness:.024}
  private railRest=new Q()
  private railAxis=new V()
  private railTurn=new Q()
  boots?:StepBoots
  operateMixer(point:T.Vector3,wheel:boolean,k:number){
    this.atSurface=false
    if(!this.arms.length)return
    this.parallax.value.set(0,0,0);this.eyeAdvance.value=0
    for(const child of this.group.children)child.visible=child!==this.current?.root
    this.group.visible=true
    const hand=this.railHand,g=this.railGrip
    this.target.copy(point).applyMatrix4(this.camera.matrixWorldInverse)
    hand.position.set(.22,-.43,-.27).lerp(this.target,k)
    hand.name='Wheelbarrow grip'
    if(wheel){
      g.thickness=.016
      hand.quaternion.setFromUnitVectors(Y,this.railAxis.set(-1,0,0).transformDirection(this.camera.matrixWorldInverse))
        .multiply(this.railTurn.setFromAxisAngle(Y,1.55))
      this.arms[0].pose(hand,g,this.propInput,k,0,0)
      g.thickness=.024
    }else this.arms[0].press(hand)
    this.free.position.set(-.22,-.73,-.19);this.free.quaternion.identity()
    this.arms[1].pose(this.free,relaxed,this.propInput,0,0,0)
    this.group.updateMatrixWorld(true)
    for(const skeleton of this.carrySkeletons)skeleton.update()
  }
  holdBarrow(model:T.Group){
    this.atSurface=false
    if(!this.arms.length)return
    this.parallax.value.set(0,0,0);this.eyeAdvance.value=0
    for(const child of this.group.children)child.visible=child!==this.current?.root
    this.group.visible=true
    const hand=this.railHand,g=this.railGrip
    g.thickness=.022;hand.name='Wheelbarrow grip'
    this.relative.copy(this.camera.quaternion).invert().multiply(model.quaternion)
    for(const s of [1,-1]){
      hand.position.set(-s*.301,.682,-.934).applyMatrix4(model.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse)
      this.railAxis.set(s*.019,-.092,.2).normalize().applyQuaternion(this.relative)
      // Roll both thumbs over the grips towards the tub. The handles,
      // including their small outward flare, move with the pitched frame.
      hand.quaternion.setFromUnitVectors(Y,this.railAxis).multiply(this.railTurn.setFromAxisAngle(Y,-.46*s))
      this.arms[s===1?0:1].pose(hand,g,this.propInput,1,0,0)
    }
    g.thickness=.024
    this.group.updateMatrixWorld(true)
    for(const skeleton of this.carrySkeletons)skeleton.update()
  }
  holdLadder(model:T.Group,open:number,grasp:number,phase:number,crouch:number,edge:-1|0|1=0){
    this.atSurface=false
    if(!this.current||!this.arms.length)return
    this.parallax.value.set(0,0,0)
    this.eyeAdvance.value=0
    for(const child of this.group.children)child.visible=child!==this.current.root
    this.group.visible=true
    const input={tool:'ladder',crouch,use:false,moving:0,pulse:0,distance:0,time:0,charge:0,grounded:true,tilt:0,roll:0}
    const hand=this.railHand,g=this.railGrip
    this.relative.copy(this.camera.quaternion).invert().multiply(model.quaternion)
    const lean=-.035-.219*Math.sin(open*Math.PI/2)
    for(const sign of [1,-1] as const){
      const swing=sign*Math.sin(phase*Math.PI)
      const side=edge===0?1:edge===sign?1:-1
      const rail=edge===0?sign:edge===1?-1:1
      stepGrip(open,rail,side,this.target)
      this.target.applyQuaternion(model.quaternion).add(model.position).applyMatrix4(this.camera.matrixWorldInverse)
      // Let go if looking right around. Never bend a forearm behind the eye.
      const reach=1-smooth(.865,1.12,grasp*this.target.length())
      const k=grasp*reach*smooth(-.135,.015,sign*this.target.x)*(1-smooth(-.10,.04,this.target.z))
      hand.position.set(sign*(.304+.025*swing),-.388+.059*swing-.13*(1-grasp)*(phase===0?1:0),-.292-.054*swing).lerp(this.target,k)
      this.railRest.setFromEuler(this.turn.set(-.84,.32*sign,.28*sign,'XYZ'))
      // The palm wraps around the rail axis, independent of the bearing
      // of the steps. Do not twist the wrist by the ladder's entire yaw.
      this.railAxis.set(0,Math.cos(lean),side*Math.sin(lean)).applyQuaternion(this.relative)
      hand.quaternion.setFromUnitVectors(Y,this.railAxis).multiply(this.railTurn.setFromAxisAngle(Y,-.43*sign))
      hand.quaternion.slerp(this.railRest,1-k)
      hand.name=k<.25?'Resting hand':'Ladder rail'
      const arm=this.arms[sign===1?0:1]
      arm.pose(hand,g,input,k,0,crouch)
      if(this.clearance.resolve(hand,this.camera,undefined,0,sign===1?this.rightGlove:this.leftGlove))
        arm.pose(hand,g,input,k,0,crouch)
    }
  }

  tipWorld(target:T.Vector3) {
    if(!this.current)return this.camera.getWorldPosition(target)
    return this.current.root.localToWorld(target.copy(this.current.end))
  }

  poseShadow(player:Player){
    const body=this.bodyShadow
    if(!body)return
    body.mesh.visible=this.shadowActive
    if(!this.shadowActive)return
    const walls=this.clearance.shadowPlanes(this.camera)
    const held=this.group.visible&&!!this.skin?.visible
    const tool=held&&this.current?.root.visible?this.current:undefined
    const hammer=this.active==='hammer'?tool:undefined
    this.hammerShadow.update(this.camera,hammer?.root,hammer?.end,this.parallax.value,walls)
    body.pose(player,this.camera,this.arms,
      held,!!this.boots?.root.parent&&this.boots.root.visible,!!tool&&!tool.left,this.hammerShadow,walls)
  }

  dispose() {
    this.dead=true
    this.bodyShadow?.dispose()
    this.bodyShadow=undefined
    this.carrySkeletons.clear()
    this.skin=undefined
    for(const item of this.models.values())release(item.root)
    if(this.boots){this.boots.root.removeFromParent();release(this.boots.root)}
    this.models.clear()
    release(this.group)
    this.arms=[]
  }
}
