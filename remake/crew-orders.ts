import {Vector3} from 'three'
import {clamp,widthOf} from './plan'
import {distanceToRun} from './route'
import {steps,type Work} from './work'
import type {Aim} from './world'
import type {CrewPose} from './crew-task'
import {currentSprayHit,nextSprayHit,returnSprayLine,sprayBlocked,sprayPose,validSpray,type SprayJob} from './spray-orders'

const actions=['chisel','chisel','fit','bed','level','cut','bend','seat','secure']
const times=[.21,.19,1.12,1.04,1.35,1.18,1.58,1.43,1.12]
const reach=[.87,.87,.43,.60,.43,.43,.47,.43,.60]
const supplyNames:Record<string,string>={scoop:'Load sand',empty:'Fill drum',water:'Add water',mix:'Mix mortar',refill:'Refill pail'}
type Motion={i:number,stage:number,pose:CrewPose,hit?:Aim,duration:number,elapsed:number,applied:boolean}
type Worker={motion?:Motion,label:string,point:number,blocked:string,motor:number,spray?:SprayJob,misses?:number,stalled?:Aim}
const idle=():Worker=>({label:'Available',point:-1,blocked:'',motor:0})

// Orders own only the distribution of work. The masonry, jobs, mortar and
// supply state belong to Work and Station, including across saves and visits.
export class CrewOrders {
  owners:number[]=[]
  sprayJobs:SprayJob[]=[]
  private markRevision=-1
  private pending?:number
  private actors=[idle(),idle(),idle()]
  private supplier=-1
  constructor(readonly work:Work){this.reset()}
  get count(){return this.work.world.crewSize}
  get assigned(){return this.sprayJobs.length+this.owners.filter((id,i)=>id>=0&&!this.work.jobs[i].secured).length}
  get pendingSpray(){
    const w=this.work
    if(this.markRevision!==w.markRevision){
      this.markRevision=w.markRevision
      this.pending=undefined
      const active=new Set(this.sprayJobs.map(j=>j.id))
      for(let i=w.paint.length-1;i>=0;i--){
        const run=w.paint[i].run
        if(run!==undefined&&!active.has(run)){this.pending=run;break}
      }
    }
    return this.pending
  }
  reset(saved?:number[],spray?:SprayJob[]){
    this.actors=[idle(),idle(),idle()]
    this.supplier=-1
    this.markRevision=-1
    this.sprayJobs=[]
    if(Array.isArray(spray))for(const job of spray){
      if(!validSpray(job,this.work)||this.sprayJobs.some(j=>j.id===job.id))continue
      this.sprayJobs.push({...job,points:[...job.points]})
      this.work.reserveSprayRun(job.id)
    }
    this.owners=this.work.jobs.map((_,i)=>{
      const owner=saved?.[i]
      if(owner!==undefined&&Number.isInteger(owner)&&owner>=0&&owner<this.count)return owner
      return -1
    })
  }
  resize(count:number){
    const w=this.work.world
    w.crewSize=clamp(Math.round(count),0,3)
    this.owners=this.owners.map(id=>id>=w.crewSize?-1:id)
    for(const job of [...this.sprayJobs])if(job.owner>=w.crewSize)this.cancelSpray(job.id)
    for(let id=w.crewSize;id<this.actors.length;id++)this.release(id)
    w.crew.setCount(w.crewSize)
  }
  private release(id:number){
    if(id===this.supplier)this.supplier=-1
    this.actors[id]=idle()
    this.work.world.crew.direct(id,null)
  }
  assign(i:number,id:number){
    if(!this.work.jobs[i]||this.work.jobs[i].secured||id< -1||id>=this.count||!Number.isInteger(id))return
    const old=this.owners[i]
    if(old===id)return
    if(old>=0&&this.actors[old].point===i)this.release(old)
    this.owners[i]=id
  }
  distribute(all:boolean){
    if(all&&!this.count)this.resize(1)
    if(!all)for(const job of [...this.sprayJobs])this.cancelSpray(job.id)
    let k=0
    this.work.jobs.forEach((j,i)=>{if(!j.secured)this.assign(i,all?k++%this.count:-1)})
  }
  assignSpray(){
    const id=this.pendingSpray
    if(id===undefined)return 'Spray a new line on the wall first'
    const marks=this.work.paint.filter(p=>p.run===id)
    const first=marks[0]
    if(!first||marks.some(m=>m.id!==first.id||m.back!==first.back))return 'Keep the spray line on one wall face'
    if(!this.count)this.resize(1)
    let owner=0,least=Infinity
    for(let i=0;i<this.count;i++){
      const load=this.queue(i).length+this.sprayJobs.filter(j=>j.owner===i).length
      if(load<least){least=load;owner=i}
    }
    const job={id,owner,wall:first.id,back:!!first.back,color:first.color,points:marks.flatMap(p=>[p.x,p.y]),cursor:0}
    if(!validSpray(job,this.work))return 'Check the spray line'
    const queued=this.sprayJobs.some(j=>j.owner===owner)
    this.work.reserveSprayRun(id)
    this.sprayJobs.push(job)
    this.markRevision=-1
    return 'Apprentice '+(owner+1)+(queued?' · Spray line queued':' · Spray line assigned · Step aside')
  }
  cancelSpray(id:number){
    const index=this.sprayJobs.findIndex(j=>j.id===id)
    if(index<0)return
    const [job]=this.sprayJobs.splice(index,1)
    returnSprayLine(job,this.work)
    if(this.actors[job.owner].spray===job)this.release(job.owner)
    this.markRevision=-1
  }
  status(){
    return this.actors.slice(0,this.count).map(({motion:m,label,point,blocked,spray},id)=>({
      id,point,label,blocked,spray:spray?.id,action:m?.pose.action,tool:m?.pose.tool,phase:m?.pose.phase,
      progress:spray?2*spray.cursor/spray.points.length:point<0?0:this.work.progress(point)/9
    }))
  }
  get hammering(){return this.actors.some(a=>a.motor>0)}
  queue(id:number){
    return this.owners.flatMap((owner,i)=>owner===id&&!this.work.jobs[i].secured?[i]:[])
  }
  private target(i:number,stage:number):Motion{
    const w=this.work,o=w.outlets[i],wall=w.wall(o),j=w.jobs[i],path=w.paths[i]
    const p=stage===0?w.openingTarget(i):stage===1?w.runs[i].next:
      stage===8?path[Math.floor(path.length*.54)]:stage===7?{x:o.x+.014,y:o.y+.165}:stage>=5?path[Math.min(20,path.length-1)]:
      stage===3?{x:o.x+(j.mortar<.5?-1:1)*(widthOf(o)/2+.008),y:o.y}:{x:o.x,y:o.y}
    const coat=stage<2?wall.frontAt?.(p.x,p.y)??0:0
    const depth=stage<2?wall.body.contactDepth(p.x,p.y,false):0
    const render=coat>0&&coat> -depth
    const z=stage===7?path[0].z:render?coat:stage<2?-Math.min(wall.spec.depth,depth):.002
    const local=new Vector3(p.x,p.y,z)
    const target=wall.root.localToWorld(local.clone())
    const distance=reach[stage]+(stage<2?z-(p.y>1.85?.20:p.y>=1.6?.10:0):0)
    const lateral=Math.max(0,wall.spec.width/2-.38)
    const stand=wall.root.localToWorld(new Vector3(clamp(p.x,-lateral,lateral),0,distance))
    const pose:CrewPose={x:stand.x,z:stand.z,yaw:wall.spec.yaw,target,phase:0,gang:o.gang,angle:stage===7?Math.PI/2:stage===2?(i%2?-1:1)*.059:j.angle,
      tool:stage===7?'pvc':steps[stage][0],action:actions[stage]}
    if(stage===7)pose.pipe=path.map(q=>new Vector3(q.x-p.x,q.y-p.y,.010))
    return {i,stage,pose,duration:times[stage],elapsed:0,applied:false,hit:{wall,local,world:target,distance,back:false,render}}
  }
  private conflict(i:number,hit:Aim,stage:number){
    const w=this.work,o=w.outlets[i],wall=hit.wall
    if(stage<2){
      if(w.boxes.near(hit,.043)||w.pvc.near(hit,.065))return 'Clear loose fittings'
      for(const [k,j] of w.jobs.entries()){
        const other=w.outlets[k]
        if(other.wall!==o.wall)continue
        if(j.placed&&Math.abs(hit.local.x-other.x)<widthOf(other)/2+.04&&Math.abs(hit.local.y-other.y)<.076)return 'Box in the way'
        if(j.pipe&&distanceToRun(hit.local,w.paths[k])<.061)return 'Pipe in the way'
      }
    }
    if(stage===2&&(w.boxes.touches(wall,o,widthOf(o)/2)||w.pvc.boxBlocked(wall,o.x,o.y,widthOf(o))))return 'Clear loose fittings'
    if(stage===7&&(w.boxes.clashes(wall,w.paths[i])||w.pvc.clashes(wall,w.paths[i])))return 'Clear the pipe route'
    return ''
  }
  update(dt:number){
    for(let id=0;id<this.count;id++)this.tick(id,dt)
  }
  private tickSpray(job:SprayJob,a:Worker,dt:number){
    const w=this.work,{crew}=w.world,id=job.owner
    a.point=-1;a.spray=job
    if(id===this.supplier)this.supplier=-1
    if(a.stalled){
      if(currentSprayHit(a.stalled))return
      a.stalled=undefined;a.misses=0
    }
    const block=(reason:string)=>{
      if(a.blocked!==reason)w.report('Apprentice '+(id+1)+' · '+reason)
      a.blocked=a.label=reason
      a.motion=undefined;a.motor=0;crew.direct(id,null)
    }
    if(!a.motion){
      const wall=w.world.walls.find(v=>v.spec.id===job.wall)
      if(!wall){this.cancelSpray(job.id);return}
      const hit=nextSprayHit(job,wall)
      if(typeof hit==='string'){block(hit);return}
      if(!hit){
        if(job.cursor*2===job.points.length){
          w.clearSprayRun(job.id);this.cancelSpray(job.id)
          w.report('Apprentice '+(id+1)+' · Spray line complete')
        }else a.label='Checking spray line'
        return
      }
      a.motion={i:-1,stage:1,pose:sprayPose(hit),hit,duration:times[1],elapsed:0,applied:false}
    }
    const m=a.motion,hit=m.hit!,pose=m.pose
    if(!m.applied){
      if(!currentSprayHit(hit)){a.motion=undefined;return}
      const obstacle=sprayBlocked(w,hit)
      if(obstacle){block(obstacle);return}
    }
    a.blocked=''
    if(!crew.direct(id,pose)){
      const status=crew.status(id)
      a.label=status+' · Spray line'
      if(status==='Path blocked'||status==='Off duty')a.blocked=status
      return
    }
    a.label='Chisel spray line';a.motor=.17
    if(m.elapsed===0&&!hit.render)hit.wall.body.prepareStrike(id,hit.local,.038,Math.min(4,1+this.count))
    const release=pose.phase>=.70
    m.elapsed+=dt
    pose.phase=Math.min(release?1:.70,m.elapsed/m.duration)
    if(!m.applied&&pose.phase>=.70){
      m.applied=true
      if(w.cut(hit,true)){w.fx('crewCrumble');a.misses=0}
      else if((a.misses=(a.misses??0)+1)>=15){a.stalled=hit;block('Clear the tight spot');return}
    }
    if(pose.phase===1)a.motion=undefined
  }
  private tick(id:number,dt:number){
    const w=this.work,{crew,station}=w.world,a=this.actors[id]
    a.motor=Math.max(0,a.motor-dt)
    // Let a committed arm action finish. Resume the assigned installation
    // after the spray queue without altering its owner or completed work.
    const spray=a.spray??this.sprayJobs.find(job=>job.owner===id)
    if(spray&&(!a.motion||a.spray||!a.motion.elapsed&&!a.motion.applied)){
      if(!a.spray)a.motion=undefined
      this.tickSpray(spray,a,dt)
      return
    }
    let i=a.point
    if(i<0||this.owners[i]!==id||w.jobs[i].secured){
      i=this.owners.findIndex((owner,k)=>owner===id&&!w.jobs[k].secured)
      if(i<0){if(a.point>=0)this.release(id);return}
      a.point=i;a.motion=undefined
    }
    const stage=Math.floor(w.progress(i))
    if(w.applying(i)&&!a.motion){a.label='Mortar settling';return}
    const supply=(stage===3||stage===8)&&station.servings===0&&!w.applying(i)
    if(!supply&&this.supplier===id)this.supplier=-1
    a.blocked=''
    if(!a.motion){
      if(supply){
        if(this.supplier>=0&&this.supplier!==id){
          crew.direct(id,null);a.label='Waiting for mortar';return
        }
        this.supplier=id
        const pose=station.supplyPose()
        a.motion={i,stage,pose,duration:pose.tool==='shovel'?1.42:1.04,elapsed:0,applied:false}
      }else{
        if(stage>=9)return
        a.motion=this.target(i,stage)
      }
    }
    const m=a.motion,{pose,hit}=m
    if(!m.applied&&(m.stage!==stage||w.applying(i)||!hit&&(!supply||pose.action!==station.supplyPose().action))){
      a.motion=undefined;return
    }
    if(hit&&!m.applied){
      // The player can cut the same wall while the worker is walking.
      // Drop stale contacts before they can deepen an already clear section.
      if(stage<2){
        const next=stage?w.runs[i].next:w.openingTarget(i)
        if(Math.hypot(next.x-hit.local.x,next.y-hit.local.y)>.001){
          a.motion=undefined;return
        }
      }
      a.blocked=this.conflict(i,hit,stage)
      if(a.blocked){a.label=a.blocked;crew.direct(id,null);a.motion=undefined;return}
    }
    const ready=crew.direct(id,pose)
    const task=hit?steps[m.stage][1]:supplyNames[pose.action]
    const status=crew.status(id)
    a.label=ready?task:status+' · '+task
    if(!ready){
      if(status==='Path blocked'||status==='Off duty')a.blocked=status
      return
    }
    if(pose.action==='mix')return
    if(pose.action==='chisel'){
      a.motor=.17
      if(m.elapsed===0&&hit&&!hit.render){
        // Typically zero or one other hammer lands during the wind-up.
        hit.wall.body.prepareStrike(id,hit.local,.038,Math.min(4,1+this.count))
      }
    }
    // Keep an impact frame even on a slow client. Sample the trowel after
    // the animated wrist has reached the release point on the preceding draw.
    const release=pose.phase>=.70
    m.elapsed+=dt
    pose.phase=Math.min(!release?.70:1,m.elapsed/m.duration)
    if(pose.tool==='trowel'&&!release&&pose.phase===.70)return
    const tip=()=>crew.tipWorld(id,new Vector3())
    if(!m.applied&&pose.action==='level'){
      if(pose.phase>=.17)w.installAt(i,hit!,'level',dt,false,false,m.elapsed,0,tip)
      pose.angle=w.jobs[i].angle
      m.applied=w.jobs[i].levelled
    }else if(!m.applied&&pose.phase>=.70){
      m.applied=true
      if(!hit){
        if(station.supplyAct(pose.action))w.fx(pose.tool)
      }else if(stage<2){
        if(w.cut(hit,true))w.fx('crewCrumble')
      }else{
        w.installAt(i,hit,steps[stage][0],dt,true,true,m.elapsed,.5,tip)
      }
    }
    if(pose.phase===1)a.motion=undefined
  }
}
