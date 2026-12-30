import {cases} from './box-row'
import {Vector3} from 'three'
import {clamp} from './plan'
import {crewLead} from './crew-pipe'
import {depth,nextSprayHit,type SprayJob,type Stamp} from './spray-orders'
import type {Aim,Wall} from './world'
import type {Work} from './work'
import type {CrewPose} from './crew-task'

import {dbBottom,dbPipe,dbPorts} from './db-spec'
import type {Cabinet} from './distribution'

export type Action={joined?:boolean,stage:number,hit:Aim,box?:Stamp,db?:Cabinet,required?:number,label?:string}
type Step=Action|{wait:string}|{blocked:string}|{done:true}

export function sampleHit(wall:Wall,back:boolean,x:number,y:number):Aim{
  const d=depth(wall,x,y,back),z=Number.isFinite(d)?d:0
  const local=new Vector3(x,y,back?z-wall.spec.depth:-z)
  return {wall,local,world:wall.root.localToWorld(local.clone()),distance:.87,back,render:!back&&!!wall.frontAt?.(x,y)}
}
function toolHit(wall:Wall,back:boolean,x:number,y:number):Aim{
  const local=new Vector3(x,y,back?-wall.spec.depth:0)
  return {wall,local,world:wall.root.localToWorld(local.clone()),distance:.43,back}
}

// Re-evaluate the physical condition after every arm cycle. Progress can
// change while the player is cutting or an earlier mortar throw is settling.
export function nextInstallation(w:Work,wall:Wall,j:SprayJob,queue:readonly SprayJob[]=[]):Step{
  const {points:p,back,ends}=j
  if(j.db){
    const db=w.db.find(j.id)
    if(!db)return {blocked:'Missing DB-01 mark'}
    const step=w.db.step(db)
    if(!step)return {done:true}
    if(typeof step==='string')return db.flying||db.settle?{wait:step}:{blocked:step}
    const hit=(step.stage===0?sampleHit:toolHit)(wall,back,step.x,step.y)
    return {...step,db,hit}
  }
  if(j.pipeId!==undefined){
    const pipe=w.pvc.pipes.find(a=>a.id===j.pipeId)
    if(!pipe){j.pipeId=undefined;return {wait:'Check conduit'}}
    if(pipe.secured)return {done:true}
    if(w.pvc.crewApplying(pipe.id)||pipe.age<1)return {wait:'Bedding conduit'}
    const at=pipe.path[Math.floor(pipe.path.length*.5)]
    return {stage:8,hit:toolHit(wall,back,at.x,at.y)}
  }
  if(!j.stamp&&j.cursor*2<p.length){
    const hit=nextSprayHit(j,wall)
    if(typeof hit==='string')return {blocked:hit}
    if(hit)return {stage:1,hit}
    if(j.cursor*2<p.length)return {wait:'Checking spray line'}
  }
  if(!ends)return {done:true}
  if(!j.stamp&&!j.floor){
    if(!j.lead){
      j.lead=ends.flatMap((b,i)=>b?crewLead(wall,back,p,b,!!i,b.id?w.pvc.used(b.id):[]):[])
      // Prepare both inlets at a planned junction before seating its case.
      // Once the first pipe is secured, a perpendicular chisel approach at
      // a single box can put the tip inside that pipe's protective radius.
      if(j.circuit)for(const box of ends){
        if(!box||box.id)continue
        const next=queue.find(other=>other!==j&&other.circuit===j.circuit&&other.wall===j.wall&&
          other.back===back&&other.ends?.some(b=>b?.run===box.run))
        if(!next)continue
        const end=next.ends![1]?.run===box.run,line=next.points
        for(let i=end?line.length-2:0;i>=0&&i<line.length;i+=end?-2:2){
          const x=line[i],y=line[i+1]
          // A single case has parallel entries only 28 mm apart. Cut the
          // neighbouring approach before the first leg protects its PVC.
          if(j.over&&box.gang===1?Math.abs(x-box.x)>.09:Math.hypot(x-box.x,y-box.y)>.16)break
          j.lead.push(x,y)
        }
        j.lead.push(...crewLead(wall,back,line,box,end))
      }
      j.leadCursor=0
    }
    if((j.leadCursor??0)*2<j.lead.length){
      const scan={...j,points:j.lead,cursor:j.leadCursor??0}
      const hit=nextSprayHit(scan,wall)
      j.leadCursor=scan.cursor
      if(typeof hit==='string')return {blocked:hit}
      if(hit)return {stage:1,hit}
      if(scan.cursor*2<scan.points.length)return {wait:'Checking conduit entry'}
    }
  }
  for(const first of ends){
    if(!first)continue
    const row=cases(first,back),joined=row.length>1
    // Open the entire bed before placing plastic in the hammer's path.
    // Secondary cases share the root's spray run, never its physical ID.
    if(joined){
      for(const [i,box] of row.entries()){
        const {x,y,gang}=box
        if(i)box.id=w.boxes.items.find(b=>b.wall===wall&&b.back===back&&b.gang===gang&&
          Math.abs(b.x-x)<.0001&&Math.abs(b.y-y)<.0001)?.id
        if(box.id)continue
        const fit=w.boxes.inspectCrew(toolHit(wall,back,x,y),gang)
        if(fit.problem)return {stage:0,hit:sampleHit(wall,back,fit.problem.x,fit.problem.y),box}
        if(fit.error)return {blocked:fit.error}
        if(i&&!row[i-1].id){
          const edge=x-(back?-1:1)*(gang===1?.037:.072)
          for(let k=1;k<8;k++)for(const dy of [-.025,-.017,-.009,.009,.017,.025]){
            const u=edge-(back?-1:1)*k*.002,v=y+dy
            if(depth(wall,u,v,back)<.030)
              return {stage:0,hit:sampleHit(wall,back,u,v),box,required:.030,label:'Clear side connectors'}
          }
        }
      }
      // Engage both collars before bedding any member. Otherwise the first
      // trowel throw fills the next empty socket.
      const loose=row.find(b=>!b.id)
      if(loose)return {stage:2,hit:toolHit(wall,back,loose.x,loose.y),box:loose,joined}
    }
    for(const box of row){
      const {x,y,gang}=box
      const hit=toolHit(wall,back,x,y)
      const b=w.boxes.items.find(a=>a.id===box.id&&a.wall===wall&&a.back===back)
      if(!b){
        box.id=undefined
        const fit=w.boxes.inspectCrew(hit,gang)
        if(fit.problem)return {stage:0,hit:sampleHit(wall,back,fit.problem.x,fit.problem.y),box}
        if(fit.error)return {blocked:fit.error}
        return {stage:2,hit,box,joined}
      }
      // Existing player-fitted boxes are already seated and accept a lead.
      if(b.levelled===undefined||b.levelled)continue
      if(w.boxes.crewApplying(b.id))return {wait:'Mortar settling'}
      if(b.mortar!==1){
        const side=((b.mortar??0)<.5?-1:1)*(back?-1:1)
        return {stage:3,hit:toolHit(wall,back,x+side*(gang===1?.037:.072),y),box}
      }
      return {stage:4,hit,box}
    }
  }
  if(j.stamp||j.floor?.kind==='drops')return {done:true}
  if(j.repair){
    const hit=sampleHit(wall,back,j.repair.x,j.repair.y)
    if(depth(wall,j.repair.x,j.repair.y,back)<.0315)return {stage:1,hit}
    j.repair=undefined
  }
  const stage=!j.cut?5:!j.bent?6:7
  const i=stage===7?Math.floor(p.length/4)*2:Math.min(12,p.length-2)
  return {stage,hit:toolHit(wall,back,p[i],p[i+1])}
}

