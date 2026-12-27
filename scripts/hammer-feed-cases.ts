import assert from 'node:assert/strict'
import * as T from 'three'
import {HammerContact,hammerReach} from '../remake/contact'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import type {WorkerRig} from '../remake/rig'
import type {WorkingTool} from '../remake/tools'
import {WallRay} from '../remake/wall-ray'
import {Work} from '../remake/work'
import type {Wall,World} from '../remake/world'

// Use the same order as the game. Aim, settle the model and both grips,
// then test the cutting edge left by clearance before damaging the mesh.
export function hammerFeedCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const dt=1/60,probe=rig as unknown as {current:WorkingTool,eyeAdvance:{value:number}}
  const pose=(contactPose:HammerContact,distance:number,pointed=false,roll=0)=>{
    rig.update(dt,{tool:'hammer',moving:0,stride:0,use:true,time:0,distance,grounded:true,
      crouch:0,charge:0,pulse:0,tilt:0,roll,contactPose,bladeWidth:.05,pointed})
    camera.updateMatrixWorld(true)
    return -probe.current.root.position.z-probe.eyeAdvance.value
  }
  function checkEdge(c:HammerContact){
    // Compare with the actual bit node including roll and internal travel.
    const bit=probe.current.root.getObjectByName('Indexable SDS shank')!
    const p=bit.worldToLocal(c.strike!.world.clone())
    assert.ok(Math.abs(p.x)<.028&&Math.abs(p.y)<.007&&p.z>=-.0027&&p.z<.007,
      'Strike detached from cutting edge '+p.toArray())
  }
  let blows=0,inset=0
  try{
    for(const back of [false,true])for(const reach of [.53,.88,1.17,1.48]){
      let depth=0
      const root=new T.Group(),c=new HammerContact(),pointed=reach===.88,roll=back?.83:0
      const wall={root,spec:{width:6,height:3,depth:.2},body:{contactDepth:()=>depth}} as unknown as Wall
      camera.position.set(0,1.42,back?-.2-reach:reach)
      camera.rotation.set(0,back?Math.PI:0,0,'YXZ')
      camera.updateMatrixWorld(true)
      rig.clearance.bind([wall],[],[],()=>0)
      function frame(held=true){
        const local=new T.Vector3(0,1.42,back?depth-.2:-depth)
        const hit={wall,local,world:local.clone(),distance:reach+depth,back}
        c.solve(camera,[wall],hit,dt,held,.05,pointed,roll,0)
        return pose(c,hit.distance,pointed,roll)
      }
      let rest=0,start=0
      if(reach>hammerReach)for(let i=0;i<32;i++)rest=frame(false)
      for(let i=0;i<32;i++)start=frame()
      if(reach>hammerReach){
        assert.ok(!c.strike&&!rig.atSurface&&-c.position.z<=hammerReach)
        assert.ok(start>rest+.025,'No visible extension towards distant masonry')
        continue
      }
      assert.ok(rig.atSurface)
      checkEdge(c)
      depth=.108
      let last=start
      for(let i=0;i<9;i++){
        const next=frame()
        assert.ok(next>=last-.0001&&next-last<.021,'Bit jumped after breaking a rib')
        if(i<5)assert.ok(c.feeding&&!c.strike&&!rig.atSurface,'Impact or obstruction while crossing empty space')
        last=next
      }
      assert.ok(rig.atSurface&&Math.abs(last-start-depth)<.002,'Housing did not follow cutting depth')
      checkEdge(c)
      assert.ok(!c.touches(probe.current.root.position.clone().add(new T.Vector3(0,0,.012)),probe.current.root.quaternion))
      depth=Infinity
      for(let i=0;i<12;i++){
        c.solve(camera,[wall],null,dt,true,.05,pointed,roll,0)
        pose(c,Infinity,pointed,roll)
        assert.ok(!rig.atSurface&&!c.strike&&c.cuttingFace===wall,'Phantom blow or pose reset through a hole')
      }
      assert.ok(Math.abs(-c.position.z-Math.min(hammerReach,reach+.212))<.001)
    }
    // A lip changes depth abruptly along the blade. Never transfer a
    // side impact to a point on the unbroken front of the same rib.
    for(const [yaw,z,x,depth] of [[.2,.8,.022,.09],[.43,.845,-Math.tan(.43)*.148,.148]]){
      const c=new HammerContact(),root=new T.Group()
      const wall={root,spec:{width:6,height:3,depth:.2},
        body:{contactDepth:(u:number)=>(yaw===.2?u>=0:Math.abs(u)<.08)?depth:0}} as unknown as Wall
      camera.position.set(x+Math.tan(yaw)*(z+depth),1.42,z)
      camera.rotation.set(0,yaw,0,'YXZ')
      camera.updateMatrixWorld(true)
      rig.clearance.bind([wall],[],[],()=>0)
      const local=new T.Vector3(x,1.42,-depth),distance=(z+depth)/Math.cos(yaw)
      for(let i=0;i<20;i++){
        c.solve(camera,[wall],{wall,local,world:local.clone(),distance,back:false},dt,true,.05,false,0,0)
        pose(c,distance)
        if(rig.atSurface)checkEdge(c)
      }
      assert.ok(rig.atSurface&&c.strike&&-c.strike.local.z>depth*.7,'Strike jumped to front skin')
    }

    const spec={...initialPlan.walls[0],x:0,z:0,yaw:0,width:1.6,height:1.8,depth:.2}
    const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
    const body=new Masonry(spec.width,spec.height,spec.depth,913),ray=new T.Raycaster(),surface=new WallRay()
    const wall={spec,root,objects,body}
    root.add(body.group,objects);scene.add(root)
    const plan={...initialPlan,walls:[spec],outlets:[{...initialPlan.outlets[0],x:.5,y:.65,rise:.4,run:.19}]}
    const work=new Work({scene,camera,plan,walls:[wall],station:{servings:8},ray,coat:{chip:()=>false}} as unknown as World,()=>{},()=>{})
    rig.clearance.bind([wall],[],[],()=>0)
    const hit=body.hit.bind(body)
    body.hit=(p,...args)=>{
      assert.ok(rig.atSurface&&work.hammer.strike?.local.equals(p))
      checkEdge(work.hammer)
      blows++;inset=Math.max(inset,-p.z)
      return hit(p,...args)
    }
    try{
      camera.rotation.set(-.21,.17,0,'YXZ')
      for(let i=0;i<405;i++){
        const far=i<36
        camera.position.set(.19,1.25,far?1.52:.68)
        camera.updateMatrixWorld(true);root.updateMatrixWorld(true)
        ray.setFromCamera(new T.Vector2(),camera)
        const a=surface.hit(ray,body.group)
        work.sense(a?{wall,local:a.point.clone(),world:a.point,distance:a.distance,back:false}:null,dt,true)
        pose(work.hammer,a?.distance??Infinity)
        work.update(dt,true,!i,false,rig.atSurface)
        if(far)assert.equal(blows,0)
      }
      assert.ok(blows>=20&&inset>.05,'No sustained feed '+blows+' blows at '+inset)
    }finally{body.dispose()}
  }finally{
    camera.position.set(0,0,0)
    camera.rotation.set(0,0,0)
    camera.updateMatrixWorld(true)
    rig.clearance.bind([],[],[])
  }
  console.log('Hammer feed on both faces, two stepped lips and',blows,'live impacts to',Math.round(inset*1000),'mm passed.')
}
