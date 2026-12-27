import assert from 'node:assert/strict'
import {initialPlan,finishedPlan} from '../remake/plan'
import {circuitColor,fixingError,planRoutes,snapFixing,type PlanFixing} from '../remake/plan-layout'
import {transferPlan} from '../remake/plan-transfer'
import {faceFrame,pickFixing,pickWall,roomLayout,sentBoxes} from '../remake/plan-ink'
import {faceDistance,fitWallCamera,WallHighlight} from '../remake/plan-view'
import {PerspectiveCamera,Scene,Vector3} from 'three'
import {ports} from '../remake/ports'
import {site} from './spray-install-cases'

const point=(id:number,x:number,y:number,gang:1|2=1,circuit=1):PlanFixing=>({id,wall:1,x,y,gang,circuit})

function checkRoomSelector(){
  for(const [w,h] of [[420,290],[290,256],[204,148],[191,148]]){
    const map=roomLayout(initialPlan,w,h)
    assert.equal(map.badges.length,initialPlan.walls.length)
    for(const s of map.lines){
      for(const touch of [false,true]){
        assert.equal(pickWall(map,(s.x+s.u)/2,(s.y+s.v)/2,touch),s.wall.id)
        const q=map.badges.find(b=>b.id===s.wall.id)!
        assert.equal(pickWall(map,q.x,q.y,touch),s.wall.id)
        assert.equal(pickWall(map,q.x+6,q.y-4,touch),s.wall.id)
      }
    }
    assert.equal(pickWall(map,0,0),undefined)
  }
  const short=initialPlan.walls[4],p=initialPlan.spawn
  assert.ok(Math.abs(faceDistance(short,false,p)-3.78)<1e-8)
  assert.ok(Math.abs(faceDistance(short,true,p)-3.98)<1e-8)
  assert.ok(Math.abs(faceDistance(short,false,{x:2.4,z:2.55})-1)<1e-8)
  const mark=new WallHighlight(),scene=new Scene(),world={scene} as Parameters<WallHighlight['show']>[0]
  mark.show(world,short,false)
  mark.show(world,initialPlan.walls[1],true)
  assert.equal(scene.children.length,1)
  mark.clear()
  assert.equal(scene.children.length,0)
  const eye=new PerspectiveCamera(42,1,.025,400)
  for(const [w,h,bar] of [[1280,667,60],[390,768,101],[700,290,64]]){
    for(const s of [...initialPlan.walls,{...short,yaw:1.13}])for(const rear of [false,true]){
      const k=fitWallCamera(eye,s,rear,w,h,bar)
      const vertex=(x:number,y:number)=>new Vector3(x,y,rear?-s.depth:0)
        .applyAxisAngle(new Vector3(0,1,0),s.yaw).add(new Vector3(s.x,0,s.z)).project(eye)
      for(const x of [-s.width/2,0,s.width/2])for(const y of [0,s.height/2,s.height]){
        const v=vertex(x,y)
        assert.ok(Math.abs(v.x*w/2-k*x*(rear?-1:1))<1e-6,'Wall plan misses its horizontal target')
        assert.ok(Math.abs(v.y*h/2+bar/2-k*(y-s.height/2))<1e-6,'Wall plan misses its vertical target')
        assert.ok(Math.abs(v.x)<1&&Math.abs(v.z)<1&&v.y>-1&&(1-v.y)*h/2>bar)
      }
    }
  }
}

