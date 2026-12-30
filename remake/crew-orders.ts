import {Vector3} from 'three'
import {floorMotion,type FloorCommand} from './crew-floor'
import type {FloorRun} from './floor-route'
import {cutStroke} from './pipe-cut'
import {cutList} from './pvc-stock'
import {clamp,widthOf} from './plan'
import {distanceToRun} from './route'
import {steps,type Work} from './work'
import type {Aim} from './world'
import {chiselReach,ladderReturn,type CrewPose} from './crew-task'
import {bendPose} from './bend-stock'
import {cases} from './box-row'
import {applyInstallation,installPose,nextInstallation,type Action} from './spray-install'
import {planSpray,related} from './spray-plan'
import {installationGroup,installedSegment,preparePlan,readyForCrew,resolvePlanBoxes} from './crew-plan'
import {currentSprayHit,returnSprayLine,sprayBlocked,sprayPose,validSpray,type SprayJob} from './spray-orders'

const actions=['chisel','chisel','fit','bed','level','cut','bend','seat','secure']
const times=[.21,.19,1.12,1.04,1.35,1.18,1.58,1.43,1.12]
const reach=[.87,.87,.43,.60,.43,.43,.47,.43,.60]
const chaseRadius=.029
const supplyNames:Record<string,string>={scoop:'Load sand',empty:'Fill drum',cement:'Scoop cement',tipCement:'Add cement to drum',collect:'Collect mortar',water:'Add water',mix:'Mix mortar',refill:'Refill pail'}
type Motion={floorLabel?:string,task?:Action,i:number,stage:number,pose:CrewPose,hit?:Aim,duration:number,elapsed:number,applied:boolean,contactWait?:number}
export const maxBends=12
export type CrewCommand=FloorCommand|{worker:number,kind:'chisel',runs:number[]}|{worker:number,kind:'mix'}|{worker:number,kind:'bend',count:number}
type Worker={motion?:Motion,source?:Vector3,label:string,point:number,blocked:string,motor:number,spray?:SprayJob,misses?:number,stalled?:Aim,command?:CrewCommand}
const idle=():Worker=>({label:'Available',point:-1,blocked:'',motor:0})

