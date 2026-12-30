import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {Bond} from '../remake/fracture'
import {planStock,insertion} from '../remake/watch/pipe-stock'
import {dbPorts,dbBottom,inletDepth} from '../remake/db-spec'
import {points,cutSample,runs,ringCount,datum,finishPlane,bore,boreFace,type Point} from '../remake/watch/ring'
import {chasing,chapters,conduits,countdown,frame,fittings,laserAt,progress,tracks,guides,bindings,stockPlan,draws,levelSpan,joint} from '../remake/watch/sequence'
import {assembly,cleanup,duration,pull,drumStart,equipmentClear,tyreRadius,trackHalf,moveDrum,moveLevel,moveStock,trolley,stageStock,stockClear,fetchBarrow,
  parkBarrow,takeWheel,lockWheel,handwheel,deliver,parked,laserStart,clean} from '../remake/watch/handling'
import {sweeps,dumps,shifts,panState,bins} from '../remake/watch/cleanup'
import {pairs,cableAt,signalAt,linePlan,lineState,longRun} from '../remake/watch/cable-pull'
import {showAt,siteAt} from '../remake/watch/barrow-round'
import {RoleControl,instruction} from '../remake/watch/role-control'

const board=points[0],singles=points.filter(p=>p.control),doubles=points.filter(p=>p.kind==='double')
assert.equal(countdown,3)
assert.equal(datum,.5)
assert.equal(doubles.length,10)
assert.ok(doubles.every(p=>p.gang===2&&Math.abs(p.y-p.h-.5)<1e-8))
assert.deepEqual([0,-Math.PI/2,Math.PI,Math.PI/2].map(angle=>doubles.filter(p=>p.w.yaw===angle).length),[3,3,2,2])
assert.ok(points.slice(1).every(p=>p.w.id!==board.w.id))
assert.deepEqual(singles.map(p=>p.kind),['two-way','two-way','outside'])
assert.equal(singles[2].w.id,7)
assert.ok(.8-singles[2].centre.x<=.25)
const gapAtDoor=singles[1].centre.distanceTo(singles[2].centre)-singles[1].half-singles[2].half
assert.ok(gapAtDoor>=.010&&gapAtDoor<=.020)
assert.equal(singles[1].w.id,singles[2].w.id)
assert.equal(singles[1].y,singles[2].y)
assert.equal(progress(0).coatPasses,3*guides.length)
assert.ok(!tracks.flat().some(a=>a.action==='render'))
for(const b of chasing){
  const hits=b.beats!
  for(let i=1;i<hits.length;i++){
    assert.ok(hits[i].at>hits[i-1].at)
    if(hits[i].stroke===hits[i-1].stroke)
      assert.ok(hits[i].y<=hits[i-1].y,'Cut upwards on '+points[b.subject!].name)
  }
}
for(const [worker,track] of tracks.entries())for(const task of track)if(task.beats){
  for(const beat of task.beats){
    const f=frame(worker,beat.at)
    assert.equal(f.work,1,'Bit withdrawn before the end of '+task.label)
    assert.ok(Math.abs(f.pose!.target.y-beat.y)<1e-6)
    if(beat.y<.1)assert.equal(f.crouch,1)
  }
}
// Finish the cabinet first. For each lower bay, make three full
// downstrokes and lift away from the masonry before repositioning.
const db=chasing[0],pass=db.beats!
assert.equal(db.at,countdown)
assert.ok(db.end<=tracks[0].find(task=>task.subject===1&&task.action==='chisel')!.at)
assert.ok(pass[0].y>=board.y+dbBottom-.007&&pass.at(-1)!.y<=.0061)
const strokes=[...new Set(pass.map(b=>b.stroke!))]
assert.equal(strokes.length,15)
assert.equal(strokes[0].bottom,board.y-dbBottom)
assert.equal(strokes.at(-1)!.bottom,0)
for(const [i,stroke] of strokes.entries()){
  const hits=pass.filter(b=>b.stroke===stroke),first=hits[0],last=hits.at(-1)!
  assert.equal(stroke.lane,i%3)
  assert.equal(stroke.section,Math.floor(i/3))
  assert.ok(first.y-last.y>.23&&Math.abs(last.y-stroke.bottom)<.007)
  assert.ok(Math.abs(first.x-board.x-(i%3-1)*board.half*2/3)<1e-8)
  if(i){
    const previous=pass.filter(b=>b.stroke===strokes[i-1]).at(-1)!
    assert.equal(stroke.top,i%3?previous.stroke!.top:previous.stroke!.bottom)
    if(i%3)assert.equal(stroke.bottom,previous.stroke!.bottom)
    assert.ok(first.at>previous.at+.32)
    const returning=frame(0,(first.at+previous.at)*.5)
    const mid=(previous.x+first.x)*.5
    assert.ok(returning.repositioning&&returning.pose!.target.distanceTo(board.world(mid-board.x,returning.pose!.target.y))>.05)
  }
  for(const [j,b] of hits.entries()){
    if(j)assert.ok(b.x===hits[j-1].x&&b.y<hits[j-1].y&&hits[j-1].y-b.y<.019)
    const f=frame(0,b.at)
    assert.ok(!f.repositioning&&f.pose!.target.distanceTo(board.world(b.x-board.x,b.y))<1e-6)
    assert.equal(cutSample(board,pass,b.x,b.y)!.at,b.at)
  }
}
for(const u of [-board.half,...dbPorts,board.half]){
  let at=0
  for(let y=board.y+dbBottom;y>=0;y-=.002){
    const sample=cutSample(board,pass,board.x+u,y)!
    assert.ok(sample.at>=at&&sample.depth>.038,'Early or shallow cut at '+u+','+y)
    at=sample.at
  }
}
for(let t=db.at+.1;t<db.end-.04;t+=1/120){
  const from=frame(0,t),to=frame(0,t+1/120)
  const a=from.pose!.target,b=to.pose!.target
  if(!from.repositioning&&!to.repositioning)assert.ok(a.y>=b.y&&a.y-b.y<.006&&a.z===b.z,'Upward or sideways strike at '+t)
  else assert.ok(a.distanceTo(b)<.021,'Abrupt hammer recovery at '+t)
}
assert.equal(ringCount,11)
assert.equal(runs.length,18)
assert.deepEqual(points.filter(p=>p.lamp).map(p=>p.name),['L1','L2','P1'])
assert.ok(points[16].back&&points[16].centre.z>3.4)
assert.deepEqual(runs.slice(15).map(r=>[r.a.name,r.b.name]),[['A2','L2'],['L2','L1'],['EXT','P1']])
for(const p of doubles)assert.deepEqual(p.entries,[-.014,.014])
const connected=new Set<string>()
let closest=10
for(const [i,r] of runs.entries()){
  assert.equal(i,r.id)
  assert.ok(r.path.every(v=>Number.isFinite(v.length())&&v.y>=.012-1e-6))
  if(i<ringCount){
    assert.equal(r.a.id,i)
    assert.equal(r.b.id,(i+1)%ringCount)
    assert.ok(r.ring)
  }else assert.ok(!r.ring&&r.b.light)
  const verify=(p:Point,entry:number,v:Vector3)=>{
    const key=p.id+'/'+entry
    assert.ok(!connected.has(key),'Entry in use '+key)
    connected.add(key)
    assert.ok(entry>=0&&entry<p.entries.length)
    const target=p.world(p.entries[entry],p.y-(p.id?.031:dbBottom+.03),p.seat-(p.id?.0185:inletDepth))
    assert.ok(v.distanceTo(target)<.00001,'Mismatched end '+key)
  }
  verify(r.a,r.ai,r.path[0])
  verify(r.b,r.bi,r.path.at(-1)!)
  // No doglegs. Direction stays on the chord for nonparallel walls.
  const floor=r.path.filter(v=>v.y<.04)
  if(r.b.back){
    // Approach from the room and finish along the normal of the pier.
    const hole=floor.filter(v=>v.z>=boreFace.z-.012)
    assert.ok(hole.length>15)
    for(const v of hole)assert.ok(Math.abs(v.x-boreFace.x)<.00001)
    assert.ok(floor.filter(v=>v.x>.8&&v.x<1.76).every(v=>v.z<3.19),'Exterior run crossed the threshold')
    assert.ok(hole.at(-1)!.z>3.32&&hole.every((v,i)=>!i||v.z>=hole[i-1].z))
  }else if(r.a.w.yaw!==r.b.w.yaw){
    const from=floor[0],to=floor.at(-1)!
    for(const v of floor)assert.ok(Math.abs((v.x-from.x)*(to.z-from.z)-(v.z-from.z)*(to.x-from.x))<.000001)
  }else{
    // One arch, without an extra straight centre followed by two turns.
    const n=new Vector3(Math.sin(r.a.w.yaw),0,Math.cos(r.a.w.yaw))
    let sign=1
    for(let k=1;k<floor.length;k++){
      const d=n.dot(floor[k])-n.dot(floor[k-1])
      if(d<0)sign=-1
      if(sign<0)assert.ok(d<1e-6)
    }
    assert.equal(sign,-1)
  }
  for(const other of runs.slice(0,i)){
    for(const v of r.path)for(const w of other.path)closest=Math.min(closest,v.distanceToSquared(w))
  }
}
assert.equal(connected.size,36)
assert.equal(connected.size,points.reduce((n,p)=>n+p.entries.length,0))
assert.ok(Math.sqrt(closest)>.021,'intersecting PVC')
for(let i=0;i<dbPorts.length;i++)assert.ok(connected.has('0/'+i))
assert.equal(fittings.length,17)
for(const [i,f] of fittings.entries()){
  assert.ok(f.start>=chasing[i].end&&f.start>laserAt&&f.level<cleanup)
  assert.ok(f.start<f.bed&&f.bed<f.fit&&f.fit<f.level)
  const strips=guides.filter(s=>s.point.w.id===points[i].w.id)
  assert.ok(strips.length>=2&&strips.length<=3&&strips.every(s=>s.lo===0&&s.hi===points[i].w.height),'Screeds before box '+i)
  const p=points[i],ties=bindings[i]
  const {length,offset}=levelSpan(p),centre=p.side*p.x+offset
  assert.ok(Math.abs(centre)+length/2<p.w.width/2&&Math.abs(offset)+.16<length/2,'Level clearance '+p.name)
  const touches=strips.filter(g=>Math.abs(g.point.side*g.point.x+g.u-centre)<length/2-.035&&g.lo<p.y&&p.y<g.hi)
  assert.ok(touches.length>=2,'Level must touch two screeds at '+p.name)
  assert.ok(Math.abs(p.seat+(p.id?.003:0)-finishPlane)<1e-6,'Lip depth '+p.name)
  for(const entry of p.entries.keys()){
    const run=runs.find(r=>(r.a===p&&r.ai===entry)||(r.b===p&&r.bi===entry))!
    assert.ok(ties.at>conduits[run.id].seat)
    assert.ok(ties.rows.some(row=>row.i===entry||row.i===entry-1))
  }
}
for(const [i,track] of tracks.entries()){
  const start=track.find(t=>t.action==='bed')!.at
  assert.ok(track.every(t=>t.action!=='chisel'||t.end<=start))
  assert.ok(track.some(t=>t.action==='sweep'))
  assert.ok(track.every((a,k)=>a.at<a.end&&(!k||a.at>=track[k-1].end-.00001)),'Overlapping tasks for '+i)
}
assert.deepEqual([0,1,2].map(i=>frame(i,3.8).action),['chisel','chisel','scoop'])
assert.ok(stageStock<stockClear&&stockClear<fetchBarrow&&parkBarrow<takeWheel&&lockWheel<deliver&&parked<laserAt)
assert.ok(trolley(takeWheel).load===0&&trolley(lockWheel).load===1&&trolley(parked).z<0)
assert.ok(progress(takeWheel).litres===0&&progress(deliver).litres===34)
assert.equal(frame(2,(stageStock+stockClear)/2).action,'stock')
for(let n=0;n<deliver*60;n++){
  const t=n/60,w=handwheel(t)
  if(w.flow||w.turn||w.tip){
    const actor=frame(2,t),tray=trolley(t)
    assert.equal(actor.action,'pour')
    assert.ok(moveStock(t).z>4&&tray.lift===0&&Math.abs(tray.x+.56)<.001&&Math.abs(tray.z-.65)<.001)
    assert.ok(Math.abs(w.tip-.624*w.turn)<1e-8)
    assert.ok(w.turn<=0&&w.tip<=0,'Handwheel turns away from the barrow')
    if(w.flow)assert.ok(w.turn<-.5&&w.engaged)
    const previous=handwheel(t-1/60)
    if(w.turn>previous.turn)assert.ok(!w.flow&&w.load===1&&w.discharged===1,'Reversing during pour')
  }
}
assert.equal(frame(1,bore.feed+.2).action,'drill')
assert.ok(chasing[16].end<bore.at&&fittings[16].start>bore.end&&conduits[17].start>bore.end)
assert.ok(!progress(bore.at).bored&&progress(bore.end).bored)
assert.ok(sweeps.length>=17&&dumps.length>=3)
assert.deepEqual(sweeps.flatMap(s=>s.ids).sort((a,b)=>a-b),Array.from({length:18},(_,i)=>i))
for(const [worker,shift] of shifts.entries()){
  assert.ok(shift.trips.length>=1&&shift.stop<clean)
  for(const s of shift.jobs){
    for(let i=1;i<40;i++){
      const t=s.at+i*(s.end-s.at)/40,f=frame(worker,t)
      assert.equal(f.action,'sweep')
      assert.deepEqual(f.body,s.spot,'Sliding dustpan')
      assert.equal(panState(worker,t).planted,1)
    }
    assert.equal(frame(worker,s.leave-.09).action,'pickup')
    assert.ok(panState(worker,s.leave-.1).contents>0)
    assert.equal(frame(worker,s.leave+.14).action,'carryPan')
  }
  for(const d of shift.trips){
    assert.equal(frame(worker,d.at+1.3).action,'tipPan')
    assert.ok(panState(worker,d.at+.1).contents>0&&panState(worker,d.at+1.3).empty>.99)
    assert.equal(panState(worker,d.end+.001).contents,0)
  }
}
console.log('Builder screeds, 5 DB bays with three downstrokes each, paired switches, low drill, manual tip and seven waste trips passed.')
assert.equal(fittings.reduce((a,b)=>a.start<b.start?a:b).worker,2)
assert.ok(chapters.every(([t],i)=>!i||t>chapters[i-1][0]))
assert.ok(Math.max(...sweeps.map(s=>s.end))<assembly)
assert.ok(conduits.every(c=>c.start>=assembly))
assert.ok(progress(assembly).clean&&progress(assembly).equipmentClear&&!progress(assembly).pipes)
assert.equal(progress(cleanup).boxes,10)
assert.equal(progress(duration).switches,3)
assert.equal(progress(duration).lampBoxes,3)
assert.equal(progress(duration).coatPasses,3*guides.length)
assert.ok(progress(duration).closed&&progress(duration).tied===18)
for(let t=0;t<=duration;t+=.25){
  const value=progress(t)
  assert.ok(!value.powered&&!value.plates&&!value.lights.indoor&&!value.lights.outdoor)
  if(t<pull)assert.equal(value.tails,0)
}
assert.deepEqual([14,15,16].map(id=>draws.filter(r=>r.point===id).length),[1,2,1])
assert.ok(draws.every(d=>d.start>=pull&&d.start>conduits[d.run].secure))
assert.equal(draws.length,2*runs.length)
assert.equal(pairs.length,runs.length)
assert.equal(progress(duration).tails,36)
for(const p of points)assert.deepEqual(draws.filter(d=>d.point===p.id).map(d=>d.entry).sort(),
  p.entries.map((_,i)=>i),p.name+' must have exactly one set per inlet')
