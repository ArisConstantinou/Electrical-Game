import type {CrewOrders} from './crew-orders'
import type {Aim} from './world'
import {distanceToRun} from './route'
import {related} from './spray-plan'

// Only the first unobstructed surface from World.aim is eligible. A tool
// may snap its own contact onto a different point later in the frame.
export class Direct {
  constructor(private orders:CrewOrders){}

  private target(hit:Aim|null){
    if(!hit||!(hit.distance>0&&hit.distance<=9))return
    const {work,sprayJobs,owners}=this.orders
    const {local:p,back}=hit,wall=hit.wall.spec.id
    const radius=Math.min(.18,.09+.015*hit.distance)
    let best=radius*radius,run=0
    // Include the surviving paint and the original trace. A chisel can
    // erase the paint long before a linked box and conduit are finished.
    const mark=(x:number,y:number,id:number)=>{
      const d=(p.x-x)**2+(p.y-y)**2
      if(d<best){best=d;run=id}
    }
    for(const job of sprayJobs){
      if(job.wall!==wall||job.back!==back)continue
      for(let i=0;i<job.points.length;i+=2)mark(job.points[i],job.points[i+1],job.id)
      if(job.ends)for(const box of job.ends)if(box)mark(box.x,box.y,job.id)
    }
    for(let i=work.paint.length-1;i>=0;i--){
      const dab=work.paint[i]
      if(dab.id===wall&&!!dab.back===back&&dab.run)mark(dab.x,dab.y,dab.run)
    }
    // Prefer the visible stencil when a planned chase shares its pixels.
    let point=-1,limit=Math.sqrt(best)-(run ? .025 : 0)
    if(!back)for(let i=0;i<work.outlets.length;i++){
      const o=work.outlets[i]
      if(o.wall!==wall||work.jobs[i].secured)continue
      const d=Math.min(Math.hypot(p.x-o.x,p.y-o.y),distanceToRun(p,work.paths[i]))
      if(d<limit){limit=d;point=i}
    }
    if(point>=0){
      const label='Point '+(point+1),id=owners[point]
      return {point,hint:(id<0?'Send crew':'Recall A'+(id+1))+' · '+label}
    }
    if(!run)return
    const job=sprayJobs.find(j=>related(j,run))
    if(!job)return {run,hint:'Assign mark'}
    const hint=job.paused?'Resume job':job.owner<0?'Unqueue job':'Recall A'+(job.owner+1)
    return {run:job.id,job,hint}
  }

  hint(hit:Aim|null){return this.target(hit)?.hint??''}

  toggle(hit:Aim|null){
    const target=this.target(hit),orders=this.orders
    if(!target)return 'Aim at a spray mark or work point · H for guides'
    if(target.point!==undefined){
      const i=target.point,old=orders.owners[i]
      if(old<0&&!orders.count)orders.resize(1)
      const owner=old>=0?-1:orders.nextWorker(true)
      orders.assign(i,owner)
      return 'Point '+(i+1)+(owner<0?' · Back to you':' · Assigned to A'+(owner+1))
    }
    if(!target.job||target.job.paused)return orders.assignSpray(target.run)
    orders.cancelSpray(target.job.id)
    return target.job.ends?'Installation paused':'Spray line released'
  }
}
