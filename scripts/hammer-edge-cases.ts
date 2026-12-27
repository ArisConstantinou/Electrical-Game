import assert from 'node:assert/strict'
import * as T from 'three'
import {HammerContact,structureHit} from '../remake/contact'
import {initialPlan} from '../remake/plan'
import type {WorkerRig} from '../remake/rig'
import type {WorkingTool} from '../remake/tools'
import type {Wall} from '../remake/world'

// The physical mesh can be clear while the depth-tested view of the same
// mesh is inside the wall. Exercise the actual tool and skinned gloves.
export function hammerEdgeCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const spec=initialPlan.walls[0],root=new T.Group()
  root.position.set(spec.x,0,spec.z)
  root.updateMatrixWorld(true)
  const wall={root,spec,frontAt:()=>0,body:{contactDepth:()=>0}} as unknown as Wall
  const slab=new T.Box3(new T.Vector3(-spec.width/2,0,spec.z-spec.depth),
    new T.Vector3(spec.width/2,spec.height,spec.z))
  const frame=rig as unknown as {current:WorkingTool,parallax:{value:T.Vector3},eyeAdvance:{value:number}}
  const gloves:T.SkinnedMesh[]=[]
  rig.group.traverse(o=>{
    if(o instanceof T.SkinnedMesh&&!Array.isArray(o.material)&&o.material.name==='Scanned graphite work glove')gloves.push(o)
  })
  assert.ok(gloves.length)
  const ray=new T.Ray(),p=new T.Vector3(),mv=new T.Matrix4(),dt=1/30
  let poses=0,contacts=0
  function pose(x:number,z:number,yaw:number,pitch:number,crouch:number,walk:number,held:boolean){
    camera.position.set(x,1.62-.62*crouch,z)
    camera.rotation.set(pitch,yaw,0,'YXZ')
    camera.updateMatrixWorld(true)
    ray.origin.copy(camera.position)
    camera.getWorldDirection(ray.direction)
    const world=ray.intersectBox(slab,new T.Vector3())
    const aim=world?{wall,distance:ray.origin.distanceTo(world),world,local:root.worldToLocal(world.clone()),back:z<spec.z-spec.depth/2}:null
    const floor=structureHit([],ray,camera,aim?.distance??Infinity)
    const distance=floor?.distance??aim?.distance??Infinity
    const contactPose=new HammerContact()
    for(let i=0;i<14;i++){
      contactPose.solve(camera,[wall],aim,dt,held,.05,false,0,0,floor)
      rig.update(dt,{tool:'hammer',moving:walk,forward:walk,stride:1.75,use:held,time:i*dt,distance,
        grounded:true,crouch,charge:0,pulse:0,tilt:0,roll:0,contactPose})
    }
    camera.updateMatrixWorld(true)
    const eye=frame.parallax.value,a=frame.eyeAdvance.value,scale=1+a/eye.z,zoom=1+.85*Math.max(0,a)
    const label=[x,z,yaw,pitch,crouch,walk,held].join('/')
    assert.ok(frame.current.root.visible&&Math.hypot(eye.x,eye.y)<.55,'Lost hammer at '+label)
    if(!aim||distance>1.3)assert.ok(!rig.atSurface,'Strike into open air at '+label)
    if(rig.atSurface)contacts++
    // Reconstruct the camera-space position from the clip coordinates
    // and depth output by fitEye. The cutting edge has a separate blend
    // tested by hammerFeedCases. Check every vertex behind that blend.
    const tip=frame.current.root.position
    let aperture=Infinity
    let housing=Infinity,hand=Infinity,checked=0
    function measure(node:T.Object3D){
      if(!(node instanceof T.Mesh))return
      mv.multiplyMatrices(camera.matrixWorldInverse,node.matrixWorld)
      const positions=node.geometry.getAttribute('position')
      const skin=node instanceof T.SkinnedMesh
      for(let i=0;i<positions.count;i++){
        if(skin)node.getVertexPosition(i,p)
        else p.fromBufferAttribute(positions,i)
        p.applyMatrix4(mv)
        const dz=p.z-eye.z
        if(dz<.22)continue
        p.set((p.x+eye.x*dz)/(scale*zoom),(p.y+eye.y*dz)/(scale*zoom),(p.z+a)/scale)
        if(p.z> -camera.near)continue
        if(!skin){
          const dx=p.x/p.z-tip.x/tip.z,dy=p.y/p.z-tip.y/tip.z
          aperture=Math.min(aperture,dx*dx+dy*dy)
        }
        p.applyMatrix4(camera.matrixWorld)
        const gap=Math.max(slab.min.x-p.x,p.x-slab.max.x,slab.min.z-p.z,p.z-slab.max.z,-p.y,p.y-spec.height)
        if(skin)hand=Math.min(hand,gap)
        else housing=Math.min(housing,gap)
        checked++
      }
    }
    frame.current.root.traverseVisible(measure)
    for(const glove of gloves)measure(glove)
    assert.ok(aperture>.012**2,'Motor masks the cutter at '+label+' gap '+Math.sqrt(aperture))
    assert.ok(checked&&Number.isFinite(hand)&&Number.isFinite(housing),'Missing geometry '+label)
    assert.ok(Math.min(hand,housing)>0,'Visible brick overlap at '+label+' housing/glove '+[housing,hand])
    poses++
  }
  rig.clearance.bind([wall],[],[],()=>0)
  try{
    for(const back of [true,false])for(const side of [-1,1]){
      const z=back?slab.min.z-.2301:slab.max.z+.2301
      for(const [pitch,turn,crouch,walk,held] of [
        [-.35,.18,0,0,0],[-.65,.22,0,0,1],[-.95,.28,0,1,0],[-.95,0,1,1,0],
        [0,0,0,1,0],[0,.28,0,1,1],[.35,.22,0,1,0],[0,.50,0,0,1]
      ]){
        pose(0,z,-side*(Math.PI/2+turn)+(back?0:Math.PI),pitch,crouch,walk,!!held)
      }
    }
    for(const side of [-1,1])for(const yaw of [1.01,2.1,2.32,2.64]){
      pose(side*(slab.max.x+.2301),spec.z-spec.depth/2,side*yaw,-.38,0,1,false)
    }
    assert.ok(contacts>=4,'Side clearance disabled real contact')
  }finally{
    camera.position.set(0,0,0)
    camera.rotation.set(0,0,0)
    camera.updateMatrixWorld(true)
    rig.clearance.bind([],[],[])
  }
  console.log(poses,'hammer views clear masonry at both faces and ends, including skinned gloves.')
}
