import assert from 'node:assert/strict'
import * as T from 'three'
import {Dressing} from '../remake/dressing'
import {groundingCases} from './grounding-cases'
import {Player,initialPlan} from '../remake/plan'
import {prepareSupplies,Supplies,type SupplySave} from '../remake/supplies'

import {Masonry} from '../remake/masonry'
import {releaseCourses} from '../remake/bearing'
import {Collapse} from '../remake/collapse'

function fallingBrickCase(depth:number){
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  const spec={...initialPlan.walls[0],x:0,z:0,yaw:0,width:.31,height:.65,depth}
  const body=new Masonry(spec.width,spec.height,spec.depth,17)
  const wall={root,objects,spec,body}
  const sim=new Collapse(scene,[wall])
  try{
    const b=body.field,crushed:number[]=[]
    for(let y=b.course;y<2*b.course;y++)for(let x=0;x<b.nx;x++){
      b.detach(x,y,b.full)
      crushed.push((y*b.nx+x)*32)
    }
    const units=releaseCourses(b,{crushed,detached:[]})
    assert.equal(units.length,1)
    sim.drop(wall,units,false)
    const brick=scene.getObjectByName('Fallen masonry')!,start=brick.position.y
    sim.update(.1)
    assert.ok(start-brick.position.y>.04&&start-brick.position.y<.06,'gravity in metres')
    for(let n=0;n<180;n++)sim.update(1/60)
    if(depth===.1){
      // For this eccentric release the thin partition tips off the ledge.
      assert.ok(brick.position.y>.035&&brick.position.y<.19,'tipped to floor')
      return
    }
    assert.ok(brick.position.y<start-.16&&brick.position.y>.23,'rest on remaining course')
    for(let y=0;y<b.course;y++)for(let x=0;x<b.nx;x++)b.detach(x,y,b.full)
    sim.sync(wall)
    for(let n=0;n<120;n++)sim.update(1/60)
    assert.ok(brick.position.y>.035&&brick.position.y<.19,'releasing the seat wakes settled rubble')
  }finally{sim.dispose();body.dispose()}
  assert.equal(scene.children.length,0)
}

// Drop one full unit clear of its wall. The two paths use the shared
// worksite simulation and the standalone simulation of custom plans.
function impactCase(depth:number,height:number,hz:number,shared=false,stack=false){
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  const spec={...initialPlan.walls[0],x:0,z:0,yaw:0,width:.31,height:.22,depth}
  const body=new Masonry(spec.width,spec.height,spec.depth,17)
  const wall={root,objects,spec,body},player=new Player()
  player.x=3
  const supplies=shared?new Supplies([],{...initialPlan,walls:[]},[],()=>0):undefined
  const sim=new Collapse(scene,[wall],supplies)
  root.position.y=height
  try{
    const b=body.field,bits=new Uint32Array(b.nx*b.ny)
    let count=0
    for(let y=0;y<b.ny;y++)for(let x=0;x<b.nx;x++){
      const mask=bits[y*b.nx+x]=b.solid(x,y)
      for(let m=mask;m;m&=m-1)count++
      b.detach(x,y,mask)
    }
    const p={x:0,y:0,w:b.nx,h:b.ny,bits,count}
    const amount=stack?12:1
    for(let i=0;i<amount;i++){
      if(stack)root.position.set((i%4-1.5)*.313,height+Math.floor(i/4)*.225,0)
      sim.drop(wall,[p],false)
    }
    let first=Infinity
    for(let i=1;i<=hz*(stack?5:2);i++){
      supplies?.update(1/hz,player,()=>false)
      sim.update(1/hz)
      if(scene.children.length>amount)first=Math.min(first,i/hz)
    }
    assert.ok(first>=Math.sqrt(2*Math.max(0,height-.07)/9.81),'must make floor contact before breaking')
    for(const piece of scene.children){
      const vertex=new T.Vector3(),positions=(piece as T.Mesh).geometry.getAttribute('position')
      let low=Infinity
      for(let j=0;j<positions.count;j++){
        vertex.fromBufferAttribute(positions,j).applyQuaternion(piece.quaternion).add(piece.position)
        low=Math.min(low,vertex.y)
      }
      assert.ok(low>-.009&&low<.55,'lowest point after settling: '+low)
      if(stack)assert.ok(piece.position.length()<5,'no explosive separation of overlapping shards')
      else assert.equal(piece.name,height<.2?'Fallen masonry':'Fractured masonry')
    }
    if(supplies){
      let mass=0
      supplies.sim.forEachRigidBody(o=>{if(o.isDynamic())mass+=o.mass()})
      assert.ok(Math.abs(mass-amount*1650*count*b.dx*b.dy*b.dz)<.0005,'conserve clay mass')
    }
    return scene.children.length
  }finally{sim.dispose();supplies?.dispose();body.dispose()}
}

