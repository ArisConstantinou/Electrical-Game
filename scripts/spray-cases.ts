import assert from 'node:assert/strict'
import * as T from 'three'
import {CrewOrders} from '../remake/crew-orders'
import type {CrewPose} from '../remake/crew-task'
import {Bond} from '../remake/fracture'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import {clearance} from '../remake/route'
import {Work} from '../remake/work'
import type {Aim,World} from '../remake/world'

type XY=[number,number]

// Drive the production spray input, crew orders, masonry, and PVC tool. Only
// the worker's arrival at the standing point is controlled by this fixture.
function sprayCase(back:boolean,route:XY[]){
  const spec={...initialPlan.walls[0],x:.37,z:-.85,width:2.4,height:1.9,yaw:.73}
  const plan={...initialPlan,walls:[spec],outlets:[{...initialPlan.outlets[0],x:.55,y:.76,rise:.4,run:.19}]}
  const args=[spec.width,spec.height,spec.depth,821+spec.id*71] as const
  const body=new Masonry(...args)
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  root.position.set(spec.x,0,spec.z);root.rotation.y=spec.yaw
  root.add(body.group,objects);scene.add(root);root.updateMatrixWorld(true)
  const wall={root,objects,body,spec}
  const targets:T.Vector3[]=[]
  let arrived=false
  const crew={
    hammerStrike:(_:number,pose:CrewPose)=>pose.chisel,
    direct:(_:number,pose:CrewPose|null)=>{
      if(!pose)return false
      assert.equal(pose.tool,'hammer')
      assert.equal(pose.action,'chisel')
      assert.ok(Math.cos(pose.yaw-spec.yaw)*(back?-1:1)>.99,'Worker facing away from wall')
      const stand=root.worldToLocal(new T.Vector3(pose.x,0,pose.z))
      assert.ok(back?stand.z< -spec.depth:stand.z>0,'Worker standing on wrong face')
      if(arrived&&pose.phase>0)targets.push(root.worldToLocal(pose.target.clone()))
      return arrived
    },
    setCount:()=>{},status:()=>arrived?'Ready':'Walking',
  }
  const world={scene,crew,crewSize:2,plan,walls:[wall],station:{servings:8,act:()=>null},
    camera:new T.PerspectiveCamera(),ray:new T.Raycaster(),coat:{chip:()=>false}}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const team=new CrewOrders(work)
  // These cases explicitly exercise manual delegation and recall.
  team.autoSpray=false
  function tick(n=1){
    for(let i=0;i<n;i++){work.update(.05,false,false,false);team.update(.05)}
  }
  function assertBatch(){
    assert.equal(work.marks.children.length,1)
    const batch=work.marks.children[0]
    assert.ok(batch instanceof T.InstancedMesh)
    assert.equal(batch.count,work.paint.length)
  }
  function aim([x,y]:XY,rear=back):Aim{
    const local=new T.Vector3(x,y,rear?-spec.depth:0)
    return {wall,local,world:root.localToWorld(local.clone()),distance:.78,back:rear}
  }
  function spray(path:XY[],rear=back){
    const from=work.paint.length
    const revision=work.markRevision
    for(const [index,p] of path.entries()){
      work.sense(aim(p,rear));work.update(.05,true,index===0,false)
    }
    const count=work.paint.length
    work.update(.05,true,false,false)
    assert.equal(work.paint.length,count,'Stationary spray duplicated a mark')
    work.update(.05,false,false,true)
    const marks=work.paint.slice(from),run=marks[0]?.run
    assert.ok(work.markRevision>revision&&marks.length>path.length)
    if(run===undefined)throw new Error('Spray stroke has no run ID')
    assert.ok(marks.every(p=>p.run===run&&!!p.back===rear&&p.id===spec.id))
    return run
  }
  try{
    team.assignSpray()
    assert.equal(team.sprayJobs.length,0,'Cannot dispatch an empty route')
    if(!back){
      const dab={id:spec.id,x:.11,y:.74,z:.003,color:0xf75722,r:.018}
      work.reset(undefined,[dab,{...dab,x:.12},{...dab,x:.23},{...dab,x:.23,z:-spec.depth-.003}])
      assert.equal(new Set(work.paint.map(p=>p.run)).size,3,'Legacy paint joined disconnected strokes')
      assert.equal(work.paint.at(-1)?.back,true)
      work.reset()
    }
    work.equip('spray');tick(6)
    const other=spray(route,!back)
    const separate=spray([[-.17,.73],[-.04,.73]])
    const current=spray(route)
    assertBatch()
    assert.equal(new Set([other,separate,current]).size,3)
    assert.equal(team.pendingSpray,current)
    const untouched=work.paint.filter(p=>p.run!==current)
    const oldDepth=body.contactDepth(-.105,.73,back)
    const [x0,y0]=route[0]
    const [x1,y1]=route.at(-1)!
    // Mesh interpolation can change a fraction of a millimetre when a
    // section is rebuilt. Compare actual clay in the far shell instead.
    const b=new Bond(...args),far=back?3:3<<(b.nz-2)
    assert.ok(body.contactDepth(x0,y0,back)<clearance)
    team.assign(0,0)
    team.assignSpray()
    assert.deepEqual(team.owners,[0],'Paint must not replace a planned order')
    const job=team.sprayJobs[0]
    assert.equal(job.id,current)
    assert.equal(job.owner,1,'Choose the available apprentice')
    assert.equal(job.wall,spec.id);assert.equal(job.back,back)
    team.assign(0,-1)
    tick(10)
    assert.equal(team.status()[job.owner].spray,current)
    assert.equal(body.serialize().blows,0,'No impacts while the worker is walking')
    team.cancelSpray(current)
    arrived=true;tick(8)
    assert.equal(team.sprayJobs.length,0)
    assert.equal(body.serialize().blows,0,'Cancelled motion struck the wall')
    team.assignSpray();team.distribute(false);tick(8)
    assert.equal(team.sprayJobs.length,0)
    assert.equal(body.serialize().blows,0,'Recall must include spray jobs')
    team.resize(0)
    team.assignSpray()
    assert.equal(team.count,1,'Bring an apprentice to the site when nobody is on duty')
    work.boxes.items.push({id:9,x:x0,y:y0,wall,back,gang:1})
    tick(10)
    assert.ok(team.status().some(a=>a.blocked))
    assert.equal(body.serialize().blows,0,'Chisel hit an installed box')
    work.boxes.items.pop()
    for(let n=0;n<100&&!work.removed;n++)tick()
    assert.ok(work.removed>0,'No material was removed')
    assert.ok(targets.length&&Math.hypot(targets[0].x-x0,targets[0].y-y0)<.045,'Wrong end of spray stroke')
    const saved=JSON.parse(JSON.stringify({orders:team.sprayJobs,owners:team.owners,paint:work.paint,
      removed:work.removed,jobs:work.jobs,damage:body.serialize()}))
    body.restore(saved.damage)
    work.reset(saved.jobs,saved.paint,saved.removed)
    team.reset(saved.owners,saved.orders)
    assert.equal(team.sprayJobs[0]?.id,current,'Lost the partially cut route on reload')
    for(let n=0;n<1500&&team.sprayJobs.length;n++)tick()
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.ok(targets.some(p=>Math.hypot(p.x-x1,p.y-y1)<.05),'Worker skipped the end')
    const marked=workRoute(route)
    for(const p of targets)assert.ok(marked.some(segment=>{
      const {x,y}=segment.closestPointToPoint(new T.Vector3(p.x,p.y,0),true,new T.Vector3())
      return Math.hypot(x-p.x,y-p.y)<.016
    }),'Hammer strayed outside the spray line')
    assert.deepEqual(work.paint,untouched,'Cut removed marks on another face or another route')
    assertBatch()
    assert.equal(body.contactDepth(-.105,.73,back),oldDepth,'Unassigned paint was excavated')
    for(const [i,bits] of body.serialize().columns){
      assert.equal(bits&far,b.solid(i%b.nx,Math.floor(i/b.nx))&far,'Hammer broke the opposite shell')
    }
    for(let i=1;i<route.length;i++){
      const [x,y]=route[i-1],[u,v]=route[i],n=Math.ceil(Math.hypot(x-u,y-v)/.005)
      for(let j=0;j<=n;j++){
        const d=body.contactDepth(x+(u-x)*j/n,y+(v-y)*j/n,back)
        assert.ok(d>=clearance&&d<spec.depth,`Unusable ${back?'rear':'front'} cut at ${i}:${j}, depth ${d}`)
      }
    }
    const start=work.pvc.place(aim(route[0]))
    assert.ok(work.pvc.start,start)
    const end=work.pvc.place(aim(route.at(-1)!))
    assert.equal(work.pvc.pipes.length,1,end)
    assert.equal(work.pvc.pipes[0].back,back)
    assert.equal(work.jobs[0].placed,false,'The worker must not install a planned box')
    const blows=body.serialize().blows
    tick(14);assert.equal(body.serialize().blows,blows,'Worker kept striking after completion')
  }finally{body.dispose()}
}

function workRoute(route:XY[]){
  return route.slice(1).map(([x,y],i)=>new T.Line3(
    new T.Vector3(route[i][0],route[i][1],0),new T.Vector3(x,y,0)))
}

export function sprayCases(){
  sprayCase(false,[[-.72,.88],[-.53,.88],[-.53,1.055]])
  sprayCase(true,[[-.49,1.04],[-.70,.895]])
  console.log('Free spray orders: front bend and rear diagonal, arrival, recall, save, clearance and PVC seating passed.')
}
