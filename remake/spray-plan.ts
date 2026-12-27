import type {Work,Stroke} from './work'
import type {SprayJob,Stamp} from './spray-orders'
import {validSpray} from './spray-orders'

// A box attaches to an end, never to a crossing on the other side of a wall.
// Allow the player to stop just outside the sprayed rectangle.
function gap(box:Stamp,line:SprayJob,side:number){
  const k=side?line.points.length-2:0
  return Math.hypot(Math.max(0,Math.abs(box.x-line.points[k])-(box.gang===1?.037:.072)),
    Math.max(0,Math.abs(box.y-line.points[k+1])-.037))
}
export const related=(j:SprayJob,id:number)=>j.id===id||j.ends?.some(b=>b?.run===id)
const sameFace=(a:SprayJob,b:SprayJob)=>a.wall===b.wall&&a.back===b.back

function readMark(run:number,marks:Stroke[]){
  const first:Stroke|undefined=marks[0]
  if(!first||marks.some(m=>m.id!==first.id||m.back!==first.back))return
  const centre=marks.find(m=>m.gang)
  const job:SprayJob={id:run,owner:-1,wall:first.id,back:!!first.back,color:first.color,
    points:centre?[centre.x,centre.y]:marks.flatMap(p=>[p.x,p.y]),cursor:0}
  if(centre?.gang){
    job.stamp=true
    job.ends=[{x:centre.x,y:centre.y,gang:centre.gang,run},null]
  }
  return job
}

export function planSpray(work:Work,run:number,live:SprayJob[],finished:SprayJob[],manual=false){
  if(live.some(j=>related(j,run)))return
  const cabinet=work.db?.find(run)
  if(cabinet)return !work.db.complete(cabinet)?{job:work.db.job(cabinet),join:[] as SprayJob[]}:undefined
  const job=readMark(run,work.paint.filter(p=>p.run===run))
  if(!job)return
  const candidates=live.slice()
  // With auto-dispatch disabled, K collects only the related marks in one go.
  if(manual){
    const used=new Set(live.flatMap(j=>[j.id,...(j.ends??[]).map(b=>b?.run)]))
    const marks=new Map<number,Stroke[]>()
    for(const p of work.paint){
      if(!p.run||p.run===run||work.db?.find(p.run)||used.has(p.run))continue
      const group=marks.get(p.run)
      if(group)group.push(p)
      else marks.set(p.run,[p])
    }
    for(const [id,dabs] of marks){
      const other=readMark(id,dabs)
      if(other)candidates.push(other)
    }
  }
  const join:SprayJob[]=[]
  if(job.stamp){
    const box=job.ends![0]!
    let best=.085,match:SprayJob|undefined,end=0
    for(const line of [...candidates,...finished]){
      if(line.stamp||line.pipeId||!sameFace(job,line)||line.points.length<4)continue
      for(const side of [0,1]){
        if(line.ends?.[side])continue
        const dist=gap(box,line,side)
        if(dist<best){best=dist;match=line;end=side}
      }
    }
    if(match){
      join.push(match)
      Object.assign(job,match,{stamp:false,ends:match.ends?.slice()??[null,null],lead:undefined,leadCursor:0,repair:undefined})
      job.ends![end]=box
    }
  }
  if(!job.stamp&&job.points.length>=4){
    const available:{box:Stamp,task?:SprayJob}[]=[]
    for(const task of candidates)if(task.stamp&&task.ends?.[0]&&sameFace(task,job))available.push({box:task.ends[0],task})
    for(const b of work.boxes.items){
      if(b.wall.spec.id!==job.wall||b.back!==job.back||job.ends?.some(q=>q?.id===b.id)||available.some(q=>q.box.id===b.id))continue
      available.push({box:{x:b.x,y:b.y,gang:b.gang,id:b.id,run:0}})
    }
    // A guide may be drawn in either direction and can join two boxes.
    for(const side of [0,1]){
      if(job.ends?.[side])continue
      let best=.085,chosen=-1
      for(let i=0;i<available.length;i++){
        const d=gap(available[i].box,job,side)
        if(d<best){best=d;chosen=i}
      }
      if(chosen<0)continue
      const {task,box}=available.splice(chosen,1)[0]
      ;(job.ends??=[null,null])[side]=box
      if(task)join.push(task)
    }
  }
  if(!validSpray(job,work))return
  return {job,join}
}
