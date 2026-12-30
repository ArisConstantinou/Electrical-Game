import {MathUtils} from 'three'
import {siteAt} from './barrow-round'
import {countdown,type Frame} from './sequence'
import {takeWheel,pourFlight} from './handling'
import {cableAt,type CableState} from './cable-pull'

const {clamp,smoothstep}=MathUtils
export type WorkKey='W'|'S'|'A'|'D'|'Q'|'E'|'F'
type Cue={key?:WorkKey,label:string,token?:string}
const hold=(key:WorkKey,label:string,token?:string):Cue=>({key,label,token})
const wait=(label:string):Cue=>({label})
export const actions:Record<string,Cue>={
  walk:hold('W','Walk to the job'),ascend:hold('W','Climb the steps'),descend:hold('S','Step down'),
  chisel:hold('E','Chisel down'),drill:hold('E','Bore through the wall'),
  scoop:hold('Q','Scoop sand'),cement:hold('Q','Scoop cement'),
  empty:hold('E','Tip sand in'),tipCement:hold('E','Tip cement in'),water:hold('E','Add water & mix'),
  stock:hold('W','Move the materials'),laser:hold('E','Set laser at 50 cm'),tripod:hold('Q','Fold & carry laser'),
  collect:hold('Q','Load the trowel'),bed:hold('E','Spread mortar'),fit:hold('F','Press box in'),
  level:hold('A','Level the box'),pickBrick:hold('Q','Pick up the brick'),carryBrick:hold('D','Turn to the tray'),
  throwBrick:hold('E','Throw into barrow'),setPan:hold('Q','Set down dustpan'),
  sweep:hold('A','Sweep into pan'),pickup:hold('Q','Lift the dustpan'),carryPan:hold('W','Carry dustpan'),
  tipPan:hold('E','Empty dustpan'),cut:hold('E','Cut PVC'),bendStock:hold('D','Bend the pipe'),
  seat:hold('F','Lay pipe in chase'),join:hold('F','Push into bell'),tie:hold('E','Twist binding wire')
}
function cableCue(c:CableState,give:boolean){
  const token=c.pair.id+'/'+c.index+'/'+c.phase
  switch(c.phase){
    case 'feed':return give?hold('F','Feed cable',token):wait('Taking up slack')
    case 'pull':
      if(!give)return hold('E',c.effort>.32?'Pull against resistance':'Pull cable',token)
      if(Math.abs(c.skew)>.25&&c.level>.31)return hold(c.skew<0?'D':'A','Straighten the cable')
      return wait('Guide the cable')
    case 'lubricate':return give?wait('Wait for lubricant'):hold('Q','Apply lubricant',token)
    case 'dress':return hold('F','Leave a free end',token)
  }
}
export function instruction(f:Frame|undefined,t:number):Cue{
  if(!f||t<countdown)return wait('Ready')
  if(f.cable)return cableCue(f.cable,!!f.giving)
  switch(f.action){
    case 'inspect':return wait(f.label)
    case 'chisel':if(f.repositioning)return wait('Lift the bit');break
    case 'barrow':return f.label==='Hold barrow'?wait('Hold the barrow'):hold('W',f.label)
    case 'drum':return t<178.88?hold('Q','Lift the support feet'):t<180.72?hold('D','Pivot right'):
      t<182.43?hold('W','Roll on the axle'):t<184.23?hold('A','Pivot left'):
      t<188.38?hold('W','Roll out the mixer'):hold('Q','Lower support feet')
    case 'pour':return t<takeWheel+3+pourFlight+.155?hold('D','Turn & hold the wheel'):hold('A','Return the drum')
    case 'walk':return hold('W',f.label)
  }
  return actions[f.action]??hold('E',f.label)
}

