import * as T from 'three'
import {makeStepFrame} from './step-frame'
import {blockedStep} from './step-clearance'
import {gap,type CrewPath,type Traffic} from './crew-path'
import {chiselReach,ladderHeight,ladderReturn,type CrewPose} from './crew-task'
import {release} from './site-kit'
import type {Plan,Solid} from './plan'

type Step={x:number,z:number,yaw:number}
type Foot={sign:number,stride:Step,lift:number,pitch:number}
type Phase='stored'|'fetch'|'lift'|'carry'|'set'|'up'|'work'|'down'|'fold'|'rest'|'blocked'
const labels:Record<Phase,string>={
  stored:'',fetch:'Fetching ladder',lift:'Picking up ladder',carry:'Moving ladder',
  set:'Opening ladder',up:'Climbing ladder',work:'On ladder',down:'Climbing down',
  fold:'Folding ladder',rest:'Putting ladder away',blocked:'No room for ladder'
}
const {sin,cos,abs,PI}=Math
const {smoothstep:ease,lerp,clamp}=T.MathUtils
const rises=[0,.19,.38,.57,.78]
const offset=(b:Step,x:number,z:number):Step=>({
  x:b.x+cos(b.yaw)*x+sin(b.yaw)*z,z:b.z-sin(b.yaw)*x+cos(b.yaw)*z,yaw:b.yaw
})
const stand=.61
const deckAt=(b:Step):Solid=>({...b,w:.54,d:.70,top:.78})

