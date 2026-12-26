import assert from 'node:assert/strict'
import * as T from 'three'
import {WorkerRig} from '../remake/rig'
import {HammerContact} from '../remake/contact'
import type {WorkingTool} from '../remake/tools'
import type {Wall} from '../remake/world'
import {tools} from '../remake/work'

// Real visual meshes, including the moving blade, trigger and battery. The
// perpendicular wall can catch a tool even if the centre ray never sees it.
export function clearanceCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  function wall(id:number,x:number,z:number,yaw:number){
    const root=new T.Group()
    root.position.set(x,0,z)
    root.rotation.y=yaw
    root.updateMatrixWorld(true)
    return {root,spec:{id,x,z,yaw,width:6,height:3,depth:.2},body:{contactDepth:()=>0}} as unknown as Wall
  }
  const front=wall(1,0,0,0),left=wall(2,0,0,Math.PI/2),right=wall(3,0,0,-Math.PI/2)
  const probe=rig as unknown as {current:WorkingTool}
  let count=0,live=0
  const p=new T.Vector3(),aabb=new T.Box3()
  function measure(id:string){
    aabb.makeEmpty()
    const root=probe.current.root
    assert.equal(root.name,'Operator / '+id)
    root.traverseVisible(node=>{
      if(!(node instanceof T.Mesh))return
      const points=node.geometry.getAttribute('position')
      for(let i=0;i<points.count;i++)aabb.expandByPoint(p.fromBufferAttribute(points,i).applyMatrix4(node.matrixWorld))
    })
    assert.ok(!aabb.isEmpty(),id+' hidden during near-wall use')
    count++
  }
  try{
    for(const [id] of tools){
      const solver=new HammerContact()
      for(const back of [false,true])for(const gap of [.235,.34,.5,.69])for(const yaw of [-.68,0,.68]){
        const side=yaw<0?right:left
        const walls=yaw===0?[front]:[front,side]
        const d=gap/Math.cos(yaw)
        camera.position.set(yaw===0?.8:(yaw<0?-.24:.24),1.5,back?-.2-gap:gap)
        camera.rotation.set(0,yaw+(back?Math.PI:0),0,'YXZ')
        camera.updateMatrixWorld(true)
        rig.clearance.bind(walls,[],[],()=>0)
        const world=new T.Vector3(0,0,-d).applyMatrix4(camera.matrixWorld)
        const hit={wall:front,local:world.clone(),world,distance:d,back}
        for(const active of [false,true]){
          const s={tool:id,distance:d,wallDistance:d,wallYaw:0,time:1,moving:0,crouch:0,use:active,pulse:0,
            charge:0,grounded:true,tilt:0,roll:0,contactPose:solver}
          for(let i=0;i<3;i++){
            if(id==='hammer')solver.solve(camera,walls,hit,.17,active,.05,false,0,0)
            rig.update(.17,s)
          }
          camera.updateMatrixWorld(true)
          measure(id)
          const axial=back?-.2-aabb.max.z:aabb.min.z
          const flank=yaw===0?1:yaw<0?-aabb.max.x:aabb.min.x
          const detail=id+' gap='+gap+' back='+back+' yaw='+yaw+' use='+active
          assert.ok(Math.min(axial,flank)>-.001,detail+' penetration '+[axial,flank])
          if(active&&gap>=.5&&yaw===0&&['drill','driver','grinder','hammer'].includes(id)){
            assert.ok(rig.atSurface,detail+' failed to reach wall '+axial)
            live++
          }
        }
      }
    }
  }finally{
    camera.position.set(0,0,0)
    camera.rotation.set(0,0,0)
    camera.updateMatrixWorld(true)
    rig.clearance.bind([],[],[])
  }
  console.log(count,'tool poses clear both wall faces and sideways returns,',live,'on-target power contacts.')
}