let pulls=0,snags=0
for(const pair of pairs){
  const r=runs[pair.id]
  assert.equal(pair.length,r.length)
  assert.ok(pair.giver!==pair.puller&&pair.length<longRun&&!pair.doses)
  const [send,receive]=draws.filter(d=>d.run===r.id)
  assert.deepEqual([send.point,send.entry,receive.point,receive.entry],[r.a.id,r.ai,r.b.id,r.bi])
  assert.equal(send.start,receive.start);assert.equal(send.end,receive.end)
  assert.equal(progress(pair.end).tails-progress(pair.end-.001).tails,2)
  let last=0
  for(const step of pair.turns){
    const give=cableAt(step.offer+.2)!,take=cableAt(step.haul+.13)!
    assert.deepEqual(signalAt(give),{worker:pair.giver,call:'Pull'})
    assert.deepEqual(signalAt(take),{worker:pair.puller,call:'Give'})
    const at=(step.haul+step.end)*.5
    const a=frame(pair.giver,at),b=frame(pair.puller,at)
    assert.ok(a.giving&&!b.giving&&a.action==='draw'&&b.action==='draw')
    assert.ok(a.subject===r.a.id&&b.subject===r.b.id&&a.cable?.metres===b.cable?.metres)
    if(step.drift){
      assert.deepEqual(signalAt(b.cable!),{worker:pair.puller,call:'Give straight'})
      assert.ok(b.cable!.effort>.55&&b.cable!.drag>cableAt(at,0)!.drag)
      snags++
    }
    for(let i=0;i<60;i++){
      const c=cableAt(step.start+(step.end-step.start)*i/60)!
      assert.ok(c.metres>=last&&c.metres<=c.dispensed+1e-8&&c.dispensed<=pair.length+1e-8)
      assert.ok(!c.lubed&&c.phase!=='lubricate')
      last=c.metres
    }
    pulls++
  }
  assert.ok(Math.abs(last-r.length)<1e-7)
}
const far=pairs.reduce((a,b)=>a.length>b.length?a:b)
assert.ok(far.end-far.start>=28&&far.end-far.start<=32)
assert.ok(snags>0&&!linePlan(longRun-.01,0).doses)
const training=linePlan(18,0)
assert.ok(training.doses>=2)
for(const step of training.turns.filter(t=>t.dose)){
  assert.equal(lineState(training,step.start+.1).phase,'lubricate')
  const aided=lineState(training,step.haul+.5,.8)
  const dry=lineState(training,training.turns[0].haul+.5,.8)
  assert.ok(aided.lubed&&aided.drag<dry.drag&&aided.effort<dry.effort)
}
for(const [worker,track] of tracks.entries()){
  const control=new RoleControl();control.worker=worker
  const read=(time:number)=>frame(worker,siteAt(time))
  // Check every distinct operation in each role, including waits,
  // both directions of the handwheel and both ends of a cable.
  for(const task of track){
    const now=showAt(task.at+.17*(task.end-task.at)),f=read(now),cue=instruction(f,siteAt(now))
    if(!cue.key){assert.ok(f.action==='inspect'||f.action==='draw'||f.repositioning);continue}
    control.reset()
    assert.equal(control.advance(now,.14,read),now,'advanced without input on '+task.label)
    control.keys.add(cue.key)
    assert.ok(control.advance(now,.14,read)>now,'blocked on '+task.label)
  }
}
{
  const actor=new RoleControl();actor.worker=far.giver
  const read=(time:number)=>frame(actor.worker,siteAt(time))
  const begin=showAt(far.start+.001)
  actor.keys.add('F')
  const one=actor.advance(begin,35,read)
  assert.equal(read(one).cable!.index,1,'held key automatically pulled a second grip')
  assert.ok(actor.needsRelease(instruction(read(one),siteAt(one))))
  actor.release();actor.keys.add('D')
  assert.equal(actor.advance(one,.55,read),one)
  actor.release();actor.keys.add('F')
  const caught=actor.advance(one,6,read),c=cableAt(siteAt(caught),actor.alignment(read(caught).cable))!
  assert.ok(c.phase==='pull'&&c.effort>.9&&signalAt(c)?.call==='Give straight')
  assert.equal(actor.advance(caught,8,read),caught,'failed to hold a snagged line')
  actor.release();actor.keys.add('A')
  const freed=actor.advance(caught,3,read)
  assert.equal(read(freed).cable!.index,2)
}
console.log(pairs.length,'synchronised pulls,',pulls,'paired strokes,',snags,'snags, three playable roles. Longest',far.length.toFixed(2),'m in',(far.end-far.start).toFixed(2),'s.')
console.log('10 doubles, 3 switch boxes, 3 lamp boxes, 6 separate DB entries, 18 direct paths. Minimum centre separation', (Math.sqrt(closest)*1000).toFixed(2),'mm.')