// Each crew member has a folding step frame. It has its own solid and
// never borrows the player's platform, even when two marks are overhead.
export class CrewLadder{
  private frame?:ReturnType<typeof makeStepFrame>
  private solid?:Solid
  private pad?:Step
  private destination?:Step
  private next?:Step
  private stowing=false
  private obstructed=false
  private last?:CrewPose
  private retry=0
  private t=0
  private spread=-1
  private forced?:CrewPose
  private failed?:CrewPose
  private rejected:Step[]=[]
  private leaving=false
  private phase:Phase='stored'
  elevation=0
  grip=0
  step=-1
  crouch=0
  lean=0
  constructor(private plan:Plan,private solids:Solid[],private floor:CrewPath,private owner:Solid,private model:T.Object3D){}
  get label(){return this.obstructed?labels.blocked:labels[this.phase]}
  get active(){return this.phase!=='stored'}
  get working(){return this.phase==='work'&&!this.leaving}
  get walking(){return this.phase==='fetch'||this.phase==='carry'}
  get goal(){return this.destination}
  get root(){return this.frame?.root}
  get locked(){return this.active&&!this.walking&&this.phase!=='blocked'}
  reserve(traffic:Traffic[]){
    if(this.solid)traffic.push({x:this.solid.x,z:this.solid.z,r:this.solid.d>.3?.73:.51})
    if(this.locked&&this.pad)traffic.push({...offset(this.pad,0,stand),r:.56})
  }
  private occupy(b?:Solid){
    if(this.solid){
      const i=this.solids.indexOf(this.solid)
      if(i>=0)this.solids.splice(i,1)
    }
    this.solid=b
    if(b)this.solids.push(b)
  }
  private show(p:Step,h:number,amount:number){
    if(!this.frame){
      this.frame=makeStepFrame()
      this.frame.root.name='Crew ladder · '+this.model.name
      this.model.parent!.add(this.frame.root)
    }
    const {root}=this.frame
    root.position.set(p.x,h,p.z)
    root.rotation.y=p.yaw
    if(amount!==this.spread){this.frame.open(amount);this.spread=amount}
    this.frame.groundFeet()
  }
  private open(p:Step,player?:T.Vector3){
    const from=offset(p,0,stand)
    if(player&&gap(from,player)<.63)return false
    if(!this.floor.open(from.x,from.z)||!this.floor.open(p.x,p.z))return false
    return !blockedStep(deckAt(p),this.plan,this.solids.filter(b=>b!==this.owner),player,this.solid)
  }
  private place(order:CrewPose,player:T.Vector3){
    const {target,yaw}=order
    // Work in the hit face's frame, including the back of a rotated wall.
    // Bias along the upcoming spray marks to avoid moving after every dab.
    const ahead=this.failed===order?0:order.ladderLead??0
    // Let a vertical run reach its top without an extra trip down to move
    // the frame a few centimetres. Keep room for the tool at the low end.
    const top=order.ladderTop??target.y
    const base=order.wallReach?Math.max(.49,order.wallReach):
      clamp(Math.min(chiselReach(target.y-.78)-.028,chiselReach(top-.78)+.012),.60,.81)
    for(const depth of [base,base-.06,base-.125,base-.18]){
      for(const side of [ahead,0,-.105,.105,-.18,.18]){
        if(depth<.485)continue
        const b=offset({x:target.x,z:target.z,yaw},side,depth)
        if(this.failed===order&&this.rejected.some(old=>gap(old,b)<.048))continue
        if(this.open(b,player))return b
      }
    }
  }
  private begin(phase:Phase){
    this.phase=phase;this.t=0;this.obstructed=this.leaving=false
    this.destination=phase==='carry'?offset(this.next!,0,stand):phase==='fetch'?offset(this.pad!,0,stand):undefined
  }
  // Do not store a folded frame in front of the sockets, at the same
  // position as the next operator or in the line of a lower chase.
  private parking(next:Step,side:number,player:T.Vector3){
    for(const z of [1.01,.81,1.32,0]){
      for(const x of [side*.94,-side*.94,side*.62,-side*.62,0]){
        const b=offset(next,x,z)
        if(!this.open(b,player)||gap(offset(b,0,stand),player)<.64)continue
        if(!this.floor.clear(offset(b,0,stand),offset(next,0,stand),[]))continue
        if(!this.floor.clear(b,next,[]))continue
        return b
      }
    }
    return next
  }
  private station(p:CrewPose,body:Step,player:T.Vector3){
    this.stowing=false
    const next=this.next!
    // Fetch an upright folded frame from beside this run on the first
    // approach. A subsequent run starts from its actual parked position.
    if(!this.pad){
      const side=(body.x-next.x)*cos(p.yaw)-(body.z-next.z)*sin(p.yaw)>0?1:-1
      const start=this.parking(next,side,player)
      if(!this.open(start,player)){this.begin('blocked');this.retry=.45;return}
      this.pad=start
      this.park()
    }
    this.begin('fetch')
  }
  private park(){
    this.show(this.pad!,0,0)
    this.occupy({...this.pad!,w:.54,d:.25,top:.89})
  }
  private fits(p:CrewPose){
    const b=this.pad!,dx=p.target.x-b.x,dz=p.target.z-b.z
    const lateral=dx*cos(b.yaw)-dz*sin(b.yaw)
    const depth=-dx*sin(b.yaw)-dz*cos(b.yaw)
    return cos(p.yaw-b.yaw)>.999&&abs(lateral)<.218&&depth>.41&&depth<.88&&
      depth<(p.wallReach?p.wallReach+.14:chiselReach(p.target.y-.78)+.07)
  }
  accepts(p:CrewPose){return this.high(p)&&this.fits(p)}
  private high(p:CrewPose|null){
    return !!p&&(!!p.wallReach||!!p.chisel&&p.action==='chisel')&&(p.target.y>=ladderHeight||this.forced===p||
      this.active&&p.target.y>=ladderReturn)
  }
  request(p:CrewPose|null,shortfall:number){
    if(p?.chisel&&shortfall>.35&&p.target.y>=1.60)this.forced=p
    return this.high(p)
  }
  // An order may change while a boot is in the air or the props are
  // opening. Finish the transfer before reversing, even after a recall.
  advance(dt:number,p:CrewPose|null,body:Step,feet:Foot[],arrived:boolean,player:T.Vector3,shortfall:number,waiting:boolean){
    const needed=this.request(p,shortfall)
    if(this.failed!==p&&this.failed){this.failed=undefined;this.rejected.length=0}
    if(this.forced!==p)this.forced=undefined
    this.retry-=dt
    this.t+=dt
    if(this.phase==='stored'&&!needed)return
    if(this.phase==='stored'||this.phase==='blocked'){
      if(!needed||!p){this.begin('stored');return}
      if(waiting||this.phase==='blocked'&&this.retry>0&&this.last===p)return
      this.last=p
      this.next=this.place(p,player)
      if(!this.next){this.begin('blocked');this.retry=.45;return}
      this.station(p,body,player)
    }
    const pad=this.pad!
    switch(this.phase){
      case 'fetch':
        if(!needed){this.begin('stored');return}
        if(arrived&&this.t>0&&!waiting)this.begin('lift')
        break
      case 'lift':
        this.handle(1-this.t/1.35,false)
        if(this.t>=1.35){
          if(needed)this.occupy()
          this.begin(needed?'carry':'rest')
        }
        break
      case 'carry':
        // The player can enter either the footprint or the approach after
        // pickup. Pick a clear alternative even if we cannot reach the goal.
        if(needed&&!this.stowing&&!waiting&&this.retry<=0){
          this.retry=.38
          if(!this.open(this.next!,player)){
            const other=this.place(p!,player)
            this.obstructed=!other
            if(other){
              this.next=other
              this.destination=offset(other,0,stand)
            }
            break
          }
          this.obstructed=false
        }
        if(arrived&&!waiting){
          if(this.stowing||!needed){
            // A new obstruction can enter the parking spot mid-carry.
            // Reserve the folded footprint before lowering the frame.
            const folded={...this.next!,w:.54,d:.25,top:.89}
            if(blockedStep(folded,this.plan,this.solids.filter(s=>s!==this.owner),player)){
              this.obstructed=true
              break
            }
            this.pad=this.next!
            this.occupy(folded)
            this.begin('rest')
            break
          }
          if(this.open(this.next!,player)){
            this.pad=this.next!
            this.occupy(deckAt(this.pad))
            this.begin('set')
          }else this.obstructed=true
        }
        break
      case 'set':
        this.handle(this.t/1.53,true)
        if(this.t>=1.53){
          if(this.solid&&needed)this.solid.bearing='deck'
          this.begin(needed?'up':'fold')
        }
        break
      case 'up':
      case 'down':{
        const down=this.phase==='down'
        const u=clamp((this.t-.18)/.408,0,5)
        this.climb(down?5-u:u,feet,body)
        if(this.t>=2.40)this.begin(down?'fold':'work')
        break
      }
      case 'work':
        if(p&&needed&&shortfall>.38&&!this.leaving){
          this.failed=p
          this.rejected.push(pad)
          this.leaving=true
        }
        if(!needed||!p||!this.fits(p)||this.leaving){
          // Reserve the dismount throughout the job. A player can still
          // step in behind us. Wait until both boots have a landing.
          if(gap(offset(pad,0,stand),player)<.51){this.obstructed=true;return}
          this.next=needed&&p?this.place(p,player):undefined
          this.begin('down')
        }
        break
      case 'fold':
        if(this.solid)delete this.solid.bearing
        this.handle(1-this.t/1.53,true)
        if(this.t>=1.53){
          this.occupy()
          this.stowing=!needed||!this.next
          if(this.stowing)this.next=this.parking(pad,1,player)
          this.begin('carry')
        }
        break
      case 'rest':
        this.handle(this.t/1.35,false)
        if(this.t>=1.35){
          this.park();this.begin('stored')
        }
        break
    }
  }
  // Called after the walking controller so the frame follows each stride.
  carry(body:Step,weight:number){
    if(this.phase!=='carry')return
    const p=offset(body,0,-.39)
    this.show(p,.44+.012*abs(weight),0)
    this.grip=1;this.crouch=this.lean=0;this.step=-1
  }
  private handle(progress:number,unfold:boolean){
    const u=clamp(progress,0,1),lower=ease(u,0,unfold?.48:.73)
    const open=unfold?ease(u,.48,.86):0
    const release=ease(u,unfold?.86:.64,1)
    const p=offset(this.pad!,0,(stand-.39)*(1-lower))
    this.show(p,.44*(1-lower),open)
    this.step=-1;this.grip=unfold?1:1-release
    this.crouch=lower*(unfold?1:1-release)
    this.lean=.19*this.crouch
  }
  private climb(step:number,feet:Foot[],body:Step){
    const pad=this.pad!,index=Math.min(4,Math.floor(step)),u=step-index
    const level=clamp(step-.52,0,4),i=Math.min(3,Math.floor(level)),f=level-i
    this.elevation=lerp(rises[i],rises[i+1],.68*f+.32*ease(f,0,1))
    this.step=step;this.grip=1-ease(step,.20,1.22)
    this.crouch=this.grip;this.lean=.19*this.grip+.085*ease(step,.2,1.3)*(1-ease(step,3.8,5))
    const z=(n:number)=>n===0?stand:n===4?0:.36-Math.tan(.254)*rises[n]
    let centre=0
    for(const foot of feet){
      const swing=(index%2===0?-1:1)===foot.sign
      const from=Math.max(0,index-(swing?1:0)),to=swing?Math.min(index+1,4):index
      const air=swing?sin(u*PI):0
      const d=lerp(z(from),z(to),ease(u,.21,.94))+.037*air
      Object.assign(foot.stride,offset(pad,0,d))
      foot.lift=lerp(rises[from],rises[to],ease(u,.015,.69))+.060*air-this.elevation
      foot.pitch=.15*air*(1-u)
      centre+=d*.5
    }
    Object.assign(body,offset(pad,.018*sin(PI*step)*sin(PI*step/5),centre))
  }
  dispose(){
    this.occupy()
    if(this.frame){this.frame.root.removeFromParent();release(this.frame.root)}
  }
}
