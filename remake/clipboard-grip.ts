import {Bone,Euler,MathUtils,Matrix4,Quaternion,Vector3} from 'three'

type Point=[number,number,number]
type Digit='thumb'|'index'|'middle'|'ring'|'little'
type Pose={
  wrist:Point
  forward:Point
  thumbSide:Point
  targets:Record<Digit,[Point,Point,Point]>
}

// Board coordinates in mm, relative to the right edge or the graphite tip.
// Each target steers one joint and never changes the scanned bone lengths.
// The thumb opposes the four fingers across the 8 mm backing on the right.
// On the left the index sits over the shaft and the middle supports it below.
const poses:Record<'R'|'L',Pose>={
  R:{
    wrist: [68,-54,45], forward: [-0.5,0.46,-0.74], thumbSide: [0.04,0.85,0.53],
    targets: {
      thumb:  [[9,21.9,17.8], [-12.6,38.5,8.6], [-28,66,7.8]],
      index:  [[-14,22,-26], [-40.1,22,-20.1], [-60,20,-18]],
      middle: [[-16,1,-26], [-46.1,1,-20.2], [-68.1,1,-18.1]],
      ring:   [[-18,-20,-30], [-41,-19,-17.9], [-60,-18,-15.9]],
      little: [[-12.7,-34.2,-22.6], [-34.8,-33.2,-11.7], [-48.1,-32.3,-9.3]],
    }
  },
  L:{
    wrist: [-163.34,106.83,43.27], forward: [0.95437,-0.29485,-0.0473], thumbSide: [-0.04357,-0.2942,0.95475],
    targets: {
      thumb: [[-106.5,41.8,59.7],[-87.1,24.4,33.8],[-67.1,16.9,31.4]],
      index: [[-27.1,48.5,64.3],[-30.5,23,49.2],[-47.2,17.9,41.8]],
      middle: [[-39.2,52.8,35],[-40,26.9,17.6],[-67.1,2.6,23]],
      ring: [[-51.11,51.61,9.38],[-69.5,30.89,0.07],[-87.78,38.93,3.8]],
      little: [[-68.26,60.36,-10.69],[-86.28,46.92,-15.66],[-98.89,59.82,-12.26]],
    }
  }
}
const up=new Vector3(0,1,0)
const mm=(p:Point)=>new Vector3(...p).multiplyScalar(.001)
export const pencilRotation=new Quaternion().setFromUnitVectors(up,new Vector3(-0.78,0.28,0.56).normalize())
// Slide the fitted tripod a little up the shaft to clear the paper when
// the wrist approaches from the left. The fingertips stay on the barrel.
export const pencilOffset=up.clone().applyQuaternion(pencilRotation).multiplyScalar(.007)
// All left-hand targets share the lead as their origin. The pad of the
// thumb opposes the index across the shaft, leaving the web open for the
// eraser. Swing the whole grip as a unit to keep the nib on the control.
const leftPose=new Quaternion().setFromEuler(new Euler(0.28209,0.56229,1.21056,'YXZ'))
const rightPose=new Quaternion().setFromEuler(new Euler(0.62727,0.75397,1.35019,'YXZ'))
export function writingTilt(out:Quaternion,x:number,width:number){
  // Keep the wrist below and left of the tip, even on the last slider.
  return out.slerpQuaternions(leftPose,rightPose,MathUtils.smoothstep(x,-width*.44,width*.08))
}

// The tripod stays on the pencil. Extend the ring finger under the leaf,
// then close its pad against the underside of the middle fingertip.
const under:Point[]=[[-64.45,52.42,10.07],[-65.43,22.25,9.11],[-49.6,3.89,-1.06]]
const reach:Point[]=[[-67.81,52.07,7.72],[-72.53,23.67,5.04],[-57.79,2.27,-8.22]]

// Fit once to the loaded skeleton. Moving the tip or raising the board
// transforms the entire grip together so the barrel cannot roll the wrist.
export class ClipboardGrip {
  readonly wrist:Vector3
  readonly rotation:Quaternion
  private joints:{bone:Bone,rotation:Quaternion,reach?:Quaternion,under?:Quaternion}[]=[]
  constructor(side:'R'|'L',fingers:Map<string,{b:Bone,rest:Quaternion}>){
    const pose=poses[side]
    this.wrist=mm(pose.wrist)
    const forward=new Vector3(...pose.forward).normalize()
    const across=new Vector3(...pose.thumbSide).multiplyScalar(side==='R'?-1:1)
    const back=new Vector3().crossVectors(across,forward).normalize()
    across.crossVectors(forward,back)
    this.rotation=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across,forward,back))
    const fit=(digit:string,targets:Point[])=>{
      const parent=this.rotation.clone(),at=this.wrist.clone()
      return targets.map((target,i)=>{
        const {b,rest}=fingers.get(digit+'.0'+(i+1)+'.'+side)!
        at.add(b.position.clone().applyQuaternion(parent))
        const rotation=parent.clone().multiply(rest)
        const aim=mm(target).sub(at).normalize()
        const turn=new Quaternion().setFromUnitVectors(up.clone().applyQuaternion(rotation),aim)
        rotation.premultiply(turn).normalize()
        const joint={bone:b,rotation:parent.clone().invert().multiply(rotation)}
        parent.copy(rotation)
        return joint
      })
    }
    for(const [digit,targets] of Object.entries(pose.targets)){
      const joints=fit(digit,targets)
      if(side==='L'&&digit==='ring'){
        const open=fit(digit,reach),closed=fit(digit,under)
        joints.forEach((j,i)=>this.joints.push({...j,reach:open[i].rotation,under:closed[i].rotation}))
      }else this.joints.push(...joints)
    }
    if(side==='L')this.wrist.add(pencilOffset)
  }
  apply(extend=0,pinch=0){
    for(const {bone,rotation,reach,under} of this.joints){
      bone.quaternion.copy(rotation)
      if(reach&&under&&extend)bone.quaternion.slerp(reach,extend).slerp(under,pinch)
    }
  }
}