// Pairs overlap by 24 mm inside one factory end. Every piece either
// reaches a run, goes back onto the cut rack, or is accounted for as waste.
const simultaneous=planStock(conduits.map(()=>({start:0})))
assert.ok(simultaneous.plans.every(plan=>plan.saved===0),'Reused an offcut before it was made')
assert.ok(conduits[joint.id].seat<joint.at&&joint.end<conduits[joint.id].secure)
assert.equal(joint.position(joint.at).gap-insertion,.032)
assert.deepEqual(joint.position(joint.end),{gap:0,lift:0})
const plans=stockPlan.plans
for(const p of plans){
  assert.ok(p.pieces.every((c,i)=>c.bell===(i<p.pieces.length-1)&&c.length<=3.000001))
  assert.ok(Math.abs(p.cuts.reduce((x,y)=>x+y,0)-p.total-.024*p.joints.length)<.00001)
}
const used=plans.reduce((n,p)=>n+p.cuts.reduce((x,y)=>x+y,0),0)
const left=stockPlan.available(duration).reduce((n,r)=>n+r.length,0)
assert.ok(Math.abs(stockPlan.sticks*3-used-left-stockPlan.waste)<.0001)
assert.ok(plans.some(p=>p.saved>0)&&left>0)
for(const r of stockPlan.rack){
  assert.ok(r.length>=.12&&(!r.used||r.used>r.from))
  assert.ok(stockPlan.available(r.from).includes(r))
  if(r.used)assert.ok(!stockPlan.available(r.used).includes(r))
}
console.log('Factory bells · '+stockPlan.sticks+' sticks · '+plans.reduce((n,p)=>n+p.saved,0).toFixed(2)+' m reused · '+left.toFixed(2)+' m retained.')

