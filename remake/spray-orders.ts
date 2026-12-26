import {Vector3} from 'three'
import {clamp,widthOf} from './plan'
import {clearance,distanceToRun} from './route'
import {sprayCapacity} from './spray'
import {occupiedByFixture} from './house/renovation'
import type {Aim,Wall} from './world'
import type {Work} from './work'
import type {CrewPose} from './crew-task'

// Retain the trace in wall space. A strike can remove several painted dots
// before the web behind them is deep enough to seat a conduit.
export type Stamp={x:number,y:number,gang:1|2,run:number,id?:number}
export type SprayJob={
  id:number,owner:number,wall:number,back:boolean,color:number,points:number[],cursor:number
  paused?:boolean,stamp?:boolean,ends?:[Stamp|null,Stamp|null],lead?:number[],leadCursor?:number
  cut?:boolean,bent?:boolean,pipeId?:number,repair?:{x:number,y:number}
}
export function validSpray(job:SprayJob,work:Work){
  if(!job||!Number.isSafeInteger(job.id)||job.id<1||!Number.isInteger(job.owner)||job.owner< -1||
    job.owner>=work.world.crewSize||typeof job.back!=='boolean'||!Array.isArray(job.points))return false
  const wall=work.world.walls.find(w=>w.spec.id===job.wall)
  const {points:p,cursor}=job
  if(!wall||!p.length||p.length%2||p.length>sprayCapacity*2||!Number.isInteger(cursor)||cursor<0||cursor>p.length/2)return false
  if(job.ends&&(!Array.isArray(job.ends)||job.ends.length!==2||job.ends.some(b=>b&&
    (![1,2].includes(b.gang)||!Number.isSafeInteger(b.run)||!Number.isFinite(b.x)||!Number.isFinite(b.y)||
     Math.abs(b.x)>wall.spec.width/2||b.y<0||b.y>wall.spec.height))))return false
  if(job.stamp&&!job.ends?.[0])return false
  for(let i=0;i<p.length;i+=2){
    if(!Number.isFinite(p[i])||!Number.isFinite(p[i+1])||Math.abs(p[i])>wall.spec.width/2+.01||
      p[i+1]<-.01||p[i+1]>wall.spec.height+.01)return false
  }
  return true
}

export function depth(wall:Wall,x:number,y:number,back:boolean){
  if(!back){
    const plaster=wall.frontAt?.(x,y)
    if(plaster)return -plaster
  }
  return wall.body.contactDepth(x,y,back)
}

// A broad impact can erase a few dots ahead of the fully opened channel.
// On recall preserve only the uncompleted trace, in its original order, so
// the same button can send someone back to finish it after a save or a pause.
export function returnSprayLine(job:SprayJob,w:Work){
  const {id,wall:wallId,back,points:p,cursor}=job
  const wall=w.world.walls.find(v=>v.spec.id===wallId)
  if(!wall||cursor*2>=p.length)return
  const remaining=w.paint.filter(dab=>dab.run===id).length
  if(remaining===p.length/2-cursor)return
  // Never evict another line if the player refilled the paint budget.
  if(w.paint.length-remaining+p.length/2-cursor>sprayCapacity)return
  w.clearSprayRun(id)
  for(let i=cursor*2;i<p.length;i+=2){
    const x=p[i],y=p[i+1],d=depth(wall,x,y,back)
    if(!Number.isFinite(d)||d>=wall.spec.depth-.0001)continue
    const z=back?-wall.spec.depth+d-.003:-d+.003
    w.addMark({id:wallId,x,y,z,run:id,back,color:job.color,r:.017})
  }
}

// Check a 30 mm swath including each bend and both ends, rather than
// chasing a string of unrelated holes. Probe the centre first to keep the
// blade on the user's stroke. Limit scans through already open work per tick.
const offsets=[[0,0]]
for(const radius of [.015,.010,.005]){
  const n=Math.round(radius*1600)
  for(let i=0;i<n;i++)offsets.push([radius*Math.cos(i*2*Math.PI/n),radius*Math.sin(i*2*Math.PI/n)])
}
export function nextSprayHit(job:SprayJob,wall:Wall):Aim|string|undefined{
  const {points:p,back}=job,{width,height,depth:thickness}=wall.spec
  const limit=Math.min(p.length/2,job.cursor+8)
  for(;job.cursor<limit;job.cursor++){
    const i=job.cursor*2,x=p[i],y=p[i+1]
    if(Math.abs(x)>width/2-.015||y<.015||y>height-.015)return 'Too close to the wall edge'
    for(const [dx,dy] of offsets){
      const u=x+dx,v=y+dy
      if(job.ends?.some(b=>b?.id&&Math.abs(u-b.x)<(b.gang===1?.039:.074)&&Math.abs(v-b.y)<.039))continue
      const d=depth(wall,u,v,back)
      if(!Number.isFinite(d)||d>=thickness-.0001){
        if(!dx&&!dy)return 'No backing behind this mark'
        continue
      }
      if(d>=clearance)continue
      const local=new Vector3(u,v,back?-thickness+d:-d)
      const target=wall.root.localToWorld(local.clone())
      const render=!back&&!!wall.frontAt?.(u,v)
      return {wall,local,world:target,distance:.87,back,render}
    }
  }
  return undefined
}

export function sprayPose(hit:Aim):CrewPose{
  const {wall,local:p,back}=hit
  const lateral=Math.max(0,wall.spec.width/2-.38)
  const distance=.87-(p.y>1.85?.20:p.y>=1.6?.10:0)
  const stand=wall.root.localToWorld(new Vector3(clamp(p.x,-lateral,lateral),0,p.z+(back?-distance:distance)))
  return {x:stand.x,z:stand.z,yaw:wall.spec.yaw+(back?Math.PI:0),target:hit.world,
    phase:0,gang:1,angle:0,tool:'hammer',action:'chisel'}
}

export function sprayBlocked(w:Work,hit:Aim,job?:SprayJob){
  const {wall,local:p,back}=hit
  const box=w.boxes.near(hit,.05)
  const linked=box&&job?.ends?.some(end=>end?.id===box.id)
  if(box&&(!linked||w.boxes.near(hit,.001))||w.pvc.near(hit,.065))return 'Clear loose fittings'
  if(w.fixings.near(wall,p.x,p.y,back,.055))return 'Fixing in the way'
  if(!back){
    if(w.world.plan.finished&&wall.spec.id===1&&occupiedByFixture(p.x,p.y))return 'Existing installation'
    for(const [k,j] of w.jobs.entries()){
      const o=w.outlets[k]
      if(o.wall!==wall.spec.id)continue
      if(j.placed&&Math.abs(p.x-o.x)<widthOf(o)/2+.05&&Math.abs(p.y-o.y)<.088)return 'Box in the way'
      if(j.pipe&&distanceToRun(p,w.paths[k])<.065)return 'Pipe in the way'
    }
  }
  return ''
}

// Another operator may have cleared this spot during the approach.
export function currentSprayHit(hit:Aim,required=clearance){
  const {wall,local:p,back}=hit
  const d=depth(wall,p.x,p.y,back)
  return d<required&&Math.abs((back?-wall.spec.depth+d:-d)-p.z)<.0001&&
    !!hit.render===(!back&&!!wall.frontAt?.(p.x,p.y))
}
