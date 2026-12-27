import * as T from 'three'
import type {Player} from './plan'

type Arm={wrist:T.Vector3}
type Ring=[height:number,width:number,depth:number,offset?:number]
const V=T.Vector3,up=new V(0,1,0)
const {sin,cos,hypot}=Math
const {smoothstep}=T.MathUtils

// Keep a fixed-length segment on the free side of the slab. Only rotate
// the segment, retaining the tangent direction and the anchored end.
function limitArc(arm:T.Vector3,wall:T.Plane,min:number,length:number){
  const normal=wall.normal,projection=arm.dot(normal)
  if(projection>=min)return
  const along=Math.min(length,min)
  arm.addScaledVector(normal,-projection)
  if(arm.lengthSq()<1e-10)arm.set(0,-1,0).addScaledVector(normal,normal.y)
  arm.setLength(Math.sqrt(Math.max(0,length*length-along*along))).addScaledVector(normal,along)
}

// Project from the cuff toward the shoulder. At a corner, rotating away
// from one wall can bring the opposite side of the sleeve back to the other.
function fitJoint(joint:T.Vector3,pivot:T.Vector3,walls:T.Plane[],length:number,radius:number){
  let moved=false
  for(let pass=0;pass<3;pass++){
    let clear=true
    for(const wall of walls){
      if(wall.distanceToPoint(joint)>=radius-.00001)continue
      joint.sub(pivot)
      limitArc(joint,wall,radius-wall.distanceToPoint(pivot),length)
      joint.add(pivot)
      moved=true
      clear=false
    }
    if(clear||walls.length<2)break
  }
  return moved
}

// The first-person view offsets the housing around the sighted edge. A
// shadow cannot use that perspective shear: turn the whole assembly rigidly
// about the actual bit, including both gloves, for the light pass only.
export class HammerShadow {
  private view=new T.Matrix4()
  private world=new T.Matrix4()
  private pivot=new V()
  private shaft=new V()
  private line=new V()
  private rotation=new T.Quaternion()
  private delta=new V()
  private active=false

  // Three sets modelViewMatrix before the depth callback, and reconstructs
  // it for the colour pass. Start from matrixWorld even on multi-material
  // parts, so a second group never accumulates a second correction.
  readonly cast:T.Mesh['onBeforeShadow']=(_renderer,object,_eye,light)=>{
    if(this.active)object.modelViewMatrix.multiplyMatrices(light.matrixWorldInverse,this.world).multiply(object.matrixWorld)
  }

  update(camera:T.PerspectiveCamera,root:T.Group|undefined,edge:T.Vector3|undefined,eye:T.Vector3,walls:T.Plane[]){
    this.active=!!root&&!!edge&&eye.z<0
    if(!this.active||!root||!edge)return
    const {shaft,line,rotation,pivot,delta}=this
    pivot.copy(edge).applyQuaternion(root.quaternion).add(root.position)
    shaft.set(0,0,1).applyQuaternion(root.quaternion)
    const close=smoothstep(pivot.z,-.97,-.24)
    // Keep the rear grip on the working side of the chest when the
    // operator leans towards a cut. The first-person near plane can
    // otherwise put the D handle behind the head at short range.
    // The full off-axis camera shift puts the motor directly over the
    // elbow. Bring the D grip back down to the working shoulder.
    const brace=smoothstep(pivot.z,-1.27,-.94)
    line.set(shaft.x+T.MathUtils.clamp(eye.x,-.32,.32)*(1-.58*brace)*shaft.z,
      shaft.y+T.MathUtils.clamp(eye.y-.13*brace,-.32,.32)*shaft.z,shaft.z).normalize()
    // At arm's length the light follows the sight. At point-blank
    // range the housing folds alongside the ribs, even looking down.
    // Aim the retracted grip in the body's frame, not the pitched view.
    const pitch=camera.rotation.x,c=cos(pitch),s=sin(pitch)
    const drop=-.63-.10*s
    line.x+=(.69-line.x)*close
    const back=.36-.16*smoothstep(-pitch,.1,.95)
    line.y+=(drop*c+back*s-line.y)*close
    line.z+=(back*c-drop*s-line.z)*close
    line.normalize()
    // Leave room for the support grip and battery when the bit grazes a
    // wall. Both gloves and every tool part rotate around the same point.
    for(const wall of walls)limitArc(line,wall,(.237-wall.distanceToPoint(pivot))/.41,1)
    rotation.setFromUnitVectors(shaft,line)
    delta.copy(pivot).applyQuaternion(rotation).negate().add(pivot)
    this.view.makeRotationFromQuaternion(rotation).setPosition(delta)
    this.world.multiplyMatrices(camera.matrixWorld,this.view).multiply(camera.matrixWorldInverse)
  }

