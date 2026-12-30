import assert from 'node:assert/strict'
import * as T from 'three'
import {CrewOrders} from '../remake/crew-orders'
import type {CrewPose} from '../remake/crew-task'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import {ports} from '../remake/ports'
import {clearance} from '../remake/route'
import {Work} from '../remake/work'
import type {World} from '../remake/world'

// Real wall, tools and installation. Simulate arrival and a mixed pail here;
// movement and mixing have separate tests.
export function site(count:number,height=1.9,width=2.4,depth=initialPlan.walls[0].depth){
  const spec={...initialPlan.walls[0],x:.37,z:-.85,width,height,depth,yaw:.73}
  const plan={...initialPlan,walls:[spec],outlets:[{...initialPlan.outlets[0],x:.89,y:.76,rise:.4,run:.19}]}
  const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71)
  const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
  root.position.set(spec.x,0,spec.z);root.rotation.y=spec.yaw
  root.add(body.group,objects);scene.add(root);root.updateMatrixWorld(true)
  const wall={root,objects,body,spec}
  const tools=new Set<string>(),workers=new Set<number>()
  let ready=false
  const crew={
    hammerStrike:(_:number,pose:CrewPose)=>pose.chisel,
    direct:(id:number,pose:CrewPose|null)=>{
      if(!pose||!ready)return false
      if(pose.phase>0){
        tools.add(pose.tool)
        if(pose.tool==='hammer')workers.add(id)
      }
      return true
    },
    tipWorld:(_:number,out:T.Vector3)=>root.localToWorld(out.set(-.35,.95,.55)),
    setCount:()=>{},status:()=>ready?'Ready':'Walking',
  }
  const station={needsMix:false,servings:8,act:()=>null}
  const world={scene,crew,crewSize:count,plan,walls:[wall],station,
    camera:new T.PerspectiveCamera(),ray:new T.Raycaster(),coat:{chip:()=>false}}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const team=new CrewOrders(work)
  function tick(down=false,press=false,release=false){
    work.update(.05,down,press,release)
    team.update(.05)
  }
  function aim(x:number,y:number){
    const local=new T.Vector3(x,y,0)
    work.sense({wall,local,world:root.localToWorld(local.clone()),distance:.8,back:false})
  }
  function stamp(x:number,y:number,gang:1|2){
    aim(x,y);work.sprayMode=gang
    tick(true,true)
    assert.equal(work.sprayMode,0,'A stamp should switch back to drawing a guide')
    assert.ok(work.paint.some(s=>s.gang===gang&&s.x===x&&s.y===y))
    tick(false,false,true)
  }
  function line(x:number,y:number,end:number){
    const n=Math.ceil(Math.abs(y-end)/.045)
    for(let i=0;i<=n;i++){
      aim(x,y+(end-y)*i/n)
      tick(true,i===0)
      const current=work.paint.at(-1)?.run
      assert.equal(team.sprayJobs.some(job=>job.id===current),false,'Crew took an unfinished stroke')
    }
    tick(false,false,true)
  }
  function reload(){
    assert.ok(!work.settling)
    const save=JSON.parse(JSON.stringify({db:work.db.save(),orders:team.sprayJobs,finished:team.finishedLines,owners:team.owners,paint:work.paint,
      boxes:work.boxes.save(),pipes:work.pvc.save(),removed:work.removed,jobs:work.jobs,damage:body.serialize()}))
    body.restore(save.damage)
    work.reset(save.jobs,save.paint,save.removed)
    work.boxes.restore(save.boxes);work.pvc.restore(save.pipes);work.db.restore(save.db)
    team.reset(save.owners,save.orders,save.finished)
  }
  work.equip('spray')
  for(let i=0;i<6;i++)tick()
  return {body,work,team,tools,workers,station,tick,stamp,line,reload,arrive:()=>{ready=true}}
}