export function runPlanBuilderCases(){
  checkRoomSelector()
  const left=point(1,-.6,1),middle=point(2,0,1,2),right=point(3,.6,1)
  // The drawing order is not the physical order of the chain.
  const points=[right,left,middle]
  assert.equal(fixingError(initialPlan,points),'')
  for(const wall of [7,8,10]){
    const f={...middle,wall}
    assert.equal(fixingError(initialPlan,[f]),'')
    assert.match(fixingError(initialPlan,[{...f,back:true}]),/No room for the crew/)
  }
  const segments=planRoutes(initialPlan,points)
  assert.equal(segments.length,2)
  const elbow=planRoutes(initialPlan,[left,{...right,y:1.35}])[0].points
  assert.ok(elbow.length>2&&elbow.slice(1).every((p,i)=>p.x===elbow[i].x||p.y===elbow[i].y),
    'Different heights need a wall chase with right-angle turns')
  const pair=[point(1,-.6,.5),point(2,-.6,1.1),point(3,.6,.5),point(4,.6,1.1)]
  assert.equal(fixingError(initialPlan,pair),'')
  assert.deepEqual(planRoutes(initialPlan,pair).map(s=>[s.from,s.to]),[[2,1],[4,2],[3,4]],
    'Connect adjacent columns at the closest end')
  for(const s of segments)assert.ok(s.from===middle.id||s.to===middle.id)
  assert.deepEqual(points.map(p=>p.id),[3,1,2],'Planning reordered the editable draft')
  for(const p of [{...left,x:2.3},{...left,y:.25},{...left,wall:999},{...left,x:NaN}]){
    assert.ok(fixingError(initialPlan,[p]),'Accepted an out-of-wall fixing')
  }
  assert.ok(fixingError(initialPlan,[left,{...middle,x:left.x+.1}]))
  const crossing=[left,right,point(4,0,.65,1,2),point(5,0,1.35,1,2)]
  assert.ok(fixingError(initialPlan,crossing),'Accepted crossing conduits on one face')
  assert.ok(fixingError(finishedPlan,[point(1,-1.77,1.21)]),'Covered a finished socket')
  const sill=initialPlan.walls.find(w=>w.id===11)!
  const snapped=snapFixing(sill,8,2)
  assert.ok(Math.abs(snapped.x)<=sill.width/2-.13+1e-8&&snapped.y<=sill.height-.20+1e-8)
  const tall=initialPlan.walls[0]
  assert.equal(snapFixing(tall,0,2.25).y,2.25)
  assert.equal(snapFixing(tall,0,3).y,2.60)
  assert.ok(fixingError(initialPlan,[point(1,0,2.61)]))
  const split=planRoutes(initialPlan,[left,{...middle,wall:2},{...right,circuit:2}])
  assert.equal(split.length,3)
  assert.ok(split.every(s=>s.to===undefined),'Unrelated walls or circuits were bridged')

  const empty=site(0)
  try{
    const {work,team,stamp}=empty
    team.autoSpray=false
    const invalid=transferPlan(team,[left,{...middle,wall:999}])
    assert.ok(invalid.error)
    assert.deepEqual(invalid.runs,[])
    assert.equal(work.paint.length,0)
    assert.equal(team.sprayJobs.length,0)
    assert.equal(team.count,0,'A rejected batch hired an apprentice')
    stamp(.42,.64,1)
    const original=structuredClone(work.paint)
    // Fail at the last possible point, after all stencils have been drawn.
    const queue=team.queuePlan
    try{
      team.queuePlan=()=>{assert.ok(work.paint.length>original.length);return 'Unavailable'}
      assert.deepEqual(transferPlan(team,[left]),{error:'Unavailable',runs:[]})
      assert.deepEqual(work.paint,original)
      assert.equal(team.count,0)
    }finally{team.queuePlan=queue}
    const single=transferPlan(team,[left])
    assert.equal(single.error,'')
    assert.equal(team.count,1)
    assert.equal(team.sprayJobs.length,1)
    assert.ok(!team.autoSpray,'Sending the plan changed the hand-spray preference')
    assert.deepEqual(work.paint.slice(0,original.length),original)
    assert.equal(team.pendingSpray,original[0].run,'The plan swallowed a freehand stamp')
  }finally{empty.body.dispose()}

  const parallel=site(2)
  try{
    const {work,team,tick}=parallel
    const result=transferPlan(team,[left,{...right,circuit:2}])
    assert.equal(result.error,'')
    tick()
    assert.deepEqual(team.sprayJobs.map(j=>j.owner).sort(),[0,1])
    const colors=result.runs.map(run=>work.paint.find(m=>m.run===run)?.color)
    assert.deepEqual(new Set(colors),new Set([circuitColor(1),circuitColor(2)]))
  }finally{parallel.body.dispose()}

  checkChain(points,middle.id)
  const column=[point(1,-.22,1.48),point(2,-.22,.52),point(3,-.22,1,2)]
  assert.equal(fixingError(initialPlan,column),'')
  const vertical=planRoutes(initialPlan,column)
  assert.equal(vertical.length,2)
  assert.ok(vertical.every(s=>s.points.every(p=>p.x===-.22)))
  checkChain(column,3)
  // The same column with independent feeds needs three distinct exits.
  const feeds=site(1)
  try{
    const {work,team,arrive,tick,station}=feeds
    const stack=[point(1,-.22,.65),point(2,-.22,1.05,2,2),point(3,-.22,1.45,1,3)]
    const paths=planRoutes(work.world.plan,stack)
    assert.equal(paths.length,3)
    assert.ok(paths.every(r=>r.to===undefined))
    assert.ok(paths[0].points[1].y<.65&&paths[1].points[1].x!==-.22&&paths[2].points[1].y>1.45)
    station.servings=9
    const {error,runs}=transferPlan(team,stack)
    assert.equal(error,'')
    arrive()
    for(let i=0;i<8000&&team.sprayJobs.length;i++)tick()
    assert.equal(work.boxes.items.length,3)
    assert.equal(work.pvc.pipes.length,3)
    assert.ok(runs.every(id=>team.planComplete(id)))
    assert.equal(new Set(work.pvc.pipes.map(p=>p.links[0]?.box)).size,3)
    assert.ok(work.pvc.pipes.every(p=>!p.links[1]&&p.secured))
  }finally{feeds.body.dispose()}
  console.log('Clipboard geometry, atomic dispatch, separate circuits and saved horizontal and vertical three-box chains with secured PVC passed.')
}

