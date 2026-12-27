import assert from 'node:assert/strict'
import * as T from 'three'
import {Work} from '../remake/work'
import {CrewOrders} from '../remake/crew-orders'
import {ports} from '../remake/ports'
import {initialPlan} from '../remake/plan'
import type {World,Wall,Aim} from '../remake/world'
import type {CrewPose} from '../remake/crew-task'
import {floorMeshPath} from '../remake/floor-route'
import {cutList} from '../remake/pvc-stock'

function site(back=false){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),root=new T.Group(),objects=new T.Group()
  const spec={...initialPlan.walls[0],x:.5,z:-.5,yaw:.7}
  root.rotation.y=spec.yaw;root.position.set(spec.x,0,spec.z)
  scene.add(root);root.add(objects);root.updateMatrixWorld(true)
  let blocked=false,ready=true
  const contactDepth=(x:number,y:number,face:boolean)=>face===back&&!(blocked&&y<.24&&y>.20)&&
    (Math.abs(x)<.1||Math.abs(Math.abs(x)-1.4)<.1)?.06:0
  const body={contactDepth,depthAt:(x:number,y:number)=>contactDepth(x,y,false)}
  const wall={root,objects,spec,body} as unknown as Wall
  const tools:string[]=[],sounds:string[]=[]
  const crew={setCount(){},direct(_id:number,p:CrewPose|null){
    if(p&&tools.at(-1)!==p.action)tools.push(p.action)
    return ready
  },status:()=>ready?'Ready':'Path blocked'}
  const world={scene,camera,crew,crewSize:0,station:{servings:1},site:{solids:[] as {x:number,z:number,w:number,d:number,top:number}[]},
    walls:[wall],plan:{...structuredClone(initialPlan),walls:[spec]},ray:new T.Raycaster()}
  const work=new Work(world as unknown as World,()=>{},s=>sounds.push(s)),orders=new CrewOrders(work)
  function aim(x:number,y=.62):Aim{
    const local=new T.Vector3(x,y,back?-spec.depth:0)
    return {wall,local,world:root.localToWorld(local.clone()),distance:.68,back}
  }
  for(const x of [-1.4,0,1.4])assert.match(work.boxes.place(aim(x)),/seated/)
  const pvc=work.pvc,click=(x:number)=>pvc.place(aim(x))
  const tick=(n:number)=>{for(let i=0;i<n;i++){orders.update(1/30);pvc.tick(1/30,true)}}
  return {pvc,orders,work,world,aim,click,wall,tools,sounds,tick,obstruct:(v:boolean)=>blocked=v,arrive:(v:boolean)=>ready=v}
}
function connect(back:boolean){
  const {pvc,work,world,click,wall,aim,obstruct}=site(back)
  assert.match(pvc.cycle(),/Floor/)
  assert.match(click(-1.4),/Bottom/);assert.match(click(-1.4),/different/)
  obstruct(true);assert.match(click(0),/Chisel/);obstruct(false)
  const block=wall.root.localToWorld(new T.Vector3(-.7,0,back?-.69:.49))
  world.site.solids.push({...block,w:.36,d:.36,top:.35})
  assert.match(click(0),/Clear the floor/);world.site.solids.length=0
  assert.equal(pvc.pipes.length,0)
  assert.match(click(0),/connected/);assert.match(click(0),/Bottom/);assert.match(click(1.4),/connected/)
  assert.deepEqual(pvc.used(2).sort(),['B-14','B14'])
  assert.match(click(0),/No free/);assert.equal(pvc.start,null)
  for(const p of pvc.pipes){
    assert.ok(p.floor&&p.secured)
    assert.equal(p.floor.turns,4)
    for(const [i,l] of p.links.entries()){
      const box=work.boxes.items.find(b=>b.id===l?.box)!
      const port=ports(box).find(q=>q.link.port===l?.port)!
      assert.equal(port.normal.y,-1)
      assert.ok(port.tip.distanceTo(p.path[i?p.path.length-1:0])<1e-7)
    }
    assert.ok(p.path.every((q,i)=>q.y>=.01-1e-8&&(!i||q.distanceTo(p.path[i-1])<.010)))
    assert.ok(p.path.filter(q=>q.y<.0101).length>90)
    assert.ok(Math.abs(cutList(floorMeshPath(p.path)).total-p.length)<1e-7)
    assert.ok(!p.group.children.some(c=>c.name.includes('bedding')||c.name.includes('Clip')))
  }
  const save=JSON.parse(JSON.stringify(pvc.save()))
  pvc.restore(save)
  assert.deepEqual(pvc.save(),save)
  const path=pvc.pipes[0].path,mid=wall.root.localToWorld(path[Math.floor(path.length/2)].clone())
  world.ray.set(mid.clone().add(new T.Vector3(0,.8,0)),new T.Vector3(0,-1,0))
  assert.match(pvc.adjust(null),/lifted/)
  assert.equal(pvc.used(2).length,1)
  assert.match(pvc.adjust(aim(1.4,.33)),/lifted/)
  assert.deepEqual(pvc.used(2),[])
  const corrupt=structuredClone(save);corrupt[0].links[1].port='T14'
  pvc.restore(corrupt)
  assert.equal(pvc.pipes.length,1)
  assert.equal(pvc.pipes[0].links[0]?.box,2)
}
function apprentice(){
  const {orders,pvc,click,arrive,tick,tools,sounds,world,wall}=site()
  pvc.cycle();pvc.cycle()
  click(-1.4);assert.match(click(0),/assigned/)
  assert.equal(orders.count,1);assert.equal(pvc.reserved?.(2).length,1)
  arrive(false);tick(100)
  assert.equal(pvc.pipes.length,0);assert.equal(orders.status()[0].blocked,'Path blocked')
  orders.cancelCommands(0);assert.deepEqual(pvc.reserved?.(2),[])
  arrive(true);click(-1.4);assert.match(click(0),/assigned/)
  const pos=wall.root.localToWorld(new T.Vector3(-1.39,0,.42))
  const worker={x:pos.x,z:pos.z,w:.40,d:.42,top:1.79}
  world.site.solids.push(worker)
  Object.assign(world.crew,{isWorkerCollider:(s:unknown)=>s===worker})
  tick(48)
  const save=JSON.parse(JSON.stringify(orders.saveCommands()))
  assert.equal(save.queue[0].step,1)
  orders.reset();orders.restoreCommands(save)
  assert.deepEqual(JSON.parse(JSON.stringify(orders.saveCommands())),save)
  tick(480)
  assert.deepEqual(tools,['cut','bendStock','seat'])
  assert.ok(sounds.includes('cutter')&&sounds.includes('spring'))
  assert.equal(pvc.pipes.length,1);assert.ok(pvc.pipes[0].crew)
  assert.equal(orders.commands(0).length,0)
  const snap=pvc.save();pvc.restore(snap);assert.deepEqual(pvc.save(),snap)
}
function acrossWalls(){
  const {world,work,pvc,wall}=site()
  // Rotate a second, perpendicular front wall in the first wall's frame.
  const root=new T.Group(),objects=new T.Group()
  const origin=wall.root.localToWorld(new T.Vector3(-2,0,1.3))
  const spec={...wall.spec,id:2,x:origin.x,z:origin.z,yaw:wall.spec.yaw+Math.PI/2,width:2.6}
  root.position.copy(origin);root.rotation.y=spec.yaw
  world.scene.add(root);root.add(objects);root.updateMatrixWorld(true)
  const other={root,objects,spec,body:wall.body} as Wall
  world.walls.push(other);world.plan.walls.push(spec)
  const local=new T.Vector3(0,.62,0)
  assert.match(work.boxes.place({wall:other,local,world:root.localToWorld(local.clone()),distance:.72,back:false}),/seated/)
  const {route,error}=pvc.planFloor(2,4)
  assert.ok(route,error);assert.equal(route.turns,3)
  const p=wall.root.localToWorld(route.path.at(-1)!.clone())
  const tip=root.localToWorld(route.legs[1].path[0].clone())
  assert.ok(p.distanceTo(tip)<1e-7)
  const lengths=cutList(route.path)
  assert.ok(lengths.joints.length&&lengths.cuts.every(d=>d<=3))
  pvc.fitFloor(route,false)
  const tube=pvc.pipes[0].group.children[0] as T.Mesh
  tube.geometry.computeBoundingBox()
  assert.ok(Math.abs(tube.geometry.boundingBox!.min.y)<.00001)
  assert.ok(wall.pipeDepth&&other.pipeDepth)
  const save=pvc.save();pvc.restore(save);assert.deepEqual(pvc.save(),save)
  assert.match(pvc.adjust({wall:other,local:new T.Vector3(0,.32,0),world:tip,distance:.72,back:false}),/lifted/)
  assert.equal(wall.pipeDepth,undefined);assert.equal(other.pipeDepth,undefined)
}
function concurrent(){
  const {pvc,orders,click,tick}=site()
  orders.resize(2);pvc.cycle();pvc.cycle()
  click(-1.4);assert.match(click(0),/assigned/)
  click(0);assert.match(click(1.4),/assigned/)
  assert.deepEqual(pvc.reserved?.(2).sort(),['B-14','B14'])
  assert.match(click(0),/No free/)
  tick(450)
  assert.equal(pvc.pipes.length,2)
  assert.deepEqual(pvc.used(2).sort(),['B-14','B14'])
  assert.equal(orders.assigned,0)
}
function guided(){
  const {pvc,work,world,click,aim}=site()
  work.boxes.restore()
  assert.match(work.boxes.place(aim(-1.4)),/seated/)
  Object.assign(work.outlets[0],{x:0,y:.62})
  Object.assign(work.jobs[0],{placed:true,levelled:true})
  work.refresh(0)
  pvc.cycle();click(-1.4)
  assert.match(click(0),/connected/)
  assert.equal(pvc.used(-1).length,1)
  assert.equal(work.jobs[0].pipe,false)
  const data=pvc.save();pvc.restore(data)
  assert.deepEqual(pvc.save(),data)
  world.plan.outlets.length=0
  pvc.restore([],true)
  assert.equal(pvc.pipes.length,0)
}
export function floorPipeCases(){
  const original=structuredClone(initialPlan)
  guided()
  assert.deepEqual(initialPlan,original)
  acrossWalls();concurrent()
  // An obstacle that arrives during work must prevent the final fit.
  const s=site()
  s.pvc.cycle();s.pvc.cycle();s.click(-1.4);s.click(0);s.tick(45)
  const obstruction=s.wall.root.localToWorld(new T.Vector3(-.7,0,.49))
  s.world.site.solids.push({...obstruction,w:.36,d:.36,top:.35})
  s.tick(450)
  assert.equal(s.pvc.pipes.length,0)
  assert.match(s.orders.note,/Clear the floor/)
  assert.deepEqual(s.pvc.reserved?.(1),[]);assert.deepEqual(s.pvc.reserved?.(2),[])
  connect(false);connect(true);apprentice()
  console.log('Floor PVC: mirrored legs, chained boxes, occupied entries, slab obstructions, save, lift and apprentice cut/bend/seat passed.')
}
