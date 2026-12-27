import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {pencilRotation,writingTilt} from './clipboard-grip'

const down=new T.Vector3(0,-1,0),base=writingTilt(new T.Quaternion(),-.13,.26)
const shaft=new T.Vector3(0,1,0).applyQuaternion(pencilRotation).applyQuaternion(base)
const grip=new T.Quaternion().setFromAxisAngle(down,-.52)
  .multiply(new T.Quaternion().setFromUnitVectors(shaft,down)).multiply(base)

// The spring leaves wrap the sides of the hexagon, leaving the front open.
// Both clips and the resting pencil share the same mounting frame.
export class PencilDock {
  readonly mount=new T.Group()
  readonly hand=new T.Vector3()
  readonly wrist=new T.Quaternion()
  readonly nib=new T.Vector3()
  readonly tilt=new T.Quaternion()
  private seat=new T.Vector3()
  private parked=new T.Quaternion()
  private rest=new T.Vector3()
  private pickup=0
  private shaftScale=1
  lengthScale=1
  private spread:T.Mesh[]=[]
  private width=0
  private height=0
  constructor(){
    const black=new T.MeshStandardMaterial({color:0x263230,roughness:.72})
    const brass=new T.MeshStandardMaterial({color:0xbd8b42,metalness:.69,roughness:.34,side:T.DoubleSide})
    const steel=new T.MeshStandardMaterial({color:0xaeb4ad,metalness:.65,roughness:.32})
    this.mount.name='Pencil carrier · twin spring clips'
    const part=(geo:T.BufferGeometry,mat:T.Material,x:number,y:number,z:number)=>{
      const mesh=new T.Mesh(geo,mat)
      mesh.position.set(x,y,z)
      mesh.castShadow=mesh.receiveShadow=true
      this.mount.add(mesh)
      return mesh
    }
    const rows=[.059,-.046],sides=[-1,1]
    part(mergeGeometries(rows.map(y=>new RoundedBoxGeometry(.019,.026,.0048,3,.002)
      .translate(0,y,.0001))),black,0,0,0)
    part(mergeGeometries(rows.flatMap(y=>sides.map(s=>new T.CylinderGeometry(.0019,.0021,.001,18)
      .rotateX(Math.PI/2).translate(.006*s,y+.009*s,.0026)))),steel,0,0,0)
    for(const s of sides){
      const jaws=rows.flatMap(y=>[
        new T.CylinderGeometry(.00655,.00655,.012,24,1,true,s>0?.87:Math.PI,Math.PI-.87).translate(0,y,.00885),
        new T.CylinderGeometry(.001,.001,.012,12).translate(.00552*s,y,.0131)
      ])
      this.spread.push(part(mergeGeometries(jaws),brass,0,0,0))
    }
  }
  fit(w:number,h:number){
    // Even on a very short sheet the holder stays on the left rail.
    // Use a short pencil there so neither the tip nor the eraser covers a button.
    if(!w||!h||w===this.width&&h===this.height)return
    this.width=w;this.height=h
    this.shaftScale=T.MathUtils.clamp((h-.014)/.176,.48,1)
    this.mount.position.set(-w/2+.0015,0,0)
    this.mount.scale.y=this.shaftScale
    this.seat.set(0,.088*this.shaftScale,.00885).add(this.mount.position)
    this.parked.multiplyQuaternions(this.mount.quaternion,grip)
    this.rest.set(-w/2-.052,-h/2-.061,.041)
  }
  reset(){this.pickup=0}
  get ready(){return this.pickup>=.97}
  pose(dt:number,writing:boolean,turning:boolean,tip:T.Vector3,tilt:T.Quaternion,reduced:boolean){
    const wasHeld=this.pickup>.5
    if(turning)writing=wasHeld
    this.pickup=reduced?Number(writing):T.MathUtils.clamp(this.pickup+dt*(writing?5.8:-4.3),0,1)
    const lift=T.MathUtils.smoothstep(this.pickup,.34,1)
    const reach=T.MathUtils.smoothstep(this.pickup,0,.34)
    const flex=.0014*Math.sin(Math.PI*T.MathUtils.smoothstep(this.pickup,.32,.49))
    for(let i=0;i<this.spread.length;i++){
      this.spread[i].position.x=(i===0?-1:1)*flex
    }
    this.lengthScale=T.MathUtils.lerp(this.shaftScale,1,lift)
    this.nib.lerpVectors(this.seat,tip,lift)
    this.nib.z+=.063*Math.sin(lift*Math.PI)
    this.tilt.slerpQuaternions(this.parked,tilt,lift)
    if(turning){
      this.hand.copy(tip);this.wrist.copy(tilt)
    }else{
      this.hand.lerpVectors(this.rest,this.nib,reach)
      this.hand.z+=.039*Math.sin(reach*Math.PI)
      this.wrist.slerpQuaternions(base,this.tilt,reach)
    }
  }
}
