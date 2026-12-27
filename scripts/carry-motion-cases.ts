import assert from 'node:assert/strict'
import * as T from 'three'
import {WorkerRig} from '../remake/rig'
import {HammerContact} from '../remake/contact'
import {initialPlan,Player} from '../remake/plan'
import {tools} from '../remake/work'
import type {WorkingTool} from '../remake/tools'

// Run with the real models and a fixed animation time. Any movement then
// comes from the step, independent of breathing, motor vibration or recoil.
export function carryMotionCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const probe=rig as unknown as {current:WorkingTool,arms:{hand:T.Bone}[]}
  const dt=1/60,contactPose=new HammerContact(),v=()=>new T.Vector3()
  const s={tool:'hammer',moving:1,stride:0,lateral:0,forward:1,time:0,distance:Infinity,grounded:true,
    crouch:0,use:false,charge:0,pulse:0,tilt:0,roll:0,contactPose}
  const grip=()=>probe.current.root.localToWorld(probe.current.right.p.clone())
  const pose=()=>{
    rig.update(dt,s)
    camera.updateMatrixWorld(true)
  }
  let frames=0,worst=0
  for(const [id] of tools){
    s.tool=id
    const box=new T.Box3(),locks:T.Vector3[]=[]
    for(let i=0;i<120;i++){
      s.stride=i*dt*3.15*2.72
      if(id==='hammer')contactPose.solve(camera,[],null,dt,false,.05,false,0,0)
      pose()
      if(i<60)continue
      const item=probe.current
      box.expandByPoint(grip())
      for(const [j,g] of [item.right,item.left].entries()){
        if(!g)continue
        const local=probe.arms[j].hand.worldToLocal(item.root.localToWorld(g.p.clone()))
        locks[j]??=local
        worst=Math.max(worst,locks[j].distanceTo(local))
      }
      frames++
    }
    const span=box.getSize(v())
    assert.ok(span.x>.035&&span.y>.023&&span.z>.017&&span.length()<.10,id+' stride '+span.toArray())
  }
  assert.ok(worst<.002,'Slip under walking load '+worst)
  s.tool='hammer'
  // Changing walk speed, frame rate or wall-clock time cannot change the
  // position at the same stride once weight transfer has settled.
  function sample(fps:number,moving:number,lateral=0,grounded=true){
    s.grounded=grounded;s.lateral=lateral;s.forward=lateral?0:moving;s.moving=moving
    for(let i=1;i<=fps;i++){
      s.stride=1.75-(1-i/fps)*moving*3.15*2.72
      rig.update(1/fps,s)
    }
    return grip()
  }
  const walk=sample(30,1)
  assert.ok(walk.distanceTo(sample(120,1))<.0001)
  const rest=sample(60,0)
  assert.ok(sample(60,1.77).distanceTo(rest)>walk.distanceTo(rest)*1.2)
  assert.ok(sample(60,1,1).x<sample(60,1,-1).x-.015)
  sample(60,1,0,false)
  const midair=grip()
  s.stride+=2;pose()
  assert.ok(midair.distanceTo(grip())<.0001,'Steps continued in mid-air')
  s.grounded=true;s.use=true;s.distance=.71
  for(let i=0;i<100;i++){
    s.stride+=dt*8.568
    contactPose.solve(camera,[],null,dt,true,.05,false,0,0,{distance:s.distance,normal:v().set(0,0,1)})
    pose()
    assert.ok(probe.current.root.position.distanceTo(contactPose.position)<1e-6,'Stroke moved the bit')
    assert.ok(probe.current.root.quaternion.angleTo(contactPose.rotation)<1e-6,'Stroke steered the bit')
  }
  const p=new Player(),plan={...initialPlan,walls:[initialPlan.walls[0]]}
  const step=()=>p.step(1/120,1,0,false,false,false,plan,[],()=>0)
  let plants=0
  for(let i=0;i<150;i++){
    const prev=p.footfall
    step()
    if(p.footfall!==prev){
      assert.ok(Math.sin(2*p.stride)<-.97,'Sound away from foot plant')
      plants++
    }
  }
  const settled=p.stride
  for(let i=0;i<120;i++)step()
  assert.ok(plants>=2&&Math.abs(settled-p.stride)<.00001,'Walk cycle against a solid wall')
  console.log('Carried tools:',frames,'frames, grip slip',Math.round(worst*10000)/10,'mm. Strafe, sprint, step sound, wall stop, air and bracing passed.')
}
