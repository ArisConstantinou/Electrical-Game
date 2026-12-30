import * as T from 'three'
import {solidLocal,toLocal} from './plan'
import type {World} from './world'
import type {EarthSave} from './earth'
import {gravity} from './physics'
import {castShovel,releaseAt,throwTime,type ShovelCast} from './site-shovel'

const {min,max,cos,sin,hypot,PI,abs}=Math
const {smoothstep,clamp}=T.MathUtils
const V=T.Vector3
type Cast={from:T.Vector3,to:T.Vector3,duration:number,elapsed:number,load:number}
type Stroke={throwing:boolean,point:T.Vector3,elapsed:number,contact:boolean}
const heightLabel=(depth:number)=>(abs(depth)>=1?abs(depth).toFixed(2)+' m':Math.round(100*abs(depth))+' cm')
const castAt=(f:Cast,t:number,out:T.Vector3)=>{
  out.lerpVectors(f.from,f.to,t)
  out.y+=gravity*.5*f.duration*f.duration*t*(1-t)
  return out
}
function arc(from:T.Vector3,to:T.Vector3,load:number):Cast{
  const d=hypot(to.x-from.x,to.z-from.z)
  const apex=max(from.y,to.y)+.11+min(1.02,d*.17)
  const duration=Math.sqrt(2*(apex-from.y)/gravity)+Math.sqrt(2*(apex-to.y)/gravity)
  return {from,to,load,duration,elapsed:0}
}

