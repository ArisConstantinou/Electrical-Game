import * as T from 'three'
import {conduitMaterial} from './pipe-bend'
import type {Grip,WorkingTool} from './tools'

const {smoothstep}=T.MathUtils
const radius=.010,bore=.00825,hold=.129
// Feed the end axially into the open fork before closing the blade. The
// blade passes the far wall of the tube just before the handles bottom out.
export const cutStroke={seated:.25,through:.375,closed:.40,reopen:.475,end:.735}

// The two open ends meet at the cutting plane. Their UVs share one datum,
// so neither the factory print nor the extrusion lines jump at separation.
function cutLength(start:number,end:number,material:T.MeshStandardMaterial){
  const section=[
    [start,bore+.00015],[start,radius-.00017],[start+.00019,radius],
    [end-.00019,radius],[end,radius-.00017],[end,bore+.00015],
    [end-.0002,bore],[end-.006,bore],[(start+end)/2,bore],
    [start+.006,bore],[start+.0002,bore],[start,bore+.00015]
  ]
  const geo=new T.LatheGeometry(section.map(([d,r])=>new T.Vector2(r,d)),56)
  const {position,uv}=geo.attributes
  const color=new T.BufferAttribute(new Float32Array(position.count*3),3)
  for(let i=0;i<position.count;i++){
    const d=position.getY(i)
    const inner=Math.hypot(position.getX(i),position.getZ(i))<bore+.0001
    const light=inner?.055+.46*Math.exp(-Math.min(d-start,end-d)/.005):1
    color.setXYZ(i,light,light,light)
    uv.setXY(i,inner?0:.5+(d+.044)/.4,1-uv.getX(i))
  }
  geo.setAttribute('color',color)
  geo.rotateY(Math.PI-.78).rotateX(Math.PI/2)
  const part=new T.Mesh(geo,material)
  part.castShadow=part.receiveShadow=true
  part.raycast=()=>{}
  part.visible=false
  return part
}

export function makePipeCut(tool:WorkingTool){
  const {root,end}=tool
  const material=conduitMaterial()
  const stock=cutLength(-.186,0,material),tip=cutLength(0,.046,material)
  stock.name='PVC-U · held length'
  tip.name='PVC-U · offcut'
  root.add(stock,tip)
  // The cutting edge runs through the tool end, perpendicular to local Z.
  const grip:Grip={p:new T.Vector3(),q:new T.Quaternion(),pose:'auxiliary',thickness:radius}
  const inverse=new T.Quaternion(),axis=new T.Vector3(1,0,0)
  const grasp=new T.Euler(Math.PI/2,0,0)
  const shift=new T.Vector3()
  return (time:number)=>{
    if(time<0){
      stock.visible=tip.visible=false
      tool.left=undefined
      return
    }
    stock.visible=tip.visible=true
    tool.left=grip
    inverse.copy(root.quaternion).invert()
    const raise=1-smoothstep(time,0,.17)
    const lower=smoothstep(time,.48,cutStroke.end)
    const away=raise+lower
    const feed=1-smoothstep(time,.15,cutStroke.seated)
    const pull=smoothstep(time,cutStroke.through,.52)
    // Turn the palm on steep approaches, then lower the elbow as the
    // pipe seats so the forearm doesn't obscure the supporting glove.
    const steep=smoothstep(shift.set(0,0,1).applyQuaternion(root.quaternion).y,.22,.52)
    grasp.y=-.32*steep*Math.max(feed,pull)
    grip.q.setFromEuler(grasp)
    // Tuck the stock inward below the frame so it clears nearby side walls.
    // The last part of the feed is axial, through the fork.
    shift.set((.104*away-.078*(1-away))*away,-.428*away,-.008*away).applyQuaternion(inverse)
    stock.position.copy(end).add(shift)
    stock.position.z-=.056*feed+.029*pull
    grip.p.copy(stock.position)
    grip.p.z-=hold
    tip.position.copy(stock.position)
    const fall=Math.max(0,time-cutStroke.through)
    if(fall){
      tip.position.copy(end)
      tip.position.z+=.003+.012*smoothstep(fall,0,.08)
      tip.position.add(shift.set(.16*fall,-4.905*fall*fall,.13*fall).applyQuaternion(inverse))
    }
    tip.quaternion.setFromAxisAngle(axis,fall*6)
  }
}
