import {gravity,substeps,type ContactFrame} from './physics'
import * as T from 'three'
import {NodeMaterial,type Node} from 'three/webgpu'
import {attribute,cameraProjectionMatrix,cos,dot,float,instanceIndex,max,modelViewMatrix,positionGeometry,
  sin,smoothstep,uv,varying,vec2,vec4,viewportSize,wgslFn} from 'three/tsl'
import {usingWebGPU} from './graphics'
import {type Bond, type Loss, grain} from './fracture'
import {flake} from './flake'

// Flood only cells that were actually lost on this blow. A clay flake
// cannot cross a bed joint, an empty bore, or the end of a lattice row.
export function fragments(wall:Bond,loss:Loss,radius:number){
  const groups:{cells:number[],mortar:boolean,detached:boolean}[]=[]
  const row=wall.nx*32
  for(const detached of [true,false]){
    const left=new Set(detached?loss.detached:loss.crushed)
    // A cut foam seam releases no hard mortar shards. The tightly
    // interlocked vertical returns are ceramic.
    if(wall.upright)for(const key of left)if(wall.foam(Math.floor(key/row)))left.delete(key)
    for(const start of left){
      const mortar=!wall.upright&&wall.mortar((start>>>5)%wall.nx,Math.floor(start/row))
      const limit=detached?1200:groups.length%3===1?6:Math.max(32,Math.round(128*radius/.038))
      const cells=[start]
      left.delete(start)
      const take=(key:number)=>{
        if(cells.length>=limit||!left.has(key))return
        if(!wall.upright&&wall.mortar((key>>>5)%wall.nx,Math.floor(key/row))!==mortar)return
        left.delete(key)
        cells.push(key)
      }
      for(let j=0;j<cells.length&&cells.length<limit;j++){
        const key=cells[j],x=(key>>>5)%wall.nx
        if((key&31)!==0)take(key-1)
        if((key&31)!==31)take(key+1)
        if(x)take(key-32)
        if(x<wall.nx-1)take(key+32)
        take(key-row);take(key+row)
      }
      groups.push({cells,mortar,detached})
    }
  }
  return groups
}

export type RubbleFrame={wall:Bond,contacts?:ContactFrame,matrix:T.Matrix4}
interface Body {
  frame:RubbleFrame
  geometry:number
  instance:number
  vertices:Float32Array
  position:T.Vector3
  velocity:T.Vector3
  rotation:T.Quaternion
  landing:T.Quaternion
  spin:T.Vector3
  rest:boolean
  floor:boolean
  surface:number
  below:number
  radius:number
  volume:number
  footprint:T.Vector3
}

function translucent(){
  const mat=new NodeMaterial()
  mat.transparent=true
  mat.depthWrite=mat.fog=false
  return mat
}

// WebGPU point primitives have a fixed size of one pixel. Expand a quad at
// each centre in clip space to preserve the original projected diameter.
export function dustCloud(legacy:T.ShaderMaterialParameters){
  if(!usingWebGPU())return new T.Points(new T.BufferGeometry(),new T.ShaderMaterial(legacy))
  const plane=new T.PlaneGeometry(),geometry=new T.InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.setAttribute('uv',plane.attributes.uv)
  geometry.instanceCount=0
  const project=wgslFn<[Node,Node,Node,Node,Node,Node]>(`
    fn dustPosition(centre:vec3f,corner:vec2f,diameter:f32,view:mat4x4f,projection:mat4x4f,viewport:vec2f)->vec4f{
      let eye=view*vec4f(centre,1.);
      let clip=projection*eye;
      let pixels=clamp(530.*diameter*projection[1].y/max(.05,-eye.z),1.,200.);
      return vec4f(clip.xy+corner*(2.*pixels*clip.w)/viewport,clip.zw);
    }`)
  const mat=translucent()
  mat.vertexNode=project(attribute('centre','vec3'),positionGeometry.xy,attribute('diameter','float'),
    modelViewMatrix,cameraProjectionMatrix,viewportSize)
  const p=uv().mul(vec2(2,-2)).add(vec2(-1,1))
  const phase=varying(float(instanceIndex).mul(.65))
  const wave=sin(p.x.mul(8).add(phase)).mul(cos(p.y.mul(11).sub(phase)))
  const body=max(dot(p,p).oneMinus(),0)
  const alpha=varying(attribute<'float'>('strength','float')).mul(body).mul(body).mul(wave.mul(.17).add(.83))
  mat.fragmentNode=vec4(.76,.49,.32,alpha)
  return new T.Mesh(geometry,mat)
}

