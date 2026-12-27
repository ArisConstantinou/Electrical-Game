import * as T from 'three'
import {HammerContact,structureHit} from '../remake/contact'
import type {Wall} from '../remake/world'

const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const rad=T.MathUtils.degToRad
function verify(condition:unknown,reason:string):asserts condition{
  if(!condition)throw Error(reason)
}

// The player's eye can pass either side of the centre of a jamb without
// moving the chisel from the narrow end of the brick.
export function columnPoses(){
  const camera=new T.PerspectiveCamera(65,1.6,.025,120)
  const point=v(),world=v(),ray=new T.Ray()
  const root=new T.Group()
  const wall={root,spec:{width:2,height:3,depth:.20},body:{contactDepth:()=>0}} as unknown as Wall
  const slab=new T.Box3(v(-1,0,-.2),v(1,3,0))
  const geometry=new T.BoxGeometry(2,3,.2).toNonIndexed().translate(0,1.5,-.1)
  const concrete=new T.Mesh(geometry,new T.MeshBasicMaterial())
  concrete.userData.pieces=[{start:0,end:geometry.attributes.position.count,box:slab}]
  let checks=0
  function aim(){
    camera.updateMatrixWorld()
    ray.origin.copy(camera.position)
    camera.getWorldDirection(ray.direction)
    verify(ray.intersectBox(slab,world),'Fixture missed wall end')
    return {wall,world,local:world,distance:ray.origin.distanceTo(world),back:ray.origin.z<-.1}
  }
  function check(pose:HammerContact,solid=false){
    verify(pose.visible&&pose.blocked===solid,'Contact lost or false masonry strike')
    verify(Math.hypot(pose.position.x,pose.position.y)<.00001,'Tip jumped sideways')
    const samples=(pose as unknown as {probes:{p:T.Vector3}[]}).probes
    for(const probe of samples){
      point.copy(probe.p).applyQuaternion(pose.rotation).add(pose.position).applyMatrix4(camera.matrixWorld)
      verify(!slab.containsPoint(point),'Chisel or housing penetrated a return')
    }
    const direction=point.set(0,0,-1).applyQuaternion(pose.rotation).transformDirection(camera.matrixWorld)
    verify(direction.dot(ray.direction)>.957,'Hammer turned across the camera')
    verify(!camera.rotation.x||direction.y*camera.rotation.x>0,'Reversed pitch')
    checks++
  }
  for(const sign of [-1,1])for(const pitch of [-35,0,35]){
    const pose=new HammerContact()
    camera.rotation.set(rad(pitch),sign*Math.PI/2,0,'YXZ')
    for(const z of [-.115,-.105,-.099,-.095,-.08,-.06]){
      camera.position.set(sign*1.295,1.52,z)
      const before=pose.rotation.clone()
      const contact=pose.solve(camera,[wall],aim(),1/60,true,.05,false,0,0)
      check(pose)
      verify(contact&&Math.abs(contact.local.x-sign)<.002,'End cut migrated onto broad face')
      if(z!==-.115)verify(before.angleTo(pose.rotation)<.001,'Jamb centre flipped the housing')
    }
  }

  // Sweep a real concrete corner and the equivalent breakable wall, in
  // both directions. The normal changes by ninety degrees at the edge.
  for(const sign of [-1,1])for(const pitch of [-33,0,33])for(const solid of [true,false]){
    const pose=new HammerContact()
    camera.position.set(sign*1.34,1.52,.34)
    for(let i=0;i<=100;i++){
      camera.rotation.set(rad(pitch),sign*rad(35+i*.2),0,'YXZ')
      const target=aim(),before=pose.rotation.clone(),last=pose.position.clone()
      const stop=solid?structureHit([concrete],ray,camera,2):null
      if(solid)verify(stop,'Fixture missed concrete')
      const contact=pose.solve(camera,solid?[]:[wall],solid?null:target,1/60,false,.05,false,.31,0,stop)
      verify(!!contact!==solid,'Wrong contact material')
      check(pose,solid)
      if(!i)continue
      verify(before.angleTo(pose.rotation)<rad(3),'Heading jumped at corner')
      verify(last.distanceTo(pose.position)<.026,'Unexpected recoil at corner')
    }
  }

  // Crossing from concrete to flush brick must preserve the bearing.
  // Looking away afterwards should release the brace and return to rest.
  for(const pitch of [-32,0,32]){
    const pose=new HammerContact()
    camera.rotation.set(rad(pitch),-.63,0,'YXZ')
    camera.position.set(-.34,1.5,.451)
    const target=aim(),stop=structureHit([concrete],ray,camera,2)
    verify(stop,'Fixture missed concrete')
    pose.solve(camera,[],null,1/60,false,.05,false,0,0,stop)
    check(pose,true)
    const before=pose.rotation.clone(),offset=pose.eyeOffset.clone()
    pose.solve(camera,[wall],target,1/60,false,.05,false,0,0)
    check(pose)
    verify(before.angleTo(pose.rotation)<.001&&offset.distanceTo(pose.eyeOffset)<.001,
      'Identical surface changed the view')
    for(let i=0;i<60;i++)pose.solve(camera,[],null,1/60,false,.05,false,0,0)
    verify(Math.abs(pose.position.z+1.065)<.001&&!pose.cuttingFace,'Failed to release wall')
  }
  geometry.dispose()
  concrete.material.dispose()
  console.log(checks,'hammer poses clear wall ends, concrete corners and material transitions.')
}
