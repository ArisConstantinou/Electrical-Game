import * as T from 'three'
import {makeStepFrame} from './step-frame'
import {StepPreview} from './step-preview'
import {blockedStep} from './step-clearance'
import {toLocal,solidLocal,type Solid} from './plan'
import {villaLayout} from './villa'
import type {World} from './world'

const height=.78, width=.54, depth=.70
const {abs,cos,sin,PI}=Math
type SavedLadder={x:number,z:number,across:boolean,carrying:boolean,yaw?:number}

const ease=T.MathUtils.smoothstep
const rises=[0,.19,.38,.57,height]
const carryAngles=new T.Euler()

export class Ladder {
  private readonly frame=makeStepFrame()
  private readonly model=this.frame.root
  private readonly previewFrame=new StepPreview()
  private deck?:Solid
  private target?:Solid
  carrying=false
  constructor(private world:World){
    world.scene.add(this.model,this.previewFrame.root)
    world.site.depth?.trackLadder(this.model)
    this.reset()
  }
  savePose(){
    const p=this.world.player
    // A resumed climb starts on its last stable surface.
    if(this.motion==='up'||this.motion==='down')return [...this.origin.toArray(),p.yaw,p.pitch]
    return [p.x,p.y,p.z,p.yaw,p.pitch]
  }
  save():SavedLadder|undefined{
    const b=this.deck
    return b?{x:b.x,z:b.z,across:abs(sin(b.yaw??0))>.707,carrying:false,yaw:b.yaw}:
      this.carrying?{x:0,z:0,across:false,carrying:true}:undefined
  }
  private clear(){
    const solids=this.world.site.solids
    if(this.deck){
      const i=solids.indexOf(this.deck)
      if(i>=0)solids.splice(i,1)
    }
    this.world.crew.setPlatform()
    this.motion=undefined
    this.lockForward=false
    this.progress=this.grasp=this.lift=this.lean=0
    if(this.world.rig?.boots)this.world.rig.boots.root.visible=false
    this.cancelPreview()
    this.model.visible=this.carrying=false
    this.deck=this.target=undefined
  }
  reset(data?:SavedLadder){
    this.clear()
    this.heldEdge=0
    if(data?.carrying){this.carrying=true;this.update(0);return}
    if(data){
      const b=this.candidate(data.x,data.z,data.yaw??(data.across?PI/2:0),true)
      if(b){this.place(b);return}
    }
    if(this.world.plan.finished)return
    for(const [x,z] of villaLayout(this.world.plan)?[[-1.42,-2.8],[.08,1.3]]:[[-1.84,-1.07],[-1.85,1.15],[1.68,1.94],[-3.61,1],[3.3,1.2]]){
      const b=this.candidate(x,z,0)
      if(b){this.place(b);return}
    }
    // On a very crowded custom slab, start with the folded ladder to hand.
    this.carrying=true;this.update(0)
  }
  private hit?:{x:number,z:number}
  private candidate(x:number,z:number,yaw:number,saved=false){
    const {plan,player:p,site,crew}=this.world
    const box:Solid={x,z,w:width,d:depth,yaw,top:height,platform:true}
    if(!Number.isFinite(x+z+yaw))return
    this.hit=blockedStep(box,plan,site.solids,saved&&p.y>=height-.01?undefined:p)
    if(this.hit)return
    if(crew.canPlacePlatform(box))return box
    this.hit={x,z}
  }
  // A tap pins the initial bearing to world space. Aim and walk to move
  // the footprint independently, then rotate it precisely at the same spot.
  private bearing=0
  private previewing=false
  private rejected=0
  get preview(){return this.previewing}
  get blocked(){return this.rejected>0||this.previewing&&!this.target}
  get showingFrame(){return this.previewing||this.rejected>0}
  get degrees(){return (Math.round(this.bearing*180/PI)%360+360)%360}
  rotate(degrees:number){
    if(!this.previewing)return
    this.bearing=((this.bearing+degrees*PI/180)%(2*PI)+2*PI)%(2*PI)
    this.previewFloor()
  }
  cancelPreview(){
    this.rejected=0
    this.previewing=this.previewFrame.root.visible=false
    this.target=undefined
  }
  private previewFloor(quick=false){
    const p=this.world.player
    const distance=quick?.91:T.MathUtils.clamp(p.eye/Math.tan(T.MathUtils.clamp(-p.pitch,.20,1.42)),.94,1.92)
    const x=p.x-sin(p.yaw)*distance,z=p.z-cos(p.yaw)*distance
    this.hit=undefined
    const b=this.candidate(x,z,this.bearing)
    this.target=undefined
    if(b&&p.grounded&&abs(p.y)<.05&&this.reachable(x,z)){
      this.align(b,false,true)
      if(this.approachClear())this.target=b
    }
    if(quick&&!this.target){
      // A refused quick opening flashes at the attempted position. It
      // does not drop the player into the rotation and selection mode.
      this.previewing=false
      this.rejected=1.45
    }
    if(this.showingFrame)this.previewFrame.show(x,z,this.bearing,!!this.target,this.hit)
  }
  private place(b:Solid){
    this.clear()
    this.deck=b
    this.model.position.set(b.x,0,b.z)
    this.frame.open(1)
    this.spread=1
    this.lastSide=b.yaw??0
    this.model.rotation.set(0,this.lastSide,0)
    this.frame.groundFeet()
    this.model.visible=true
    this.world.site.solids.push(b)
    this.world.crew.setPlatform(b)
  }
  // Test line of reach against both faces of rotated partitions, including
  // low walls. A thin partition must not allow pickups from the other room.
  private reachable(x:number,z:number){
    const p=this.world.player
    for(const w of this.world.plan.walls){
      const a=toLocal(w,p.x,p.z),b=toLocal(w,x,z)
      for(const face of [0,-w.depth]){
        if((a.z-face)*(b.z-face)>0)continue
        if(abs(a.x+(b.x-a.x)*(face-a.z)/(b.z-a.z))<w.width/2+.025)return false
      }
    }
    return true
  }
  private get near(){
    const p=this.world.player,b=this.deck
    if(!b||!p.grounded||abs(p.y)>.05)return false
    const x=b.x-p.x,z=b.z-p.z,range=Math.hypot(x,z)
    return range<=1.9&&-sin(p.yaw)*x-cos(p.yaw)*z>.56*range&&this.reachable(b.x,b.z)
  }
  private motion:'fold'|'set'|'up'|'down'|undefined
  private elapsed=0
  private approach=0
  private origin=new T.Vector3()
  private base=new T.Vector3()
  private facing=0
  private fromCrouch=0
  private progress=0
  private soundAt=0
  private lift=0
  private spread=1
  private grasp=0
  private lockForward=false
  private orientation=new T.Quaternion()
  private point=new T.Vector3()
  private hip=new T.Vector3()
  private hips=new T.Vector3()
  private lean=0
  private ankle=new T.Vector3()
  private lastSide=0
  get busy(){return !!this.motion||this.carrying}
  get phase(){return this.motion??(this.previewing?'rotate':this.carrying?'carry':this.deck?'open':'absent')}
  get onDeck(){
    const b=this.deck,p=this.world.player
    if(!b||!p.grounded||abs(p.y-height)>.01)return false
    const q=solidLocal(b,p.x,p.z)
    return abs(q.x)<=b.w/2+.23&&abs(q.z)<=b.d/2+.23
  }
  get hint(){
    if(this.motion)return ''
    if(this.rejected>0)return 'Not enough room to open'
    if(this.previewing)return (this.blocked?'Not enough room to open':'Place ladder')+' · '+this.degrees+'°'
    if(this.carrying)return 'Position ladder · Hold to open'
    if(this.onDeck)return 'Climb down'
    if(this.near)return 'Carry ladder'
    return ''
  }