export function installPose(job:SprayJob,a:Action,tool:string,action:string,angle:number):CrewPose{
  const {wall,local:p,back}=a.hit
  const side=back?-1:1
  const reach=[0,0,.43,.60,.43,.43,.47,.43,.6][a.stage]
  const lateral=Math.max(0,wall.spec.width/2-.38)
  const stand=wall.root.localToWorld(new Vector3(clamp(p.x,-lateral,lateral),0,p.z+side*reach))
  const pose:CrewPose={x:stand.x,z:stand.z,yaw:wall.spec.yaw+(back?Math.PI:0),
    target:a.hit.world,phase:0,gang:a.box?.gang??1,angle,tool,action}
  // Keep the worker on the platform for the high box, mortar and pipe
  // operations too. Other tasks (mixing, leaving the wall) use the floor.
  if(job.circuit!==undefined||a.db)pose.wallReach=reach
  if(a.db&&a.stage===2)pose.tool='db'
  if(a.stage===7&&a.db){
    const i=a.db.pipes
    pose.pipe=dbPipe(a.db,i)
    for(const q of pose.pipe){q.x-=dbPorts[i];q.y+=dbBottom+.19}
  }else if(a.stage===7){
    const pipe:Vector3[]=[]
    for(let i=0;i<job.points.length;i+=2)pipe.push(new Vector3(side*(job.points[i]-p.x),job.points[i+1]-p.y,.01))
    pose.pipe=pipe
  }
  return pose
}

export function applyInstallation(w:Work,j:SprayJob,a:Action,tip:()=>Vector3){
  const {hit,box,stage}=a
  if(a.db)return w.db.apply(a.db,stage,tip)
  if(stage===2&&box){
    const result=w.boxes.seatCrew(hit,box.gang,a.joined)
    if(result.box){box.id=result.box.id;w.fx('box')}
    return result.error
  }
  if(stage===3&&box?.id)w.boxes.bedCrew(box.id,tip())
  if(stage===5){j.cut=true;w.fx('cutter')}
  if(stage===6){j.bent=true;w.fx('spring')}
  if(stage===7){
    const result=w.pvc.seatCrew(hit.wall,j.back,j.points,j.ends?.[0]?.id,j.ends?.[1]?.id)
    if(result.pipe){j.pipeId=result.pipe.id;w.fx('spring')}
    else if(result.problem&&depth(hit.wall,result.problem.x,result.problem.y,j.back)<.0315)j.repair=result.problem
    else return result.error
  }
  if(stage===8&&j.pipeId)w.pvc.secureCrew(j.pipeId,tip())
  return ''
}