// One action drives the pressed blade. The next one throws the same load.
// Aim and cooldown belong to the shovel, never to the mixer or the crew.
export class Digging{
  private stroke?:Stroke
  private flight?:Cast
  private load=0
  private target?:T.Vector3
  private issue=''
  private cursor=new V()
  private sample=new V()
  private heel=new V()
  private rotation=new T.Quaternion()
  private launch:ShovelCast={carry:.349,loft:0,narrow:0}
  private pose=new T.Object3D()
  private marks=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),
    new T.MeshBasicMaterial({color:0xffdd66,toneMapped:false}),56)
  private dirt=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),
    new T.MeshStandardMaterial({roughness:1,flatShading:true}),44)
  private ascent?:{from:T.Vector3,to:T.Vector3,top:number,time:number,duration:number}
  private spray=0
  private splash=new V()
  private lastX=NaN
  private lastZ=NaN
  private lastDepth=0
  private lastLand?:T.Vector3
  private lastTip?:T.Vector3
  private cache=new T.Ray()
  private revision=-1
  private lastStop=0
  private lastLoad=-1
  sound?:()=>void
  constructor(private world:World){
    this.marks.name='Shovel · landing guide'
    this.dirt.name='Shovel · flying soil'
    for(const mesh of [this.marks,this.dirt]){
      mesh.visible=false
      mesh.frustumCulled=false
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.raycast=()=>{}
      world.scene.add(mesh)
    }
    this.dirt.castShadow=this.dirt.receiveShadow=true
    for(let i=0;i<this.dirt.count;i++)this.dirt.setColorAt(i,new T.Color(i%3===0?0x734127:i%3===1?0x9f6241:0x874624))
  }
  get earth(){return this.world.site.earth}
  get loaded(){return this.load>0}
  get busy(){return !!this.stroke||!!this.flight}
  get climbing(){return !!this.ascent}
  get carrying(){return this.stroke?!this.stroke.throwing:this.loaded}
  get activePoint(){return this.stroke?.throwing?undefined:this.stroke?.point}
  lean(camera:T.PerspectiveCamera,t=this.activePoint,a=this.digging){
    if(!t)return
    const crouch=smoothstep(a,0,.32)-smoothstep(a,.39,.91)
    const p=camera.position,gap=p.distanceTo(t)
    if(gap>2.48||camera.getWorldDirection(this.sample).dot(this.cursor.subVectors(t,p).normalize())<.87){
      if(t!==this.activePoint)return
      if(this.stroke?.contact)this.stroke=undefined
      else this.cancel()
      return
    }
    // Hinge over the blade as it enters. Keep the centre of the planned
    // cut stationary in the view, with both elbows behind the camera.
    p.lerp(t,crouch*clamp((gap-1.22)/gap,0,.49))
  }
  get digging(){return this.stroke&&!this.stroke.throwing?this.stroke.elapsed/.93:0}
  get cast(){return this.stroke?.throwing?this.launch:undefined}
  tipAt(dt:number){
    const s=this.stroke
    if(!s?.throwing)return 0
    // Resolve the release pose on the frame that crosses the threshold,
    // including slow frames. The soil leaves the visible cutting edge.
    return (s.contact?s.elapsed+dt:min(s.elapsed+dt,releaseAt))/throwTime
  }
  get selected(){return !!this.stroke||!!this.load}
  get hint(){
    if(this.ascent)return 'Climbing out'
    if(this.flight)return 'Throwing soil'
    if(this.stroke)return this.stroke.throwing?'Throwing soil':'Digging'
    if(this.world.station.loaded)return 'Tip the shovel into the mixer'
    if(this.issue)return this.issue
    const t=this.target
    if(!t)return this.loaded?'Aim where to throw':'Aim at soil or mixer stock'
    const d=this.earth.depth(t.x,t.z)
    const size=abs(d)>.012?' · '+heightLabel(d)+(d>0?' deep':' high'):''
    return this.loaded?'Throw soil'+size:'Dig'+size
  }
  state(){
    return {action:this.ascent?'climb':this.flight?'flight':this.stroke?.throwing?'throw':this.stroke?'dig':this.loaded?'aim throw':'aim dig',
      load:this.load,litres:Math.round(this.load*1000),target:this.target?.toArray(),lastDepth:this.lastDepth,
      landing:this.lastLand?.toArray(),release:this.lastTip?.toArray(),edits:this.earth.revision,atFeet:this.earth.depth(this.world.player.x,this.world.player.z)}
  }
  save(){return this.earth.save(this.load)}
  reset(data?:EarthSave){
    this.stroke=this.flight=this.ascent=undefined
    this.spray=0;this.lastDepth=0;this.lastLand=this.lastTip=undefined
    this.lastX=this.lastZ=NaN
    this.dirt.visible=false
    this.load=typeof data?.load==='number'&&data.load>0&&data.load<=.0241?data.load:0
    this.hide()
  }
  hideGuide(){this.marks.visible=false;this.revision=-1}
  hide(){
    this.target=undefined;this.issue='';this.marks.visible=false;this.revision=-1
  }
  private ring(t:T.Vector3,f?:Cast){
    const pose=this.pose,mesh=this.marks
    mesh.material.color.setHex(f?0x83ffcc:0xffdc5d)
    const mark=(k:number,r:number)=>{
      pose.scale.setScalar(r);pose.updateMatrix();mesh.setMatrixAt(k,pose.matrix)
    }
    const size=.009+.0017*this.world.camera.position.distanceTo(t)
    for(let i=0;i<32;i++){
      const a=i*PI/16,r=f?.225:.283
      const x=t.x+cos(a)*r,z=t.z+sin(a)*r
      pose.position.set(x,this.earth.height(x,z)+size,z)
      mark(i,size*(i%8?1:1.55))
    }
    if(f)for(let i=0;i<17;i++){
      castAt(f,(i+1)/17,pose.position)
      mark(32+i,size*(.36+i*.026))
    }
    mesh.count=f?49:32
    mesh.instanceMatrix.needsUpdate=mesh.visible=true
  }
  // Follow the centre ray to the first actual ground crossing. Looking
  // level or high with a load throws farther along the same bearing.
  private surface(ray:T.Ray,stop:number){
    const {origin:o,direction:d}=ray,flat=hypot(d.x,d.z)
    if(flat<1e-5)return
    const range=this.loaded?clamp(5.05+1.1*d.y,4.2,6):1.47
    const limit=min(stop,range/flat,this.loaded?Infinity:2.26)
    const at=this.cursor,step=.027/max(flat,.18)
    for(let t=0;t<limit;){
      let lo=t,hi=t=min(t+step,limit)
      ray.at(t,at)
      if(at.y>this.earth.height(at.x,at.z))continue
      for(let i=0;i<9;i++){
        const mid=(lo+hi)*.5
        ray.at(mid,at)
        if(at.y>this.earth.height(at.x,at.z))lo=mid
        else hi=mid
      }
      return ray.at(hi,new V())
    }
    if(!this.loaded||stop<range/flat&&stop<8.99)return
    const x=o.x+d.x*range/flat,z=o.z+d.z*range/flat
    return new V(x,this.earth.height(x,z),z)
  }
  private blocked(q:T.Vector3){
    for(const w of this.world.plan.walls){
      if(q.y>w.height+.03||q.y<0)continue
      const p=toLocal(w,q.x,q.z)
      if(abs(p.x)<w.width/2+.035&&p.z>=-w.depth-.035&&p.z<=.035)return true
    }
    if(abs(q.x)<=5&&abs(q.z)<=4&&(q.y<.03||q.y>=2.78))return true
    for(const b of this.world.site.solids){
      if(b.held||q.y>b.top+.035||q.y<(b.base??-.2)-.035)continue
      const p=solidLocal(b,q.x,q.z)
      if(abs(p.x)<b.w/2+.035&&abs(p.z)<b.d/2+.035)return true
    }
    return false
  }
  private validArc(f:Cast){
    const steps=max(14,Math.ceil(f.from.distanceTo(f.to)/.048))
    for(let i=1;i<steps;i++){
      const p=castAt(f,i/steps,this.sample)
      if(p.y<this.earth.height(p.x,p.z)-.006||this.blocked(p))return false
    }
    return true
  }
  private preview(dest:T.Vector3,stop:number){
    const c=this.world.camera,from=new V(),a=this.launch
    a.carry=clamp(stop-.12,.15,.349)
    a.narrow=smoothstep(-c.rotation.x,1.08,1.45)
    // Only try a higher swing if the first would bury the blade or
    // clip a mound. A wall or a blocked target still prevents release.
    for(const loft of [0,.16,.34,.54,.73]){
      a.loft=loft
      castShovel(releaseAt/throwTime,a,from,this.rotation)
      from.applyMatrix4(c.matrixWorld)
      if(from.y<this.earth.height(from.x,from.z)+.065||this.blocked(from))continue
      const f=arc(from,dest,this.load)
      if(this.validArc(f))return f
    }
  }
  aim(ray:T.Ray,stop:number){
    if(this.busy||this.world.station.loaded||this.climbing){this.hide();return this.hint}
    if(this.revision===this.earth.revision&&this.lastLoad===this.load&&this.lastStop===stop&&this.cache.equals(ray))return this.hint
    this.cache.copy(ray);this.lastLoad=this.load;this.lastStop=stop;this.revision=this.earth.revision
    const dest=this.surface(ray,stop)
    this.marks.visible=false;this.target=undefined
    this.issue=dest?this.earth.issue(dest.x,dest.z):this.loaded?'Aim at clear soil':'Aim at nearby soil or mixer stock'
    if(dest&&!this.issue){
      // A repeated cut of the same pocket stays centred when its bottom
      // retreats a few cm down the view ray. Deliberate aim still moves it.
      if(!this.loaded&&hypot(dest.x-this.lastX,dest.z-this.lastZ)<.145){
        dest.set(this.lastX,this.earth.height(this.lastX,this.lastZ),this.lastZ)
      }
      let f:Cast|undefined
      if(this.loaded){
        f=this.preview(dest,stop)
        if(!f){
          this.issue='Throw blocked · aim clear'
          return this.hint
        }
      }
      this.target=dest
      this.ring(dest,f)
    }
    return this.hint
  }
  use(){
    if(this.busy||this.climbing)return ''
    if(!this.target)return this.hint
    this.stroke={throwing:this.loaded,point:this.target.clone(),elapsed:0,contact:false}
    this.hide()
    return ''
  }
  private burst(p:T.Vector3){
    this.spray=.31;this.splash.copy(p)
  }
  private drawDirt(dt:number){
    const mesh=this.dirt,pose=this.pose,f=this.flight
    mesh.visible=!!f||this.spray>0
    if(!mesh.visible)return
    const t=f?min(1,f.elapsed/f.duration):1-this.spray/.31
    for(let i=0;i<mesh.count;i++){
      const a=i*2.39996,u=(i*17%43)/43,r=.014+.023*u
      const x=cos(a),z=sin(a)
      if(f){
        const pct=clamp(t-(i%11)*.006*4*t*(1-t),0,1)
        castAt(f,pct,pose.position)
        const spread=.022+t*(.07+.085*u)
        pose.position.x+=x*spread;pose.position.z+=z*spread
        pose.position.y+=sin(a*3)*spread*.75
        pose.scale.set(r*1.35,r,r*.75)
      }else{
        const reach=(.045+.34*u)*t**.5
        const px=this.splash.x+reach*x,pz=this.splash.z+reach*z
        pose.position.set(px,this.earth.height(px,pz)+(.07+.126*u)*sin(t*PI),pz)
        pose.scale.setScalar(r*(1-t))
      }
      pose.rotation.set(t*9+a,t*(2+3*u),i+t*7)
      pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix)
    }
    mesh.instanceMatrix.needsUpdate=true
    this.spray=max(0,this.spray-dt)
  }
  cancel(){
    // Only the phase before contact can be recalled. Never cancel dirt
    // in the air or discard a loaded shovel when equipping another tool.
    if(this.stroke&&!this.stroke.contact)this.stroke=undefined
    this.hide()
  }
  update(dt:number){
    const s=this.stroke
    if(s){
      s.elapsed+=dt
      if(!s.contact&&s.elapsed>=(s.throwing?releaseAt:.303)){
        s.contact=true
        const {x,z}=s.point
        if(s.throwing){
          const from=this.world.rig.tipWorld(new V())
          const f=arc(from,s.point,this.load)
          if(!this.earth.issue(x,z)&&this.validArc(f)){
            this.flight=f;this.lastTip=from
            this.load=0;this.sound?.()
          }else this.stroke=undefined
        }else if(this.world.camera.position.distanceTo(s.point)<2.53){
          this.load=this.earth.move(x,z)
          if(this.load){
            this.lastX=x;this.lastZ=z;this.lastDepth=this.earth.depth(x,z)
            this.burst(s.point);this.sound?.()
          }
        }
      }
      if(s.elapsed>=(s.throwing?throwTime:.93))this.stroke=undefined
    }
    const f=this.flight
    if(f){
      f.elapsed+=dt
      if(f.elapsed>=f.duration){
        const {x,z}=f.to
        if(this.earth.move(x,z,f.load)){
          this.burst(f.to);this.lastLand=f.to;this.sound?.()
        }else this.load=f.load
        this.flight=undefined
      }
    }
    this.drawDirt(dt)
  }

  get pit(){
    if(!this.earth.edited)return
    const p=this.world.player,e=this.earth
    const depth=e.depth(p.x,p.z)+e.height(p.x,p.z)-p.y
    if(depth<=.15)return
    // Keep the loaded blade near our boots. Follow the centre of a
    // narrow shaft even after turning away from the previous bite.
    const foot=this.heel.set(p.x,p.y,p.z)
    if(hypot(p.x-this.lastX,p.z-this.lastZ)<.28){
      foot.x+=(this.lastX-p.x)*.54
      foot.z+=(this.lastZ-p.z)*.54
    }
    return {depth,foot}
  }
  get inPit(){
    const p=this.world.player
    return this.earth.edited&&this.earth.depth(p.x,p.z)>.285
  }
  private lip(){
    const p=this.world.player
    let best=Infinity,spot:T.Vector3|undefined,top=p.y
    // Prefer the direction of view but also allow a side exit from a
    // one-shovel shaft against the foundation. Never climb through a prop.
    for(let i=0;i<24;i++){
      const a=p.yaw+PI*i/12,dx=-sin(a),dz=-cos(a)
      let high=p.y
      for(let j=1;j<=24;j++){
        const d=j*.075,x=p.x+dx*d,z=p.z+dz*d
        if(this.earth.issue(x,z,.245)||max(abs(x),abs(z))>21.95)break
        const h=this.earth.height(x,z)
        high=max(high,h)
        if(this.earth.depth(x,z)>.085||h<p.y+.16)continue
        const cost=d+.68*(1-cos(a-p.yaw))
        if(cost<best){best=cost;top=high;spot=new V(x,h,z)}
        break
      }
    }
    if(spot)return {from:new V(p.x,p.y,p.z),to:spot,top:top+.135,time:0,duration:.46+(top-p.y)/2.12}
  }
  climb(dt:number,jump:boolean){
    const p=this.world.player
    if(!this.ascent&&jump&&p.grounded&&!this.busy&&this.inPit)this.ascent=this.lip()
    const a=this.ascent
    if(!a)return false
    a.time+=dt
    const t=min(1,a.time/a.duration),slide=smoothstep(t,max(.46,1-.42/a.duration),1)
    p.cancelJump();p.vx=p.vy=p.vz=0
    p.x=T.MathUtils.lerp(a.from.x,a.to.x,slide)
    p.z=T.MathUtils.lerp(a.from.z,a.to.z,slide)
    p.y=max(this.earth.height(p.x,p.z),T.MathUtils.lerp(a.from.y,a.top,smoothstep(t,0,max(.55,1-.29/a.duration)))-(a.top-a.to.y)*smoothstep(t,.89,1))
    p.grounded=t===1
    if(p.grounded){p.y=a.to.y;this.ascent=undefined}
    return true
  }
}
