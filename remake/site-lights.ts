import * as T from 'three'
import {lightShift} from './daylight'
import {pads,placement,steady,exitRoute,type Placement,type Position} from './light-positions'
import {standingTowers,headHeight} from './tower-light'
import {gap,type CrewPath} from './crew-path'
import type {World} from './world'
import type {Solid} from './plan'

type Job={pad:Placement,origin:{x:number,z:number},stuck:number,elapsed:number}
type Pole=Position&{solid:Solid}
const {abs,sin,cos,min}=Math
const setTime=1.48

// A lighting call borrows a worker's pose, never their command or its
// progress. A suspended pour, cut or installation is still owned by the
// same apprentice when their last tower is standing.
export class SiteLights{
  private rig=new T.Group()
  private models=standingTowers(pads.length)
  private spots:T.SpotLight[]=[]
  private lamps:Pole[]=[]
  private jobs=new Map<number,Job>()
  private retries=pads.map(()=>0)
  private cooldown=pads.map(()=>0)
  private reconsider=new Map<number,number>()
  private saved?:Position[]
  private opened=false
  private inYard=false
  private lastPower=-1
  constructor(private world:World){
    this.rig.name='Cordless site lighting'
    // Keep a constant light list for both renderers. Adding SpotLights
    // mid-shift would recompile every lit surface on the first night.
    world.scene.add(this.rig)
    this.rig.add(this.models.frame,this.models.led)
    for(const p of pads){
      const light=new T.SpotLight(0xfff8e9,0,p.inside?5.9:10.8,p.inside?1.19:1.28,.6,2)
      light.name='Tower · '+p.name
      this.park(light)
      this.spots.push(light)
      this.rig.add(light,light.target)
    }
  }
  private park(light:T.SpotLight){
    light.intensity=0
    // Aim unused cones away from all visible surfaces.
    light.position.set(0,-150,0)
    light.target.position.set(0,-152,0)
  }
  save():Position[]{return this.lamps.map(({id,x,z,yaw})=>({id,x,z,yaw}))}
  restore(saved?:Position[]){
    this.saved=Array.isArray(saved)?saved.slice(0,pads.length):undefined
  }
  state(){
    return {shift:this.opened,placed:this.lamps.length,total:pads.length,
      locations:this.lamps.map(p=>({name:pads[p.id].name,inside:pads[p.id].inside,x:p.x,z:p.z,power:this.spots[p.id].intensity})),
      deploying:[...this.jobs].map(([worker,j])=>({worker,name:pads[j.pad.id].name,phase:j.pad.pose.phase,elapsed:j.elapsed}))}
  }
  status(id:number){
    const j=this.jobs.get(id)
    if(!j)return
    const phase=j.pad.pose.phase,blocked=this.world.crew.status(id)==='Path blocked'?'Finding a clear route':''
    return {id,point:-1,label:(phase?'Set up light · ':'Carry light · ')+pads[j.pad.id].name,
      blocked,spray:undefined,action:'tower',tool:'tower',phase,progress:phase}
  }
  get count(){return this.lamps.length}
  get total(){return pads.length}
  get settingUp(){return this.opened&&this.count<this.total}
  busy(id:number){return this.jobs.has(id)}
  private release(id:number){
    this.world.crew.direct(id,null)
    this.jobs.delete(id)
  }
  reset(){
    for(const id of this.jobs.keys())this.release(id)
    const w=this.world
    for(const lamp of this.lamps){
      const i=w.site.solids.indexOf(lamp.solid)
      if(i>=0)w.site.solids.splice(i,1)
      this.park(this.spots[lamp.id])
    }
    if(this.lamps.length){
      this.lamps=[]
      w.crew.lightingFloor().towers([])
      w.physics.revision++
    }
    this.cooldown.fill(0);this.retries.fill(0);this.reconsider.clear()
    this.saved=undefined
    this.models.led.count=this.models.frame.count=0
    this.opened=false
    this.lastPower=-1
  }
  private plant(p:Position,floor:CrewPath){
    const {x,z,id,yaw}=p,base=floor.elevation(x,z)
    const solid:Solid={x,z,w:.383,d:.383,base,top:base+headHeight+.07,tower:true}
    this.world.site.solids.push(solid)
    const pose=new T.Object3D()
    pose.position.set(x,base,z);pose.rotation.y=yaw;pose.updateMatrix()
    for(const mesh of [this.models.frame,this.models.led]){
      mesh.setMatrixAt(this.lamps.length,pose.matrix)
      mesh.instanceMatrix.needsUpdate=true
      mesh.count=this.lamps.length+1
    }
    const spot=this.spots[id],reach=pads[id].inside?1.88:1.32
    spot.position.set(x-sin(yaw)*.151,base+headHeight,z-cos(yaw)*.151)
    spot.target.position.set(x-sin(yaw)*reach,base+.25,z-cos(yaw)*reach)
    this.lamps.push({id,x,z,yaw,solid})
    floor.towers(this.lamps.map(l=>l.solid))
    this.world.physics.revision++
    this.lastPower=-1
  }
  private power(){
    const hour=this.world.plan.sun
    const k=hour>=12?T.MathUtils.smoothstep(hour,17.25,18.43):1-T.MathUtils.smoothstep(hour,5.74,6.25)
    if(this.lastPower===k)return
    for(const p of this.lamps)this.spots[p.id].intensity=(pads[p.id].inside?25:44)*(.12+.88*k)
    this.lastPower=k
  }
  private request(worker:number|undefined,floor:CrewPath){
    const w=this.world
    if(worker!==undefined&&this.reconsider.has(worker))return false
    const from=w.crew.operators.find(q=>q.id===worker)?.body
    const reserved=[...this.jobs.values()].map(j=>j.pad)
    const remaining=pads.map((p,id)=>({id,score:(from?gap(from,p):id)+(p.inside?0:4.7)}))
      .filter(({id})=>this.cooldown[id]<=0&&!this.lamps.some(l=>l.id===id)&&!reserved.some(p=>p.id===id))
      .sort((a,b)=>a.score-b.score)
    const reachable=from&&remaining.length?floor.reachability(from,[{x:w.player.x,z:w.player.z,r:.647}]):undefined
    for(const {id} of remaining){
      const point=placement(w,floor,id,reserved,from,this.retries[id],reachable)
      if(point){
        if(worker===undefined)this.plant(point,floor)
        else this.jobs.set(worker,{pad:point,origin:{x:from!.x,z:from!.z},stuck:0,elapsed:0})
        return true
      }
      this.retries[id]++
      if(worker===undefined)this.cooldown[id]=1.25
    }
    // A worker who cannot reach a pad must not reserve it away from a
    // teammate standing on the other side of a temporary obstruction.
    if(worker!==undefined&&remaining.length)this.reconsider.set(worker,1.25)
    return false
  }
  update(dt:number){
    const w=this.world,crew=w.crew
    if(!lightShift(w.plan.sun)){
      if(this.opened)this.reset()
      this.returnTrip()
      return
    }
    if(this.lamps.length>=pads.length){this.returnTrip();this.power();return}
    const floor=crew.lightingFloor(w.site.earth)
    this.inYard=this.opened=true
    if(this.saved){
      for(const p of this.saved){
        if(!p||!Number.isInteger(p.id)||!pads[p.id]||![p.x,p.z,p.yaw].every(Number.isFinite)||
           this.lamps.some(l=>l.id===p.id)||gap(p,pads[p.id])>2.65||!steady(w,floor,p))continue
        this.plant(p,floor)
      }
      this.saved=undefined
    }
    for(let i=0;i<pads.length;i++)this.cooldown[i]-=dt
    for(const [id,t] of this.reconsider){
      if(t<=dt)this.reconsider.delete(id)
      else this.reconsider.set(id,t-dt)
    }
    for(const id of this.jobs.keys())if(!crew.operators.some(q=>q.id===id))this.release(id)
    if(!w.crewSize){
      // A solo shift starts the evening with prepositioned, timed lamps.
      while(this.lamps.length<pads.length&&this.request(undefined,floor)){}
    }
    for(const {id,body} of crew.operators){
      if(!this.jobs.has(id)&&!this.request(id,floor))continue
      const job=this.jobs.get(id)!,p=job.pad,pose=p.pose
      const ready=crew.direct(id,pose)
      job.elapsed+=dt
      if(ready){
        pose.phase=min(1,pose.phase+dt/setTime)
        if(pose.phase>=1&&steady(w,floor,p)&&exitRoute(floor,p,body,job.origin)){
          this.plant(p,floor)
          this.jobs.delete(id)
          if(this.request(id,floor))crew.direct(id,this.jobs.get(id)!.pad.pose)
          else crew.direct(id,null)
          continue
        }
      }
      const blocked=crew.status(id)==='Path blocked'||!steady(w,floor,p)||pose.phase>=1
      job.stuck=blocked?job.stuck+dt:0
      if(job.stuck>1.17||job.elapsed>20&&!crew.ladderStatus(id)){
        this.retries[p.id]++
        this.cooldown[p.id]=.42
        this.release(id)
      }
    }
    this.power()
  }
  private returnTrip(){
    if(!this.inYard)return
    const crew=this.world.crew
    this.inYard=crew.operators.some(q=>abs(q.body.x)>4.32||abs(q.body.z)>3.36)
    crew.lightingFloor(this.inYard?this.world.site.earth:undefined)
  }
}
