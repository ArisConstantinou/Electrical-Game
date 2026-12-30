import {cases,rowName} from './box-row'
import {validSpray,type SprayJob,type Stamp} from './spray-orders'
import type {Work} from './work'

// Each conduit has its own run. Consecutive conduits may reuse one box
// stencil, but only on the same circuit and face at the very same position.
export function preparePlan(work:Work,jobs:readonly SprayJob[],existing:SprayJob[]):SprayJob[]|string{
  if(!Array.isArray(jobs)||!jobs.length)return 'Add a fixing to the plan'
  const taken=new Set<number>()
  for(const job of existing){
    taken.add(job.id)
    for(const box of job.ends??[])if(box)taken.add(box.run)
  }
  const boxes=new Map<number,{box:Stamp,job:SprayJob}>()
  const prepared:SprayJob[]=[]
  for(const j of jobs){
    if(!j||!validSpray(j,work)||j.owner!==-1||!Number.isSafeInteger(j.circuit)||(j.circuit??0)<1||
      !j.ends?.some(Boolean)||j.stamp||j.points.length<4||j.cursor!==0||!Number.isFinite(j.color))
      return 'Check the circuit route'
    if(taken.has(j.id)||boxes.has(j.id))return 'Route already assigned'
    taken.add(j.id)
    const ends:[Stamp|null,Stamp|null]=[null,null]
    const job:SprayJob={id:j.id,circuit:j.circuit,...(j.over?{over:true}:{}),...(j.floor?{floor:{...j.floor}}:{}),owner:-1,wall:j.wall,back:j.back,color:j.color,
      points:j.points.slice(),cursor:0,ends}
    for(const side of [0,1] as const){
      const b=j.ends[side]
      if(!b)continue
      const k=side?j.points.length-2:0
      if(b.run<1||taken.has(b.run)||Math.hypot(j.points[k]-b.x,j.points[k+1]-b.y)>.09)
        return 'Check the box at the end of the circuit'
      const prev=boxes.get(b.run)
      if(prev&&(prev.job===job||prev.job.circuit!==j.circuit||prev.job.wall!==j.wall||prev.job.back!==j.back||
        prev.box.x!==b.x||prev.box.y!==b.y||rowName(prev.box)!==rowName(b)))return 'Check the shared box'
      const box={run:b.run,x:b.x,y:b.y,gang:b.gang,...(b.attached?.length?{attached:b.attached.slice()}:{})}
      ends[side]=box
      boxes.set(b.run,{box,job})
    }
    prepared.push(job)
  }
  return prepared
}

// Only an earlier segment can hold a shared stamp. No worker waits with a
// tool in hand while another is still cutting or levelling that recess.
export function readyForCrew(job:SprayJob,queue:SprayJob[]){
  if(job.circuit===undefined)return true
  for(const prior of queue){
    if(prior===job)break
    if(prior.circuit===job.circuit&&prior.ends?.some(a=>a&&job.ends?.some(b=>b?.run===a.run)))return false
  }
  return true
}

// Circuit numbers can recur in later drawings for the same room. Recall
// exactly the connected installation, not an earlier unrelated batch.
export function installationGroup(job:SprayJob,queue:SprayJob[]){
  const group=[job]
  if(job.circuit!==undefined){
    for(const segment of group){
      for(const other of queue){
        if(other.circuit===job.circuit&&!group.includes(other)&&
          other.ends?.some(a=>a&&segment.ends?.some(b=>b?.run===a.run)))group.push(other)
      }
    }
  }
  return group
}

// A save reconstructs separate objects for the two ends of a shared box.
// Resolve against the physical installation, never a nearby player's box.
export function resolvePlanBoxes(job:SprayJob,work:Work){
  if(job.circuit===undefined)return
  for(const mark of job.ends??[])if(mark){
    mark.id=work.boxes.items.find(b=>b.wall.spec.id===job.wall&&b.back===job.back&&b.gang===mark.gang&&
      Math.abs(b.x-mark.x)<.0001&&Math.abs(b.y-mark.y)<.0001)?.id
  }
}

// Saved completion records outlive a pipe lifted later by the player. Pipe
// IDs alone are insufficient because a later shift can reuse a removed ID.
export function installedSegment(job:SprayJob,work:Work){
  if(job.circuit===undefined||!job.ends?.some(Boolean))return false
  for(const first of job.ends)if(first?.attached?.length){
    const row=cases(first,job.back)
    for(const [i,a] of row.entries()){
      const sides=(i?1:0)|(i<row.length-1?2:0)
      if(!work.boxes.items.some(b=>b.wall.spec.id===job.wall&&b.back===job.back&&
        b.gang===a.gang&&b.levelled!==false&&Math.abs(b.x-a.x)<.0001&&Math.abs(b.y-a.y)<.0001&&
        ((b.coupled??0)&sides)===sides))return false
    }
  }
  if(job.floor?.kind==='drops'){
    const a=job.ends[0]!
    return work.boxes.items.some(b=>b.id===a.id&&b.wall.spec.id===job.wall&&b.back===job.back&&
      b.gang===a.gang&&b.levelled!==false&&Math.abs(b.x-a.x)<.0001&&Math.abs(b.y-a.y)<.0001)
  }
  if(!job.pipeId)return false
  const pipe=work.pvc.pipes.find(p=>p.id===job.pipeId&&p.wall.spec.id===job.wall&&p.back===job.back)
  return !!pipe?.secured&&job.ends.every((box,k)=>!box||!!box.id&&pipe.links[k]?.box===box.id&&
    work.boxes.items.some(b=>b.id===box.id&&b.wall===pipe.wall&&b.back===job.back&&b.gang===box.gang&&
      b.levelled!==false&&Math.abs(b.x-box.x)<.0001&&Math.abs(b.y-box.y)<.0001))
}