// Orders own only the distribution of work. The masonry, jobs, mortar and
// supply state belong to Work and Station, including across saves and visits.
export class CrewOrders {
  note=''
  owners:number[]=[]
  sprayJobs:SprayJob[]=[]
  autoSpray=true
  finishedLines:SprayJob[]=[]
  private waiting=false
  private markRevision=-1
  private pending?:number
  private actors=[idle(),idle(),idle()]
  private lists:CrewCommand[][]=[[],[],[]]
  private supplier=-1
  constructor(readonly work:Work){
    this.reset()
    if(work.pvc){
      work.pvc.reserved=id=>this.lists.flatMap(list=>list.flatMap(c=>c.kind==='floor'?
        c.links.filter(l=>l.box===id).map(l=>l.port):[]))
      work.pvc.dispatch=route=>{
        if(!this.count)this.resize(1)
        return this.applyCommands([{kind:'floor',worker:this.nextWorker(true),links:route.links,step:0}])
      }
    }
  }
  get count(){return this.work.world.crewSize}
  get assigned(){
    return this.sprayJobs.filter(j=>!j.paused).length+this.owners.filter((id,i)=>id>=0&&!this.work.jobs[i].secured).length+
      this.lists.reduce((n,list)=>n+list.filter(c=>c.kind!=='chisel').length,0)
  }
  get bentStock(){return this.work.pvc?.bends?.count??0}
  commands(id:number):readonly CrewCommand[]{return this.lists[id]??[]}
  private requested(job:SprayJob){
    return this.commands(job.owner).some(c=>c.kind==='chisel'&&c.runs.includes(job.id))
  }
  canClaimSpray(job:SprayJob){
    return !job.db&&!job.stamp&&!job.ends&&!job.paused&&!job.pipeId&&!this.requested(job)&&this.sprayJobs.includes(job)
  }
  saveCommands(){
    const supplier=this.actors[this.supplier]?.command?.kind==='mix'?this.supplier:undefined
    // After contact the new pipe is already saved. Let the worker complete
    // the release animation without putting a second fit in the saved queue.
    const queued=this.lists.flat().filter(c=>{
      const actor=this.actors[c.worker]
      return c.kind!=='floor'||actor.command!==c||!actor.motion?.applied||actor.motion.pose.action!=='seat'
    })
    return {queue:structuredClone(queued),bends:this.bentStock,supplier}
  }
  restoreCommands(data?:ReturnType<CrewOrders['saveCommands']>){
    if(!data)return
    if(Number.isSafeInteger(data.bends)&&data.bends>0)this.work.pvc.bends.set(this.work.world.scene,data.bends)
    if(!Array.isArray(data.queue)||!data.queue.length)return
    // A vanished endpoint only invalidates its own order.
    for(const entry of data.queue)this.applyCommands([entry])
    const id=data.supplier
    if(id!==undefined&&Number.isInteger(id)&&this.commands(id)[0]?.kind==='mix')this.supplier=id
  }
  applyCommands(commands:readonly CrewCommand[]):string|undefined{
    if(!Array.isArray(commands)||!commands.length)return 'Choose a task first'
    // Validate the entire batch before redirecting even one worker. Keep
    // each live trace and cursor, including dots already removed by a cut.
    const w=this.work,jobs=new Map<number,SprayJob>()
    const requested=new Set<string>()
    for(const c of commands){
      if(!c||!Number.isInteger(c.worker)||c.worker<0||c.worker>=this.count)return 'Choose an active apprentice'
      if(c.kind==='floor'){
        const l=c.links
        if(!Array.isArray(l)||l.length!==2||!l[0]||!l[1]||!Number.isInteger(c.step)||c.step<0)return 'Check the floor run'
        for(const link of l){
          const key=link.box+'/'+link.port
          if(requested.has(key)||w.pvc.reserved?.(link.box).includes(link.port))return 'Box entry already assigned'
          requested.add(key)
        }
        const {error,route}=w.pvc.planFloor(l[0].box,l[1].box,[l[0],l[1]])
        if(!route)return error
        if(c.step>route.turns+cutList(route.path).cuts.length)return 'Check floor run progress'
        continue
      }
      if(c.kind==='mix')continue
      if(c.kind==='bend'){
        if(!Number.isInteger(c.count)||c.count<1||c.count>maxBends)return 'Choose 1–'+maxBends+' pipes'
        continue
      }
      if(c.kind!=='chisel'||!Array.isArray(c.runs)||!c.runs.length)return 'Choose a sprayed line'
      for(const run of c.runs){
        if(jobs.has(run))return 'Line already selected'
        const live=this.sprayJobs.find(j=>related(j,run))
        if(live){
          if(!this.canClaimSpray(live))return 'Line already assigned'
          jobs.set(run,live)
          continue
        }
        const cabinet=w.db?.find(run)
        if(cabinet&&!w.db.complete(cabinet)){
          jobs.set(run,w.db.job(cabinet))
          continue
        }
        // A chisel order must never bind to a box at a nearby endpoint.
        const marks=w.paint.filter(m=>m.run===run),first=marks[0]
        if(!first||marks.some(m=>m.gang||m.id!==first.id||!!m.back!==!!first.back))return 'Choose a sprayed line'
        const job={id:run,owner:c.worker,wall:first.id,back:!!first.back,color:first.color,
          points:marks.flatMap(p=>[p.x,p.y]),cursor:0}
        if(!validSpray(job,w))return 'Check the spray mark'
        jobs.set(run,job)
      }
    }
    const entries=commands.map(entry=>structuredClone(entry))
    for(const c of entries){
      this.lists[c.worker].push(c)
      if(c.kind!=='chisel')continue
      for(const run of c.runs){
        const job=jobs.get(run)!
        if(this.actors[job.owner]?.spray===job)this.release(job.owner)
        job.owner=c.worker
        if(!this.sprayJobs.includes(job))this.sprayJobs.push(job)
        w.reserveSprayRun(run)
      }
    }
    this.markRevision=-1
  }
  cancelCommands(id:number){
    if(!this.lists[id]?.length)return
    const cancelled=this.lists[id].splice(0)
    const actor=this.actors[id]
    if(actor.command)this.release(id)
    else if(this.supplier===id&&actor.point<0&&!actor.spray)this.supplier=-1
    for(const c of cancelled)if(c.kind==='chisel')for(const run of c.runs)this.cancelSpray(run)
  }
  get pendingSpray(){
    const w=this.work
    if(this.markRevision!==w.markRevision){
      this.markRevision=w.markRevision
      this.pending=undefined
      const active=new Set(this.sprayJobs.flatMap(j=>[j.id,...(j.ends??[]).map(b=>b?.run)]))
      for(let i=w.paint.length-1;i>=0;i--){
        const run=w.paint[i].run
        if(run!==undefined&&!active.has(run)){this.pending=run;break}
      }
    }
    return this.pending??this.sprayJobs.find(j=>j.paused)?.id??
      w.db?.items.find(d=>!w.db.complete(d)&&!this.sprayJobs.some(j=>j.id===d.run))?.run
  }
  reset(saved?:number[],spray?:SprayJob[],finished?:SprayJob[]){
    this.note=''
    this.actors=[idle(),idle(),idle()]
    this.lists=[[],[],[]]
    this.work.pvc?.bends?.set(this.work.world.scene,0)
    this.supplier=-1
    this.markRevision=-1
    this.sprayJobs=[]
    this.finishedLines=[]
    if(Array.isArray(finished))for(const j of finished){
      if(!validSpray({...j,owner:-1},this.work)||j.ends&&(j.circuit===undefined||!j.pipeId&&j.floor?.kind!=='drops'))continue
      this.rememberLine(j)
      this.work.reserveSprayRun(j.id)
      for(const b of j.ends??[])if(b)this.work.reserveSprayRun(b.run)
    }
    if(Array.isArray(spray))for(const job of spray){
      if(!validSpray(job,this.work)||this.sprayJobs.some(j=>j.id===job.id))continue
      this.sprayJobs.push({...structuredClone(job),owner:job.paused?-1:job.owner})
      this.work.reserveSprayRun(job.id)
      for(const b of job.ends??[])if(b)this.work.reserveSprayRun(b.run)
    }
    this.waiting=this.sprayJobs.some(j=>j.owner<0&&!j.paused)
    this.owners=this.work.jobs.map((_,i)=>{
      const owner=saved?.[i]
      if(owner!==undefined&&Number.isInteger(owner)&&owner>=0&&owner<this.count)return owner
      return -1
    })
  }
  resize(count:number){
    const w=this.work.world
    w.crewSize=clamp(Math.round(count),0,3)
    for(let id=w.crewSize;id<this.lists.length;id++)this.cancelCommands(id)
    this.owners=this.owners.map(id=>id>=w.crewSize?-1:id)
    for(const job of [...this.sprayJobs])if(!w.crewSize||job.owner>=w.crewSize)this.cancelSpray(job.id)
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
    if(!all)for(let id=0;id<this.count;id++)this.cancelCommands(id)
    if(!all)for(const job of [...this.sprayJobs])this.cancelSpray(job.id)
    let k=0
    this.work.jobs.forEach((j,i)=>{if(!j.secured)this.assign(i,all?k++%this.count:-1)})
  }
  private detach(job:SprayJob){
    const list=this.lists[job.owner]
    if(list)for(const c of list)if(c.kind==='chisel'&&c.runs.includes(job.id)){
      c.runs.splice(c.runs.indexOf(job.id),1)
      if(!c.runs.length)list.splice(list.indexOf(c),1)
      break
    }
    const i=this.sprayJobs.indexOf(job)
    if(i>=0)this.sprayJobs.splice(i,1)
    const f=this.finishedLines.indexOf(job)
    if(f>=0)this.finishedLines.splice(f,1)
    if(this.actors[job.owner]?.spray===job)this.release(job.owner)
    this.markRevision=-1
  }
  private loadFor(id:number){
    return this.queue(id).length+this.sprayJobs.filter(j=>j.owner===id).length+this.lists[id].filter(c=>c.kind!=='chisel').length
  }
  // A direct order can join a busy worker's queue. Automatic dispatch
  // waits instead, so that a newly available apprentice can pick it up.
  nextWorker(allowQueue:boolean){
    let owner=-1,least=allowQueue?Infinity:1
    for(let i=0;i<this.count;i++){
      const load=this.loadFor(i)
      if(load<least){least=load;owner=i}
    }
    return owner
  }
  // Give an unassigned worker first refusal. A background plan can wait at
  // an action boundary, but never interrupt another painted installation.
  private sprayWorker(manual=false){
    let owner=-1,least=Infinity
    for(let id=0;id<this.count;id++){
      if(this.lists[id].length||this.sprayJobs.some(j=>j.owner===id))continue
      const load=this.queue(id).length
      if(load<least){owner=id;least=load}
    }
    return owner<0&&manual?this.nextWorker(true):owner
  }
  private delegate(run:number,manual=false){
    const plan=planSpray(this.work,run,this.sprayJobs,this.finishedLines,manual)
    if(!plan)return 'Check the spray mark'
    const {job,join}=plan
    if(join.some(j=>j.circuit!==undefined))return 'Route reserved by the plan'
    if(join.some(j=>this.requested(j)))return 'Chisel line already assigned'
    if(!this.count&&manual)this.resize(1)
    for(const j of join)this.detach(j)
    // Keep an apprentice with their own half-finished recess. Otherwise,
    // free workers take one route each before any queued route is started.
    const owner=join.find(j=>j.owner>=0&&j.owner<this.count)?.owner??this.sprayWorker(manual)
    job.paused=false
    job.owner=owner
    this.work.reserveSprayRun(run)
    this.sprayJobs.push(job)
    this.markRevision=-1
    const name=job.db?'DB-01 and 6 PVC drops':job.stamp?'Box':job.ends?'Box and PVC':'Chase'
    if(owner<0){this.waiting=true;return name+' queued · Waiting for a free apprentice'}
    return 'A'+(owner+1)+' · '+name+' assigned · Step aside'
  }
  assignSpray(id=this.pendingSpray){
    if(id===undefined)return 'Spray a box or a line first'
    return this.sprayJobs.some(j=>j.id===id&&j.paused)?this.resumeSpray(id):this.delegate(id,true)
  }
  // The drawing already knows the exact endpoints. Do not run nearest-mark
  // matching here, which could attach a player's nearby freehand stencil.
  queuePlan(jobs:readonly SprayJob[]):string|undefined{
    const batch=preparePlan(this.work,jobs,[...this.sprayJobs,...this.finishedLines])
    if(typeof batch==='string')return batch
    if(!this.count)this.resize(1)
    for(const job of batch){
      this.work.reserveSprayRun(job.id)
      for(const b of job.ends??[])if(b)this.work.reserveSprayRun(b.run)
    }
    // Publish the batch together. Dispatch at the next simulation tick,
    // after transferPlan has committed the paint and returned to play.
    this.sprayJobs.push(...batch)
    this.markRevision=-1
    this.waiting=true
  }
  planComplete(run:number){
    return this.finishedLines.some(j=>j.id===run&&installedSegment(j,this.work))
  }
  resumeSpray(id:number){
    const job=this.sprayJobs.find(j=>j.id===id&&j.paused)
    if(!job)return 'Check the spray mark'
    if(!this.count)this.resize(1)
    for(const segment of installationGroup(job,this.sprayJobs))segment.paused=false
    this.waiting=true
    return 'Installation queued'
  }
  cancelSpray(id:number){
    const job=this.sprayJobs.find(j=>j.id===id)
    if(!job||job.paused)return
    // A fitted box or an erased line cannot be reconstructed from loose paint.
    // Keep the entire linked installation together until explicitly resumed.
    if(job.ends||job.db){
      for(const segment of installationGroup(job,this.sprayJobs)){
        if(this.actors[segment.owner]?.spray===segment)this.release(segment.owner)
        segment.owner=-1
        segment.paused=true
      }
      return
    }
    this.detach(job)
    returnSprayLine(job,this.work)
  }
  eraseDBMark(run:number){
    const job=this.sprayJobs.find(j=>j.id===run)
    if(job&&(!job.db||!job.paused))return 'Recall the apprentice before removing this mark'
    if(!this.work.db.eraseMark(run))return 'The cabinet is already fitted'
    if(job)this.detach(job)
    this.markRevision=-1
    return 'DB-01 mark removed · Masonry unchanged'
  }
  private rememberLine(job:SprayJob){
    // Keep the 32 recent freehand chases for future stencil matching.
    // Installed plan segments remain the clipboard's completion records.
    this.finishedLines.push({...job,owner:-1})
    if(job.circuit===undefined&&this.finishedLines.filter(j=>j.circuit===undefined).length>32)
      this.finishedLines.splice(this.finishedLines.findIndex(j=>j.circuit===undefined),1)
  }
  private completeSpray(job:SprayJob){
    const w=this.work
    this.detach(job)
    w.clearSprayRun(job.id)
    for(const b of job.ends??[])if(b?.run)w.clearSprayRun(b.run)
    if(job.circuit!==undefined||!job.ends&&job.points.length>=4)this.rememberLine(job)
    this.note='A'+(job.owner+1)+' · '+(job.db?'DB-01 installed · 6 PVC entries':job.stamp?'Box bedded and level':job.ends?'Box and PVC installed':'Spray line complete')
  }
  status(){
    return this.actors.slice(0,this.count).map(({motion:m,label,point,blocked,spray},id)=>{
      const light=this.work.world.lights?.status(id)
      if(light)return light
      const next=this.lists[id][0]
      if(label==='Available')label=this.work.world.crew?.ladderStatus?.(id)||label
      if(label==='Available'&&next)label=next.kind==='chisel'?'Chisel spray line':
        next.kind==='mix'?'Mix mortar':next.kind==='floor'?'Connect floor PVC':'Bend PVC · '+next.count+' left'
      return {
        id,point,label,blocked,spray:spray?.id,action:m?.pose.action,tool:m?.pose.tool,phase:m?.pose.phase,
        progress:spray?this.sprayProgress(spray):point<0?m?.pose.phase??0:this.work.progress(point)/9
      }
    })
  }
  hammerSource(id:number){
    const worker=this.actors[id]
    // Bridge adjacent strokes, never a change of tool or a blocked worker.
    if(!worker||worker.motor<=0||worker.blocked||worker.stalled||
       worker.motion&&worker.motion.pose.action!=='chisel')return
    return worker.source
  }
  get hammering(){return this.actors.some((_,i)=>!!this.hammerSource(i))}
  private waitingForContact(a:Worker,m:Motion,dt:number){
    m.contactWait=(m.contactWait??0)+dt
    // Let the glove settle for a few frames. Keep checking the real bit
    // without extending the motor or reporting work on a stationary tool.
    if(m.contactWait>.35)a.blocked=a.label='Waiting for chisel contact'
  }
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
    const distance=stage<2?chiselReach(p.y)+z:reach[stage]
    const lateral=Math.max(0,wall.spec.width/2-.38)
    const stand=wall.root.localToWorld(new Vector3(clamp(p.x,-lateral,lateral),0,distance))
    const pose:CrewPose={x:stand.x,z:stand.z,yaw:wall.spec.yaw,target,phase:0,gang:o.gang,angle:stage===7?Math.PI/2:stage===2?(i%2?-1:1)*.059:j.angle,
      tool:stage===7?'pvc':steps[stage][0],action:actions[stage]}
    if(stage===7)pose.pipe=path.map(q=>new Vector3(q.x-p.x,q.y-p.y,.010))
    return {i,stage,pose,duration:times[stage],elapsed:0,applied:false,hit:{wall,local,world:target,distance,back:false,render}}
  }
  private conflict(i:number,hit:Aim,stage:number){
    const w=this.work,o=w.outlets[i],wall=hit.wall
    if(w.db?.at(hit,.045)||stage===2&&w.db?.occupies(wall,o.x,o.y,false,widthOf(o)/2)||
      stage===7&&w.paths[i].some(p=>w.db?.occupies(wall,p.x,p.y,false,.025)))return 'DB-01 area reserved'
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
  private dispatchWaiting(){
    for(const job of this.sprayJobs){
      if(job.owner>=0||job.paused||!readyForCrew(job,this.sprayJobs))continue
      const id=this.sprayWorker()
      if(id<0)break
      job.owner=id
    }
    this.waiting=this.sprayJobs.some(j=>j.owner<0&&!j.paused)
  }
  update(dt:number){
    // A player can finish a recalled or queued board without first
    // resuming the apprentice. Retire that request once the last throw sets.
    if(this.work.db?.items.length)for(let i=this.sprayJobs.length-1;i>=0;i--){
      const job=this.sprayJobs[i]
      if(!job.db||job.owner>=0&&!job.paused)continue
      const d=this.work.db.find(job.id)
      if(!d||!d.settle&&this.work.db.complete(d))this.detach(job)
    }
    const released=this.work.releasedSprays()
    if(this.autoSpray&&released&&this.count)for(const run of released){
      if(!this.sprayJobs.some(j=>related(j,run)))this.note=this.delegate(run)
    }
    if(this.waiting)this.dispatchWaiting()
    const lights=this.work.world.lights
    lights?.update(dt)
    for(let id=0;id<this.count;id++){
      if(lights?.busy(id)){this.actors[id].motor=0;continue}
      this.tick(id,dt)
    }
  }
  sprayProgress(j:SprayJob){
    if(j.db)return this.work.db.progress(j.id)
    if(installedSegment(j,this.work))return 1
    const line=2*j.cursor/j.points.length
    if(!j.ends)return line
    if(j.floor?.kind==='pipe')return j.pipeId?.96:Math.min(.88,j.floor.step*.16)
    let box=0,n=0
    for(const first of j.ends)if(first)for(const mark of cases(first,j.back)){
      n++
      const b=this.work.boxes.items.find(a=>mark===first?a.id===mark.id:a.wall.spec.id===j.wall&&a.back===j.back&&
        a.gang===mark.gang&&Math.abs(a.x-mark.x)<.0001&&Math.abs(a.y-mark.y)<.0001)
      if(b)box+=b.levelled!==false?1:.4+.4*(b.mortar??0)
    }
    const fitted=box/Math.max(1,n)
    if(j.floor)return line*.48+fitted*.52
    return j.stamp?fitted:line*.38+fitted*.37+(j.pipeId?.21:j.bent?.13:j.cut?.07:0)
  }
  private tickSpray(job:SprayJob,a:Worker,dt:number){
    const w=this.work,{crew,station}=w.world,id=job.owner
    a.point=-1;a.spray=job
    const floor=job.floor
    if(floor?.kind==='pipe'){
      if(!a.motion&&installedSegment(job,w))return this.completeSpray(job)
      const plan=()=>{
        resolvePlanBoxes(job,w)
        const first=job.ends?.[0]?.id,last=job.ends?.[1]?.id
        if(!first||floor.to&&!last)return {error:'Restore the missing socket'}
        return floor.to&&last?w.pvc.planFloor(first,last,[{box:first,port:floor.from},{box:last,port:floor.to}]):
          w.pvc.planTail(first,floor.from)
      }
      return this.layFloor(id,floor,a,dt,plan,error=>{
        if(!error){this.completeSpray(job);return}
        a.motion=undefined;a.label=a.blocked=error;crew.direct(id,null)
      },pipeId=>job.pipeId=pipeId)
    }
    if(a.stalled){
      if(currentSprayHit(a.stalled,job.db?.11:.038))return
      a.stalled=undefined;a.misses=0
    }
    const block=(reason:string)=>{
      if(a.blocked!==reason)this.note='Apprentice '+(id+1)+' · '+reason
      a.blocked=a.label=reason
      a.motion=undefined;a.motor=0;crew.direct(id,null)
    }
    if(!a.motion){
      const wall=w.world.walls.find(v=>v.spec.id===job.wall)
      if(!wall){this.cancelSpray(job.id);return}
      resolvePlanBoxes(job,w)
      const step=nextInstallation(w,wall,job,this.sprayJobs)
      if('blocked' in step){block(step.blocked);return}
      if('done' in step){this.completeSpray(job);return}
      if('wait' in step){a.label=step.wait;return}
      const {stage,hit,box}=step
      const supply=(stage===3||stage===8)&&station.needsMix
      if(!supply&&this.supplier===id)this.supplier=-1
      if(supply){
        if(this.supplier>=0&&this.supplier!==id){
          crew.direct(id,null);a.label='Waiting for mortar';return
        }
        this.supplier=id
        const pose=station.supplyPose()
        a.motion={i:-1,stage:-1,pose,duration:pose.tool==='shovel'?1.42:1.04,elapsed:0,applied:false}
      }else{
        const angle=step.db?w.db.angle(step.db):w.boxes.items.find(b=>b.id===box?.id)?.angle??0
        const pose=stage<2?sprayPose(hit):installPose(job,step,stage===7?'pvc':steps[stage][0],actions[stage],angle)
        if(stage===1&&hit.world.y>=ladderReturn){
          // Centre the deck on the part of this line within lateral reach.
          // Preserve the original painted order, including a reverse pass.
          for(let k=job.cursor*2;k<job.points.length;k+=2){
            const dx=job.points[k]-hit.local.x
            const y=job.points[k+1]
            if(Math.abs(dx)>.35||y<ladderReturn)break
            pose.ladderTop=Math.max(pose.ladderTop??hit.world.y,y)
            pose.ladderLead=(hit.back?-.5:.5)*dx
          }
        }
        a.motion={i:-1,stage,pose,hit,task:step,duration:times[stage],elapsed:0,applied:false}
      }
    }
    const m=a.motion,{pose,stage,hit,task}=m
    const hammer=stage===1||stage===0
    if(hammer){pose.chisel=hit;pose.pointed=stage===1}
    if(!m.applied){
      if(stage<0&&(!station.needsMix||pose.action!==station.supplyPose().action)){a.motion=undefined;return}
      if(hit&&hammer){
        if(!currentSprayHit(hit,task?.required??(stage===0?.038:.0315))){a.motion=undefined;return}
        const obstacle=sprayBlocked(w,hit,job)
        if(obstacle){block(obstacle);return}
      }
    }
    const label=task?.label??(stage<0?station.paused?'Mixer paused':supplyNames[pose.action]:stage===1?'Chisel spray line':steps[stage][1])
    a.blocked=''
    if(!crew.direct(id,pose)){
      const status=crew.status(id)
      a.label=status+' · '+label
      if(status==='No room for ladder')a.blocked=status
      if(status==='Path blocked'||status==='Off duty'||status==='Out of reach')a.blocked=status
      return
    }
    a.label=label
    if(pose.action==='mix')return
    const radius=task?.db?((task.required??0)>=.11?.042:.039):stage===1?chaseRadius:.038
    if(hammer&&hit){
      if(m.elapsed===0&&!hit.render)hit.wall.body.prepareStrike(id,hit.local,radius,Math.min(4,1+this.count),undefined,w.strikeProfile(hit,radius))
    }
    const release=pose.phase>=.70
    // Orders run before the crew renders. Hold the contact frame for
    // one draw, then measure that worker's actual bit on the live mesh.
    const impact=hammer&&release&&!m.applied?crew.hammerStrike(id,pose):null
    if(hammer&&release&&!m.applied&&!impact)return this.waitingForContact(a,m,dt)
    // A bit waiting at the contact frame is stationary. Only renew the
    // sound while the stroke actually advances, including its recovery.
    if(hammer){a.motor=.09;a.source=pose.target}
    m.elapsed+=dt
    pose.phase=Math.min(release?1:.70,m.elapsed/m.duration)
    if((pose.tool==='trowel'||hammer)&&!release&&pose.phase===.70)return
    if(stage===4&&task?.db&&pose.phase>=.17){
      w.db.apply(task.db,4,()=>pose.target,dt)
      pose.angle=w.db.angle(task.db)
      m.applied=task.db.level===1
    }else if(stage===4&&task?.box?.id&&pose.phase>=.17){
      const boxId=task.box.id
      m.applied=w.boxes.levelCrew(boxId,dt)
      pose.angle=w.boxes.items.find(b=>b.id===boxId)?.angle??0
    }else if(!m.applied&&pose.phase>=.70){
      m.applied=true
      if(stage<0){
        if(station.supplyAct(pose.action))w.fx(pose.tool)
      }else if(hammer&&hit&&impact){
        const obstacle=sprayBlocked(w,impact,job)
        if(obstacle){block(obstacle);return}
        a.source=impact.world
        if(w.cut(impact,true,radius)){w.fx('crewCrumble');a.misses=0}
        else if((a.misses=(a.misses??0)+1)>=15){a.stalled=hit;block('Clear the tight spot');return}
      }else if(task){
        const reason=applyInstallation(w,job,task,()=>crew.tipWorld(id,new Vector3()))
        if(reason){block(reason);return}
        if(stage===5&&!task.db&&this.bentStock){
          const path:Vector3[]=[]
          for(let i=0;i<job.points.length;i+=2)path.push(new Vector3(job.points[i],job.points[i+1],0))
          if(w.pvc.takeBend(path))job.bent=true
        }
      }
    }
    if(pose.phase===1)a.motion=undefined
  }
  private tickFloor(command:FloorCommand,a:Worker,dt:number){
    const w=this.work,id=command.worker,links=command.links
    const plan=()=>w.pvc.planFloor(links[0].box,links[1].box,links)
    this.layFloor(id,command,a,dt,plan,error=>{
      this.lists[id].shift()
      this.release(id)
      this.note='A'+(id+1)+' · '+(error||'Floor PVC connected')
    })
  }
  private layFloor(id:number,command:{step:number},a:Worker,dt:number,
                   plan:()=>{route?:FloorRun,error:string},stop:(error?:string)=>void,seated?:(pipeId:number)=>void){
    const w=this.work,{crew}=w.world
    a.blocked=''
    if(!a.motion){
      const {error,route}=plan()
      if(!route)return stop(error)
      const task=floorMotion(route,command.step)
      a.motion={i:-1,stage:command.step,pose:task.pose,duration:task.duration,elapsed:0,applied:false,floorLabel:task.label}
    }
    const m=a.motion,{pose}=m
    a.label=m.floorLabel!
    if(!crew.direct(id,pose)){
      const status=crew.status(id)
      a.label=status+' · '+a.label
      if(status!=='Walking')a.blocked=status
      return
    }
    m.elapsed+=dt
    pose.phase=Math.min(1,m.elapsed/m.duration)
    const contact=pose.action==='cut'?cutStroke.through/cutStroke.end:.70
    if(!m.applied&&pose.phase>=contact){
      if(pose.action==='seat'){
        const {error,route}=plan()
        if(!route)return stop(error)
        w.pvc.fitFloor(route,true)
        seated?.(w.pvc.pipes.at(-1)!.id)
        w.fx('spring')
      }else w.fx(pose.action==='cut'?'cutter':'spring')
      m.applied=true
    }
    if(pose.phase===1){
      if(pose.action==='seat')return stop()
      command.step++;a.motion=undefined
    }
  }
  private tickSupply(command:Exclude<CrewCommand,{kind:'chisel'|'floor'}>,a:Worker,dt:number){
    const w=this.work,{crew,station}=w.world,id=command.worker
    a.blocked=''
    if(command.kind==='mix'){
      if(this.supplier>=0&&this.supplier!==id){
        a.label='Waiting for mixer'
        crew.direct(id,null)
        return
      }
      this.supplier=id
      if(a.motion&&!a.motion.applied&&a.motion.pose.action!==station.supplyAction)a.motion=undefined
    }
    if(!a.motion){
      const pose=command.kind==='mix'?station.supplyPose():bendPose(id)
      const duration=command.kind==='bend'?1.68:pose.tool==='shovel'?1.42:1.04
      a.motion={i:-1,stage:-1,pose,duration,elapsed:0,applied:false}
    }
    const m=a.motion,{pose}=m
    a.label=command.kind==='mix'?station.paused?'Mixer paused':supplyNames[pose.action]:'Bend PVC · '+command.count+' left'
    if(!crew.direct(id,pose)){
      const status=crew.status(id)
      a.label=status+' · '+a.label
      if(status==='Path blocked'||status==='Off duty'||status==='Out of reach')a.blocked=status
      return
    }
    if(pose.action==='mix')return
    const release=pose.phase>=.70
    m.elapsed+=dt
    pose.phase=Math.min(release?1:.70,m.elapsed/m.duration)
    if(command.kind==='mix'){
      if(pose.tool==='trowel'&&!release&&pose.phase===.70)return
      if(!m.applied&&pose.phase>=.70){
        m.applied=station.supplyAct(pose.action,true)
        if(m.applied)w.fx(pose.tool)
        if(m.applied&&pose.action==='refill'){
          this.lists[id].shift()
          this.release(id)
          this.note='A'+(id+1)+' · Mortar ready · 8 portions'
          return
        }
      }
    }else if(pose.phase===1){
      w.pvc.bends.set(w.world.scene,this.bentStock+1)
      w.fx('spring')
      if(--command.count===0){
        this.lists[id].shift()
        this.release(id)
        this.note='A'+(id+1)+' · PVC ready · '+this.bentStock+' in stock'
        return
      }
    }
    if(pose.phase===1)a.motion=undefined
  }
  private tick(id:number,dt:number){
    const w=this.work,{crew,station}=w.world,a=this.actors[id]
    a.motor=Math.max(0,a.motor-dt)
    // Let a committed fitting action finish. Cancel a background hammer
    // swing before impact so the new mark cannot damage the old target.
    const command=this.lists[id][0]
    const available=!a.motion||a.blocked||!a.motion.applied&&(!a.motion.elapsed||a.motion.pose.action==='chisel')
    if(command&&!a.spray&&(a.command||available)){
      if(!a.command){
        if(this.supplier===id)this.supplier=-1
        a.command=command;a.point=-1;a.motion=undefined;a.motor=0
      }
      if(command.kind==='chisel'){
        const job=this.sprayJobs.find(j=>j.owner===id&&j.id===command.runs[0])!
        this.tickSpray(job,a,dt)
      }else if(command.kind==='floor')this.tickFloor(command,a,dt)
      else this.tickSupply(command,a,dt)
      return
    }
    const spray=a.spray??this.sprayJobs.find(job=>job.owner===id)
    if(spray&&(a.spray||available)){
      if(!a.spray){a.motion=undefined;if(this.supplier===id)this.supplier=-1}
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
    const supply=(stage===3||stage===8)&&(station.needsMix??station.servings===0)&&!w.applying(i)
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
        pose.chisel=hit;pose.pointed=stage===1
        if(!currentSprayHit(hit,hit.wall.spec.depth)||Math.hypot(next.x-hit.local.x,next.y-hit.local.y)>.001){
          a.motion=undefined;return
        }
      }
      a.blocked=this.conflict(i,hit,stage)
      if(a.blocked){a.label=a.blocked;crew.direct(id,null);a.motion=undefined;return}
    }
    const ready=crew.direct(id,pose)
    const task=hit?steps[m.stage][1]:station.paused?'Mixer paused':supplyNames[pose.action]
    const status=crew.status(id)
    a.label=ready?task:status+' · '+task
    if(!ready){
      if(status==='Path blocked'||status==='Off duty'||status==='Out of reach'||status==='No room for ladder')a.blocked=status
      return
    }
    if(pose.action==='mix')return
    if(pose.action==='chisel'){
      if(m.elapsed===0&&hit&&!hit.render){
        // Typically zero or one other hammer lands during the wind-up.
        hit.wall.body.prepareStrike(id,hit.local,.038,Math.min(4,1+this.count),undefined,w.strikeProfile(hit,.038))
      }
    }
    // Keep an impact frame even on a slow client. Sample the trowel after
    // the animated wrist has reached the release point on the preceding draw.
    const release=pose.phase>=.70
    const impact=pose.chisel&&release&&!m.applied?crew.hammerStrike(id,pose):null
    if(pose.chisel&&release&&!m.applied&&!impact)return this.waitingForContact(a,m,dt)
    if(pose.action==='chisel'){a.motor=.09;a.source=pose.target}
    m.elapsed+=dt
    pose.phase=Math.min(!release?.70:1,m.elapsed/m.duration)
    if((pose.tool==='trowel'||pose.chisel)&&!release&&pose.phase===.70)return
    const tip=()=>crew.tipWorld(id,new Vector3())
    if(!m.applied&&pose.action==='level'){
      if(pose.phase>=.17)w.installAt(i,hit!,'level',dt,false,false,m.elapsed,0,tip)
      pose.angle=w.jobs[i].angle
      m.applied=w.jobs[i].levelled
    }else if(!m.applied&&pose.phase>=.70){
      m.applied=true
      if(!hit){
        if(station.supplyAct(pose.action))w.fx(pose.tool)
      }else if(stage<2&&impact){
        a.blocked=this.conflict(i,impact,stage)
        if(a.blocked){a.label=a.blocked;crew.direct(id,null);a.motion=undefined;return}
        a.source=impact.world
        if(w.cut(impact,true))w.fx('crewCrumble')
      }else{
        w.installAt(i,hit,steps[stage][0],dt,true,true,m.elapsed,.5,tip)
      }
    }
    if(pose.phase===1)a.motion=undefined
  }
}
