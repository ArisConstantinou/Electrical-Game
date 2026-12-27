import assert from 'node:assert/strict'
import * as T from 'three'
import {Dressing} from '../remake/dressing'
import {groundingCases} from './grounding-cases'
import {Player,initialPlan} from '../remake/plan'
import {prepareSupplies,Supplies,type SupplySave} from '../remake/supplies'

export async function supplyCases(){
  await prepareSupplies()
  const scene=new T.Scene(),camera=new T.PerspectiveCamera()
  const dressing=new Dressing(scene)
  const {supplies:props,solids}=dressing
  const p=new Player()
  const boot=(s?:SupplySave)=>new Supplies(props,initialPlan,solids,()=>0,undefined,s)
  let sim=boot()
  const advance=(seconds:number,hz=60)=>{
    for(let i=0;i<Math.round(seconds*hz);i++)sim.update(1/hz,p,()=>false)
  }
  const face=(x:number,z:number,point:T.Vector3)=>{
    p.reset(initialPlan)
    p.x=x;p.z=z
    camera.position.set(x,p.eye,z)
    camera.lookAt(point)
    const rotation=new T.Euler().setFromQuaternion(camera.quaternion,'YXZ')
    p.pitch=rotation.x;p.yaw=rotation.y
  }
  try{
    assert.equal(props.length,6)
    groundingCases(props)
    const save=sim.save()
    // Simulate reading the clipboard beside stationary stock, then
    // resume a pickup. Idle time must not become one large physics step.
    p.reset(initialPlan)
    advance(2,120)
    assert.deepEqual(sim.save(),save,'Stationary loads stayed asleep')
    face(props[3].root.position.x-1.08,props[3].root.position.z,props[3].root.position)
    assert.ok(sim.pick(camera))
    advance(1/120,120)
    assert.ok(props[3].root.position.y<.10,'No catch-up jump after sleeping')
    sim.drop()
    sim.dispose();sim=boot(save)
    const released:number[][]=[]
    const sounds=new Set<string>()
    for(const [i,item] of props.entries()){
      const {x,z}=item.root.position
      face(x-1.08,z,item.root.position)
      assert.equal(sim.target(camera)?.solid,item.solid,'Reachable '+item.name+' '+i)
      assert.ok(sim.pick(camera))
      assert.ok(!sim.pick(camera),'Cannot pick up two items')
      p.pitch=-.10
      advance(1)
      assert.ok(item.solid.held&&item.root.position.y>1.1,'Lift '+item.name)
      assert.ok(!item.shadow.visible,'No floating slab contact')
      const turn=item.root.quaternion.clone()
      sim.rotate(15)
      advance(.7)
      assert.ok(turn.angleTo(item.root.quaternion)>.17,'Rotate '+item.name)
      if(i===3){
        const carried=sim.save()
        sim.dispose();sim=boot(carried)
        assert.equal(sim.held?.solid,item.solid)
      }
      const high=item.root.position.y
      sim.drop()
      assert.ok(!item.solid.held)
      advance(.2)
      const fall=high-item.root.position.y
      assert.ok(fall>.16&&fall<.24,'Free fall '+item.name+' '+fall)
      for(let j=0;j<180;j++){
        advance(1/60)
        if(sim.impact)sounds.add(sim.impact.kind)
      }
      assert.ok(item.root.position.y>=.01&&item.root.position.y<.5,'Lands '+item.name)
      released.push(item.root.position.toArray())
      const settled=sim.save()
      sim.dispose();sim=boot(settled)
      assert.ok(item.root.position.distanceTo(new T.Vector3(...released[i]))<.001)
      sim.dispose();sim=boot(save)
    }

    assert.deepEqual([...sounds].sort(),['bag','brick','coil','pipes'])
    // Turn the full length bundle alongside the player in open space.
    const aisle=structuredClone(save)
    aisle.poses[0]=[0,.0136,-.6,0,Math.SQRT1_2,0,Math.SQRT1_2,0,0,0,0,0,0]
    sim.dispose();sim=boot(aisle)
    face(0,.35,props[0].root.position)
    assert.ok(sim.pick(camera))
    p.pitch=0
    advance(1)
    sim.rotate(90)
    advance(1.5)
    assert.ok(Math.abs(Math.cos(props[0].solid.yaw!))>.99&&Math.abs(props[0].solid.x)>.28,
      'Longitudinal pipes clear the player, yaw='+props[0].solid.yaw+', x='+props[0].solid.x)
    sim.drop()
    // Drop a smaller brick onto a larger one. Lifting its support must
    // wake the stack, including after a saved shift.
    const stack=structuredClone(save)
    stack.poses[3]=[0,.0505,0,0,0,0,1,0,0,0,0,0,0]
    stack.poses[5]=[0,.45,0,0,0,0,1,0,0,0,0,0,0]
    sim.dispose();sim=boot(stack)
    p.reset(initialPlan)
    advance(3)
    assert.ok(props[3].shadow.visible&&!props[5].shadow.visible,'Only the bottom brick shades the slab')
    const level=props[5].root.position.y
    assert.ok(Math.abs(level-.1515)<.004,'Resting on another brick '+level)
    face(0,1.05,new T.Vector3(0,.05,.101))
    assert.ok(sim.pick(camera)&&sim.held?.solid===props[3].solid)
    p.pitch=0
    advance(2)
    assert.ok(props[5].root.position.y<.09,'Unblocked brick returns to ground')
    sim.drop()
    const toss=structuredClone(save)
    toss.poses[3]=[0,1,-2,0,0,0,1,0,0,-12,0,2,0]
    for(const hz of [30,60,120]){
      sim.dispose();sim=boot(toss)
      p.reset(initialPlan)
      let closest=Infinity
      for(let i=0;i<hz/5;i++){
        advance(1/hz,hz)
        closest=Math.min(closest,props[3].root.position.z)
      }
      assert.ok(closest>-2.76&&closest<-2.5&&sim.save().poses[3][9]>0,'Wall stops throw at '+hz+' Hz, z='+closest)
      face(0,-3.3,props[3].root.position)
      assert.ok(!sim.pick(camera),'Cannot grab through the back wall')
    }
    console.log('Movable supplies passed: all six grips, turns, free fall, stacks, saves, wall and occlusion at 30/60/120 Hz.')
  }finally{sim.dispose();dressing.dispose()}
}
