import * as T from 'three'
import {CrewOrders} from '../remake/crew-orders'
import type {CrewPose} from '../remake/crew-task'
import {initialPlan} from '../remake/plan'
import {Masonry} from '../remake/masonry'
import {Work} from '../remake/work'
import type {World} from '../remake/world'
import assert from 'node:assert/strict'
export function crewCases(){
  const spec=initialPlan.walls[0],root=new T.Group(),objects=new T.Group(),scene=new T.Scene()
  const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71)
  root.add(body.group,objects);root.position.set(spec.x,0,spec.z)
  scene.add(root);root.updateMatrixWorld(true)
  let ready=false
  const actions=new Set<string>()
  const crew={hammerStrike:(_:number,m:CrewPose)=>m.chisel,direct:(_:number,m:CrewPose|null)=>{if(ready&&m)actions.add(m.action);return ready},
    setCount:()=>{},status:()=>ready?'Ready':'Walking',tipWorld:(id:number,v:T.Vector3)=>v.set(id,1.15,-2.42)}
  const world={scene,crew,crewSize:1,plan:initialPlan,walls:[{root,objects,body,spec}],station:{servings:8},
    camera:new T.PerspectiveCamera(),ray:new T.Raycaster(),coat:{chip:()=>false}}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const team=new CrewOrders(work)
  function tick(n:number){
    for(let k=0;k<n;k++){work.update(.05,false,false,false);team.update(.05)}
  }
  assert.deepEqual(team.owners,[-1,-1],'A fresh shift waits for explicit assignments')
  team.reset([])
  assert.deepEqual(team.owners,[-1,-1],'A legacy shift must not gain automatic demolition')
  team.reset([-1,0])
  team.distribute(true)
  assert.deepEqual(team.queue(0),[0,1])
  team.assign(0,-1)
  tick(40);assert.equal(work.removed,0)
  const blocked=work.boxes.near
  work.boxes.near=()=>({} as NonNullable<ReturnType<typeof blocked>>)
  ready=true;tick(8);assert.equal(work.removed,0)
  assert.equal(team.status()[0].blocked,'Clear loose fittings')
  work.boxes.near=blocked
  tick(20);assert.ok(work.removed>0)
  team.distribute(false)
  const before=work.removed
  tick(25);assert.equal(work.removed,before)
  team.resize(2);team.distribute(true)
  assert.deepEqual(team.owners,[0,1])
  for(let n=0;n<150&&!work.done;n++)tick(20)
  assert.ok(work.done,JSON.stringify(team.status()))
  assert.equal(world.station.servings,2)
  assert.equal(work.settling,false)
  assert.deepEqual([...actions].sort(),['bed','bend','chisel','cut','fit','level','seat','secure'])
  assert.equal(work.tool,'hammer')
  for(const [i,j] of work.jobs.entries()){
    assert.ok(j.placed&&j.levelled&&j.cut&&j.bent&&j.pipe&&j.secured)
    assert.equal(j.angle,0);assert.equal(j.mortar,1)
    assert.equal(work.runs[i].fraction,1)
    assert.deepEqual(work.supports.get(i)?.map(f=>f.fraction),[1,1,1])
  }
  body.dispose()
  console.log('Both apprentice orders passed masonry, fit, mortar, level, conduit and support checks.')
}
