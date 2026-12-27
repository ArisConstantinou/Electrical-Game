import * as T from 'three'
import type {WorkerRig} from '../remake/rig'

// Check the deformed sleeve, not just the hand socket. A wrist can stay on
// the handle while the elbow folds above the eye and covers the blade.
export function cutterPoseCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const skin=rig.group.getObjectByName('First-person work shirt · articulated sleeves and cuffs')
  if(!(skin instanceof T.SkinnedMesh))throw Error('Missing cutter sleeve')
  const joint=skin.skeleton.bones.findIndex((b:T.Bone)=>/^forearm\.?R$/.test(b.name))
  if(joint<0)throw Error('Missing right elbow')
  const index=skin.geometry.getAttribute('skinIndex'),samples:number[]=[]
  for(let i=0;i<index.count;i+=19)if(index.getX(i)===joint)samples.push(i)
  if(!samples.length)throw Error('Missing right sleeve samples')
  const origin=camera.position.clone(),orientation=camera.quaternion.clone()
  const v=new T.Vector3(),mv=new T.Matrix4(),e=camera.projectionMatrix.elements
  const root=new T.Group(),spec={id:5,width:4,height:3,depth:.17,x:0,z:0,yaw:0}
  const input={tool:'cutter',distance:Infinity,moving:0,crouch:0,use:false,time:1,
    pulse:0,charge:0,grounded:true,tilt:0,roll:0}
  let count=0
  try{
    for(let i=0;i<3;i++)rig.update(.3,input)
    rig.clearance.bind([{root,spec}],[],[])
    for(let choice=0;choice<3;choice++){
      rig.pipeMotion.choice=choice
      for(const d of [.245,.33,.52,.62])for(const use of [false,true])for(let f=0;f<=24;f++){
        // Turn past the end of the slab. The jaw and hand may be pushed
        // back even when the centre ray has already cleared the corner.
        const yaw=(f-12)*Math.PI/12,pitch=.48*Math.sin(f*.4)
        camera.position.set(1.87,1.63,d)
        camera.rotation.set(pitch,yaw,0,'YXZ')
        camera.updateMatrixWorld(true)
        const hit=d/(Math.cos(yaw)*Math.cos(pitch))
        const distance=hit>0&&Math.abs(1.87-d*Math.tan(yaw))<2?hit:Infinity
        rig.update(.05,{...input,distance,wallDistance:distance,wallYaw:0,use,
          time:3+f/30,stride:.32*f,moving:1.55,forward:1,lateral:1})
        camera.updateMatrixWorld(true)
        skin.skeleton.bones[joint].getWorldPosition(v).applyMatrix4(camera.matrixWorldInverse)
        if(v.y>-.11)throw Error('Cutter elbow rose into view '+[choice,d,use,f])
        mv.multiplyMatrices(camera.matrixWorldInverse,skin.matrixWorld)
        for(const i of samples){
          skin.getVertexPosition(i,v).applyMatrix4(mv)
          if(v.z>=-camera.near||Math.abs(v.x*e[0])>-v.z)continue
          if(v.y*e[5]>v.z*.15)throw Error('Cutter sleeve crossed sightline '+[choice,d,use,f])
        }
        count++
      }
    }
    console.log(count,'cutter turns kept the right sleeve below the sightline across three grips.')
  }finally{
    rig.clearance.bind([],[],[])
    camera.position.copy(origin)
    camera.quaternion.copy(orientation)
    camera.updateMatrixWorld(true)
  }
}
