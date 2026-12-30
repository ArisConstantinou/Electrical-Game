import * as T from 'three'
import {MortarBed} from './mortar-bed'
import type {World,Wall,Aim} from './world'

const capacity=.38
const {min,max,ceil,hypot}=Math
const smooth=T.MathUtils.smoothstep
type Spot={point:T.Vector3,wall?:Wall,back:boolean,edge?:number,x:number,z:number}
type SkimSave={kg:number,faces:{id:number,back:boolean,edge?:number,rows:number[][]}[]}

export class FreeTrowel {
  private faces=new Map<string,MortarBed>()
  private kg=0
  private motion?:{pick:boolean,t:number,spot:Spot,touched:boolean,exit:number}
  private latched=false
  hint=''
  pose?:{point:T.Vector3,rotation:T.Quaternion,reach:number}
  fill?:number
  constructor(private world:World){}
  get loaded(){return this.kg>0}
  get fraction(){return this.kg/capacity}
  takeFromTray(available:number){
    if(this.loaded||this.motion||available<=0)return 0
    this.kg=min(capacity,available)
    return this.kg
  }
  private skin(wall:Wall,back:boolean,edge?:number){
    const key=wall.spec.id+':'+(edge??back)
    let bed=this.faces.get(key)
    if(!bed){
      wall.root.updateWorldMatrix(true,false)
      bed=new MortarBed(this.world,this.world.cart.cargo.material,{wall,back,edge})
      this.faces.set(key,bed)
    }
    return bed
  }
  save():SkimSave{
    const faces:SkimSave['faces']=[]
    for(const bed of this.faces.values())if(bed.occupied){
      const {wall,back,edge}=bed.face!
      faces.push({id:wall.spec.id,back,edge,rows:bed.save()})
    }
    return {kg:this.kg,faces}
  }
  reset(record?:SkimSave){
    this.motion=this.pose=this.fill=undefined;this.latched=false;this.hint=''
    for(const bed of this.faces.values())bed.dispose()
    this.faces.clear()
    this.kg=record&&Number.isFinite(record.kg)?max(0,min(capacity,record.kg)):0
    for(const f of record?.faces??[]){
      const wall=this.world.masonry.find(w=>w.spec.id===f.id)
      if(!wall)continue
      const bed=this.skin(wall,f.back,f.edge)
      for(const [x,z,kg] of f.rows)bed.restore(x,z,kg)
      bed.draw()
    }
  }
  state(){
    let walls=0
    for(const bed of this.faces.values())walls+=bed.kilograms
    return {kg:this.kg,walls,hint:this.hint,reach:this.pose?.reach}
  }
  private target(a:Aim|null):Spot|undefined{
    const w=this.world,ray=w.ray.ray,bed=w.cart.mortar
    const limit=min(w.barrier?.distance??Infinity,a?.distance??Infinity,2.4)
    if(!this.kg){
      const hit=bed.occupied&&ray.direction.y<0&&bed.contact(ray)
      if(hit&&ray.origin.distanceTo(hit)<=limit){
        const point=hit.clone();point.y-=.024
        return {point,x:point.x,z:point.z,back:false}
      }
      return
    }
    // The slab itself is a barrier. Its triangle and analytical plane
    // distances can differ by a fraction of a millimetre.
    const floor=w.water.floorDistance(ray,limit+.002)
    if(Number.isFinite(floor)&&floor<=limit+.002){
      const point=ray.at(floor,new T.Vector3())
      return {point,x:point.x,z:point.z,back:false}
    }
    if(!a||a.distance>1.3||a.distance>limit)return
    const {wall,back,local}=a
    const depth=back?local.z+wall.spec.depth:-local.z
    if(Math.abs(local.x)>wall.spec.width/2-.012&&depth>.012){
      const edge=Math.sign(local.x)
      return {wall,back:false,edge,point:a.world.clone(),x:-edge*(local.z+wall.spec.depth/2),z:-local.y}
    }
    if(depth>.04||depth<-.045)return
    return {wall,back,point:a.world.clone(),x:back?-local.x:local.x,z:-local.y}
  }
  private stroke(from:Spot,to:Spot,first:boolean){
    const bed=to.wall?this.skin(to.wall,to.back,to.edge):this.world.cart.mortar
    const length=hypot(to.x-from.x,to.z-from.z)
    if(!first&&length<.006)return false
    const steps=first?1:ceil(length/.016)
    const portion=first?.108:1.32*length/steps
    for(let i=1;i<=steps&&this.kg>0;i++){
      const x=from.x+(to.x-from.x)*i/steps,z=from.z+(to.z-from.z)*i/steps
      this.kg-=bed.spread(x,z,this.kg<=portion+.012?this.kg:portion)
      if(this.kg<1e-9)this.kg=0
    }
    if(to.wall)bed.draw()
    return true
  }
  update(dt:number,enabled:boolean,a:Aim|null,held:boolean,pressed:boolean){
    const w=this.world
    this.hint='';this.pose=this.fill=undefined
    for(const bed of this.faces.values())bed.refreshWall()
    if(!enabled){this.motion=undefined;this.latched=false;return false}
    const spot=this.target(a),pick=!this.kg
    const consume=!!(this.motion||this.latched||this.kg||spot&&pressed)
    if(pressed&&!this.motion&&spot){
      this.motion={pick,t:0,spot,touched:false,exit:0}
      this.latched=true
    }
    if(!held)this.latched=false
    const m=this.motion
    if(spot)this.hint=pick?'scoop':'spread'
    if(spot||this.kg||m||this.latched)this.fill=this.kg/capacity
    if(!m)return consume
    m.t+=dt
    const contact=m.pick?.34:.22
    const same=spot&&m.spot.wall===spot.wall&&m.spot.back===spot.back&&m.spot.edge===spot.edge&&m.spot.point.distanceTo(spot.point)<.24
    if(!m.touched&&!same){this.motion=undefined;return true}
    if(!m.exit&&m.t>=contact){
      if(!m.touched){
        if(m.pick)this.kg=w.cart.mortar.collect(m.spot.point,capacity,.106)
        else this.stroke(m.spot,m.spot,true)
        m.touched=true
      }
      if(!m.pick&&held&&this.kg&&same&&this.stroke(m.spot,spot,false))m.spot=spot
      if(m.pick?m.t>.52:!held||!same||!this.kg)m.exit=m.t
    }
    const reach=smooth(m.t,0,contact)*(m.exit?1-smooth(m.t-m.exit,0,.29):1)
    const point=m.spot.point.clone(),rotation=new T.Quaternion()
    const draw=smooth(m.t,.25,.55)
    if(m.spot.wall){
      rotation.setFromEuler(new T.Euler(Math.PI/2-.12,m.spot.edge?m.spot.edge*Math.PI/2:m.spot.back?Math.PI:0,.12,'YXZ'))
      rotation.premultiply(m.spot.wall.root.quaternion)
      rotation.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),.55))
    }else{
      rotation.setFromEuler(new T.Euler(m.pick?-.4+.33*draw:-.095,w.player.yaw+.42,.05,'YXZ'))
      if(m.pick)point.add(new T.Vector3(0,0,.13*draw-.072).applyQuaternion(rotation))
    }
    this.pose={point,rotation,reach}
    this.fill=this.kg/capacity
    // Render a lean after picking the unmodified sight ray. Looking down
    // at a pile must not push the next frame's target along the floor.
    const camera=w.camera
    camera.position.lerp(point,reach*max(0,1-.78/camera.position.distanceTo(point)))
    camera.updateMatrixWorld(true)
    if(m.exit&&reach===0)this.motion=undefined
    return true
  }
}