function pairedImpact(depth:number,gap:number){
  const scene=new T.Scene(),player=new Player(),root=new T.Group()
  player.x=3
  const spec={...initialPlan.walls[0],x:0,z:0,yaw:0,width:.31,height:.22,depth}
  const body=new Masonry(spec.width,spec.height,depth,17)
  const wall={root,objects:new T.Group(),spec,body}
  const supplies=new Supplies([],{...initialPlan,walls:[]},[],()=>0)
  const sim=new Collapse(scene,[wall],supplies)
  try{
    const b=body.field,bits=new Uint32Array(b.nx*b.ny)
    let count=0
    for(let y=0;y<b.ny;y++)for(let x=0;x<b.nx;x++){
      const mask=bits[y*b.nx+x]=b.solid(x,y)
      for(let m=mask;m;m&=m-1)count++
      b.detach(x,y,mask)
    }
    const drop=(y:number)=>{
      root.position.y=y
      sim.drop(wall,[{x:0,y:0,w:b.nx,h:b.ny,bits,count}],false)
      supplies.sim.forEachRigidBody(o=>{
        if(!o.isDynamic()||o.isSleeping())return
        o.setLinvel({x:0,y:0,z:0},true)
        o.setAngvel({x:0,y:0,z:0},true)
      })
    }
    const tick=()=>{supplies.update(1/120,player,()=>false);sim.update(1/120)}
    drop(.001)
    for(let i=0;i<240;i++)tick()
    drop(spec.height+gap)
    const originals=scene.children.slice()
    for(let i=0;i<180;i++){
      tick()
      if(scene.children.length<=2)continue
      assert.ok(gap>.3&&originals.every(piece=>!piece.parent),'both bricks fracture on the hard collision')
      assert.ok(originals[1].position.y>spec.height,'upper brick has not reached the floor')
      return scene.children.length
    }
    assert.ok(originals.every(piece=>piece.parent===scene),'gentle contact preserves both bricks')
    return scene.children.length
  }finally{sim.dispose();supplies.dispose();body.dispose()}
}

export async function supplyCases(){
  await prepareSupplies()
  fallingBrickCase(.1)
  fallingBrickCase(.4)
  for(const depth of [.1,.4]){
    const light=pairedImpact(depth,.06),medium=pairedImpact(depth,.85),hard=pairedImpact(depth,2.15)
    assert.ok(light===2&&light<medium&&medium<hard,'brick-to-brick impact severity')
    console.log('Brick-on-brick',depth,'m wall, 0.06 / 0.85 / 2.15 m gaps:',light,medium,hard)
    assert.ok(impactCase(depth,2.08,60,true,true)>12,'simultaneous floor impacts')
    const counts=[.12,.55,1.3,2.4].map(h=>impactCase(depth,h,60))
    assert.equal(counts[0],1)
    assert.ok(counts.every((n,i)=>!i||n>counts[i-1]),'more fragments after a higher fall')
    for(const hz of [30,120])assert.equal(impactCase(depth,1.3,hz,true),counts[2])
    console.log('Floor impacts',depth,'m wall, 0.12 / 0.55 / 1.3 / 2.4 m drops:',counts)
  }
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
