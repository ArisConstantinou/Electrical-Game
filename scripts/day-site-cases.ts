import assert from 'node:assert/strict'
import * as T from 'three'
import {advanceHour,clockLabel,dayLength,hourGap,lightShift,sunPath} from '../remake/daylight'
import {Earth} from '../remake/earth'
import {terrainAxis,terrainHeight} from '../remake/landscape'
import {CrewPath} from '../remake/crew-path'
import {initialPlan,type Solid} from '../remake/plan'
import {pads,placement,exitRoute} from '../remake/light-positions'
import type {World} from '../remake/world'
import {trowelLoad} from '../remake/trowel-load'
import {clod} from '../remake/slurry'
import {servingSpan} from '../remake/wet-paste'
import {BarrowMotion} from '../remake/barrow-motion'
import {Spills} from '../remake/barrow-spills'
import {FreeTrowel} from '../remake/free-trowel'
import {capacity,WetLoad} from '../remake/wet-load'
import {cargo as watchCargo} from '../remake/watch/cargo'
import {cleanup,collections,frame,progress} from '../remake/watch/sequence'
import {fetchBarrow,parkBarrow,takeWheel,lockWheel,deliver,parked as parkedTime,laserStart,laserEnd} from '../remake/watch/handling'

const near=(x:number,y:number,d=.00001)=>assert.ok(Math.abs(x-y)<d,`${x} should be near ${y}`)
// Independently integrate the displaced ground over the contact triangles.
// This catches a bad diagonal, mismatched shared vertices or lost mass.
function volume(earth:Earth){
  let total=0
  for(const {position:q,index} of earth.collisionTiles()){
    if(q.length===7*7*3)continue
    const heights=new Float64Array(q.length/3)
    for(let i=0;i<heights.length;i++)heights[i]=q[i*3+1]-terrainHeight(q[3*i],q[i*3+2])
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2]
      const area=Math.abs((q[3*b]-q[3*a])*(q[3*c+2]-q[3*a+2])-(q[3*c]-q[3*a])*(q[3*b+2]-q[3*a+2]))*.5
      total+=area*(heights[a]+heights[b]+heights[c])/3
    }
  }
  return total
}

