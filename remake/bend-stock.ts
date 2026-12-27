import * as T from 'three'
import {loosePipe} from './installation'
import {release} from './site-kit'
import {SlabShade} from './slab-shade'
import {pipeFinish} from './tool-finish'
import type {Grip} from './tools'
import type {CrewPose} from './crew-task'

// A 420 mm blank forms a quarter circle with a 90 mm centreline radius.
// Both tails stay straight and the tube never grows during the bend.
const radius=.09,halfArc=radius*Math.PI/4,length=.42
// Straight tails only need rings beside the cut ends and printed stripes.
// Retain the full 7 mm sampling density across the entire curved section.
const path=Array.from({length:61},(_,i)=>new T.Vector3((i/60-.5)*length,0,0))
  .filter((_,i)=>i<=5||i>=54||Math.abs(i-30)<=11)
const axis=new T.Vector3(0,0,1)
function grip():Grip{
  return {p:new T.Vector3(),q:new T.Quaternion(),pose:'auxiliary',thickness:.010}
}
function curve(x:number,k:number,out:T.Vector3){
  const u=Math.min(Math.abs(x),halfArc),tail=Math.abs(x)-u
  const side=Math.sign(x),a=k*u,c=Math.cos(a),s=Math.sin(a)
  out.set(side*((k?s/k:u)+tail*c),(k?(c-1)/k:0)-tail*s,0)
  return -side*a
}

// Independent geometry per apprentice. The same cross section, bevel and
// open bore are used for inventory and for the installed conduit.
export class BendProp {
  readonly id='bendStock'
  readonly root=loosePipe(path,false)
  readonly right=grip()
  readonly left=grip()
  readonly end=new T.Vector3()
  private mesh=this.root.children[0] as T.Mesh
  private blank=this.mesh.geometry.attributes.position.array.slice()
  private normals=this.mesh.geometry.attributes.normal.array.slice()
  private center=new T.Vector3()
  private last=-1
  constructor(){
    this.root.name='Apprentice / forming 20 mm PVC'
    pipeFinish(this.mesh.material as T.MeshStandardMaterial)
    this.mesh.frustumCulled=false
  }
  form(amount:number){
    if(this.last===amount)return
    this.last=amount
    const k=amount/radius,g=this.mesh.geometry,pos=g.attributes.position,n=g.attributes.normal
    // All vertices on a ring share their centreline and tangent except
    // the obliquely cut lips, which retain their individual coordinates.
    let previous=NaN,c=1,s=0
    for(let i=0;i<pos.count;i++){
      const j=3*i
      if(previous!==this.blank[j]){
        previous=this.blank[j]
        const a=curve(previous,k,this.center)
        c=Math.cos(a);s=Math.sin(a)
      }
      const y=this.blank[j+1],nx=this.normals[j],ny=this.normals[j+1]
      pos.setXY(i,this.center.x-s*y,this.center.y+c*y)
      n.setXY(i,c*nx-s*ny,s*nx+c*ny)
    }
    pos.needsUpdate=n.needsUpdate=true
    for(const side of [-1,1]){
      const hand=side>0?this.right:this.left
      const angle=curve(side*.143,k,hand.p)
      hand.q.setFromAxisAngle(axis,angle+side*Math.PI/2)
    }
  }
  animate(p:CrewPose){
    this.form(T.MathUtils.smoothstep(p.phase,.13,.79))
    return this
  }
  dispose(){this.root.removeFromParent();release(this.root)}
}

export function bendPose(worker:number):CrewPose{
  const x=1.53,z=.88+(worker===1?-.82:worker===2?.82:0)
  return {x,z,yaw:-Math.PI/2,target:new T.Vector3(x+.49,1.22,z),phase:0,gang:1,angle:0,action:'bendStock',tool:'bendStock'}
}

// Trace the two straight tails and curved section of each bottom piece.
// Higher layers darken the contact without creating another shadow mesh.
function elbowShade(shade:SlabShade,count:number){
  const first=new T.Vector3(),last=new T.Vector3()
  shade.begin()
  for(let i=0;i<Math.min(3,count);i++){
    const layers=1+Math.floor((count-i-1)/3),z=.54+.305*i
    curve(-length/2,1/radius,first)
    for(let n=0;n<=7;n++){
      curve(n===7?length/2:halfArc*(n/3-1),1/radius,last)
      const l=first.distanceTo(last)
      shade.pad(2.17+(first.x+last.x)*.5,z-(first.y+last.y)*.5,.011,l,
        Math.atan2(last.x-first.x,first.y-last.y),.016+.002*layers,.76)
      first.copy(last)
    }
  }
  shade.end()
}

// A single draw for the stacked elbows beside the pipe stock. The exposed
// pile shows the first 36 pieces, additional ones stay in reserve.
export class BendStock {
  count=0
  private rack?:T.InstancedMesh
  private contacts?:SlabShade
  set(scene:T.Scene,count:number){
    this.count=count
    if(!count&&!this.rack)return
    if(!this.rack){
      const shape=new BendProp()
      shape.form(1)
      const pipe=shape.root.children[0] as T.Mesh
      this.rack=new T.InstancedMesh(pipe.geometry,pipe.material,36)
      this.rack.name='Prepared PVC · 20 mm elbows'
      this.rack.castShadow=this.rack.receiveShadow=true
      const m=new T.Matrix4()
      for(let i=0;i<36;i++){
        m.makeRotationX(-Math.PI/2).setPosition(2.17,.011+.0201*Math.floor(i/3),.54+.305*(i%3))
        this.rack.setMatrixAt(i,m)
      }
      this.contacts=new SlabShade(3*8)
      this.rack.add(this.contacts)
      scene.add(this.rack)
    }
    this.rack.count=Math.min(36,count)
    this.rack.visible=count>0
    elbowShade(this.contacts!,this.rack.count)
    this.rack.boundingSphere=null
  }
  take(scene:T.Scene,path:T.Vector3[]){
    if(!this.count||path.length<3)return false
    // A straight run cannot consume an elbow. Measure its change of
    // direction across the bend, ignoring millimetre-scale trace jitter.
    const delta=new T.Vector3(),first=new T.Vector3()
    let last=path[0]
    for(const p of path){
      if(p.distanceToSquared(last)<.04**2)continue
      delta.subVectors(p,last).normalize()
      if(!first.lengthSq())first.copy(delta)
      else if(Math.abs(first.dot(delta))<.26){
        this.set(scene,this.count-1)
        return true
      }
      last=p
    }
    return false
  }
}
