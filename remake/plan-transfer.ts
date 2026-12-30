import {cases} from './box-row'
import type {CrewOrders} from './crew-orders'
import {floorRoute,floorTail} from './floor-route'
import type {Box} from './ports'
import {socketRow,socketCentre} from './socket-routes'
import {circuitColor,fixingError,planRoutes,routeDabs,type PlanFixing} from './plan-layout'
import {boxStencil,sprayCapacity,type Stroke} from './spray'
import {sampleHit} from './spray-install'
import {depth,sprayBlocked,type SprayJob,type Stamp} from './spray-orders'

const fail=(error:string)=>({error,runs:[] as number[]})
const full='Too much spray. Send fewer fixings or wait for the crew to clear earlier marks.'

// A hammer can have erased a mark long before its PVC is in place. Reserve
// the whole original trace, including paused and partially worked orders.
function reservations(orders:CrewOrders){
  const points:{wall:number,back:boolean,x:number,y:number,gang?:1|2}[]=[]
  for(const p of orders.work.paint)points.push({wall:p.id,back:!!p.back,x:p.x,y:p.y,gang:p.gang})
  for(const {wall,back,points:trace,ends} of orders.sprayJobs){
    for(let i=0;i<trace.length;i+=2)points.push({wall,back,x:trace[i],y:trace[i+1]})
    for(const box of ends??[])if(box)for(const part of cases(box,back))points.push({wall,back,x:part.x,y:part.y,gang:part.gang})
  }
  return (wall:number,back:boolean,x:number,y:number,gang?:1|2)=>points.some(p=>{
    if(p.wall!==wall||p.back!==back)return false
    const dx=Math.abs(p.x-x),dy=Math.abs(p.y-y)
    if(gang&&p.gang)return Math.hypot(dx,dy)<.30-1e-8
    const size=gang??p.gang
    return size?dx<(size===1?.11:.145)&&dy<.11:dx<.085&&dy<.085
  })
}

export function dispatchRow(orders:CrewOrders){
  const wall=orders.work.world.walls[0]?.spec
  if(!wall||orders.work.world.plan.finished)return 'Choose a construction wall in Plan.'
  const row=socketRow(wall,false,1)
  if(!row.length)return 'Open Plan and choose a wider wall.'
  return transferPlan(orders,row).error
}

export function transferPlan(orders:CrewOrders,points:PlanFixing[]):{error:string,runs:number[]}{
  const w=orders.work,{plan,walls}=w.world
  const error=fixingError(plan,points)
  if(error)return fail(error)
  const occupied=reservations(orders),marks:Stroke[]=[],jobs:SprayJob[]=[]
  const stamps=new Map<number,Stamp>()
  const conflicts=(id:number)=>fail('Wall '+id+' · Move the layout clear of earlier spray orders.')
  for(const p of points){
    const wall=walls.find(wall=>wall.spec.id===p.wall)
    if(!wall)return fail('Select a wall in this room.')
    const back=!!p.back,run=w.allocateSprayRun()
    stamps.set(p.id,{x:p.x,y:p.y,gang:p.gang,run,...(p.attached?.length?{attached:p.attached}:{})})
    for(const {x,y,gang} of cases(p,back)){
      if(occupied(p.wall,back,x,y,gang))return conflicts(p.wall)
      const fit=w.boxes.inspectCrew(sampleHit(wall,back,x,y),gang)
      // A removable high spot is a future hammer target, not a clash.
      if(fit.error&&!fit.problem)return fail('Wall '+p.wall+' · '+fit.error)
      const dabs=boxStencil(wall,back,x,y,gang,circuitColor(p.circuit),run)
      if(!dabs.length)return fail('Wall '+p.wall+' · Choose solid brick for the box.')
      marks.push(...dabs)
    }
    if(w.paint.length+marks.length>sprayCapacity)return fail(full)
  }
  for(const route of planRoutes(plan,points)){
    const {wall:id,back,circuit,from,to}=route,wall=walls.find(wall=>wall.spec.id===id)!
    const run=w.allocateSprayRun(),color=circuitColor(circuit),trace:number[]=[]
    // Check the part on the slab before dispatch. The drops are still
    // uncut, so re-check their actual depth at every physical pipe seat.
    if(route.floor?.kind==='pipe'){
      const cabinet=(id:number):Box=>({...stamps.get(id)!,id:-1000-id,back,wall})
      const a=cabinet(from),b=to===undefined?undefined:cabinet(to)
      const cases=[...w.pvc.floorBoxes(),a,...(b?[b]:[])]
      const task=route.floor
      const result=b&&task.to?floorRoute(w,a,b,cases,[{box:a.id,port:task.from},{box:b.id,port:task.to}],true):
        floorTail(w,a,cases,task.from,true)
      if(!result.route)return fail('Wall '+id+' · '+result.error)
      for(const p of route.points)trace.push(p.x,p.y)
    }else for(const {x,y} of routeDabs(route)){
      if(w.paint.length+marks.length>=sprayCapacity)return fail(full)
      if(occupied(id,back,x,y)||w.db?.occupies(wall,x,y,back,.04))return conflicts(id)
      const d=depth(wall,x,y,back)
      if(!Number.isFinite(d)||d>=wall.spec.depth-.0001)return fail('Wall '+id+' · Route around missing brick.')
      const obstruction=sprayBlocked(w,sampleHit(wall,back,x,y))
      if(obstruction)return fail('Wall '+id+' · '+obstruction)
      trace.push(x,y)
      marks.push({id,x,y,z:back?d-wall.spec.depth-.003:-d+.003,r:.016,color,run,back})
    }
    jobs.push({id:run,circuit,owner:-1,wall:id,back,color,points:trace,cursor:0,floor:route.floor,over:points.find(p=>p.id===from)?.via==='over'||undefined,
      ends:[stamps.get(from)!,to===undefined?null:stamps.get(to)!]})
  }

  // Only live run IDs are allocated above. Never evict existing paint or
  // dispatch half a circuit if the scheduler rejects any part of the batch.
  let committed=false
  try{
    for(const mark of marks)w.addMark(mark)
    const message=orders.queuePlan(jobs)
    if(message)return fail(message)
    if(points.filter(p=>(p.via==='floor'||p.via==='over')&&p.gang===2&&Math.abs(p.y-socketCentre)<1e-8).length>=4&&orders.count<3)orders.resize(3)
    committed=true
    return {error:'',runs:jobs.map(job=>job.id)}
  }finally{
    if(!committed)for(const run of new Set(marks.map(p=>p.run!)))w.clearSprayRun(run)
  }
}