  // The frame is symmetric. Rotate it by half a turn when approaching from
  // behind, so the positive local Z rail is always the one being held.
  private stance=new T.Vector3()
  // A side approach grips one stile on each half. Keep this choice through
  // the entire fold and carry, even if a later placement preview is cancelled.
  private edge:-1|0|1=0
  private heldEdge:-1|0|1=0
  private handlingYaw=0
  private twist=0
  private quarter=new T.Quaternion()
  private align(b:Solid,descending=false,handle=false){
    const p=this.world.player
    const a=b.yaw??0
    const near=descending?cos(this.lastSide-a):(p.x-b.x)*sin(a)+(p.z-b.z)*cos(a)
    this.facing=a+(near<0?PI:0)
    this.base.set(b.x,0,b.z)
    this.origin.set(p.x,p.y,p.z)
    this.fromCrouch=p.crouch
    this.local(0,0,.61,this.stance)
    this.handlingYaw=this.facing
    this.edge=0
    this.twist=0
    if(handle){
      this.facing=a+(cos(a-p.yaw)<0?PI:0)
      this.handlingYaw=p.yaw
      const d=this.facing-p.yaw
      this.twist=d
      if(abs(cos(d))<cos(40*PI/180))this.edge=sin(d)>0?1:-1
      // Centre the stance on the chosen pair of grips, staying outside the
      // full rotated footprint, including the player's collision radius.
      const offset=this.edge?-.235*this.edge*cos(d):.11*sin(d)
      const reach=Math.max(.61,(b.d*abs(cos(d))+b.w*abs(sin(d)))/2+.241)
      this.stance.set(b.x+reach*sin(p.yaw)+offset*cos(p.yaw),0,b.z+reach*cos(p.yaw)-offset*sin(p.yaw))
    }
  }
  private local(x:number,y:number,z:number,out:T.Vector3){
    const c=cos(this.facing),s=sin(this.facing)
    return out.set(this.base.x+x*c+z*s,y,this.base.z-x*s+z*c)
  }
  private approachClear(descending=false){
    const {plan,site,player:p}=this.world
    const end=this.stance
    const distance=Math.hypot(end.x-p.x,end.z-p.z)
    const n=Math.max(1,Math.ceil(distance/.045))
    for(let i=descending?n:1;i<=n;i++){
      const x=p.x+(end.x-p.x)*i/n,z=p.z+(end.z-p.z)*i/n
      for(const w of plan.walls){
        const q=toLocal(w,x,z)
        if(Math.hypot(Math.max(0,abs(q.x)-w.width/2),Math.max(0,q.z,-w.depth-q.z))<.229)return false
      }
      for(const b of site.solids){
        if(b.top<.02)continue
        const u=solidLocal(b,x,z)
        const d=Math.hypot(Math.max(0,abs(u.x)-b.w/2),Math.max(0,abs(u.z)-b.d/2))
        if(d<.229)return false
      }
    }
    this.approach=descending?0:Math.min(.78,distance/1.76)
    return true
  }
  private begin(kind:NonNullable<Ladder['motion']>){
    this.spread=kind==='set'?0:1
    this.grasp=this.lift=kind==='set'?1:0
    this.motion=kind
    this.elapsed=this.progress=this.soundAt=0
    const p=this.world.player
    p.cancelJump()
    p.vx=p.vz=p.vy=p.bob=0
    this.cancelPreview()
    this.lockForward=false
  }
  toggle(quick=false){
    if(this.motion)return 'Ladder in motion'
    if(this.carrying){
      this.rejected=0
      if(!this.previewing&&!quick){
        this.bearing=this.world.player.yaw
        this.previewing=true
        this.previewFloor()
        return this.blocked?'Not enough room to open':'Wheel or R to rotate · Click to place'
      }
      if(quick)this.bearing=this.world.player.yaw
      this.previewFloor(quick)
      const b=this.target
      if(!b)return 'Not enough room to open'
      // Reserve the entire footprint before the first foot touches down.
      this.place(b)
      this.begin('set')
      this.lift=this.grasp=1
      this.spread=0
      this.update(0)
      return 'W + Space to climb · Y on the platform to climb down'
    }
    if(this.onDeck){
      this.align(this.deck!,true)
      if(!this.approachClear(true))return 'Clear the landing before climbing down'
      this.begin('down')
      return 'Climbing down'
    }
    if(!this.near)return this.deck?'Face the ladder from the floor':'Ladder on the construction site'
    this.align(this.deck!,false,true)
    if(!this.approachClear())return 'Face the steps from the front or back'
    this.begin('fold')
    return 'Folding ladder · Tap Y to position or hold to open'
  }

