import {Euler,MathUtils,Quaternion,Vector3} from 'three'
import type {ToolInput,WorkingTool} from './tools'

const {damp,clamp,smoothstep}=MathUtils

// The player's stride is a distance integral, shared with the eye and feet.
// Filter the amount of weight transfer, never integrate a second walk cycle.
export class CarryMotion {
  private weight=0
  private side=0
  private ahead=0
  private pivot=new Vector3()
  private rotation=new Quaternion()
  private turn=new Euler(0,0,0,'YXZ')
  swing=0
  rise=0

  advance(dt:number,s:ToolInput){
    const speed=s.grounded?clamp(s.moving,0,1.8):0
    const weight=Math.min(1,speed)+.48*Math.max(0,speed-1)
    this.weight=damp(this.weight,weight*(1-.23*s.crouch),speed?14:19,dt)
    this.side=damp(this.side,speed?clamp(s.lateral??0,-1.6,1.6):0,11,dt)
    this.ahead=damp(this.ahead,speed?clamp(s.forward??speed,-1.6,1.6):0,11,dt)
    const phase=s.stride??0
    this.swing=Math.sin(phase-.24)*this.weight
    this.rise=Math.sin(2*phase-.48)*this.weight
  }

  apply(item:WorkingTool,s:ToolInput,down:number,pressure:number){
    const id=s.tool,hammer=id==='hammer',stock=id==='pvc'
    const heavy=hammer||id==='shovel'||stock
    const loaded=(id==='shovel'&&s.sand)||(id==='trowel'&&s.loaded)
    const power=hammer||id==='grinder'||id==='drill'||id==='driver'
    const precise=stock&&s.seat||id==='trowel'&&(s.flick??-1)>=0||power&&s.use&&s.distance<=.86||
      id==='cutter'&&(s.use||s.pulse>0)&&s.distance>=.22&&s.distance<=.675
    // The contact solver owns the bit while braced. The arms can still
    // shift weight around it, without introducing false strikes or recoil.
    const free=hammer?(s.contactPose?.cuttingFace?0:smoothstep(s.distance,1.30,1.60)):1
    // Ease into a steady hold while spraying or operating a tool in the
    // air. At a live contact even a first-frame offset could miss the cut.
    const steady=precise?0:1-pressure*(power?.45:.82)
    const amount=(1-down)*free*steady*(loaded?.55:heavy?.81:item.left?.9:1)
    if(!amount||this.weight<.0001)return
    const root=item.root
    const phase=s.stride??0,lag=heavy?.58:.32
    const cross=Math.sin(phase-lag)*this.weight
    const lift=Math.sin(2*phase-lag-.18)*this.weight
    const rock=Math.cos(2*phase-lag)*this.weight
    const twist=amount*(stock?.25:heavy?.74:1)
    // Rotate about the hands. A long blade or pipe must not drag the
    // wrists through an arc about its distant working end.
    this.pivot.copy(item.right.p)
    if(item.left)this.pivot.lerp(item.left.p,.42)
    this.pivot.applyQuaternion(root.quaternion)
    this.turn.set((.027*rock-.013*this.ahead)*twist,
      (.035*cross+.017*this.side)*twist,(-.042*this.swing+.025*this.side)*twist,'YXZ')
    this.rotation.setFromEuler(this.turn)
    root.position.add(this.pivot)
    root.quaternion.premultiply(this.rotation)
    root.position.sub(this.pivot.applyQuaternion(this.rotation))
    root.position.x+=amount*(.029*this.swing-.012*this.side)
    root.position.y+=amount*(.019*lift-.01*Math.max(0,this.weight-1))
    root.position.z+=amount*(.014*rock+.006*this.ahead+.011*cross*this.side)
  }
}
