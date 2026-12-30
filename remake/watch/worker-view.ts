import * as T from 'three'
import type {Frame} from './sequence'
import type {Grip} from '../tools'

const V=T.Vector3,{smoothstep,clamp}=T.MathUtils
// WebGPU r185 caches bindings per draw object. Giving a live actor
// another geometry and disposing it later can free the original clothing's
// shared vertex buffers. Give each alternate its own stable draw object.
// The skeleton and materials still belong to the actor.
function variant(source:T.SkinnedMesh,geometry:T.BufferGeometry){
  const copy=source.clone(false),visible=source.visible
  copy.geometry=geometry
  copy.name=source.name+' · living room'
  copy.visible=false
  return {
    attach(){source.parent!.add(copy)},
    use(active:boolean){copy.visible=visible&&active;source.visible=visible&&!active},
    release(){copy.removeFromParent();source.visible=visible;geometry.dispose()}
  }
}

// The head shares its material with the other workers' clothing. Keep
// identity, eyes and PPE unchanged and warm just the skin round the cheeks.
function flushFace(face:T.Object3D){
  const patches:Array<{face:ReturnType<typeof variant>,set:(strain:number)=>void}>=[]
  face.traverse(o=>{
    if(!(o instanceof T.SkinnedMesh))return
    const base=o.geometry,src=base.getAttribute('color')
    if(!src)return
    const geo=base.clone(),out=geo.getAttribute('color'),p=geo.getAttribute('position')
    const mask=new Float32Array(p.count)
    for(let i=0;i<p.count;i++){
      const y=p.getY(i),z=p.getZ(i)
      if(src.getX(i)<.09)continue
      mask[i]=smoothstep(-z,.035,.109)*smoothstep(y,1.51,1.59)*(1-smoothstep(y,1.64,1.69))
    }
    const face=variant(o,geo)
    patches.push({face,set(strain){
      face.use(strain>0)
      for(let i=0;i<mask.length;i++)if(mask[i]){
        const v=mask[i]*strain
        out.setXYZ(i,src.getX(i)*(1+.31*v),src.getY(i)*(1-.31*v),src.getZ(i)*(1-.21*v))
      }
      out.needsUpdate=true
    }})
  })
  for(const p of patches)p.face.attach()
  let last=0
  return {set(value:number){
    if(value===last)return
    for(const patch of patches)patch.set(value)
    last=value
  },restore(){for(const patch of patches)patch.face.release()}}
}

// First-person clothing needs clearance behind the sight line when
// kneeling. Set back the centre of the vest in bind space, feathering to
// zero at the shoulders and belt. Keep a closed surface and full sleeves.
function firstPerson(model:T.Object3D){
  const layers:ReturnType<typeof variant>[]=[]
  model.getObjectByName('WorkerBodyMesh')?.traverse(mesh=>{
    if(!(mesh instanceof T.SkinnedMesh))return
    const whole:T.BufferGeometry=mesh.geometry,p=whole.getAttribute('position')
    let close:T.BufferGeometry|undefined
    for(let i=0;i<p.count;i++){
      const weight=smoothstep(p.getY(i),.85,1.23)*(1-smoothstep(Math.abs(p.getX(i)),.143,.233))
      if(!weight)continue
      close??=whole.clone()
      close.getAttribute('position').setZ(i,p.getZ(i)+.115*weight)
    }
    if(close)layers.push(variant(mesh,close))
  })
  for(const l of layers)l.attach()
  return {show(own:boolean){for(const l of layers)l.use(own)},
    dispose(){for(const l of layers)l.release()}}
}

export function workerView(model:T.Object3D){
  const head=model.getObjectByName('head')!,face=model.getObjectByName('WorkerHeadMesh')!
  const skin=flushFace(face)
  const visible=[head.visible,face.visible]
  const eye=new V(),aim=new V(),dir=new V(),target=new V()
  const right=model.getObjectByName('handR')!,left=model.getObjectByName('handL')!
  let cut:ReturnType<typeof firstPerson>|undefined,hidden=false
  function show(own:boolean){
    if(own===hidden)return
    hidden=own
    if(own&&!cut)cut=firstPerson(model)
    cut?.show(own)
    head.visible=!own&&visible[0]
    face.visible=!own&&visible[1]
  }
  return {
    pose(frame:Frame|undefined,own:boolean){
      show(own&&!!frame)
      skin.set(frame?.cable&&!frame.giving?frame.cable.effort:0)
    },
    view(camera:T.PerspectiveCamera,f:Frame,grips:readonly Grip[]|undefined,pan:number,pitch:number){
      const yaw=f.body.yaw
      // Look from the current rig, including the actual kneel, tread
      // height and head lean. The player's own arms and tools stay visible.
      head.getWorldPosition(eye)
      head.getWorldDirection(dir)
      eye.addScaledVector(dir,.092)
      eye.y+=.074
      aim.copy(eye).addScaledVector(dir.set(-Math.sin(yaw),0,-Math.cos(yaw)),1.12)
      aim.y-=.26
      if(grips?.length){
        target.copy(grips[0].p)
        if(grips[1])target.lerp(grips[1].p,.5)
        aim.lerp(target,.92)
        if(f.focus)aim.lerp(f.focus,.43)
        if(['barrow','stock','drum','carryPan'].includes(f.action))aim.lerp(eye,.07).addScaledVector(dir,.43)
      }else if(f.pose&&!f.carrying){
        aim.copy(f.pose.target)
        if(f.action!=='chisel'&&f.action!=='drill')aim.lerp(right.getWorldPosition(target),.24)
      }else if(f.focus)aim.lerp(f.focus,.85)
      else if(f.carrying)aim.lerp(right.getWorldPosition(target),.48)
      else if(f.pad)aim.lerp(left.getWorldPosition(target),.38)
      const dx=aim.x-eye.x,dz=aim.z-eye.z
      const delta=Math.atan2(-dx,-dz)-yaw
      const turn=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-1.03,1.03)
      const vertical=Math.atan2(aim.y-eye.y,Math.max(.09,Math.hypot(dx,dz)))
      camera.position.copy(eye)
      camera.rotation.set(clamp(vertical+pitch,-1.53,1.46),yaw+turn+pan,0,'YXZ')
      const fov=clamp(78+Math.max(0,1.26-camera.aspect)*38,78,111)
      if(camera.near!==.018||camera.fov!==fov){
        camera.near=.018;camera.fov=fov;camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld()
    },
    restore(){show(false);cut?.dispose();skin.restore()}
  }
}