function cartCases(){
  const blank=()=>new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial())
  const mesh=blank(),cargo=new WetLoad(mesh),m=new BarrowMotion()
  const {map,bumpMap,roughnessMap}=cargo.material
  assert.ok(map&&bumpMap&&roughnessMap&&roughnessMap!==map)
  for(const sample of [trowelLoad(),clod()]){
    const skin=sample.material
    assert.ok(skin.color.equals(cargo.material.color)&&skin.roughness===cargo.material.roughness)
    for(const key of ['map','roughnessMap','bumpMap'] as const){
      const large=cargo.material[key]!,small=skin[key]!
      assert.ok(small&&small!==large&&small.colorSpace===large.colorSpace)
      near(small.image.width/servingSpan,large.image.width*large.repeat.x*1.36)
    }
    const coords=sample.geometry.attributes.uv.array
    for(const u of coords)assert.ok(u>=0&&u<=1,'stretched out of the wet paste texture')
  }
  const pos=mesh.geometry.attributes.position as T.BufferAttribute
  assert.ok(pos.count>16000)
  cargo.show(0);assert.equal(mesh.visible,false)
  cargo.show(capacity)
  const rest=pos.getY(0)
  assert.ok(mesh.visible&&rest>.57&&rest<.72)
  const v=pos.version
  cargo.show(capacity)
  assert.equal(pos.version,v,'settled surface should not upload each frame')
  cargo.scrape({x:0,z:0,angle:0,amount:1})
  cargo.show(capacity)
  const cut=pos.getY(0)
  assert.ok(rest-cut>.024)
  cargo.reset();cargo.show(capacity);near(pos.getY(0),rest)
  const z=m.z
  m.phase='driving'
  const dt=1/120
  let mass=capacity,lost=0
  const steer=(turn:number,allowed=true)=>{
    const kg=m.step(dt,{forward:1,bearing:m.yaw+turn,fast:true},()=>allowed,mass,cargo)
    assert.ok(kg>=0&&kg<=mass)
    if(kg)cargo.slump.shedAt(m.low.x,m.low.z,kg)
    lost+=kg;mass-=kg
  }
  steer(0,false)
  near(m.z,z);assert.equal(m.blocked,true)
  for(let i=0;i<140;i++)steer(0)
  assert.ok(m.z<z-1.6&&m.spin<0&&m.pitch>.06)
  near(lost,0)
  for(let i=0;i<540;i++)steer(.84)
  assert.equal(m.phase,'flipped')
  near(lost,capacity);near(mass,0)
  assert.ok(cargo.slump.displacement.length()>.005)
  m.right()
  for(let i=0;i<145;i++)m.step(dt,undefined,()=>true,mass,cargo)
  assert.equal(m.phase,'parked')
  near(m.roll,0);near(m.pitch,0)

  const scene=new T.Scene()
  const site={scene,plan:initialPlan,site:{ground:()=>0,earth:{revision:0}}} as unknown as World
  const spills=new Spills(site,cargo.material)
  const tub=new T.Group()
  tub.position.set(0,.1,6)
  const pour=new BarrowMotion()
  pour.phase='driving';cargo.reset();mass=capacity
  const tip=(lift:boolean,n:number)=>{
    for(let i=0;i<n;i++){
      const kg=pour.step(dt,{lift,bearing:pour.yaw,fast:false,forward:0},()=>true,mass,cargo)
      tub.rotation.set(pour.pitch,pour.yaw,pour.roll,'YXZ')
      tub.position.y=.202*(1-Math.cos(pour.pitch))+.58*Math.sin(pour.pitch)
      tub.updateMatrixWorld()
      if(kg){spills.discharge(kg,pour.low,tub,pour.yaw,0,pour.lift);mass-=kg}
      spills.step(dt)
    }
    near(mass+spills.kilograms,capacity)
  }
  tip(true,150)
  assert.ok(pour.pitch>.7&&mass>0&&mass<capacity&&spills.flying)
  const inFlight=spills.save()
  spills.reset(inFlight)
  tip(false,245)
  assert.ok(mass>0&&pour.driving&&pour.pitch<.21)
  tip(true,615);tip(false,250);spills.draw()
  near(mass,0)
  const ground=spills.save()
  const xs=ground.map(d=>d[0]),zs=ground.map(d=>d[1])
  assert.ok(ground.length>250&&Math.max(...xs)-Math.min(...xs)>12&&Math.max(...zs)-Math.min(...zs)>10)
  assert.ok(!spills.flying&&spills.settled)
  const thick=ground.reduce((a,b)=>a[2]>b[2]?a:b)
  const ray=new T.Ray(new T.Vector3(thick[0]*.032,1,thick[1]*.032),new T.Vector3(0,-1,0))
  const hit=spills.contact(ray)
  assert.ok(hit)
  near(spills.collect(hit),3.5)
  near(spills.kilograms,capacity-3.5)
  spills.reset([[4,0,.03,6,0,0,0,1,1]])
  near(spills.kilograms,4)
  assert.ok(spills.save().length>10,'Old settled clumps must spread on load')
  const wall={root:new T.Group(),spec:initialPlan.walls[0],body:{surfaceRevision:0,contactDepth:()=>0}}
  ray.origin.set(0,1,6)
  Object.assign(site,{ray:{ray},camera:new T.PerspectiveCamera(),player:{yaw:0},masonry:[wall],
    cart:{mortar:spills.bed,cargo},water:{floorDistance:()=>Infinity}})
  const skim=new FreeTrowel(site)
  function tap(aim:Parameters<FreeTrowel['update']>[2]){
    for(let i=0;i<60;i++){
      site.camera.position.copy(ray.origin)
      skim.update(1/60,true,aim,false,i===0)
    }
  }
  site.barrier={distance:.3,normal:new T.Vector3(0,1,0)}
  tap(null);near(skim.state().kg,0)
  site.barrier=null
  tap(null);near(skim.state().kg,.38);near(spills.kilograms,3.62)
  for(const back of [true,false]){
    const local=new T.Vector3(.2,.8,back?-wall.spec.depth:0)
    tap({wall:site.masonry[0],local,world:local.clone(),distance:.8,back})
  }
  near(skim.state().walls,.216)
  const saved=JSON.parse(JSON.stringify(skim.save()))
  skim.reset();near(skim.state().walls,0)
  skim.reset(saved);near(skim.state().walls,.216);near(skim.state().kg,.164)
  Object.assign(site.water,{floorDistance:()=>1})
  ray.origin.x=.52
  tap(null);near(spills.kilograms,3.728)
  tap(null);near(skim.state().kg,0)
  near(spills.kilograms+skim.state().walls,4)
  wall.body.surfaceRevision++
  wall.body.contactDepth=()=>Infinity
  skim.update(1/60,false,null,false,false);near(skim.state().walls,0)
  console.log('Trowel reach, blocked pickup, both faces, saved load, floor transfer and lost support passed.')
  console.log('Progressive lift, partial release, airborne save, ground coverage, shovel and legacy spill mass passed.')

  const tray=blank(),seek=watchCargo(tray)
  const sample=(t:number)=>{
    seek(t)
    return tray.geometry.attributes.position.array.slice()
  }
  const moving=sample(deliver+2.59),parked=sample(parkedTime+1.05),first=collections[0].at
  assert.ok(progress(first).litres===collections.length*2)
  near(progress(first+.74).litres,collections.length*2-2)
  const served=sample(first+.96)
  assert.notDeepEqual(parked,moving)
  assert.notDeepEqual(parked,served)
  assert.deepEqual(sample(deliver+2.59),moving)
  assert.deepEqual(sample(first+.96),served)
  const last=collections.at(-1)!.at
  seek(last+.6);assert.ok(tray.visible)
  seek(last+.96);assert.equal(tray.visible,false)
  assert.deepEqual(sample(parkedTime+1.05),parked)
  for(const [actor,time] of [[2,fetchBarrow],[2,parkBarrow],[2,takeWheel],[2,lockWheel],[2,deliver],[2,parkedTime],[2,laserStart],[2,laserEnd],[2,first],[2,first+1.05],[0,cleanup],[0,cleanup+3.78]]){
    const from=frame(actor,time-.001),to=frame(actor,time+.001)
    near(from.crouch,to.crouch,.005)
    near(from.hinge??0,to.hinge??0,.005)
  }
  console.log('Wheelbarrow steering, spill mass, lifting, wet mortar, scrubbing and crew stances passed.')
}