export function contactShadow(){
  if(usingWebGPU()){
    const mat=translucent(),p=uv().mul(2).sub(1)
    mat.toneMapped=false
    mat.fragmentNode=vec4(.023,.016,.012,smoothstep(.17,1,dot(p,p)).oneMinus().mul(.67))
    return mat
  }
  return new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 p;
      void main(){
        p=uv*2.-1.;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 p;
      void main(){
        gl_FragColor=vec4(.023,.016,.012,.67*(1.-smoothstep(.17,1.,dot(p,p))));
        #include <colorspace_fragment>
      }`
  })
}

// Large fragments keep their own surface. One bounded batch shares a draw
// between moving and settled plates, with no new mesh objects per impact.
const limit=72, capacity=196608
export class Plates {
  private material=new T.MeshStandardMaterial({vertexColors:true,roughness:.94,flatShading:true})
  private batch=new T.BatchedMesh(limit,capacity,0,this.material)
  private items:Body[]=[]
  private contact=new T.InstancedMesh(new T.PlaneGeometry().rotateX(-Math.PI/2),contactShadow(),limit)
  private shade=new T.Matrix4()
  private base=new T.Vector3()
  private matrix=new T.Matrix4()
  private spin=new T.Quaternion()
  private angle=new T.Euler()
  private serial=0
  private used=0
  private moving=false
  private seed=0
  constructor(group:T.Object3D){
    this.batch.name='Broken brick faces and detached webs'
    this.batch.raycast=()=>{}
    this.batch.castShadow=this.batch.receiveShadow=true
    this.batch.frustumCulled=false
    this.batch.sortObjects=false
    this.batch.perObjectFrustumCulled=false
    // Initialise the batch and shader alongside the player tools.
    const empty=new T.BufferGeometry()
    for(const k of ['position','normal','color'])empty.setAttribute(k,new T.BufferAttribute(new Float32Array(9),3))
    this.batch.addGeometry(empty)
    empty.dispose()
    this.contact.count=0
    this.contact.name='Ambient contact · broken faces'
    this.contact.raycast=()=>{}
    this.contact.frustumCulled=false
    group.add(this.batch,this.contact)
  }
  private random(){return grain(++this.serial,this.seed,761)}
  reset(){
    for(const item of this.items)this.batch.deleteGeometry(item.geometry)
    this.items.length=this.used=this.serial=this.contact.count=0
    this.moving=false
  }
  emit(cells:number[],mortar:boolean,rear:boolean,frame:RubbleFrame,side=0){
    this.moving=true
    this.seed=frame.wall.seed
    const piece=flake(frame.wall,cells,mortar)
    const shape=piece.geometry, vertices=shape.attributes.position.array as Float32Array
    const n=vertices.length/3, batch=this.batch
    while(this.items.length>=limit||this.used+n>capacity-3){
      const oldest=this.items.shift()!
      batch.deleteGeometry(oldest.geometry)
      this.used-=oldest.vertices.length/3
    }
    if(batch.unusedVertexCount<n)batch.optimize()
    const geometry=batch.addGeometry(shape),instance=batch.addInstance(geometry)
    this.used+=n
    const d=shape.boundingBox!.getSize(new T.Vector3())
    const radius=shape.boundingSphere!.radius+shape.boundingSphere!.center.length()
    const position=piece.center, direction=rear?-1:1
    if(side)position.x=side*(frame.wall.width/2+radius+.004)
    else position.z=(rear?-frame.wall.depth:0)+direction*(radius+.014)
    position.y=Math.max(radius,position.y)
    const velocity=new T.Vector3((this.random()-.5)*.81,this.random()*.54-.21,direction*(.58+.59*this.random()))
    if(side)velocity.set(side*Math.abs(velocity.z),velocity.y,velocity.x)
    const rotation=new T.Quaternion()
    const yaw=(this.random()-.5)*Math.PI
    const landing=new T.Quaternion().setFromEuler(this.angle.set(
      d.z<Math.min(d.x,d.y)?(this.random()<.5?1:-1)*Math.PI/2:0,
      yaw,d.x<Math.min(d.z,d.y)?Math.PI/2:0,'YXZ'))
    const footprint=new T.Vector3(d.x<Math.min(d.z,d.y)?d.y:d.x,yaw,d.z<Math.min(d.x,d.y)?d.y:d.z)
    const spin=new T.Vector3(this.random()-.5,this.random()-.5,this.random()-.5).multiplyScalar(3.2)
    this.items.push({frame,geometry,instance,vertices,position,velocity,rotation,spin,landing,radius,rest:false,floor:false,surface:0,below:0,volume:piece.volume,footprint})
    batch.setMatrixAt(instance,this.matrix.makeTranslation(position).premultiply(frame.matrix))
    shape.dispose()
  }
  update(dt:number,wake:boolean){
    if(!this.moving&&!wake)return
    this.moving=false
    const steps=substeps(dt), h=dt/steps
    let shades=0
    for(const b of this.items){
      if(wake)b.rest=false
      const {position:p,rotation:q,velocity:v,spin:s}=b
      const active=!b.rest
      for(let k=0;k<steps&&!b.rest;k++){
        const previous=p.y-b.below
        v.y-=gravity*h
        p.addScaledVector(v,h)
        q.multiply(this.spin.setFromEuler(this.angle.set(s.x*h,s.y*h,s.z*h))).normalize()
        if(b.floor)q.slerp(b.landing,1-Math.exp(-h*12))
        // The entire rotated vertex cloud determines the final bearing point.
        const m=this.matrix.makeRotationFromQuaternion(q).elements, a=b.vertices
        let support=0
        for(let i=0;i<a.length;i+=3)support=Math.max(support,-m[1]*a[i]-m[5]*a[i+1]-m[9]*a[i+2])
        b.below=support
        b.surface=b.frame.contacts?.hit(p,v,b.radius*.65,support,previous)??0
        b.floor=p.y<=b.surface+support
        if(!b.floor)continue
        p.y=b.surface+support
        v.y=Math.max(0,-v.y*.19)
        v.x*=.71;v.z*=.71;s.multiplyScalar(.57)
        if(v.lengthSq()<.0006&&q.angleTo(b.landing)<.012)b.rest=true
      }
      if(!b.rest)this.moving=true
      if(active)this.batch.setMatrixAt(b.instance,this.matrix.makeRotationFromQuaternion(q).setPosition(p).premultiply(b.frame.matrix))
      if(b.floor){
        const {x,y,z}=b.footprint
        this.shade.makeRotationY(y).scale(this.base.set(x*1.52,1,z*1.52)).setPosition(p.x,b.surface+.001,p.z)
        this.contact.setMatrixAt(shades++,this.shade.premultiply(b.frame.matrix))
      }
    }
    this.contact.count=shades
    if(shades)this.contact.instanceMatrix.needsUpdate=true
  }
  dispose(){
    this.contact.removeFromParent()
    this.contact.material.dispose()
    this.contact.geometry.dispose()
    this.contact.dispose()
    this.batch.removeFromParent()
    this.batch.dispose()
    this.material.dispose()
  }
}