  anchor(out:T.Vector3){
    if(this.active)out.applyMatrix4(this.view)
  }
}

// A single depth caster for the missing part of the scan. Use the actual
// head, and loft cloth sections at the measured waist, knees and cuffs.
// Store each section in its joint's own frame to avoid cloning a second
// worker, re-uploading the outfit textures or skinning the seams twice.
class Silhouette{
  private xyz:number[]=[]
  private joints:number[]=[]
  private weights:number[]=[]
  private tris:number[]=[]
  private bones:T.Bone[]=[]
  part(name:string,rows:Ring[]){
    const bone=new T.Bone()
    bone.name=name
    const id=this.bones.push(bone)-1,n=20
    for(const [i,[y,x,z,offset=0]] of rows.entries()){
      const start=this.xyz.length/3
      for(let j=0;j<n;j++){
        const a=j*2*Math.PI/n
        this.xyz.push(x*cos(a),y,offset+z*sin(a))
        this.joints.push(id,0,0,0);this.weights.push(1,0,0,0)
        if(i){
          const u=start+j,v=start+(j+1)%n
          this.tris.push(u-n,u,v,v,v-n,u-n)
        }
      }
    }
    return bone
  }
  head(source:T.Group){
    // Match the apprentice shell and projecting brim. The scan originally
    // faces -Z, with the head joint 1.54 m above the shoes.
    const head=this.part('Helmet',[[.128,0,0],[.13,.098,.157,-.04],[.139,.101,.159,-.04],
      [.142,.107,.131,-.021],[.18,.101,.123,-.021],[.209,.09,.11,-.021],
      [.23,.067,.083,-.021],[.244,.039,.05,-.021],[.25,0,0,-.021]])
    const id=this.bones.length-1
    source.traverse(o=>{
      if(!(o instanceof T.SkinnedMesh)||o.parent?.name!=='WorkerHeadMesh'||!o.material.name.startsWith('Skin'))return
      // Weld sub-pixel face detail while preserving the jaw and nose.
      const geo=o.geometry as T.BufferGeometry,p=geo.attributes.position,ids=geo.index
      const cells=new Map<number,number>(),remap=new Uint32Array(p.count)
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
        const key=Math.round(x*125)+256*Math.round(y*125)+65536*Math.round(z*125)
        let at=cells.get(key)
        if(at===undefined){
          at=this.xyz.length/3
          cells.set(key,at)
          this.xyz.push(x,y-1.54,z+.01)
          this.joints.push(id,0,0,0);this.weights.push(1,0,0,0)
        }
        remap[i]=at
      }
      for(let i=0;i<(ids?.count??p.count);i+=3){
        const a=remap[ids?ids.getX(i):i],b=remap[ids?ids.getX(i+1):i+1],c=remap[ids?ids.getX(i+2):i+2]
        if(a!==b&&b!==c&&c!==a)this.tris.push(a,b,c)
      }
    })
    return head
  }
  finish(){
    const geo=new T.BufferGeometry()
    geo.setIndex(this.tris)
    geo.setAttribute('position',new T.Float32BufferAttribute(this.xyz,3))
    geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(this.joints,4))
    geo.setAttribute('skinWeight',new T.Float32BufferAttribute(this.weights,4))
    // Three supplies its own depth material during a light pass. The
    // regular camera must never render the inside of a face or write
    // depth over the tool, including in the reflected view.
    const material=new T.MeshBasicMaterial({
      colorWrite:false,depthWrite:false,depthFunc:T.NeverDepth,shadowSide:T.DoubleSide
    })
    const mesh=new T.SkinnedMesh(geo,material)
    mesh.add(...this.bones)
    mesh.bind(new T.Skeleton(this.bones),new T.Matrix4())
    mesh.name='Operator · body shadow'
    mesh.raycast=()=>{}
    mesh.castShadow=true
    // Keep this untextured silhouette independent of the shared WebGL depth
    // material. Otherwise its first pass can inherit a glove's UV variant
    // until the first switch between one- and two-handed tools.
    mesh.customDepthMaterial=new T.MeshDepthMaterial()
    mesh.visible=mesh.frustumCulled=false
    return mesh
  }
}

