import * as T from 'three'
import {axleHeight,drumStart,hub,moveDrum,trackHalf,handwheel} from './handling'
import type {PieceBounds} from '../site-kit'
import type {Grip} from '../tools'

const V=T.Vector3,up=new V(0,1,0)
// Keep the original site batches intact. Only the replay splits tyres,
// supply and fixed frame into groups with independent transforms.
export function rollingMixer(parts:T.Group,drum:T.Object3D,charge:T.Object3D){
  const frame=parts.getObjectByName('Mixer · chassis')!
  const axis=new T.Group(),carriage=new T.Group(),supply=new T.Group()
  axis.name='Mixer · axle centre'
  const pivot=new V(-.39,axleHeight,0),centre=pivot.clone().add(frame.position)
  carriage.position.copy(centre).negate()
  parts.add(axis);axis.add(carriage);carriage.add(frame,drum,charge)
  const wheels=[-1,1].map(side=>{
    const axle=new T.Group(),carrier=new T.Group()
    axle.name=side<0?'Mixer · left tyre':'Mixer · right tyre'
    axle.position.copy(pivot);axle.position.z=side*trackHalf
    carrier.position.copy(axle.position).negate()
    axle.add(carrier)
    return {side,axle,carrier}
  })
  // Pivot on the hub of the existing wheel. The stop stays on the frame.
  const wheel=new T.Group(),spokes=new T.Group()
  wheel.name='Mixer · handwheel'
  wheel.position.set(.47,.833,.016)
  spokes.position.copy(wheel.position).negate()
  wheel.add(spokes)
  const originals:T.Mesh[]=[],copies:T.Mesh[]=[]
  for(const mesh of [...frame.children]){
    if(!(mesh instanceof T.Mesh))continue
    const pieces=mesh.userData.pieces as PieceBounds[]
    if(!pieces?.some(p=>p.section))continue
    // Motor switch, dust and iron finish all retain their exact material.
    mesh.visible=false
    originals.push(mesh)
    const groups=new Map<T.Object3D,number[]>()
    for(const {section,start,end} of pieces){
      const target=section==='supply'?supply:section==='tyre-1'?wheels[0].carrier:
        section==='tyre1'?wheels[1].carrier:section==='handwheel'?spokes:frame
      let indices=groups.get(target)
      if(!indices)groups.set(target,indices=[])
      for(let j=start;j<end;j++)indices.push(j)
    }
    for(const [target,indices] of groups){
      const g=new T.BufferGeometry(),a=mesh.geometry.attributes
      for(const key of Object.keys(a)){
        const src=a[key],size=src.itemSize,dst=new Float32Array(size*indices.length)
        for(const [i,index] of indices.entries())for(let j=0;j<size;j++)dst[size*i+j]=src.array[size*index+j]
        g.setAttribute(key,new T.BufferAttribute(dst,size))
      }
      const copy=new T.Mesh(g,mesh.material)
      copy.castShadow=copy.receiveShadow=true;copy.name=mesh.name
      target.add(copy);copies.push(copy)
    }
  }
  frame.add(supply,wheel,...wheels.map(w=>w.axle))
  const coil=new T.Group(),rubber=new T.MeshStandardMaterial({color:0x282625,roughness:.71})
  const cord=new T.TorusGeometry(.117,.0075,8,36)
  for(let i=0;i<3;i++){
    const loop=new T.Mesh(cord,rubber)
    loop.position.set(-.586-.015*i,.565,.025)
    loop.rotation.y=Math.PI/2;loop.castShadow=true;coil.add(loop)
  }
  frame.add(coil)
  return {
    seek(t:number){
      const r=moveDrum(t)
      axis.position.set(centre.x+r.ax-hub.x+.39,centre.y,centre.z+r.az-hub.z)
      axis.rotation.set(0,r.yaw,r.tilt,'YXZ')
      for(const w of wheels)w.axle.rotation.z=r.spin(w.side)
      supply.visible=t<drumStart
      coil.visible=!supply.visible
      const turn=handwheel(t)
      wheel.rotation.x=turn.turn
      axis.updateWorldMatrix(true,true)
      if(turn.engaged){
        // Right glove on the crank, left glove guiding the opposite rim.
        // Both move with the wheel, including the return to its stop.
        const grasp=(p:T.Vector3,along:T.Vector3,thickness:number,roll:number):Grip=>({
          p:spokes.localToWorld(p),pose:'auxiliary',thickness,roll,
          q:new T.Quaternion().setFromUnitVectors(up,along.transformDirection(spokes.matrixWorld))
        })
        // Thumb towards the rim. The handle is parallel to the axle,
        // so the fist translates with it while the spindle rolls inside.
        const tilt=-turn.turn
        return [grasp(new V(.519,.751,-.151),new V(-1,0,0),.016,1.66-.08*Math.sin(tilt*Math.PI)+.10*tilt*tilt),
          grasp(new V(.47,.915,.183),new V(0,.167,-.082),.012,1.48+.38*tilt)]
      }
      // Use the two sides of the locked tipping wheel at the free end.
      // No new handle. The hands, chassis and tyres share one rigid pivot.
      return [1,-1].map(s=>{
        const a=s*1.12
        const p=frame.localToWorld(new V(.47,.833+.186*Math.cos(a),.016-.186*Math.sin(a)))
        const tangent=new V(0,Math.sin(a),Math.cos(a)).transformDirection(frame.matrixWorld)
        return {p,q:new T.Quaternion().setFromUnitVectors(up,tangent),pose:'auxiliary',thickness:.012} as Grip
      })
    },
    restore(){
      for(const mesh of originals)mesh.visible=true
      for(const mesh of copies){mesh.removeFromParent();mesh.geometry.dispose()}
      for(const w of wheels)w.axle.removeFromParent()
      supply.removeFromParent();wheel.removeFromParent();coil.removeFromParent();cord.dispose();rubber.dispose()
      parts.add(frame,drum,charge);axis.removeFromParent()
    }
  }
}