// Compare each timed cut and its reverse with a fresh lattice. Also check
// that the incremental dirty list includes every channel that changed.
for(const p of [board,points[2],points[11],points[15],points[16]]){
  const task=chasing[p.id]
  const wall=()=>new Bond(p.w.width,p.w.height,p.w.depth,821+p.w.id*71)
  const a=wall(),before=a.serialize()
  const range={back:p.back,left:p.x-p.half-.145,right:p.x+p.half+.145,top:p.y+p.h+.03}
  const sample=(x:number,y:number)=>cutSample(p,task.beats!,x,y)
  const seek=a.timedChase(range,sample)
  const tracked=new Set<number>()
  seek(duration)
  for(const tile of a.dirty)tracked.add(tile)
  a.dirty.clear()
  if(!p.id)for(let y=.002;y<1.30;y+=.017)for(let u=-.215;u<.216;u+=.009){
    assert.ok(a.depthAt(p.x+u,y)>=.038,'Narrow DB chase at '+u+','+y+' depth '+a.depthAt(p.x+u,y))
  }
  if(!p.back)for(const u of [...p.entries,0])for(let y=.002;y<p.y-p.h;y+=.006)
    assert.ok(a.depthAt(p.x+u,y)>=.036,'Uncut drop '+p.name)
  if(p.kind==='double')for(const s of [-1,1])assert.ok(!sample(p.x+.056*s,.3),'Side knockout chased')
  if(p.back){
    assert.ok(a.changes.size>0&&a.depthAt(p.x,p.y)<.035,'Rear cut must preserve the inside face')
    for(const t of [bore.end,bore.at,bore.feed+1,bore.end,bore.feed,bore.end]){
      seek(t)
      for(const x of [bore.x-.011,bore.x,bore.x+.011])for(const y of [.006,.012,.021]){
        const depth=a.depthAt(x,y)
        if(t===bore.end)assert.equal(depth,p.w.depth)
        else if(t<=bore.feed)assert.ok(depth<.035)
        else assert.ok(depth>.035&&depth<p.w.depth)
      }
      assert.ok(a.depthAt(bore.x+.073,bore.y)<.035)
    }
  }
  for(const elapsed of [.93,.56,.58,.22,1,.48,0]){
    const t=task.at+elapsed*(task.end-task.at)
    const previous=new Map([...tracked].map(i=>[i,a.patchState(i)!]))
    seek(t)
    const b=wall()
    b.timedChase(range,sample)(t)
    for(const tile of tracked){
      assert.ok(b.patchState(tile,a.patchState(tile)),p.name+' incorrect material after seeking')
      if(!a.dirty.has(tile))assert.ok(a.patchState(tile,previous.get(tile)),p.name+' missed changed tile')
    }
    a.dirty.clear()
  }
  assert.deepEqual(a.serialize(),before)
}
console.log('Five reversible chases match fresh impact masks, internal channels and intact plaster-side boundaries.')