function limb(s:Silhouette,side:number){
  const suffix=side===1?'R':'L'
  return {side,
    thigh:s.part('Thigh'+suffix,[[-.17,0,0],[0,.098,.104],[.39,.103,.106],[.65,.094,.096],[1,.071,.077],[1.13,0,0]]),
    shin:s.part('Shin'+suffix,[[-.13,0,0],[0,.073,.081],[.31,.079,.087],[.83,.061,.067],[1,.062,.063],[1.08,0,0]]),
    boot:s.part('Shoe'+suffix,[[0,0,0],[.002,.061,.14,-.053],[.035,.064,.143,-.053],
      [.075,.061,.134,-.048],[.113,.056,.084,-.014],[.158,.048,.056],[.16,0,0]]),
    cap:s.part('Shoulder'+suffix,[[0,0,0],[.12,.071,.074],[.68,.083,.08],[1,.071,.07],[1.14,0,0]]),
    upper:s.part('Upper sleeve'+suffix,[[-.25,0,0],[-.23,.035,.034],[-.17,.063,.062],[-.08,.08,.078],
      [.11,.085,.083],[.64,.073,.074],[.95,.064,.066],[1.06,.062,.063],[1.14,.048,.049],[1.19,.028,.028],[1.21,0,0]]),
    fore:s.part('Cuff'+suffix,[[-.245,0,0],[-.22,.029,.03],[-.16,.05,.051],[-.085,.062,.063],
      [0,.065,.066],[.34,.067,.064],[.81,.052,.052],[.87,.054,.054],[.98,.046,.047],[1,.041,.042],[1.02,0,0]]),
    fist:s.part('Resting glove'+suffix,[[-.15,0,0],[-.13,.03,.044],[-.06,.04,.055],[.01,.036,.038],[.02,0,0]])
  }
}

