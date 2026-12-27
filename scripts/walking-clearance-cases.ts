import * as T from 'three'
import {initialPlan} from '../remake/plan'
import {tools} from '../remake/work'
import type {WorkingTool} from '../remake/tools'
import type {WorkerRig} from '../remake/rig'
import type {Crew} from '../remake/crew'
import type {CrewHands} from '../remake/crew-hands'

// Measure the rendered skin and meshes independently of the collision
// profiles. A ray through the centre of the screen often misses a jamb.
const slabs=initialPlan.walls.map(spec=>{
  const root=new T.Group()
  root.position.set(spec.x,0,spec.z)
  root.rotation.y=spec.yaw
  root.updateMatrixWorld(true)
  const box=new T.Box3(new T.Vector3(-spec.width/2,0,-spec.depth),new T.Vector3(spec.width/2,spec.height,0))
  return {root,spec,box,local:root.matrixWorld.clone().invert()}
})
const p=new T.Vector3(),q=new T.Vector3(),ndc=new T.Vector3()
function nearby(position:T.Vector3){
  return slabs.filter(s=>s.box.distanceToPoint(q.copy(position).applyMatrix4(s.local))<1.85)
}
function check(v:T.Vector3,near:typeof slabs,label:string,r=0,view?:T.Camera){
  for(const s of near){
    q.copy(v).applyMatrix4(s.local)
    const b=s.box
    const depth=Math.min(q.x-b.min.x,b.max.x-q.x,q.y,b.max.y-q.y,q.z-b.min.z,-q.z)+r
    if(depth<=.00005)continue
    if(view){
      ndc.copy(v).project(view)
      if(Math.max(Math.abs(ndc.x),Math.abs(ndc.y),Math.abs(ndc.z))>1)continue
    }
    throw Error(label+' crossed wall '+s.spec.id+' by '+(depth*1000).toFixed(2)+' mm')
  }
}
function checkTool(root:T.Object3D,near:typeof slabs,id:string){
  let checked=0
  root.traverseVisible(o=>{
    if(!(o instanceof T.Mesh))return
    const a=o.geometry.getAttribute('position')
    for(let i=0;i<a.count;i+=7){
      check(p.fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld),near,id)
      checked++
    }
  })
  if(!checked)throw Error(id+' missing from view')
}
export function walkingClearanceCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const skin:T.SkinnedMesh[]=[]
  rig.group.traverseVisible(o=>{if(o instanceof T.SkinnedMesh)skin.push(o)})
  if(!skin.some(o=>o.material instanceof T.Material&&o.material.name==='Scanned graphite work glove')||
    !skin.some(o=>o.name.includes('sleeves')))throw Error('Missing first-person skin')
  const probe=rig as unknown as {current:WorkingTool}
  let count=0
  try{
    rig.clearance.bindPlan(initialPlan)
    for(const [id] of tools){
      if(id==='hammer')continue // hammerEdgeCases measures its separate projection
      const poses=[
        [-2.169,-2.569,.42,.38,4.87],[0,-3.231,-Math.PI/2-.16,.38,1.71],
        [-2.169,-2.569,2.8,.38,1.71],[2.169,-2.569,-.8,-.65,1.71],[2.169,-2.569,-2.1,.38,1.71],
        [0,-2.565,1.23,.47,1.75],[0,-2.565,.52,.47,1.75],[0,-2.565,-1.23,.47,4.7],
        [0,-2.565,0,0,4.7],[2.17,-2.309,-2.356,.374,2.467],
        [0,-2.57,-1.57,-.62,1.71],[0,-2.57,1.57,-.62,1.71]
      ]
      // Round the west doorway and return along the opposite face. Keep
      // gait and pose history alive through every step of the turn.
      for(const reverse of [false,true])for(let n=0;n<24;n++){
        const a=(reverse?23-n:n)*Math.PI/23
        poses.push([-2.5+.335*Math.cos(a),-.66+.252*Math.sin(a),a+(reverse?Math.PI:0),
          .68*Math.sin(n*.27),n*.48,1/30])
      }
      for(const [x,z,yaw,pitch,stride,dt] of poses){
        camera.position.set(x,1.62,z)
        camera.rotation.set(pitch,yaw,0,'YXZ')
        camera.updateMatrixWorld(true)
        const ray=new T.Ray(camera.position,camera.getWorldDirection(new T.Vector3()))
        let distance=Infinity,wallYaw:number|undefined
        const near=nearby(camera.position)
        for(const s of near){
          const hit=ray.clone().applyMatrix4(s.local).intersectBox(s.box,q)
          if(!hit)continue
          const d=hit.applyMatrix4(s.root.matrixWorld).distanceTo(camera.position)
          if(d<distance){distance=d;wallYaw=s.spec.yaw}
        }
        for(let i=0;i<(dt?1:3);i++)rig.update(dt||.09,{tool:id,time:1+count/30,grounded:true,moving:1.55,forward:1,
          lateral:stride>3?-1:1,stride,crouch:0,use:false,pulse:0,charge:0,tilt:0,roll:0,
          distance,wallDistance:distance,wallYaw})
        camera.updateMatrixWorld(true)
        if(probe.current.root.name!=='Operator / '+id)throw Error('Wrong tool equipped for '+id)
        for(const o of skin){
          const sleeve=o.name.includes('sleeves')
          const label=id+' '+o.name+' at '+[x,z,yaw]
          for(let j=0;j<o.geometry.getAttribute('position').count;j+=sleeve?19:dt?3:1)
            check(o.getVertexPosition(j,p).applyMatrix4(o.matrixWorld),near,label,0,sleeve?camera:undefined)
        }
        checkTool(probe.current.root,near,id)
        count++
      }
    }
    console.log(count,'walking poses with skinned gloves, sleeves and held tools passed.')
  }finally{
    rig.clearance.bind([],[],[])
    camera.position.set(0,0,0)
    camera.rotation.set(0,0,0,'YXZ')
    camera.updateMatrixWorld(true)
  }
}