export function daySiteCases(){
  cartCases()
  assert.equal(dayLength(undefined),24);assert.equal(dayLength(-42),24)
  near(advanceHour(23.95,6,24),.05)
  near(advanceHour(8.13,305,0),8.13)
  near(hourGap(23.99,.01),.02)
  assert.equal(clockLabel(0),'00:00');assert.equal(clockLabel(18.25),'18:15')
  assert.ok(!lightShift(6.25)&&!lightShift(17.24)&&lightShift(17.25)&&lightShift(23.99)&&lightShift(.01))
  const dawn=sunPath(6),noon=sunPath(12),dusk=sunPath(18),night=sunPath(0)
  near(dawn.y,0);near(dusk.y,0);near(dawn.x,-dusk.x)
  assert.ok(noon.y>.8&&night.y<-.8&&noon.z>0)
  for(let i=0;i<=1440;i++){
    const {x,y,z}=sunPath(i/60)
    near(Math.hypot(x,y,z),1)
  }

  const root=new T.Group(),n=terrainAxis.length-1
  const mesh=new T.Mesh(new T.PlaneGeometry(1,1,n,n),new T.MeshStandardMaterial())
  mesh.geometry.setAttribute('color',new T.BufferAttribute(new Float32Array((n+1)**2*3),3))
  mesh.name='Cyprus · vineyard foothills'
  root.add(mesh)
  const solids:Solid[]=[{x:6.49,z:3.93,w:.55,d:.55,top:1.75}]
  const e=new Earth(root,solids)
  const original=mesh.geometry.index!.array.slice()
  assert.equal(e.move(4.99,0),0);assert.equal(e.move(6.49,3.93),0)
  assert.equal(e.move(32,12),0)
  const x=terrainAxis[144],z=terrainAxis[150]
  assert.equal(e.depth(x,z),0)
  const ground=e.height(x,z)
  const shovel=e.move(x,z)
  assert.ok(shovel>0&&e.height(x,z)<ground&&e.edited)
  near(volume(e),-shovel,.000025)
  const save=JSON.parse(JSON.stringify(e.save(shovel)))
  const depth=e.depth(x,z)
  e.restore()
  assert.equal(e.edited,false);near(e.height(x,z),ground)
  assert.deepEqual(mesh.geometry.index!.array,original)
  e.restore(save)
  near(e.depth(x,z),depth);near(e.move(2,7,save.load),shovel);near(volume(e),0,.000025)
  for(let i=0;i<300;i++)near(e.move(2,7,e.move(x,z)),.024)
  assert.ok(e.depth(x,z)>13&&e.depth(2,7)<-.65)
  // Room for the boots and forearms, even after many cuts at one spot.
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4
    assert.ok(e.height(x+.25*Math.cos(a),z+.25*Math.sin(a))-e.height(x,z)<.69)
  }
  near(volume(e),0,.00006)
  const cuts=e.save(0)
  const d=e.depth(x,z)
  e.restore(cuts);near(e.depth(x,z),d)
  assert.deepEqual(e.save(0),cuts)
  assert.equal(e.height(0,0),0)

  // A loaded cart can narrow a doorway into a dead end for an installer.
  // The target and stance each fit, but the tripod would block the exit.
  const lane=new CrewPath({...initialPlan,walls:[]},[
    {x:-.6,z:0,w:.1,d:2.4,top:2.3},{x:.6,z:0,w:.1,d:2.4,top:2.3},
    {x:0,z:-.5,w:1.2,d:.1,top:2.3}
  ])
  const pad={x:0,z:.595},worker={x:0,z:0},home={x:0,z:2.1}
  assert.ok(lane.waypoint(home,worker,[])&&lane.open(pad.x,pad.z))
  assert.equal(exitRoute(lane,pad,worker,home),false)
  assert.equal(exitRoute(lane,pad,{x:0,z:1.19},home),true)
  // Compare batch lookups with independent stride searches, including
  // a narrow aisle blocked by a person and an unobstructed detour.
  for(const traffic of [[],[{...pad,r:.588}]]){
    const canWalk=lane.reachability(home,traffic)
    for(const goal of [worker,pad,{x:1.6,z:-1},{x:.6,z:.4},worker])
      assert.equal(canWalk(goal),!!lane.waypoint(home,goal,traffic))
  }
  const path=new CrewPath(initialPlan,solids)
  assert.equal(path.open(7.5,4),false)
  path.perimeter(e)
  assert.ok(path.open(7.5,4)&&!path.open(2,7)&&!path.open(x,z))
  const w={player:{x:-1.38,z:.62},crew:{operators:[]}} as unknown as World
  const last=pads.length-1,placed=placement(w,path,last,[])
  assert.ok(placed&&Math.hypot(placed.x-6.49,placed.z-3.93)>.59)
  assert.ok(path.open(placed.x,placed.z))
  path.towers([{x:placed.x,z:placed.z,w:.38,d:.38,top:2.2}])
  assert.equal(path.open(placed.x,placed.z),false)
  path.towers([]);assert.equal(path.open(placed.x,placed.z),true)
  path.perimeter();assert.equal(path.open(7.5,4),false)
  e.restore()
  console.log('Daylight, night shift, yard paths, protected ground, deep excavation, volume and save/load passed.')
}
