import {Vector3} from 'three'
import {clamp,widthOf} from './plan'
import {distanceToRun} from './route'
import {steps,type Work} from './work'
import type {Aim} from './world'
import type {CrewPose} from './crew-task'

const actions=['chisel','chisel','fit','bed','level','cut','bend','seat','secure']
const times=[.21,.19,1.12,1.04,1.35,1.18,1.58,1.43,1.12]
const reach=[.87,.87,.43,.60,.43,.43,.47,.43,.60]
const supplyNames:Record<string,string>={scoop:'Load sand',empty:'Fill drum',water:'Add water',mix:'Mix mortar',refill:'Refill pail'}
type Motion={i:number,stage:number,pose:CrewPose,hit?:Aim,duration:number,elapsed:number,applied:boolean}
type Worker={motion?:Motion,label:string,point:number,blocked:string,motor:number}
const idle=():Worker=>({label:'Available',point:-1,blocked:'',motor:0})

// Orders own only the distribution of work. The masonry, jobs, mortar and
// supply state belong to Work and Station, including across saves and visits.
export class CrewOrders {
  owners:number[]=[]
  private actors=[idle(),idle(),idle()]
  private supplier=-1
  constructor(readonly work:Work){this.reset()}
  get count(){return this.work.world.crewSize}
  get assigned(){return this.owners.filter((id,i)=>id>=0&&!this.work.jobs[i].secured).length}
  reset(saved?:number[]){
    this.actors=[idle(),idle(),idle()]
    this.supplier=-1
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
    let k=0
    this.work.jobs.forEach((j,i)=>{if(!j.secured)this.assign(i,all?k++%this.count:-1)})
  }
  status(){
    return this.actors.slice(0,this.count).map(({motion:m,label,point,blocked},id)=>({
      id,point,label,blocked,action:m?.pose.action,tool:m?.pose.tool,phase:m?.pose.phase,
      progress:point<0?0:this.work.progress(point)/9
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
  private tick(id:number,dt:number){
    const w=this.work,{crew,station}=w.world,a=this.actors[id]
    a.motor=Math.max(0,a.motor-dt)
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
