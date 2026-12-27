import assert from 'node:assert/strict'
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import {CrewOrders} from '../remake/crew-orders'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import {clearance} from '../remake/route'
import {Work} from '../remake/work'
import type {World} from '../remake/world'
import {apprentice} from './crew-slide-cases'
import {shiftHarness} from './shift-clock-cases'

// Snapshot the actual cutting edge in the frame that was shown. Sampling
// the prop's visible child includes the SDS slide, blade roll and width.
// Neither the requested target nor the IK solver's cached tip is evidence
// that steel reached the point where material will be removed.
function edgeOf(hammer:T.Object3D,scene:T.Scene,edge:T.Line3){
  for(let o:T.Object3D|null=hammer;o;o=o.parent){
    if(!o.visible)return false
    if(o===scene)break
    if(!o.parent)return false
  }
  let found=false
  hammer.traverseVisible(node=>{
    if(node.name!=='Flared cutting edge'&&node.name!=='Point chisel')return
    assert.ok(!found,'Two chisel tips visible at once')
    const half=node.name==='Point chisel'?0:.025
    edge.start.set(-half,0,0).applyMatrix4(node.matrixWorld)
    edge.end.set(half,0,0).applyMatrix4(node.matrixWorld)
    found=true
  })
  return found
}

export async function crewFeedCases(){
  const source=await apprentice()
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const spec={...initialPlan.walls[0],x:-1.45,z:-.65,width:2.4,height:2.8,yaw:.53}
  const outlet={...initialPlan.outlets[0],x:.42,y:.82,rise:.4,run:.19}
  const plan={...initialPlan,walls:[spec],outlets:[outlet]}
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71)
  root.position.set(spec.x,0,spec.z)
  root.rotation.y=spec.yaw
  root.add(body.group,objects)
  scene.add(root)
  scene.updateMatrixWorld(true)
  const wall={root,objects,body,spec}
  let crew:Crew|undefined
  try{
    // Match the existing GLB fixture. No renderer or texture downloads.
    const noop=()=>{}
    const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    crew=new Crew(scene,plan)
    await crew.ready
    const worker=crew,hammer=worker.firstHammer
    assert.ok(hammer)
    const world={scene,crew:worker,crewSize:1,plan,walls:[wall],station:{servings:8,needsMix:false},
      camera:new T.PerspectiveCamera(),ray:new T.Raycaster(),coat:{chip:()=>false}}
    const work=new Work(world as unknown as World,noop,noop)
    const orders=new CrewOrders(work)
    const edge=new T.Line3(),nearest=new T.Vector3(),player=new T.Vector3(4,0,3)
    const strike=body.hit.bind(body)
    let visible=false,phase=0,count=0,worst=0,deepest=0,back=false,impactHeight=0
    body.hit=(local,radius,energy,direction)=>{
      assert.ok(visible,'Hammer damaged masonry while hidden')
      assert.ok(phase>=.70,'Damage before the impact frame was shown')
      const at=root.localToWorld(local.clone())
      if(edge.start.equals(edge.end))nearest.copy(edge.start)
      else edge.closestPointToPoint(at,true,nearest)
      const miss=nearest.distanceTo(at)
      assert.ok(miss<=.0026,'Visible chisel missed blow '+count+' by '+(miss*1000).toFixed(2)+' mm')
      const depth=back?spec.depth+local.z:-local.z
      assert.ok(depth<spec.depth/2,'Impact on the opposite face')
      deepest=Math.max(deepest,depth)
      worst=Math.max(worst,miss)
      impactHeight=local.y
      count++
      return strike(local,radius,energy,direction)
    }
    let interrupted=0,advances=0,feed=0
    const beforeTip=new T.Vector3(),afterTip=new T.Vector3()
    function tick(dt:number,background=false){
      const impacts=count
      root.worldToLocal(edge.getCenter(beforeTip))
      if(background){work.advanceMaterials(dt);work.afterPose()}
      else work.update(dt,false,false,false)
      if(phase===.70&&interrupted<3){
        const previous=count
        // Interrupt the planted frame just before the scheduler consumes it.
        // A missing model, a retracted tool, or a layer cleared by the
        // player must all prevent damage from the pending blow.
        if(interrupted===0)hammer!.visible=false
        if(interrupted===1)hammer!.position.add(new T.Vector3(0,0,.045))
        if(interrupted===2){
          const local=root.worldToLocal(edge.start.clone())
          const old=body.contactDepth(local.x,local.y,false)
          for(let k=0;k<8&&body.contactDepth(local.x,local.y,false)===old;k++)strike(local,.029,1)
          assert.notEqual(body.contactDepth(local.x,local.y,false),old)
        }
        orders.update(dt)
        assert.equal(count,previous,'Stale impact '+interrupted)
        interrupted++
      }else orders.update(dt)
      worker.update(dt,player)
      scene.updateMatrixWorld(true)
      visible=edgeOf(hammer!,scene,edge)
      if(visible&&count>impacts){
        root.worldToLocal(edge.getCenter(afterTip))
        const delta=(back?1:-1)*(afterTip.z-beforeTip.z)
        if(delta>.005){advances++;feed=Math.max(feed,delta)}
      }
      phase=orders.status()[0].phase??0
    }

    for(const rear of [false,true]){
      back=rear
      const x=back?-.22:-.62,y=back?.87:1.14,dt=back?.05:1/60
      const before=count
      for(const u of [x,x+.12]){
        const local=new T.Vector3(u,y,back?-spec.depth:0)
        work.mark({wall,local,world:root.localToWorld(local.clone()),distance:.8,back})
      }
      work.cancel()
      tick(dt)
      assert.equal(orders.sprayJobs.length,1)
      if(!rear){
        for(let f=0;f<2500&&orders.sprayJobs.length;f++)tick(dt)
      }else{
        let steps=0
        const {clock,pass,wake}=shiftHarness(delta=>{tick(delta,true);steps++})
        clock.sync('live',true)
        for(let i=0;i<120&&count===before;i++){pass(500);wake()}
        assert.ok(count>before&&orders.sprayJobs.length,'No background strike before pause')
        clock.sync('paused',true)
        const state=()=>[steps,count,phase,work.removed,orders.sprayJobs[0]?.cursor]
        const paused=state()
        pass(60000);wake()
        clock.sync('live',true)
        assert.deepEqual(state(),paused)
        pass(500);wake()
        assert.equal(steps,paused[0]+10,'Paused time advanced the hammer')
        for(let i=0;i<120&&orders.sprayJobs.length;i++){pass(1000);wake()}
        clock.sync('off',false)
        assert.ok(count>paused[1])
        console.log('Background apprentice resumed after 60s paused and made',count-before,'verified blows.')
      }
      assert.equal(orders.sprayJobs.length,0,JSON.stringify(orders.status()))
      assert.ok(count>before,'Spray completed without cutting')
      for(let i=0;i<=24;i++){
        const d=body.contactDepth(x+i*.005,y,back)
        assert.ok(d>=clearance&&d<spec.depth,'Incomplete chase at '+i+' on '+(back?'rear':'front'))
      }
    }

    assert.equal(interrupted,3)
    assert.ok(advances>=2,'No post-impact feed into newly opened bricks')
    console.log('Immediate apprentice feed',advances,'strokes, deepest frame',Math.round(feed*1000),'mm')
    back=false
    // A long high trace on the rotated wall needs at least two placements.
    // Reuse the same visible-edge assertion as the ground-level cuts.
    const left=-.65,right=.035,y=2.65
    for(const x of [left,right]){
      const local=new T.Vector3(x,y,0)
      work.mark({wall,local,world:root.localToWorld(local.clone()),distance:.8,back:false})
    }
    work.cancel()
    let last='',opens=0,descents=0
    const workerModel=scene.getObjectByName('Site apprentice 1')!
    const prior=count
    for(let i=0;i<5500;i++){
      const n=count
      tick(.05)
      const state=worker.ladderStatus(0)
      if(state!==last){
        if(state==='Opening ladder')opens++
        if(state==='Climbing down')descents++
        last=state
      }
      if(n!==count){
        assert.equal(state,'On ladder','Damaged overhead clay during ladder transfer')
        assert.ok(Math.abs(workerModel.position.y-.78)<1e-5)
      }
      if(i&&orders.sprayJobs.length===0&&!state)break
    }
    assert.equal(orders.sprayJobs.length,0,JSON.stringify(orders.status()))
    assert.equal(worker.ladderStatus(0),'')
    assert.ok(opens>=2&&opens===descents&&count>prior)
    assert.equal(workerModel.position.y,0)
    for(let x=left;x<right;x+=.005)assert.ok(body.contactDepth(x,y,false)>=clearance,'Skipped high mark '+x)
    console.log('High sprayed line',count-prior,'impacts across',opens,'ladder placements and descents.')
    // Follow one continuous rising line, including a lost contact on the
    // platform. No advancement is allowed until the bit is seated again.
    const column=.24,low=1.77,high=2.74
    // Simulate r185's first native upload after the wall depth probes
    // captured their attributes. Later blows must see the live index buffer.
    body.group.traverse(o=>{
      if(o instanceof T.Mesh&&o.geometry.index?.array instanceof Uint16Array){
        o.geometry.index.array=new Uint32Array(o.geometry.index.array)
      }
    })
    for(let i=0;i<=24;i++){
      const local=new T.Vector3(column,low+(high-low)*i/24,0)
      work.mark({wall,local,world:root.localToWorld(local.clone()),distance:.8,back:false})
    }
    work.cancel()
    const arms=['L','R'].map(s=>[workerModel.getObjectByName('upper_arm'+s)!,workerModel.getObjectByName('forearm'+s)!])
    const joint=new T.Vector3()
    let grounded=0,elevated=0,misses=0,relocated=false
    for(let i=0;i<3500;i++){
      const n=count
      const interrupt=!relocated&&impactHeight>2.16&&phase===.70&&worker.ladderStatus(0)==='On ladder'
      if(interrupt){hammer.visible=false;misses++}
      tick(.04)
      const state=worker.ladderStatus(0)
      if(interrupt)assert.equal(count,n,'Cut without contact on ladder')
      if(misses&&state==='Climbing down')relocated=true
      if(n!==count){
        if(impactHeight>=1.85){
          assert.equal(state,'On ladder','Overhead blow from ground level')
          assert.ok(Math.abs(workerModel.position.y-.78)<1e-5)
          elevated++
        }else if(!state)grounded++
        for(const [shoulder,elbow] of arms){
          const rise=elbow.getWorldPosition(joint).y-shoulder.getWorldPosition(joint).y
          assert.ok(rise<.11,'Raised elbow beside the helmet at '+impactHeight)
        }
      }
      if(i&&!orders.sprayJobs.length&&!state)break
    }
    assert.ok(grounded&&elevated&&misses>=8&&relocated,'No ladder recovery on rising spray line')
    assert.equal(orders.sprayJobs.length,0,JSON.stringify(orders.status()))
    assert.equal(worker.ladderStatus(0),'')
    for(let h=low;h<=high;h+=.005)assert.ok(body.contactDepth(column,h,false)>=clearance,'Skipped vertical mark '+h)
    console.log('Rising spray line finished',grounded,'ground and',elevated,'ladder impacts after',misses,'missed contacts.')
    const before=count
    assert.ok(work.progress(0)<1)
    orders.assign(0,0)
    for(let f=0;f<2500&&work.progress(0)<1;f++)tick(1/30)
    assert.ok(work.progress(0)>=1&&count>before,'Planned recess unfinished '+JSON.stringify(orders.status()))
    assert.ok(deepest>.010,'Only superficial contacts exercised')
    // Keep three independent pieces of steel in flight on one wall.
    // The order queue must never consume another apprentice's contact.
    orders.assign(0,-1)
    orders.resize(3)
    const lanes=[-.81,0,.81],edges=lanes.map(()=>new T.Line3()),valid=lanes.map(()=>false),phases=lanes.map(()=>0)
    const active=lanes.map(()=>0)
    for(const x of lanes){
      for(const y of [1.32,1.48]){
        const local=new T.Vector3(x,y,0)
        work.mark({wall,local,world:root.localToWorld(local.clone()),distance:.8,back:false})
      }
      work.cancel()
    }
    const check=body.hit.bind(body)
    body.hit=(local,radius,energy,direction)=>{
      const lane=lanes.findIndex(x=>Math.abs(x-local.x)<.016)
      assert.ok(lane>=0,'A hammer left its own spray line')
      const owner=orders.sprayJobs.find(job=>Math.abs(job.points[0]-lanes[lane])<.001)!.owner
      edge.copy(edges[owner]);visible=valid[owner]
      phase=phases[owner]
      active[owner]++
      return check(local,radius,energy,direction)
    }
    for(let i=0;i<3200;i++){
      work.update(.05,false,false,false)
      orders.update(.05)
      if(!i)assert.equal(orders.sprayJobs.length,3)
      if(!orders.sprayJobs.length)break
      worker.update(.05,player)
      scene.updateMatrixWorld(true)
      const scheduled=orders.status()
      for(let j=0;j<3;j++){
        phases[j]=scheduled[j].phase??0
        const tool=scene.getObjectByName('Site apprentice '+(j+1))?.getObjectByName('Apprentice / hammer')
        valid[j]=!!tool&&edgeOf(tool,scene,edges[j])
      }
    }
    assert.equal(orders.sprayJobs.length,0,JSON.stringify(orders.status()))
    assert.ok(active.every(n=>n>0))
    console.log('Crew simultaneous contact counts',active)
    console.log('Apprentice front/rear chases and planned recess passed '+count+' blows, worst visible edge gap '+
      (worst*1000).toFixed(2)+' mm, deepest impact '+(deepest*1000).toFixed(1)+' mm.')
  }finally{
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
    crew?.dispose()
    body.dispose()
  }
}
