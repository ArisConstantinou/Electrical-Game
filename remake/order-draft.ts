import type {CrewCommand,CrewOrders} from './crew-orders'
import {SprayPaint,sprayCapacity} from './spray'

// Run IDs in the preview are private. Only allocate real IDs when submitting
// a complete batch; the regular spray tool can never dispatch a preview.
export class OrderDraft {
  readonly tasks:CrewCommand[]=[]
  private ink?:SprayPaint
  private start=0
  constructor(private orders:CrewOrders){}
  beginLine(){
    const w=this.orders.work
    if(!this.ink){
      this.ink=new SprayPaint(true)
      w.marks.add(this.ink.root)
    }
    this.start=this.ink.paint.length
    w.draftPen=this.ink
  }
  get full(){return this.ink?.paint.length===sprayCapacity}
  get marked(){return !!this.ink&&this.ink.paint.length>this.start}
  finishLine(worker?:number){
    const w=this.orders.work
    if(!this.ink||!w.draftPen)return
    this.ink.end()
    this.ink.takeReleased()
    const runs=[...new Set(this.ink.paint.slice(this.start).map(p=>p.run))]
    // Negative IDs reference preview ink. Positive IDs reference live wall
    // paint and must never be erased by cancelling or editing the draft.
    if(worker!==undefined&&runs.length)this.tasks.push({kind:'chisel',worker,runs:runs.map(id=>-id)})
    else for(const run of runs)this.ink.clearRun(run)
    w.draftPen=undefined
  }
  remove(index:number){
    const [task]=this.tasks.splice(index,1)
    if(task?.kind==='chisel')for(const run of task.runs)if(run<0)this.ink?.clearRun(-run)
  }
  walls(task:Extract<CrewCommand,{kind:'chisel'}>){
    const walls=new Set<number>(),runs=new Set(task.runs)
    for(const d of this.ink?.paint??[])if(runs.has(-d.run))walls.add(d.id)
    for(const d of this.orders.work.paint)if(d.run&&runs.has(d.run))walls.add(d.id)
    for(const j of this.orders.sprayJobs)if(runs.has(j.id))walls.add(j.wall)
    return [...walls]
  }
  wallLines(){
    const {work,sprayJobs}=this.orders
    const hit=work.world.aim()
    if(!hit)return {error:'Aim at a wall.'}
    const face=new Set<number>(),blocked=new Set<number>()
    for(const dab of work.paint){
      if(dab.id!==hit.wall.spec.id||!!dab.back!==hit.back||!dab.run)continue
      face.add(dab.run)
      if(dab.gang)blocked.add(dab.run)
    }
    if(!face.size)return {error:'No sprays there'}
    for(const job of sprayJobs){
      if(this.orders.canClaimSpray(job))continue
      blocked.add(job.id)
      for(const end of job.ends??[])if(end)blocked.add(end.run)
    }
    for(const task of this.tasks)if(task.kind==='chisel')for(const run of task.runs)blocked.add(run)
    const runs=[...face].filter(id=>!blocked.has(id))
    if(!runs.length)return {error:'No free lines · already assigned or box marks only.'}
    return {runs,wall:hit.wall.spec.id}
  }
  clear(){
    this.orders.work.draftPen=undefined
    this.ink?.restore([],[])
    this.tasks.length=0
  }
  apply(){
    if(!this.tasks.length)return 'Choose a task first.'
    const w=this.orders.work,paint=this.ink?.paint??[]
    if(w.paint.length+paint.length>sprayCapacity)return 'No space for more lines. Remove a mark or wait for a chase to finish.'
    const ids=new Map<number,number>()
    let committed=false
    try{
      for(const dab of paint){
        if(!ids.has(dab.run))ids.set(dab.run,w.allocateSprayRun())
        w.addMark({...dab,run:ids.get(dab.run)})
      }
      const batch=this.tasks.map(task=>task.kind==='chisel'
        ?{...task,runs:task.runs.map(run=>run<0?ids.get(-run)!:run)}
        :{...task})
      const error=this.orders.applyCommands(batch)
      if(error)return error
      committed=true
      this.clear()
    }finally{
      if(!committed)for(const run of ids.values())w.clearSprayRun(run)
    }
  }
}
