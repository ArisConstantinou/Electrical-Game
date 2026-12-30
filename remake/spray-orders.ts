import {validRow,cases,type BoxRow} from './box-row'
import {Vector3} from 'three'
import type {FloorTask} from './socket-routes'
import {clamp,widthOf} from './plan'
import {clearance,distanceToRun} from './route'
import {sprayCapacity} from './spray'
import {occupiedByFixture} from './house/renovation'
import type {Aim,Wall} from './world'
import type {Work} from './work'
import {chiselReach,type CrewPose} from './crew-task'

// Retain the trace in wall space. A strike can remove several painted dots
// before the web behind them is deep enough to seat a conduit.
export type Stamp=BoxRow&{run:number,id?:number}
export type SprayJob={
  id:number,owner:number,wall:number,back:boolean,color:number,points:number[],cursor:number
  over?:boolean,db?:boolean,floor?:FloorTask,circuit?:number,paused?:boolean,stamp?:boolean,ends?:[Stamp|null,Stamp|null],lead?:number[],leadCursor?:number
  cut?:boolean,bent?:boolean,pipeId?:number,repair?:{x:number,y:number}
}
export function validSpray(job:SprayJob,work:Work){
  if(!job||!Number.isSafeInteger(job.id)||job.id<1||!Number.isInteger(job.owner)||job.owner< -1||
    job.owner>=work.world.crewSize||typeof job.back!=='boolean'||!Array.isArray(job.points))return false
  const wall=work.world.walls.find(w=>w.spec.id===job.wall)
  const {points:p,cursor}=job
  if(!wall||!p.length||p.length%2||p.length>sprayCapacity*2||!Number.isInteger(cursor)||cursor<0||cursor>p.length/2)return false
  if(job.db){
    const d=work.db?.find(job.id)
    return !!d&&d.wall===wall&&d.back===job.back&&!work.db.complete(d)&&p.length===2&&
      p[0]===d.x&&p[1]===d.y&&!job.ends&&!job.floor&&!job.stamp
  }
  if(work.db?.find(job.id))return false
  if(job.ends&&(!Array.isArray(job.ends)||job.ends.length!==2||job.ends.some(b=>b&&
    (!validRow(b)||![1,2].includes(b.gang)||!Number.isSafeInteger(b.run)||!Number.isFinite(b.x)||!Number.isFinite(b.y)||
     cases(b,job.back).some(a=>Math.abs(a.x)>wall.spec.width/2)||b.y<0||b.y>wall.spec.height))))return false
  if(job.stamp&&!job.ends?.[0])return false
  if(job.floor){
    const f=job.floor,port=(s:string)=>/^B-?(14|48)$/.test(s)
    if(!job.circuit||!job.ends?.[0]||job.stamp||!['drops','pipe'].includes(f.kind))return false
    if(f.kind==='drops'&&job.ends[1])return false
    if(f.kind==='pipe'&&(!port(f.from)||!!f.to!==!!job.ends[1]||f.to&&!port(f.to)||
       !Number.isSafeInteger(f.step)||f.step<0||f.step>16))return false
  }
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
  const marks=w.paint.filter(dab=>dab.run===id)
  const remaining=marks.length
  if(remaining===p.length/2-cursor&&marks.every((m,i)=>m.x===p[(i+cursor)*2]&&m.y===p[(i+cursor)*2+1]))return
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

// Walk along the painted stroke in input order. Probe a narrow section
// perpendicular to the current segment, never an annulus that reaches back
// along the line or jumps ahead at a crossing. Spacing matches the PVC
// obstruction check and covers the space between neighbouring paint dabs.
const across=[0]
for(let i=1;i<=9;i++)across.push(.0115*i/9,-.0115*i/9)
across.push(.014,-.014)
export function nextSprayHit(job:SprayJob,wall:Wall):Aim|string|undefined{
  const {points:p,back}=job,{width,height,depth:thickness}=wall.spec
  const limit=Math.min(p.length/2,job.cursor+5)
  for(;job.cursor<limit;job.cursor++){
    const i=job.cursor*2,x=p[i],y=p[i+1]
    if(Math.abs(x)>width/2-.015||y<.015||y>height-.015)return 'Too close to the wall edge'
    // Old paint may have missing spans. The two box inlet leads are also
    // stored side by side. Do not invent a chord across bare masonry.
    const dx=i+2<p.length?p[i+2]-x:0,dy=i+2<p.length?p[i+3]-y:0
    const length=Math.hypot(dx,dy)
    const n=length<=.025?Math.ceil(length/.00125):0
    // The incoming segment already checked its endpoint at k=n.
    if(!n&&i&&Math.hypot(x-p[i-2],y-p[i-1])<=.025)continue
    const nx=n?-dy/length:0,ny=n?dx/length:1
    for(let k=0;k<=n;k++){
      const u=x+(n?k/n*dx:0),v=y+(n?k/n*dy:0)
      if(Math.abs(u)>width/2-.015||v<.015||v>height-.015)return 'Too close to the wall edge'
      for(const offset of across){
        let a=u+offset*nx,b=v+offset*ny
        if(job.ends?.some(box=>box?.id&&Math.abs(a-box.x)<(box.gang===1?.039:.074)&&Math.abs(b-box.y)<.039))continue
        let d=depth(wall,a,b,back)
        if(!Number.isFinite(d)||d>=thickness-.0001){
          if(!offset)return 'No backing behind this mark'
          continue
        }
        if(d>=clearance)continue
        // A ray grazing the sloped lip of a hollow brick can return a
        // point in the chamber, beyond the layer the bit can break.
        // Seat the bit on the adjoining high edge within the same dab.
        if(d>.014){
          const x0=a,y0=b
          for(const [du,dv] of job.circuit?planNeighbours:neighbours){
            const X=x0+du,Y=y0+dv
            if((X-u)**2+(Y-v)**2>.015**2)continue
            const h=depth(wall,X,Y,back)
            if(h<d-.003){a=X;b=Y;d=h}
          }
        }
        const local=new Vector3(a,b,back?-thickness+d:-d)
        const target=wall.root.localToWorld(local.clone())
        const render=!back&&!!wall.frontAt?.(a,b)
        return {wall,local,world:target,distance:.87,back,render}
      }
    }
  }
  return undefined
}
const neighbours=[[.002,0],[-.002,0],[0,.002],[0,-.002],[.004,0],[-.004,0],[0,.004],[0,-.004]]
// At the outer 14 mm sample, only 1 mm of the painted strip remains.
// Find fine overhanging lips without moving the bit outside that strip.
const planNeighbours=[...neighbours,[.0009,0],[-.0009,0],[0,.0009],[0,-.0009],
  [.0007,.0007],[.0007,-.0007],[-.0007,-.0007],[-.0007,.0007]]

export function sprayPose(hit:Aim):CrewPose{
  const {wall,local:p,back}=hit
  const lateral=Math.max(0,wall.spec.width/2-.38)
  const distance=chiselReach(p.y)
  const stand=wall.root.localToWorld(new Vector3(clamp(p.x,-lateral,lateral),0,p.z+(back?-distance:distance)))
  return {x:stand.x,z:stand.z,yaw:wall.spec.yaw+(back?Math.PI:0),target:hit.world,
    phase:0,gang:1,angle:0,tool:'hammer',action:'chisel'}
}

export function sprayBlocked(w:Work,hit:Aim,job?:SprayJob){
  const {wall,local:p,back}=hit
  if(w.db?.protectedAt(wall,p.x,p.y,back,.043))return 'DB-01 in the way'
  if(!job?.db&&w.db?.occupies(wall,p.x,p.y,back,.04))return 'DB-01 area reserved'
  const box=w.boxes.near(hit,.05)
  const linked=box&&job?.ends?.some(end=>end?.id===box.id)
  if(box&&(!linked||w.boxes.near(hit,.001)))return 'Clear loose fittings'
  const pipe=w.pvc.near(hit,.065)
  if(pipe){
    // At a shared box, the second lead may approach the previous inlet.
    // Still keep the actual chisel radius and pipe radius clear of one another.
    const shared=job?.circuit&&linked&&pipe.links.some(link=>link?.box===box.id)
    if(!shared||w.pvc.near(hit,.041))return 'Clear loose fittings'
  }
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
