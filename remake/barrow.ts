import * as T from 'three'
import {solidLocal,toLocal,type Solid} from './plan'
import {cartModel,WetLoad,capacity,kgPerLitre,type Scar} from './wet-load'
import {BarrowMotion,axle,driver,type Drive} from './barrow-motion'
import {Spills,type SpillSave} from './barrow-spills'
import type {World} from './world'
import type {FreeTrowel} from './free-trowel'

const V=T.Vector3,up=new V(0,1,0)
const {min,max,abs,hypot,sin,cos,PI}=Math
const {clamp,smoothstep}=T.MathUtils
const tray=new T.Box3(new V(-.364,.363,-.49),new V(.364,.735,.49))
const tyre=new T.Box3(new V(-.097,-.015,.39),new V(.097,.435,.80))
const rails=[-1,1].map(s=>new T.Box3(new V(.295*s-.075,.426,-1.035),new V(.295*s+.075,.76,-.418)))
const lump=2*kgPerLitre
const wheels=[0,PI/4,-PI/4,PI/2,-PI/2,PI].map(a=>new V(0,.202-.202*cos(a),axle+.202*sin(a)))
const supports=[...wheels]
for(const s of [-1,1]){
  for(const z of [-.25,-.08])supports.push(new V(s*.285,.008,z))
  for(const z of [-.432,.432])supports.push(new V(s*.288,.705+.05*z,z))
  supports.push(new V(s*.309,.705,-1.01),new V(s*.361,.705,0),new V(s*.2,.2,.62))
}
type Action={deposit:boolean,point:T.Vector3,elapsed:number,applied:boolean,mark?:Scar,blade?:FreeTrowel}
export type CartSave={
  x:number,z:number,yaw:number,spin:number,flipped?:boolean,pitch?:number,roll?:number,mass:number,shovel:number,
  spills:SpillSave,marks:Scar[],patches:number[][]
}