export class PlayerShadow{
  readonly mesh:T.SkinnedMesh<T.BufferGeometry,T.MeshBasicMaterial>
  private torso:T.Bone
  private head:T.Bone
  private legs:ReturnType<typeof limb>[]
  private axis=new V()
  private hip=new V()
  private knee=new V()
  private ankle=new V()
  private shoulder=new V()
  private collar=new V()
  private chest=new V()
  private elbow=new V()
  private wrist=new V()
  private hands=[new V(),new V()]
  private rest=new V()
  private swing=new T.Quaternion()
  private inverse=new T.Matrix4()
  private yaw=new T.Quaternion()
  constructor(source:T.Group){
    const s=new Silhouette()
    this.torso=s.part('Work shirt',[[-.04,0,0],[.01,.162,.126],[.18,.186,.131],[.31,.182,.137],
      [.48,.17,.13],[.7,.186,.147,-.008],[.84,.211,.116],[.9,.15,.087],[.94,.075,.075],[1.04,.068,.071],[1.06,0,0]])
    this.head=s.head(source)
    this.legs=[limb(s,1),limb(s,-1)]
    this.mesh=s.finish()
  }
  private link(joint:T.Bone,a:T.Vector3,b:T.Vector3){
    joint.position.copy(a)
    joint.scale.y=this.axis.subVectors(b,a).length()
    joint.quaternion.setFromUnitVectors(up,this.axis.normalize())
  }
  // A camera elbow exists to keep the near plane clear. Its virtual
  // shoulder moves independently of the chest, so copying it here can
  // fold a forearm over the visor or leave a ten-centimetre upper arm.
  // Solve the two sleeves from the real cuff and a clavicle on the shirt.
  private solveSleeve(s:number,spare:boolean,walls:T.Plane[]){
    const {wrist,shoulder,axis,elbow}=this
    const upper=.309,lower=.266
    const span=axis.subVectors(wrist,shoulder).length()
    if(span<1e-7)axis.set(0,0,-1)
    else axis.multiplyScalar(1/span)
    // Let the collarbone follow the reach. Both limits use the same
    // projection so even a wrist tucked against the shoulder can bend.
    const follow=.037*smoothstep(span,.41,.62)
    const d=T.MathUtils.clamp(span-follow,upper-lower+.033,upper+lower-.006)
    shoulder.addScaledVector(axis,span-d)
    const along=(d*d+upper*upper-lower*lower)/(2*d)
    const radius=Math.sqrt(Math.max(0,upper*upper-along*along))
    // Swing a natural bend vector with the wrist direction instead of
    // projecting a fixed pole. Projection can flip the elbow by 180°
    // as the hand passes through the pole while looking at the floor.
    const rest=this.rest
    if(spare)rest.set(0,-.669,-.743).normalize()
    else rest.set(0,-.19,-.982).normalize()
    elbow.set(s*(spare?.27:.23),rest.z,-rest.y)
    elbow.applyQuaternion(this.swing.setFromUnitVectors(rest,axis))
    elbow.setLength(radius).addScaledVector(axis,along).add(shoulder)
    if(fitJoint(elbow,wrist,walls,lower,.072))
      shoulder.sub(elbow).setLength(upper).add(elbow)
    fitJoint(shoulder,elbow,walls,upper,.087)
  }
  pose(p:Player,camera:T.PerspectiveCamera,arms:readonly Arm[],held:boolean,climbing:boolean,freeLeft:boolean,hammer:HammerShadow,walls:T.Plane[]){
    const {mesh,head,torso,hip,knee,ankle,shoulder,elbow,wrist}=this
    // The camera is the parent for visibility and lifetime only. Counter
    // pitch and the ladder lean so the feet stay on the player's floor.
    mesh.quaternion.copy(camera.quaternion).invert()
    mesh.position.set(p.x,p.y,p.z).sub(camera.position).applyQuaternion(mesh.quaternion)
    mesh.quaternion.multiply(this.yaw.setFromAxisAngle(up,p.yaw))
    mesh.updateMatrix()
    this.inverse.copy(mesh.matrix).invert()
    // The hammer is in view space. The body is upright in player space.
    for(const wall of walls){
      wall.constant+=wall.normal.dot(mesh.position)
      wall.normal.transformDirection(this.inverse)
    }
    const speed=hypot(p.vx,p.vz),walk=smoothstep(speed,0,2.4)
    const forward=-(p.vx*sin(p.yaw)+p.vz*cos(p.yaw))/Math.max(.01,speed)
    const lateral=(p.vx*cos(p.yaw)-p.vz*sin(p.yaw))/Math.max(.01,speed)
    const stride=p.stride+Math.PI*.25,step=walk*sin(stride)
    const squat=p.crouch,eye=p.eye-p.y
    // Load the stance from the two actual wrists. Use differential reach
    // to turn the leading shoulder towards its grip, including on the
    // shovel. A hand resting by the hip must not steer the chest.
    let lead=0,forwardLoad=0,liftLoad=0,high=0
    if(held)for(let i=0;i<2;i++){
      const target=this.hands[i].copy(arms[i].wrist)
      hammer.anchor(target)
      target.applyMatrix4(this.inverse)
      if(i===1&&freeLeft)continue
      shoulder.set(i?-.18:.18,eye-.225,.086+.043*squat)
      const reach=this.axis.subVectors(target,shoulder).length()
      const effort=smoothstep(reach,.405,.866)
      const above=smoothstep(target.y-eye,-.17,.41)
      const push=smoothstep(reach,.525,.89)
      lead+=(i?-1:1)*effort
      high=Math.max(high,above*effort)
      forwardLoad=Math.max(forwardLoad,push*smoothstep(-target.z,.01,.59))
      liftLoad=Math.max(liftLoad,push*above)
    }
    // Straighten the knees and roll up onto the balls of the feet on
    // the last part of a reach. Keep the rendered climbing boots planted.
    const heel=p.grounded&&!climbing?.056*liftLoad*(1-.45*walk)*(1-squat):0
    // Bent legs give the hips room to come forward and rise without
    // lifting a boot, rather than hinging further down to reach upward.
    const straighten=squat*Math.max(liftLoad,forwardLoad)
    const pelvic=.86-.45*squat+p.bob+heel+.023*liftLoad+.069*straighten
    const back=.066+.193*squat,weight=.075*forwardLoad+.038*high+.174*straighten
    const hipX=.018*step+.019*lead
    hip.set(hipX,pelvic,back-weight)
    // The spine swings on an arc about the pelvis. Its length for a given
    // crouch stays constant while looking up, even on a diagonal reach.
    const spine=.659-.137*squat
    const dz=.017-.193*squat+.174*straighten-.176*forwardLoad+.032*high
    const dx=.024*lead
    head.position.set(dx,Math.sqrt(spine*spine-dx*dx-dz*dz),dz).add(hip)
    head.quaternion.setFromAxisAngle(this.axis.set(1,0,0),p.pitch*.57)
    this.link(torso,hip,head.position)
    torso.rotateY(lead*(.44-.17*high))
    torso.rotateZ(.119*lead*high)
    // Shift the weight with the helmet, keeping the spine at full length.
    for(const wall of walls){
      const brim=this.axis.set(0,.14,-.066).applyQuaternion(head.quaternion).add(head.position)
      // The broadest ring rolls with the shirt on overhead reaches.
      this.chest.set(0,.84*spine,0).applyQuaternion(torso.quaternion).add(hip)
      const move=Math.max(.213-wall.distanceToPoint(this.chest),
        .145-wall.distanceToPoint(brim),.19-wall.distanceToPoint(hip))
      if(move>0){
        hip.addScaledVector(wall.normal,move)
        head.position.addScaledVector(wall.normal,move)
      }
    }
    const pelvisX=hip.x,pelvisZ=hip.z
    torso.position.copy(hip)
    this.chest.lerpVectors(hip,head.position,.817+.047*high)
    for(let i=0;i<2;i++){
      const l=this.legs[i],s=l.side
      // During the climb the rendered climbing legs already cast their
      // own shadow at the exact tread heights, including the swinging shoe.
      if(climbing){
        for(const j of [l.thigh,l.shin,l.boot]){j.position.copy(hip);j.scale.setScalar(0)}
      }else{
        l.thigh.scale.setScalar(1);l.shin.scale.setScalar(1);l.boot.scale.setScalar(1)
        const reach=s*.243*step,lift=p.grounded?.09*walk*Math.max(0,s*cos(stride)):.105+s*.056
        l.boot.position.set(s*.129+.67*lateral*reach,lift+heel,back-.08*squat-forward*reach)
        l.boot.rotation.set(-Math.asin(heel/.193),-s*.12,0,'YXZ')
        hip.set(s*.097+pelvisX,pelvic,pelvisZ)
        ankle.set(0,.091,0).applyQuaternion(l.boot.quaternion).add(l.boot.position)
        const span=this.axis.subVectors(ankle,hip).length()
        this.axis.normalize()
        knee.set(.13*s,0,-1)
        knee.addScaledVector(this.axis,-knee.dot(this.axis)).setLength(Math.sqrt(Math.max(0,.399**2-span**2/4)))
          .addScaledVector(this.axis,span/2).add(hip)
        this.link(l.thigh,hip,knee)
        this.link(l.shin,knee,ankle)
      }
      const rise=held&&!(i===1&&freeLeft)?smoothstep(this.hands[i].y-eye,-.174,.414):0
      shoulder.set(s*(.18-.021*rise),.072*rise,-.029*rise).applyQuaternion(torso.quaternion).add(this.chest)
      if(held){
        wrist.copy(this.hands[i])
        this.solveSleeve(s,i===1&&freeLeft,walls)
        l.fist.scale.setScalar(0)
      }else{
        elbow.set(s*.247,shoulder.y-.26,shoulder.z+.024+.09*s*step)
        wrist.set(s*.265,elbow.y-.23,elbow.z-.075+.08*s*step)
        l.fist.scale.setScalar(1)
      }
      l.fist.position.copy(wrist)
      this.collar.set(s*.092,-.008,0).applyQuaternion(torso.quaternion).add(this.chest)
      this.link(l.cap,this.collar,shoulder)
      this.link(l.upper,shoulder,elbow)
      this.link(l.fore,elbow,wrist)
    }
  }
  dispose(){
    this.mesh.removeFromParent()
    this.mesh.skeleton.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.mesh.customDepthMaterial?.dispose()
  }
}