export function watchCrewArms(scene:T.Scene,count:number){
  const actors=Array.from({length:count},(_,i)=>{
    const actor=scene.getObjectByName('Site apprentice '+(i+1))!
    const bones:T.Bone[]=[]
    actor.traverse(o=>{
      if(o instanceof T.Bone&&/^(forearm|hand|middle|index|ring|little|thumb)/.test(o.name))bones.push(o)
    })
    if(bones.length<=10)throw Error('Missing joint probes for '+actor.name)
    return {actor,bones}
  })
  return ()=>{
    for(const {actor,bones} of actors){
      actor.updateMatrixWorld(true)
      const near=nearby(actor.position)
      for(const b of bones){
        const radius=b.name.startsWith('forearm')?.058:b.name.startsWith('hand')?.035:.009
        check(p.setFromMatrixPosition(b.matrixWorld),near,actor.name+' '+b.name,radius)
      }
    }
  }
}

// Run after the last patrol. Rotate the loaded prop through the front,
// back and sides of both returns, including the transition into a tuck.
export function crewCarryCases(team:Crew){
  const probe=team as unknown as {workers:{model:T.Object3D,hands:CrewHands}[]}
  const {model,hands}=probe.workers[0]
  const skin:{mesh:T.SkinnedMesh,indices:number[]}[]=[]
  model.traverseVisible(mesh=>{
    if(!(mesh instanceof T.SkinnedMesh))return
    const indices:number[]=[],ids=mesh.geometry.getAttribute('skinIndex'),weights=mesh.geometry.getAttribute('skinWeight')
    for(let i=0;i<ids.count;i++){
      let k=0
      for(let j=1;j<4;j++)if(weights.getComponent(i,j)>weights.getComponent(i,k))k=j
      if(/^(forearm|hand|middle|ring|thumb|index|little)/.test(mesh.skeleton.bones[ids.getComponent(i,k)].name))indices.push(i)
    }
    if(indices.length)skin.push({mesh,indices})
  })
  if(!skin.length)throw Error('Missing apprentice skin')
  let count=0
  for(const [tool,action] of [['shovel','empty'],['trowel','refill']]){
    for(const [x,z] of [[0,-2.46],[-2.07,-2.46],[2.07,-2.46],[2.07,-2.1],[-2.07,-.66],
      [0,2.4],[0,-2.25],[0,-2.05],[0,-1.85],[1.77,-2.03],[1.62,-1.8]]){
      model.position.set(x,0,z)
      const near=nearby(model.position)
      for(let j=0;j<=32;j++){
        const yaw=j*Math.PI/16
        model.rotation.y=yaw
        model.updateMatrixWorld(true)
        hands.update(.05,{x,z,yaw,tool,target:new T.Vector3(),phase:0,gang:1,angle:0,action},true)
        model.updateMatrixWorld(true)
        checkTool(model.getObjectByName('Apprentice / '+tool)!,near,tool)
        for(const {mesh,indices} of skin)for(let k=0;k<indices.length;k+=6)
          check(mesh.getVertexPosition(indices[k],p).applyMatrix4(mesh.matrixWorld),near,tool+' carry')
        count++
      }
    }
  }
  console.log(count,'loaded shovel and trowel turns passed.')
}