// Guided work runs on the same timeline as the other two apprentices.
// Never consume more than the current action with one long frame, nor
// repeat a cable stroke without first letting go and taking a new grip.
export class RoleControl {
  worker=-1
  keys=new Set<WorkKey>()
  private used=new Map<WorkKey,string>()
  private adjusted=''
  private offset=0
  private centred=false
  private recovery=.39
  get active(){return this.worker>=0}
  reset(){
    this.release()
    this.adjusted='';this.offset=0;this.centred=false
  }
  release(key?:WorkKey){
    if(!key||key==='A'||key==='D')this.centred=false
    if(key){this.keys.delete(key);this.used.delete(key)}
    else{this.keys.clear();this.used.clear()}
  }
  needsRelease(cue:Cue){
    if(!cue.key||!cue.token)return false
    const prev=this.used.get(cue.key)
    return !!prev&&prev!==cue.token
  }
  // Swapping ends keeps the actual feed angle. Once the apprentice
  // takes the reel back they respond to the puller's call and centre it.
  handOver(worker:number,c?:CableState){
    if(c&&this.alignment(c)!==undefined){
      this.offset=c.skew
      this.recovery=c.phase==='pull'?Math.max(.39,c.level):.39
    }
    this.release()
    this.worker=worker
  }
  private isGiver(c:CableState){return this.worker===c.pair.giver}
  private id(c:CableState){return c.pair.id+'/'+c.index}
  alignment(c?:CableState){
    if(!c||this.adjusted!==this.id(c))return
    if(c.phase==='dress')return 0
    if(this.isGiver(c)||c.phase!=='pull')return this.offset
    return this.offset*(1-smoothstep(c.level,this.recovery,Math.min(1,this.recovery+.34)))
  }
  private steer(c:CableState,dt:number){
    const steer=Number(this.keys.has('D'))-Number(this.keys.has('A'))
    if(!steer||this.centred)return
    const key=this.id(c)
    if(this.adjusted!==key){
      this.adjusted=key;this.offset=c.skew
    }
    const before=this.offset
    this.offset=clamp(this.offset+steer*dt*1.72,-1,1)
    if(before*this.offset<0||before!==0&&Math.abs(this.offset)<.02&&Math.abs(before)>Math.abs(this.offset)){
      this.offset=0;this.centred=true
    }
  }
  advance(time:number,seconds:number,read:(time:number)=>Frame|undefined){
    if(!this.active)return time+seconds
    let remaining=seconds
    while(remaining>1e-8){
      const dt=Math.min(remaining,1/45),t=siteAt(time)
      remaining-=dt
      const f=read(time)
      let c=f?.cable
      if(c){
        if(this.isGiver(c)&&c.phase!=='dress')this.steer(c,dt)
        const offset=this.alignment(c)
        if(offset!==undefined)c=cableAt(t,offset)!
      }
      const cue=c?cableCue(c,this.isGiver(c)):instruction(f,t)
      if(cue.key){
        if(!this.keys.has(cue.key)||this.needsRelease(cue)){
          if(!c||!this.isGiver(c)||!(this.keys.has('A')||this.keys.has('D')))break
          continue
        }
        if(cue.token)this.used.set(cue.key,cue.token)
      }
      // A poor feed creates real resistance. Correction changes both
      // apprentices' motion immediately, without crediting any metres.
      let amount=dt
      if(c){
        const {phase,turn}=c
        const until=phase==='feed'?turn.haul:phase==='pull'?turn.end:phase==='lubricate'?turn.offer:c.pair.end
        if(phase==='pull'){
          if(this.isGiver(c)&&c.level>.32&&Math.abs(c.skew)>.25)continue
          // An apprentice's planned snag is already budgeted in this
          // stroke. A player can prevent it or create one on any stroke.
          if(turn.drift){
            if(this.alignment(c)!==undefined&&Math.abs(c.skew)<.21)amount*=(turn.end-turn.haul)/1.12
          }else amount/=1+2.7*c.effort
          if(c.lubed)amount/=.72
        }
        if(phase==='feed')amount/=1+.5*Math.abs(c.skew)
        // Land exactly on the next handover to keep every cue reachable.
        const gap=until-t
        if(gap>0&&amount>=gap)amount=gap+1e-9
      }
      time+=amount
    }
    return time
  }
}