const clearance=(x:number,z:number,w:number,d:number)=>Math.hypot(Math.max(0,Math.abs(x)-w),Math.max(0,Math.abs(z)-d))
let previous:ReturnType<typeof frame>[]|undefined
let gap=Infinity,contacts=0
for(let n=countdown*60;n<=duration*60;n++){
  const t=n/60
  const row=tracks.map((_,i)=>frame(i,t))
  const cart=trolley(t),stock=moveStock(t),level=moveLevel(t),drum=moveDrum(t)
  for(let i=0;i<3;i++){
    const {x,z,yaw}=row[i].body
    const check=(d:number,s:string)=>assert.ok(d>=-.002,s+' at '+t+' for worker '+i)
    assert.ok(Number.isFinite(x+z+yaw))
    for(const f of row[i].feet){
      assert.ok(Number.isFinite(f.x+f.z+f.lift+f.yaw))
      if(t>=assembly&&!f.lift&&f.grade&&f.grade<.1)contacts++
    }
    for(const {body:o} of row.slice(0,i)){
      gap=Math.min(gap,Math.hypot(x-o.x,z-o.z))
      check(gap-.56,'collision')
    }
    for(const item of [cart,stock]){
      const u=x-item.x,v=z-item.z,c=Math.cos(item.yaw),s=Math.sin(item.yaw)
      const dx=c*u-s*v,dz=s*u+c*v
      if(item===cart){
        check(clearance(dx,dz,.34,.45)-.18,'tray')
        check(clearance(dx,dz+.58,.055,.18)-.13,'wheel')
      }else check(clearance(dx,dz,.395,.48)-.17,'stock')
    }
    const x0=x-drum.x,z0=z-drum.z,c=Math.cos(drum.yaw),s=Math.sin(drum.yaw)
    check(clearance(c*x0-s*z0,s*x0+c*z0,.54,.4)-.19,'drum')
    if(t>=laserStart)check(Math.hypot(x-level.x,z-level.z)-.345,'tripod')
    for(const bin of bins)check(Math.hypot(x-bin.x,z-bin.z)-.436,'rubble tub')
    if(previous)check(2.9-60*Math.hypot(x-previous[i].body.x,z-previous[i].body.z),'discontinuous travel')
  }
  if(t>drumStart&&t<=equipmentClear){
    const from=moveDrum(t-1/60),dx=drum.ax-from.ax,dz=drum.az-from.az
    assert.ok(Math.abs(dx*Math.sin(drum.yaw)+dz*Math.cos(drum.yaw))<1e-8,'Lateral tyre slip')
    if(Math.hypot(dx,dz)>1e-6)assert.ok(drum.lift>.999,'Dragging support feet')
    for(const dir of [-1,1]){
      const arc=(drum.spin(dir)-from.spin(dir)+drum.tilt-from.tilt)*tyreRadius
      const length=-dx*Math.cos(drum.yaw)+dz*Math.sin(drum.yaw)-dir*trackHalf*(drum.yaw-from.yaw)
      assert.ok(Math.abs(arc-length)<1e-7,'Wheel does not roll')
    }
  }
  previous=row
}
assert.ok(contacts>100,'Boot support on seated conduits')
console.log('Rolling axle, counter-rotation and',contacts,'supported sole samples.')
console.log('All three paths sampled at 60 Hz. Minimum centre spacing',gap.toFixed(3),'m.')
