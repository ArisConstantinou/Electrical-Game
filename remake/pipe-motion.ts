import {Euler,MathUtils,Vector3,type Mesh} from 'three'
import {makePipeBend} from './pipe-bend'
import {cutStroke,makePipeCut} from './pipe-cut'
import type {ToolInput,WorkingTool} from './tools'

export const pipeGrips=[
  {name:'Side grip',cutter:[.047,-.008,.380,-.61,2.47,.16],spring:[0,-.078,.443,.03,.03,.015],roll:.10},
  {name:'Diagonal',cutter:[.064,-.024,.398,-.70,2.12,0],spring:[-.012,-.066,.465,-.09,.24,.39],roll:1.26},
  {name:'Low brace',cutter:[.066,-.025,.402,-.74,2.28,-.12],spring:[.019,-.108,.421,.16,-.25,-.28],roll:1.55}
]
const {smoothstep,damp}=MathUtils
// A choice made for the former two-hand pose should not override Low brace.
export const gripKey=(id:string)=>id==='cutter'?'wire.grip.cutter.single':'wire.grip.'+id
export function preferredGrip(id:string){
  const fallback=id==='cutter'?2:0
  if(typeof window==='undefined')return fallback
  try{
    const index=Number(localStorage.getItem(gripKey(id))??fallback)
    if(Number.isInteger(index)&&pipeGrips[index])return index
  }catch{/* Storage is optional in private windows and rig tests. */}
  return fallback
}
export class PipeMotion{
  choice=0
  onSnip?:()=>void
  onOffcut?:(tip:Mesh)=>void
  private detached=false
  private tip?:Mesh
  private form?:ReturnType<typeof makePipeBend>
  private cut?:ReturnType<typeof makePipeCut>
  private elapsed=-1
  private bend=0

  reset(){
    this.cut?.(-1)
    this.detached=false
    this.elapsed=-1
    this.bend=0
  }

  // The cut halves, deformable stock and exposed end windings are created
  // once, before the loader submits their textures and vertex buffers.
  prepare(id:string,tool:WorkingTool){
    if(id==='spring')this.form??=makePipeBend(tool)
    if(id==='cutter'&&!this.cut){
      this.cut=makePipeCut(tool)
      this.cut(-1)
      this.tip=tool.root.getObjectByName('PVC-U · offcut') as Mesh
    }
  }

  mount(id:string,tool:WorkingTool){
    this.prepare(id,tool)
    this.reset()
    this.choice=preferredGrip(id)
    if(id==='cutter')tool.right.q.setFromEuler(new Euler(0,-1.62,.025,'YXZ'))
  }

  // Resolve the grip and wall clearance before transferring the cut end.
  release(){
    if(!this.onOffcut||!this.tip||this.detached||this.elapsed<cutStroke.through)return
    this.detached=true
    this.onOffcut(this.tip)
  }

  // A successful tap finishes the stroke even after input is released.
  advance(s:ToolInput,dt:number,pressure:number){
    if(s.tool==='cutter'){
      if(s.cutPipe){this.elapsed=0;this.detached=false}
      else if(this.elapsed>=0){
        const before=this.elapsed
        this.elapsed+=dt
        if(before<cutStroke.through&&this.elapsed>=cutStroke.through)this.onSnip?.()
        if(this.elapsed>=cutStroke.end)this.elapsed=-1
      }
      if(this.elapsed<0)return .08+.11*pressure
      const {seated,closed,reopen,end}=cutStroke
      return .08+.92*smoothstep(this.elapsed,seated,closed)*(1-smoothstep(this.elapsed,reopen,end))
    }
    // Only the work simulation can load a pipe. The loose spring can
    // still flex in the air or relax after the pipe is withdrawn.
    const target=s.bendPipe||(!Number.isFinite(s.distance)&&s.use?.45*pressure:0)
    this.bend=target>=this.bend?Math.min(target,this.bend+dt*3.4):damp(this.bend,target,10,dt)
    if(this.bend<.001)this.bend=0
    return pressure
  }

  pose(id:'spring'|'cutter',position:Vector3,rotation:Euler,narrow:number,sway:number,drop:number,close:number){
    const [x,y,z,pitch,yaw,roll]=pipeGrips[this.choice][id]
    const lift=id==='spring'?this.bend*.025:0
    // Keep both hands visible in portrait without shrinking the tool.
    const side=id==='cutter'?.032:0
    position.set(x+sway-side*narrow,y+lift,-z-.27*narrow)
    if(id==='cutter'){
      // Roll the whole grip with the palm. The fork can stay on target
      // with the knuckles above the wrist and the elbow below the eye.
      rotation.set(pitch+close*.21+drop*.65,yaw-.57*close,roll-.06*close+.11*drop,'ZXY')
    }else{
      rotation.set(pitch-.14*this.bend+drop*.6,yaw,roll,'ZYX')
    }
  }

  update(tool:WorkingTool,s:ToolInput,pressure:number){
    if(s.tool==='spring')this.form!(this.bend,pipeGrips[this.choice].roll,(s.bendPipe??0)>0)
    else{
      tool.action(s,pressure)
      tool.right.p.x-=.004*(1-pressure)
      this.cut!(this.elapsed)
      if(this.onOffcut&&this.tip&&this.elapsed>=cutStroke.through){
        this.tip.visible=false
        this.tip.position.copy(tool.end)
        this.tip.quaternion.identity()
      }
    }
  }

}
