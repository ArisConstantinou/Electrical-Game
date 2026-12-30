import {MathUtils,Vector2,Vector3} from 'three'
import {capacity,type WetLoad} from './wet-load'

const {sin,cos,hypot,min,max,atan2,abs,PI}=Math
const {lerp,clamp,smoothstep}=MathUtils
export type Drive={forward:number,bearing:number,fast:boolean,lift?:boolean}
type Surface=(x:number,z:number,yaw:number)=>boolean
export const driver=1.285
export const axle=.58
const right=new Vector3()
export type CartPhase='parked'|'driving'|'tipping'|'flipped'|'righting'

// Portable version of the original 60 L wheelbarrow dynamics. The fixed
// wheel rolls along its plane, steering around the tyre's ground contact.
export class BarrowMotion{
  x=1.28
  z=5.52
  yaw=PI
  phase:CartPhase='parked'
  speed=0
  spin=0
  raise=0
  pitch=0
  roll=0
  blocked=false
  stability=0
  private exposure=0
  private elapsed=0
  private rollSpeed=0
  private pitchSpeed=0
  private from=new Vector2()
  private end=new Vector2()
  readonly low=new Vector3()
  get driving(){return this.phase==='driving'}
  get lift(){return smoothstep(this.raise,0,1)}
  // Keep the wheel hub over its ground contact as both hands rise.
  get pivot(){return this.lift*(axle*(1-cos(this.pitch))-.202*sin(this.pitch))}
  get moving(){
    return this.driving||this.raise>0||this.phase==='tipping'||this.phase==='righting'||
      this.phase==='parked'&&abs(this.pitch)+abs(this.roll)+abs(this.pitchSpeed)+abs(this.rollSpeed)>.0001
  }
  park(){
    if(!this.driving)return
    this.speed=0;this.blocked=false;this.exposure=0
    this.phase='parked'
  }
  right(){
    if(this.phase!=='flipped')return
    this.from.set(this.pitch,this.roll)
    this.phase='righting';this.elapsed=0
  }
  private tilt(){
    this.from.set(this.pitch,this.roll)
    this.end.set(this.pitch-.12,this.roll).setLength(2.45)
    // Let go as soon as both grips leave the driver's reach.
    this.park()
    this.phase='tipping';this.elapsed=0
  }
  step(dt:number,control:Drive|undefined,open:Surface,mass:number,cargo:WetLoad){
    let turn=0,ax=0,az=0
    const lifting=this.driving&&!!control?.lift
    this.raise=clamp(this.raise+(lifting?(abs(this.speed)<.08?dt/(.87+.42*mass/capacity):0):-dt/.84),0,1)
    const braced=lifting||this.raise>0
    if(control&&this.driving){
      const error=control.bearing-this.yaw
      turn=braced?0:clamp(atan2(sin(error),cos(error))*7,-4,4)
      const yaw=this.yaw+turn*dt
      const old=this.speed,fast=control.fast
      const desired=braced?0:clamp(control.forward,-.82,1)*(fast?3.1:1.05)
      const limit=dt*(desired===0?4.7:fast?3.4:1.8)
      this.speed+=clamp(desired-old,-limit,limit)
      const distance=this.speed*dt
      const dx=sin(yaw)*distance,dz=cos(yaw)*distance
      const x=this.x+dx+axle*(sin(this.yaw)-sin(yaw)),z=this.z+dz+axle*(cos(this.yaw)-cos(yaw))
      if(open(x,z,yaw)){
        this.x=x;this.z=z;this.yaw=yaw
      }else if(turn!==0&&open(this.x+dx,this.z+dz,this.yaw)){
        this.x+=dx;this.z+=dz;turn=0;this.blocked=true
      }else{
        this.pitchSpeed+=Math.sign(old)*max(0,abs(old)-1.4)*5.5
        this.speed=0;turn=0;this.blocked=true
      }
      this.spin-=this.speed*dt/.202
      ax=clamp(this.speed*turn,-24,24)
      az=clamp((this.speed-old)/dt,-24,24)
    }
    if(this.driving||this.phase==='parked'){
      const f=mass/capacity,load=.78+.22*f,offset=cargo.slump.loadOffset
      const lean=this.driving?ax*.08*load-2*f*offset.x:0
      const lift=lerp(this.driving?.124-az*.031*load+.20*f*offset.y:0,.84,this.lift)
      this.rollSpeed+=((lean-this.roll)*22-7*this.rollSpeed)*dt
      this.pitchSpeed+=(braced?(lift-this.pitch)*124-21*this.pitchSpeed:(lift-this.pitch)*22-7*this.pitchSpeed)*dt
      this.roll+=this.rollSpeed*dt;this.pitch+=this.pitchSpeed*dt
      if(this.pitch<0){this.pitch=0;this.pitchSpeed=0}
      this.stability=hypot(this.roll/.55,(this.pitch-(braced?lift:.139))/.65)
      this.exposure=this.driving&&this.stability>1?this.exposure+dt:max(0,this.exposure-dt*2)
      if(this.exposure>.075)this.tilt()
      if(!this.moving)this.pitchSpeed=this.rollSpeed=this.pitch=this.roll=0
    }else if(this.phase!=='flipped'){
      const falling=this.phase==='tipping'
      const t=smoothstep(this.elapsed+=dt,0,falling?1.05:1.15)
      this.pitch=lerp(this.from.x,falling?this.end.x:0,t)
      this.roll=lerp(this.from.y,falling?this.end.y:0,t)
      if(t>=1){
        this.phase=falling?'flipped':'parked'
        this.exposure=this.stability=this.pitchSpeed=this.rollSpeed=0
      }
    }
    if(mass<=0)return 0
    const px=sin(this.roll)*cos(this.pitch),pz=sin(this.pitch),up=cos(this.pitch)*cos(this.roll)
    const v=max(.25,up)
    const fx=clamp(-px/v-ax*.035-turn*.055,-1.6,1.6),fz=clamp(pz/v-az*.035,-1.6,1.6)
    cargo.slump.update(dt,fx,fz)
    if(up>.997&&abs(fx)+abs(fz)<.12)return 0
    const inverted=up<.315
    const a=atan2(-px,pz)
    const extent=1/Math.pow(abs(sin(a))**(1/.60)+abs(cos(a))**(1/.60),.60)
    const x=.35*extent*sin(a),z=.483*extent*cos(a)
    this.low.set(x,.704+.05*z,z)
    cargo.surface(mass)
    // Wet mortar yields in a broad sheet when the front is lowered.
    // A shallow remaining bed needs more tilt to reach the rim.
    if(braced&&this.driving){
      const head=smoothstep(this.pitch,.54-.22*mass/capacity,.82)
      return min(mass,dt*head*(21+27*Math.sqrt(mass/capacity)))
    }
    const over=cargo.height(x,z)-this.low.y
    return min(mass,cargo.slump.takeChunk(dt,over,inverted))
  }
  driverAt(point:Vector3){
    return point.set(this.x,0,this.z).addScaledVector(right.set(sin(this.yaw),0,cos(this.yaw)),-driver+.65*this.lift)
  }
}