// Real wall, back boxes, mortar, knockouts and conduit. The shared fixture
// supplies a mixed pail and controls arrival, as in sprayInstallCases.
function checkChain(points:PlanFixing[],shared:number){
  const chain=site(2)
  try{
    const {team,body,work,tick,arrive,tools,station}=chain
    team.autoSpray=false
    const {error,runs}=transferPlan(team,points)
    assert.equal(error,'')
    assert.equal(new Set(runs).size,2)
    assert.deepEqual(team.sprayJobs.map(j=>j.id),runs)
    assert.equal(work.paint.filter(m=>m.gang).length,3)
    const sent=sentBoxes(team.sprayJobs,1,false,id=>team.planComplete(id))
    assert.equal(sent.length,3,'A shared stamp appeared twice in the height picker')
    assert.equal(sentBoxes(team.sprayJobs,1,true,()=>false).length,0)
    const draft=[point(1,.97,1,1,2)]
    for(const [w,h] of [[422,223],[340,258],[345,208]]){
      const frame=faceFrame(work.world.plan.walls[0],false,w,h)
      for(const b of sent)for(const touch of [false,true]){
        assert.equal(pickFixing(frame,frame.x(b.x),frame.y(b.y),touch,draft,sent),b)
        assert.equal(pickFixing(frame,frame.x(b.x)+9,frame.y(b.y)+3,touch,draft,sent),b)
      }
      assert.equal(pickFixing(frame,frame.x(.97),frame.y(1),false,draft,sent),draft[0])
      assert.equal(pickFixing(frame,frame.x(-.75),frame.y(1.52),false,draft,sent),undefined)
    }
    for(const p of points)assert.ok(work.paint.some(m=>m.id===p.wall&&m.gang===p.gang&&m.x===p.x&&m.y===p.y))
    for(const id of runs)assert.ok(work.paint.some(m=>m.run===id))
    const before=JSON.stringify([team.sprayJobs,work.paint])
    assert.ok(transferPlan(team,points).error,'Resent a pending circuit')
    assert.equal(JSON.stringify([team.sprayJobs,work.paint]),before,'A rejected batch changed orders or paint')
    tick()
    assert.equal(body.serialize().blows,0,'Transfer excavated the wall before arrival')
    assert.equal(team.sprayJobs.filter(j=>j.owner>=0).length,1,'Two workers started the shared box')
    team.cancelSpray(runs[0])
    tick()
    assert.ok(team.sprayJobs.every(j=>j.paused&&j.owner===-1))
    team.resumeSpray(runs[1])
    tick()
    assert.equal(team.sprayJobs.filter(j=>j.owner>=0).length,1)
    const reload=()=>{
      const done=structuredClone(team.finishedLines)
      chain.reload()
      team.reset(team.owners,team.sprayJobs,done)
    }
    arrive()
    let restored=false
    for(let i=0;i<6000&&team.sprayJobs.length;i++){
      tick()
      if(!restored&&team.finishedLines.length===1&&!work.settling){
        reload()
        assert.equal(team.finishedLines.length,1)
        assert.equal(team.sprayJobs.length,1)
        restored=true
      }
    }
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.ok(restored&&body.serialize().blows>0)
    for(const name of ['hammer','box','trowel','level','cutter','spring','pvc'])assert.ok(tools.has(name),'Missing '+name)
    assert.equal(station.servings,0,'Expected two doses per box and one per pipe')
    assert.ok(!work.jobs[0].placed,'Planning replaced the original guided point')
    for(let pass=0;pass<2;pass++){
      assert.deepEqual(new Set(team.finishedLines.map(j=>j.id)),new Set(runs))
      assert.equal(work.boxes.items.length,3)
      assert.equal(work.pvc.pipes.length,2)
      const fitted=sentBoxes(team.finishedLines,1,false,id=>team.planComplete(id))
      assert.equal(fitted.length,3)
      assert.ok(fitted.every(b=>b.status==='Fitted'&&sent.some(s=>s.run===b.run)))
      for(const p of points){
        const box=work.boxes.items.find(b=>b.x===p.x&&b.y===p.y&&b.gang===p.gang)
        if(!box)throw Error('Missing installed box '+p.id)
        assert.ok(box.levelled&&box.mortar===1&&box.angle===0)
        const used=new Set<string>()
        for(const pipe of work.pvc.pipes){
          assert.ok(pipe.secured&&pipe.crew)
          const end=pipe.links.findIndex(link=>link?.box===box.id)
          if(end<0)continue
          const port=ports(box).find(q=>q.link.port===pipe.links[end]?.port)
          if(!port)throw Error('Pipe missed the knockout at box '+p.id)
          assert.ok(port.tip.distanceTo(end?pipe.path.at(-1)!:pipe.path[0])<1e-6)
          used.add(port.link.port)
        }
        assert.equal(used.size,p.id===shared?2:1,'Pipe missed its box or reused a knockout')
      }
      if(!pass)reload()
    }
    assert.ok(transferPlan(team,points).error,'Resent an installed circuit')
  }finally{chain.body.dispose()}
}