export function sprayInstallCases(){
  const multi=site(3)
  try{
    const {work,team,line,arrive,workers,tick,body}=multi
    const columns=[-.73,-.12,.51]
    assert.equal(team.autoSpray,true)
    for(const x of columns)line(x,.55,.72)
    assert.equal(team.sprayJobs.length,3)
    assert.deepEqual(team.sprayJobs.map(j=>j.owner).sort(),[0,1,2])
    assert.equal(body.serialize().blows,0,'No impacts before walking to the wall')
    arrive()
    for(let n=0;n<800&&team.sprayJobs.length;n++)tick()
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.equal(work.boxes.items.length,0)
    assert.equal(work.pvc.pipes.length,0,'A plain spray line is a chase only')
    assert.deepEqual([...workers].sort(),[0,1,2])
    for(const x of columns)for(let y=.55;y<=.72;y+=.01){
      assert.ok(body.contactDepth(x,y,false)>=clearance,'Worker left a shallow section')
    }
  }finally{multi.body.dispose()}

  const manual=site(0)
  try{
    const {team,line,stamp}=manual
    team.autoSpray=false
    line(.44,.55,.96)
    stamp(-.31,.67,2);line(-.31,.67,1.31);stamp(-.31,1.31,1)
    assert.equal(team.sprayJobs.length,0)
    team.assignSpray()
    assert.equal(team.count,1)
    assert.equal(team.sprayJobs.length,1)
    assert.deepEqual(team.sprayJobs[0].ends?.map(b=>b?.gang),[2,1])
    assert.ok(team.pendingSpray,'Unrelated paint must stay unassigned')
    team.assignSpray()
    assert.equal(team.sprayJobs.length,2)
  }finally{manual.body.dispose()}

  const reverse=site(1)
  try{
    const {work,team,line,stamp,tick,arrive,reload}=reverse
    const x=-.12,y=.82
    line(x,1.24,y)
    arrive()
    for(let i=0;i<1000&&team.sprayJobs.length;i++)tick()
    assert.equal(team.sprayJobs.length,0)
    assert.equal(team.finishedLines.length,1)
    stamp(x,y,1)
    assert.equal(team.sprayJobs[0]?.stamp,false,'Stamp must retain the completed guide for PVC')
    for(let i=0;i<900&&!work.boxes.items.length;i++)tick()
    assert.equal(work.boxes.items.length,1)
    team.cancelSpray(team.sprayJobs[0].id)
    reload()
    for(let i=0;i<90;i++)tick()
    assert.equal(team.assigned,0)
    assert.equal(team.sprayJobs[0].paused,true)
    assert.equal(work.boxes.items[0].mortar,0)
    team.assignSpray()
    for(let i=0;i<1200&&team.sprayJobs.length;i++)tick()
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.equal(work.boxes.items[0].levelled,true)
    assert.ok(work.pvc.pipes[0]?.secured)
  }finally{reverse.body.dispose()}

  const pair=site(1)
  try{
    const {work,team,tools,tick,stamp,line,reload,arrive,station}=pair
    const x=-.38,y=.61,top=1.27
    stamp(x,y,1);stamp(x,top,2);line(x,y,top)
    assert.equal(team.sprayJobs.length,1,'Both stamps and their guide should form one installation')
    arrive()
    let saved=false
    for(let n=0;n<3000&&team.sprayJobs.length;n++){
      tick()
      const box=work.boxes.items[0],dose=box?.mortar??0
      if(!saved&&box&&dose>0&&dose<1&&!work.settling){
        const id=box.id
        assert.ok(!box.levelled&&Math.abs(box.angle??0)>.01)
        reload()
        const restored=work.boxes.items.find(b=>b.id===id)
        assert.equal(restored?.mortar,dose,'Lost the first dose on reload')
        assert.equal(team.sprayJobs.length,1)
        saved=true
      }
    }
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.ok(saved,'Expected an intermediate mortar state')
    assert.equal(work.jobs[0].placed,false,'The assigned installation belongs to the spray, not a plan point')
    for(const tool of ['hammer','box','trowel','level','cutter','spring','pvc'])assert.ok(tools.has(tool),'Missing '+tool)
    assert.equal(station.servings,3,'Two doses per box and one to support the pipe')
    for(let pass=0;pass<2;pass++){
      assert.equal(work.boxes.items.length,2)
      const cases=[...work.boxes.items].sort((a,b)=>a.y-b.y)
      assert.deepEqual(cases.map(b=>[b.x,b.y,b.gang]),[[x,y,1],[x,top,2]])
      assert.equal(work.pvc.pipes.length,1)
      const pipe=work.pvc.pipes[0]
      assert.ok(pipe.crew&&pipe.secured)
      for(const b of cases){
        assert.ok(b.levelled&&b.angle===0&&b.mortar===1)
        const i=pipe.links.findIndex(link=>link?.box===b.id)
        assert.ok(i>=0,'Conduit bypassed box')
        const port=ports(b).find(p=>p.link.port===pipe.links[i]?.port)
        assert.ok(port&&port.tip.distanceTo(i===0?pipe.path[0]:pipe.path.at(-1)!)<1e-6,'Conduit missed knockout')
      }
      for(const p of pipe.path)if(p.y>y+.12&&p.y<top-.12){
        assert.ok(Math.abs(p.x-x)<.012&&p.z<-.01,'Recessed conduit left its painted centreline')
      }
      if(!pass)reload()
    }
  }finally{pair.body.dispose()}
  console.log('Auto crew split three separate spray lines and completed a saved 1G–2G box, mortar, level and recessed PVC installation.')
}