export class Barrow{
  private touch=globalThis.matchMedia?.('(any-pointer: coarse)')
  private model=cartModel()
  readonly root=this.model.group
  readonly cargo=new WetLoad(this.model.mortar)
  private wheel=this.root.getObjectByName('single-pneumatic-wheel')!
  private axleRest=this.wheel.quaternion.clone()
  private rot=new T.Quaternion()
  private spills:Spills
  private motion=new BarrowMotion()
  private solids:Solid[]=[.715,.21,.08,.08].map(w=>({x:0,z:0,w,d:1,top:.72,movable:true}))
  private sample=new V()
  private dir=new V()
  private point=new V()
  private ray=new T.Ray()
  private boxRay=new T.Ray()
  private inverse=new T.Matrix4()
  private mass=0
  private shovel=0
  private action?:Action
  private accumulator=0
  private groundRevision=-1
  private groundY=0
  private wait=0
  private quiet=0
  private pile=0
  private landing=new T.Vector2()
  private steering:Drive={forward:0,bearing:0,fast:false}
  report?:(s:string)=>void
  sound?:()=>void
  blade?:FreeTrowel
  constructor(private world:World){
    this.root.name='Site wheelbarrow'
    world.scene.add(this.root)
    this.spills=new Spills(world,this.cargo.material)
  }
  get driving(){return this.motion.driving}
  get lift(){return this.motion.lift}
  get busy(){return !!this.action}
  get mortar(){return this.spills.bed}
  get carrying(){return !!this.shovel}
  get pointOfUse(){return this.action?.point}
  get dipping(){
    const a=this.action
    if(a?.mark)return {point:a.point,elapsed:a.elapsed,loaded:a.applied&&(!a.blade||a.blade.loaded),tray:this.solids[0],paste:a.blade?.fraction}
  }
  get digging(){return this.action&&!this.action.deposit&&!this.action.mark?this.action.elapsed/.95:0}
  reach(camera:T.PerspectiveCamera){
    const a=this.action
    if(!a?.mark)return
    const p=camera.position,gap=p.distanceTo(a.point)
    const facing=camera.getWorldDirection(this.dir).dot(this.sample.subVectors(a.point,p).normalize())
    if(gap>1.92||facing<.845){
      this.cargo.show(this.mass);this.action=undefined
      return
    }
    const bend=smoothstep(a.elapsed,.01,.4)-smoothstep(a.elapsed,.62,.94)
    p.lerp(a.point,bend*clamp((gap-.745)/gap,0,.59))
  }
  get tipping(){return this.action?.deposit?this.action.elapsed/.92:0}
  get litres(){return this.mass/kgPerLitre}
  get aligned(){
    const m=this.motion
    if(!this.root.visible||this.mass>=capacity||m.phase!=='parked'&&!m.driving)return false
    const hub=this.world.station.landingZone(this.sample)
    const dx=hub.x-m.x,dz=hub.z-m.z,s=sin(m.yaw),c=cos(m.yaw)
    // Predict the level tray after the handles are set down. Leave room
    // for the stream's width and its shorter flight as the load rises.
    for(const offset of [.95,.61]){
      const x=dx*c-(dz-offset)*s,z=dx*s+(dz-offset)*c
      if((x/.318)**4+(z/.426)**4>1)return false
    }
    return true
  }
  // Test the moving, oriented tray at the instant a parcel crosses the
  // rim. The dry lip is wider than the floor of the pressed steel tub.
  catchMortar(point:T.Vector3,litres:number,parcel:{inside?:boolean}){
    if(!this.root.visible||this.motion.phase!=='parked'||parcel.inside===false)return false
    const p=this.sample.copy(point).applyMatrix4(this.inverse)
    if(p.y>.70+.05*p.z)return false
    // Once below the rolled edge a miss cannot enter through the steel,
    // and a hit stays in the tub even if it contacts the sloping side.
    const side=(p.x/.334)**4+(p.z/.45)**4
    parcel.inside??=side<=1&&p.y>.34
    if(!parcel.inside)return false
    if(side>1||p.y<this.cargo.height(p.x,p.z)+.018||this.mass>=capacity-.00001){
      const kg=litres*kgPerLitre,take=min(kg,capacity-this.mass)
      this.mass+=take
      if(take>0){
        this.landing.set(p.x,p.z)
        this.pile=min(.64,this.pile+take*.27)
      }
      this.cargo.surface(this.mass)
      this.quiet=0
      if(kg>take){
        const edge=this.point.set(p.x<0?-.395:.395,.735,p.z*.7).applyMatrix4(this.root.matrixWorld)
        this.spills.add(kg-take,edge,this.dir.set(p.x<0?-.22:.22,0,0).applyQuaternion(this.root.quaternion))
      }
      return true
    }
    return false
  }
  spillMortar(point:T.Vector3,litres:number){
    this.spills.add(litres*kgPerLitre,point,this.dir.set(0,-.2,-.12))
    this.quiet=0
  }
  get hint(){
    const m=this.motion
    if(this.driving)return (m.blocked?'Blocked · reverse or turn':this.touch?.matches?'Steer with the left pad':'Steer · WASD or mouse')+' · '+this.litres.toFixed(1)+' L'
    if(this.shovel)return 'Return mortar to the wheelbarrow · '+this.shovel.toFixed(1)+' kg'
    if(this.spills.settled&&!this.world.digging.loaded){
      const eye=this.world.camera
      this.ray.origin.copy(eye.position);eye.getWorldDirection(this.ray.direction)
      const point=this.spills.contact(this.ray)
      if(point&&this.sight(point))return 'Recover spilled mortar'
    }
    return ''
  }
  save():CartSave|undefined{
    if(!this.root.visible)return
    const m=this.motion,flipped=m.phase==='tipping'||m.phase==='flipped'
    return {x:m.x,z:m.z,yaw:m.yaw,spin:m.spin,flipped,pitch:m.pitch,roll:m.roll,mass:this.mass,shovel:this.shovel,
      spills:this.spills.save(),marks:this.cargo.marks(),
      patches:this.cargo.slump.patches.map(p=>[p.offset.x,p.offset.y,p.eroded,p.rest])}
  }
  state(){
    const m=this.motion
    return {visible:this.root.visible,phase:m.phase,x:m.x,z:m.z,yaw:m.yaw,spin:m.spin,pitch:m.pitch,roll:m.roll,
      litres:this.litres,mass:this.mass,shovel:this.shovel,spills:this.spills.kilograms,airborne:this.spills.flying,
      lift:m.lift,blocked:m.blocked,stability:m.stability,offset:this.cargo.slump.displacement.toArray(),scars:this.cargo.marks().length}
  }
  reset(record?:CartSave){
    const site=this.world.site
    for(const b of this.solids){
      const index=site.solids.indexOf(b)
      if(index!==-1)site.solids.splice(index,1)
    }
    this.root.visible=!this.world.plan.finished
    this.groundRevision=-1;this.action=undefined
    this.wait=this.accumulator=this.quiet=0
    const m=this.motion=new BarrowMotion()
    this.mass=0;this.shovel=0;this.pile=0
    this.cargo.reset()
    this.spills.reset(record?.spills)
    if(!this.root.visible)return
    if(record&&[record.x,record.z,record.yaw,record.spin,record.mass,record.shovel].every(Number.isFinite)){
      m.x=record.x;m.z=record.z;m.yaw=record.yaw;m.spin=record.spin
      this.mass=clamp(record.mass,0,capacity);this.shovel=clamp(record.shovel,0,3.5)
      if(record.flipped){
        m.phase='flipped'
        this.dir.set(record.pitch??0,0,record.roll??2.45).setLength(2.45)
        m.pitch=this.dir.x;m.roll=this.dir.z
      }
      for(const d of record.marks??[])if([d.x,d.z,d.angle,d.amount].every(Number.isFinite))this.cargo.scrape(d)
      record.patches?.forEach((a,i)=>{
        const patch=this.cargo.slump.patches[i]
        if(!patch||a.length!==4||!a.every(Number.isFinite))return
        patch.offset.set(a[0],a[1]);patch.eroded=a[2];patch.rest=a[3]
      })
      this.cargo.slump.update(0,0,0)
    }else{
      // Park outside the wide front doorway, leaving the passage clear.
      for(const x of [1.28,-.48,2.78,-2.14,3.97]){
        if(this.open(x,m.z,m.yaw)){m.x=x;break}
      }
    }
    site.solids.push(...this.solids)
    this.present()
    // A parked cart never takes a driving step after a restore.
    this.world.crew?.refreshProps()
    this.cargo.show(this.mass)
  }
  private clear(x:number,z:number,y:number,r:number,height:number){
    if(abs(x)>21.78||abs(z)>21.78)return false
    for(const w of this.world.plan.walls){
      if(y>w.height)continue
      const p=toLocal(w,x,z)
      if(abs(p.x)<w.width/2+r&&p.z>=-w.depth-r&&p.z<=r)return false
    }
    for(const b of this.world.site.solids){
      if(b.held||b.top<y+.032||(b.base??-Infinity)>y+height||this.solids.includes(b)||
        abs(x-b.x)>r+b.w+b.d||abs(z-b.z)>r+b.w+b.d)continue
      const p=solidLocal(b,x,z)
      const u=max(0,abs(p.x)-b.w/2),v=max(0,abs(p.z)-b.d/2)
      if(u*u+v*v<r*r)return false
    }
    return true
  }
  private open=(x:number,z:number,yaw:number)=>{
    const site=this.world.site,c=cos(yaw),s=sin(yaw),y=site.ground(x,z)
    const driverX=x-driver*s,driverZ=z-driver*c
    const walk=site.ground(driverX,driverZ)
    if(abs(y-walk)>.25||abs(y-site.ground(x+axle*s,z+axle*c))>.205||
      !this.clear(driverX,driverZ,walk,.235,1.8))return false
    for(const d of [-.229,.195]){
      if(!this.clear(x+d*s,z+d*c,y,.354,.82))return false
    }
    if(!this.clear(x+.607*s,z+.607*c,y,.172,.434))return false
    for(const u of [-.29,.29]){
      for(const d of [-.63,-.94]){
        if(!this.clear(x+d*s+u*c,z+d*c-u*s,y+.43,.105,.52))return false
      }
      if(abs(y-site.ground(x-.24*s+u*c,z-.24*c-u*s))>.21)return false
    }
    return true
  }
  private sight(point:T.Vector3){
    const o=this.ray.origin
    this.dir.subVectors(point,o)
    const steps=Math.ceil(this.dir.length()/.075)
    for(let i=1;i<steps;i++){
      const v=this.sample.copy(o).addScaledVector(this.dir,i/steps)
      if(v.y<this.world.site.ground(v.x,v.z)-.02||!this.clear(v.x,v.z,v.y,.025,.02))return false
    }
    return true
  }
  target(camera:T.Camera){
    if(!this.root.visible||this.driving||this.action||camera.position.distanceToSquared(this.root.position)>11)return false
    const ray=this.ray
    ray.origin.copy(camera.position);camera.getWorldDirection(ray.direction)
    const local=this.boxRay.copy(ray).applyMatrix4(this.inverse)
    let near=2.65
    for(const box of [tray,...rails,tyre]){
      const hit=local.intersectBox(box,this.sample)
      if(!hit)continue
      const d=hit.distanceTo(local.origin)
      if(d<near){this.point.copy(hit).applyMatrix4(this.root.matrixWorld);near=d}
    }
    return near<2.65&&this.sight(this.point)
  }
  label(){
    const m=this.motion
    if(this.driving)return 'Park wheelbarrow'
    if(m.phase==='flipped')return 'Right wheelbarrow'
    if(m.phase!=='parked')return ''
    if(this.shovel)return 'Return mortar'
    return 'Push wheelbarrow · '+Math.round(this.litres)+' L'
  }
  interact(){
    const m=this.motion,p=this.world.player
    if(this.driving){m.park();this.quiet=0;this.report?.('Wheelbarrow parked');return true}
    if(!this.target(this.world.camera))return false
    if(m.phase==='flipped'){m.right();this.quiet=0;this.report?.('Lifting the wheelbarrow');return true}
    if(m.phase!=='parked')return true
    if(this.shovel)return this.use('shovel')
    if(this.world.digging.busy||this.world.digging.loaded||this.world.station.loaded){
      this.report?.('Empty the shovel first');return true
    }
    const back=m.driverAt(this.point),site=this.world.site
    const gap=hypot(back.x-p.x,back.z-p.z)
    if(!p.grounded||gap>1.92||abs(site.ground(back.x,back.z)-p.y)>.32||
       !this.sight(back.setY(p.y+.35))||!this.open(m.x,m.z,m.yaw)){
      this.report?.('Move closer to the handles and keep the path clear')
      return true
    }
    p.cancelJump()
    p.yaw=m.yaw-PI;p.pitch=-.685
    p.crouch=.27;p.bob=p.vx=p.vz=p.vy=0
    m.driverAt(this.point);p.x=this.point.x;p.z=this.point.z;p.y=site.ground(p.x,p.z)
    m.phase='driving';this.quiet=0;this.wait=0
    if(!this.touch?.matches)this.report?.('Shift to run · E to park')
    return true
  }
  // Called after target() has transformed the sight ray into tray space.
  // A low fill exposes a narrower bottom. Keep the draw inside the steel
  // reach while the toe still passes under the aimed spot.
  private trayPoint(){
    const ray=this.boxRay
    if(ray.direction.y>-.14||!this.world.player.grounded)return
    const fill=clamp(this.mass/14,0,1)
    const width=.122+.024*fill,length=.12+.096*fill
    let x=0,z=0
    for(let i=0;i<3;i++){
      const d=(this.cargo.height(x,z)-ray.origin.y)/ray.direction.y
      const local=ray.at(d,this.dir)
      x=clamp(local.x,-width,width);z=clamp(local.z,-length,length)
    }
    if(abs(this.dir.x)>.34||abs(this.dir.z)>.47)return
    const point=new V(x,this.cargo.height(x,z),z).applyMatrix4(this.root.matrixWorld)
    if(point.distanceTo(this.ray.origin)>1.86||!this.sight(point))return
    return {point,x,z}
  }
  get canDip(){
    return this.motion.phase==='parked'&&this.mass>0&&!this.blade?.loaded&&!this.world.station.loaded&&
      !this.world.digging.loaded&&!this.world.digging.busy&&!!this.trayPoint()
  }
  use(tool:string){
    const w=this.world,m=this.motion
    if(!this.root.visible||m.driving||this.action||w.digging.loaded||w.digging.busy||w.station.loaded)return false
    this.ray.origin.copy(w.camera.position);w.camera.getWorldDirection(this.ray.direction)
    if(tool==='shovel'&&!this.shovel){
      const fallen=this.spills.contact(this.ray)
      if(!fallen||!this.sight(fallen))return false
      this.action={point:fallen.clone(),elapsed:0,applied:false,deposit:false}
      this.sound?.()
      return true
    }
    const aimed=this.target(w.camera)
    if(tool==='shovel'&&this.shovel){
      if(!aimed||m.phase!=='parked')this.report?.('Aim at the upright wheelbarrow to return the mortar')
      else if(this.mass>=capacity)this.report?.('Wheelbarrow full')
      else{
        const point=new V(0,.692,0).applyMatrix4(this.root.matrixWorld)
        this.action={point,elapsed:0,applied:false,deposit:true}
        this.sound?.()
      }
      return true
    }
    if((tool!=='trowel'&&tool!=='pail')||!aimed||m.phase!=='parked')return false
    const blade=tool==='trowel'?this.blade:undefined
    if(this.blade?.loaded)return true
    if(!blade&&w.station.servings>=8)this.report?.('Pail full · use some mortar first')
    else if(blade?this.mass<=0:this.mass<lump-1e-5)this.report?.(blade?'Empty tray':'Less than one mortar portion left')
    else{
      const contact=this.trayPoint()
      if(!contact){this.report?.('Step closer and aim down into the tray');return true}
      const {x,z,point}=contact
      const mark={x,z,angle:w.player.yaw-m.yaw+1.35,amount:blade?.42:1}
      this.action={deposit:false,point,elapsed:0,applied:false,mark,blade}
      this.sound?.()
    }
    return true
  }
  drive(dt:number,forward:number,steer:number,fast:boolean,lift=false){
    if(!this.driving)return false
    const m=this.motion,p=this.world.player
    p.yaw-=clamp(steer,-1,1)*dt*1.72
    p.pitch=clamp(p.pitch,-1.23,.52)
    const control=this.steering
    control.forward=forward;control.bearing=p.yaw+PI;control.fast=fast;control.lift=lift
    this.integrate(dt,control)
    const oldX=p.x,oldZ=p.z
    m.driverAt(this.point)
    p.x=this.point.x;p.z=this.point.z
    p.y=this.world.site.ground(p.x,p.z)
    const d=hypot(oldX-p.x,oldZ-p.z)
    p.stride+=d*4.85
    p.crouch=(.18+.115*(1-clamp(m.pitch/.14,0,1)))*(1-m.lift)
    p.bob=.009*sin(2*p.stride)*min(1,abs(m.speed))
    const diff=p.yaw+PI-m.yaw
    p.yaw=m.yaw-PI+clamp(Math.atan2(sin(diff),cos(diff)),-.62,.62)
    if(!m.driving)this.report?.(this.touch?.matches?'Tap to right the cart · Shovel the spill into the tray':'Wheelbarrow tipped · E to right it, shovel to recover mortar')
    return true
  }
  idle(dt:number){
    if(!this.root.visible||this.driving)return
    if(this.action){
      const a=this.action
      a.elapsed+=dt
      if(a.mark&&!a.applied&&a.elapsed>.315&&a.elapsed<.49)
        this.cargo.show(this.mass,0,{...a.mark,amount:a.mark.amount*smoothstep(a.elapsed,.315,.49)})
      if(!a.applied&&a.elapsed>=.49){
        if(a.mark){
          if(a.blade){
            // Transfer once at actual blade contact. Aborting the reach
            // before this frame must leave both inventories unchanged.
            const taken=a.blade.takeFromTray(this.mass)
            if(taken>0){
              this.mass-=taken
              this.cargo.scrape({...a.mark,amount:a.mark.amount*Math.sqrt(a.blade.fraction)})
            }
          }else if(this.world.station.servings<8){
            this.cargo.scrape(a.mark)
            this.mass=max(0,this.mass-lump)
            this.world.station.receiveMortar()
            this.report?.('Mortar collected · '+this.world.station.servings+'/8 portions')
          }
        }else if(a.deposit){
          const take=min(this.shovel,capacity-this.mass)
          this.mass+=take;this.shovel-=take
        }else this.shovel=this.spills.collect(a.point)
        this.cargo.show(this.mass)
        a.applied=true
      }
      if(a.elapsed>=(a.deposit?.92:.95))this.action=undefined
    }
    if(this.motion.moving||this.spills.flying||this.spills.settling||this.quiet<2||this.groundRevision!==this.world.site.earth.revision||
      this.motion.phase==='flipped'&&this.mass>0)this.integrate(dt)
  }
  private integrate(dt:number,control?:Drive){
    const m=this.motion,cargo=this.cargo,step=1/120
    this.accumulator+=min(dt,.25);m.blocked=false
    const terrain=this.groundRevision!==this.world.site.earth.revision
    const before=m.moving||terrain
    while(this.accumulator>=step){
      this.accumulator-=step
      const shed=m.step(step,control,this.open,this.mass,cargo)
      if(shed>0){
        this.transform()
        const p=m.low
        cargo.slump.shedAt(p.x,p.z,shed)
        this.mass=max(0,this.mass-shed)
        this.spills.discharge(shed,p,this.root,m.yaw,m.speed,m.lift)
      }
      this.spills.step(step)
    }
    if(before){
      this.present()
      this.world.crew.refreshProps()
    }
    this.spills.draw()
    this.quiet=m.moving?0:this.quiet+dt
    this.pile=max(0,this.pile-dt*.72)
    // Keep motion and adhesion at 120 Hz. Refresh the dense surface only
    // while it changes, without re-tessellating between visible samples.
    this.wait-=dt
    if((this.wait<=0||!m.moving)&&!this.action?.mark){
      cargo.show(this.mass,this.pile,undefined,this.landing.x,this.landing.y,m.lift)
      this.wait=1/45
    }
  }
  private transform(){
    const m=this.motion,r=this.root,site=this.world.site
    r.rotation.set(m.pitch,m.yaw,m.roll,'YXZ')
    const x=m.x+sin(m.yaw)*m.pivot,z=m.z+cos(m.yaw)*m.pivot
    let bottom=-Infinity
    for(const support of supports){
      const v=this.sample.copy(support).applyQuaternion(r.quaternion)
      bottom=max(bottom,site.ground(x+v.x,z+v.z)-v.y)
    }
    this.groundY=bottom+.002
    r.position.set(x,this.groundY,z)
    this.wheel.quaternion.copy(this.axleRest).multiply(this.rot.setFromAxisAngle(up,m.spin+m.pitch))
    r.updateMatrixWorld(true)
    this.inverse.copy(r.matrixWorld).invert()
  }
  private present(){
    this.transform()
    const m=this.motion
    this.groundRevision=this.world.site.earth.revision
    const place=(i:number,x:number,y:number,z:number,w:number,h:number,d:number)=>{
      const p=this.sample.set(x,y,z).applyMatrix4(this.root.matrixWorld)
      const b=this.solids[i]
      b.x=p.x;b.z=p.z;b.yaw=m.yaw
      b.w=w;b.d=d;b.base=p.y-h*.5;b.top=p.y+h*.5
    }
    place(0,0,.409,0,.716,.724,.958)
    place(1,0,.202,axle,.21,.418,.418)
    for(const s of [-1,1])place(s>0?2:3,.287*s,.578,-.723,.072,.326,.577)
  }
}
