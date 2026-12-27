import assert from 'node:assert/strict'
import * as T from 'three'
import {CrewOrders} from '../remake/crew-orders'
import type {CrewPose} from '../remake/crew-task'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import {clearance} from '../remake/route'
import {nextSprayHit,type SprayJob} from '../remake/spray-orders'
import {Work} from '../remake/work'
import type {Wall,World} from '../remake/world'

type XY=[number,number]

// Use real paint, scheduling and fracture. Only the walk to the stance is
// stubbed. An older work order is waiting on a different part of this wall.
function run(path:XY[]){
  const spec={...initialPlan.walls[0],x:.37,z:-.85,width:2.4,height:1.9,yaw:.73}
  const plan={...initialPlan,walls:[spec],outlets:[{...initialPlan.outlets[0],x:.85,y:.45,rise:.4,run:.19}]}
  const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71)
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  root.position.set(spec.x,0,spec.z)
  root.rotation.y=spec.yaw
  root.add(body.group,objects);scene.add(root);root.updateMatrixWorld(true)
  const wall={root,objects,body,spec}
  let ready=false,target:T.Vector3|undefined
  const crew={
    hammerStrike:(_:number,pose:CrewPose)=>pose.chisel,
    direct:(_:number,pose:CrewPose|null)=>{target=pose?.target;return ready&&!!pose},
    status:()=>ready?'Ready':'Walking'
  }
  const world={scene,crew,crewSize:1,plan,walls:[wall],station:{servings:8},
    camera:new T.PerspectiveCamera(),ray:new T.Raycaster(),coat:{chip:()=>false}}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const team=new CrewOrders(work)
  function tick(down=false,press=false,release=false){
    work.update(.05,down,press,release)
    team.update(.05)
  }
  try{
    team.assign(0,0)
    work.equip('spray')
    for(let i=0;i<6;i++)tick()
    for(const [i,[x,y]] of path.entries()){
      const local=new T.Vector3(x,y,0)
      work.sense({wall,local,world:root.localToWorld(local.clone()),distance:.8,back:false})
      tick(true,!i)
      assert.equal(team.sprayJobs.length,0,'Fast sweep dispatched before release')
    }
    const painted=work.paint.flatMap(p=>[p.x,p.y])
    // A previous plan's hammer is in wind-up when the paint is released.
    ready=true
    team.update(.05)
    tick(false,false,true)
    assert.equal(team.sprayJobs.length,1)
    const job=team.sprayJobs[0]
    assert.equal(job.owner,0,'An older plan prevented spray dispatch')
    assert.deepEqual(job.points,painted)
    assert.equal(body.serialize().blows,0,'Damage on approach')

    const strike=body.hit.bind(body)
    let previous=-1,hits=0
    body.hit=(p,r,energy,dir)=>{
      const i=2*job.cursor,next=Math.min(i+2,painted.length-2)
      assert.ok(i>=previous&&i<painted.length,'Cursor reversed or left the stroke')
      previous=i
      const x=painted[i],y=painted[i+1],dx=painted[next]-x,dy=painted[next+1]-y
      const u=T.MathUtils.clamp(((p.x-x)*dx+(p.y-y)*dy)/(dx*dx+dy*dy||1),0,1)
      assert.ok(Math.hypot(p.x-x-u*dx,p.y-y-u*dy)<=.015001,'Impact bypassed the current segment')
      assert.ok(target&&root.localToWorld(p.clone()).distanceTo(target)<1e-6,'Target and damage diverged')
      assert.ok(r<=.032,'Overwide chisel')
      hits++
      return strike(p,r,energy,dir)
    }
    for(let n=0;n<8000&&team.sprayJobs.length;n++)tick()
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.equal(job.cursor*2,painted.length)
    assert.ok(hits>0)
    assert.deepEqual(team.owners,[0],'Lost pending work')
    assert.equal(work.paint.length,0)
    // Scan the full conduit width at sub-dab intervals, including between
    // old probe rings and at the second visit to a crossing.
    for(let i=1;i<path.length;i++){
      const [x,y]=path[i-1],[u,v]=path[i],dx=u-x,dy=v-y
      const length=Math.hypot(dx,dy),n=Math.ceil(length/.00125)
      for(let j=0;j<=n;j++)for(let k=-9;k<=9;k++){
        const s=.0115*k/(9*length)
        const d=body.contactDepth(x+j*dx/n-dy*s,y+j*dy/n+dx*s,false)
        assert.ok(d>=clearance&&d<spec.depth,'Gap at segment '+i+', station '+j+', lane '+k)
      }
    }
    if(path.length>5)assert.ok(body.contactDepth(-.23,1.31,false)<clearance,'Shortcut through loop')
  }finally{body.dispose()}
}

export function sprayPathCases(){
  // More than 32 cm in one frame must remain a single horizontal stroke.
  run([[-.94,1.26],[-.50,1.26],[-.06,1.26],[.38,1.26],[.82,1.26]])
  run([[-.91,1.38],[-.72,1.29],[-.47,1.12],[-.24,.935],[-.08,.87],[.03,.86],[.15,.88],
    [.22,.92],[.26,1.01],[.27,1.13],[.27,1.36],[.24,1.48],[.18,1.53],[.09,1.55],[-.17,1.55],
    [-.4,1.55],[-.6,1.55],[-.71,1.54],[-.77,1.52],[-.81,1.46],[-.82,1.37],[-.8,1.27],[-.75,1.18],[-.69,1.12]])

  // Two separate inlet leads in a single scan may never cut between them.
  const wall={spec:initialPlan.walls[0],root:new T.Group(),
    body:{contactDepth:(x:number)=>Math.abs(x)<.2?0:.05}} as unknown as Wall
  const job:SprayJob={owner:0,id:1,wall:1,back:false,color:1,points:[-.3,1,-.29,1,.29,1,.3,1],cursor:0}
  assert.equal(nextSprayHit(job,wall),undefined)
  assert.equal(job.cursor,4)
  console.log('Spray order, fast horizontal sweep, crossing loop, unmarked gap and full conduit clearance passed.')
}