  // The hands take weight before the stays release. On placement the rubber
  // feet land first, then the rails spread and the platform locks flat.
  private handle(t:number,setting:boolean,sound?:(id:string)=>void){
    const p=this.world.player
    const u=setting?1.58-t:t
    this.grasp=ease(u,.01,.43)
    this.spread=1-ease(u,.43,1.04)
    this.lift=ease(u,1.04,1.58)
    const bend=ease(u,0,.44)*(1-ease(u,1.08,1.58))
    p.crouch=this.fromCrouch+(1-this.fromCrouch)*bend
    this.lean=bend*.65
    const k=setting?(u<.43?2:u<1.04?1:0):(u>=1.04?2:u>=.43?1:0)
    if(k>this.soundAt){this.soundAt=k;sound?.(k===1&&setting?'land':'step')}
    if(t<1.58)return
    this.motion=undefined
    p.crouch=this.fromCrouch
    if(!setting){
      this.heldEdge=this.edge
      this.clear()
      this.carrying=true
    }
  }

  // Five alternating transfers, including bringing the trailing boot onto
  // the platform. Height changes only after the leading sole clears a tread.
  private climb(t:number,down:boolean,forward:number,sound?:(id:string)=>void){
    const p=this.world.player
    const u=T.MathUtils.clamp((t-.30)/.405,0,5)
    const step=down?5-u:u
    this.progress=step
    const k=Math.floor(u+.000001)
    if(k>this.soundAt){this.soundAt=k;sound?.('step')}
    const enter=ease(t,0,.30),exit=ease(t,2.325,2.625)
    const bend=down?1-exit:enter
    const balance=ease(step,.25,1.54)
    this.grasp=bend*(1-balance)
    this.lean=enter*(1-exit)
    this.spread=1
    this.lift=0
    const planted=Math.min(4,Math.max(0,step-.52))
    const segment=Math.min(3,Math.floor(planted)),fraction=planted-segment
    // Keep velocity across the transfer instead of bobbing the eye vertically.
    const blend=.68*fraction+.32*ease(fraction,0,1)
    const heightHere=rises[segment]+(rises[segment+1]-rises[segment])*blend
    const stride=ease(step,.1,4.87)
    const weight=.024*sin(PI*step)*sin(PI*step/5)
    const here=this.local(weight,heightHere,.61*(1-stride),this.point)
    const centre=down?ease(t,0,.30):1
    p.x=T.MathUtils.lerp(this.origin.x,here.x,centre)
    p.z=T.MathUtils.lerp(this.origin.z,here.z,centre)
    p.y=heightHere
    p.crouch=this.fromCrouch+(.86-this.fromCrouch)*this.grasp
    p.grounded=false
    if(t<2.625)return
    p.grounded=true
    p.crouch=this.fromCrouch
    this.motion=undefined
    this.lastSide=this.facing
    this.lockForward=!down&&forward>.1
  }
  get canClimb(){
    if(this.busy||!this.near)return false
    const b=this.deck!,p=this.world.player
    if(Math.hypot(p.x-b.x,p.z-b.z)>1.35)return false
    this.align(b)
    return cos(p.yaw-this.facing)>.54&&this.approachClear()
  }
  advance(dt:number,forward:number,right:number,jump:boolean,low:boolean,sound?:(id:string)=>void){
    const p=this.world.player
    if(forward<.1||abs(right)>.2||jump)this.lockForward=false
    if(this.lockForward)return true
    if(!this.motion&&jump&&this.near&&!low&&forward>.35&&abs(right)<.45){
      const b=this.deck!
      const range=Math.hypot(p.x-b.x,p.z-b.z)
      if(this.canClimb){
        this.begin('up')
      }else if(range<=1.35)return true
    }
    if(!this.motion)return false
    this.elapsed+=dt
    const t=this.elapsed-this.approach
    if(t<0){
      const end=this.stance
      const k=ease(this.elapsed,0,this.approach)
      p.x=T.MathUtils.lerp(this.origin.x,end.x,k)
      p.z=T.MathUtils.lerp(this.origin.z,end.z,k)
      return true
    }
    if(this.motion!=='down'){
      const end=this.stance
      p.x=end.x;p.z=end.z
    }
    if(this.motion==='fold'||this.motion==='set')this.handle(t,this.motion==='set',sound)
    else this.climb(t,this.motion==='down',forward,sound)
    return true
  }
  private feet(){
    const boots=this.world.rig?.boots
    if(!boots)return
    boots.root.visible=false
    if(this.motion!=='up'&&this.motion!=='down'||this.elapsed<this.approach)return
    if(!boots.root.parent)this.world.scene.add(boots.root)
    boots.root.visible=true
    const p=this.world.player,step=this.progress
    const back=.144+.039*p.crouch
    this.hips.set(p.x+back*sin(this.facing),p.y+.826-.294*p.crouch,p.z+back*cos(this.facing))
    const index=Math.min(4,Math.floor(step)),u=step-index
    for(const side of [-1,1] as const){
      const swing=(index%2===0?-1:1)===side
      const from=Math.max(0,index-(swing?1:0)),to=swing?Math.min(4,index+1):index
      const air=swing?sin(u*PI):0
      const travel=ease(u,.24,.94)
      const reach=(i:number)=>i===0?.61:i===4?.013:.309-Math.tan(.254)*rises[i]+.051
      const z=T.MathUtils.lerp(reach(from),reach(to),travel)+air*.035
      const y=T.MathUtils.lerp(rises[from],rises[to],ease(u,.02,.72))+.084+.059*air
      this.local(side*.101,y,z,this.ankle)
      this.hip.copy(this.hips)
      this.hip.x+=side*.096*cos(this.facing)
      this.hip.z-=side*.096*sin(this.facing)
      boots.pose(side,this.ankle,this.hip,this.facing,air*(.17-.23*u))
    }
  }
  update(dt:number){
    if(this.rejected>0){
      this.rejected=Math.max(0,this.rejected-dt)
      if(!this.rejected)this.previewFrame.root.visible=false
    }
    this.feet()
    if(!this.busy)return
    if(this.lean){
      // Eyes lead the hips when bending to find the frame. The view
      // direction always follows the controls, including mid-transfer.
      const {player:p,camera}=this.world
      const oblique=abs(sin(this.twist-this.edge*PI/2))
      const forward=this.lean*(.084+.181*ease(-p.pitch,.65,1.48)+.34*oblique)
      camera.position.set(p.x-forward*sin(this.handlingYaw),p.eye,p.z-forward*cos(this.handlingYaw))
      camera.updateMatrixWorld()
    }
    const {player:p,rig}=this.world,s=sin(p.yaw),c=cos(p.yaw)
    if(this.carrying){
      if(this.showingFrame){
        if(this.previewing)this.previewFloor()
        this.model.visible=false
        if(rig)rig.group.visible=false
        return
      }
      this.lift=this.grasp=1
      this.spread=0
    }
    const model=this.model
    const edge=this.carrying?this.heldEdge:this.edge
    model.visible=true
    this.frame.open(this.spread)
    model.position.copy(this.base)
    model.rotation.set(0,this.facing,0)
    if(this.lift>0){
      // Use the end height throughout the lift. The body is already
      // bending so interpolating a moving target would double that motion.
      const held=this.carrying?p.eye:p.y+1.62-this.fromCrouch*.62
      const y=Math.max(p.y+.053,held-(edge ? 1.07 : 1.17))
      const d=(edge ? .49 : .31)+.026*sin(PI*this.lift)
      model.position.lerp(this.point.set(p.x-s*d,y,p.z-c*d),this.lift)
      this.orientation.setFromEuler(carryAngles.set(-.12,p.yaw,p.bob*1.5,'YXZ'))
      if(edge)this.orientation.multiply(this.quarter.setFromEuler(carryAngles.set(0,edge*PI/2,0)))
      model.quaternion.slerp(this.orientation,this.lift)
      this.frame.clearFeet()
      if(rig)rig.clearance.resolve(model,this.world.camera)
    }
    this.frame.groundFeet()
    // Looking away from a planted frame relaxes the reach. The carried
    // frame turns with the body and keeps both grips locked.
    const gaze=1-(1-this.lift)*ease(1-cos(p.yaw-this.handlingYaw),.06,.55)
    rig?.holdLadder(model,this.spread,this.grasp*gaze,this.progress,p.crouch,edge)
  }
}
