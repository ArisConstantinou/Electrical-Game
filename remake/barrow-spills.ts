import * as T from 'three'
import {MortarBed} from './mortar-bed'
import {gravity} from './physics'
import type {World} from './world'

const {cbrt,hypot,sin,cos,min,PI}=Math
const V=T.Vector3
type Parcel={mass:number,p:T.Vector3,v:T.Vector3,stretch:number}
export type SpillSave=number[][]
const maxParcels=240
const radius=(m:number)=>cbrt(m*3/(1900*4*PI))

export class Spills{
  private drops:Parcel[]=[]
  readonly bed:MortarBed
  private index=0
  private up=new V(0,1,0)
  private axis=new V()
  private form=new T.Object3D()
  readonly batch:T.InstancedMesh
  private dirty=false
  private revision=-1
  constructor(private world:World,paste:T.MeshStandardMaterial){
    this.bed=new MortarBed(world,paste)
    const skin=paste.clone()
    skin.vertexColors=false
    const g=new T.IcosahedronGeometry(1,5)
    const p=g.attributes.position
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
      const r=1+.105*sin(6*x+4*y+5*z)+.052*sin(11*x-8*y-9*z)
      p.setXYZ(i,x*r,y*r,z*r)
    }
    g.computeVertexNormals()
    const batch=this.batch=new T.InstancedMesh(g,skin,maxParcels)
    batch.name='Spilled mortar'
    batch.castShadow=batch.receiveShadow=true
    batch.count=0;batch.frustumCulled=false;batch.visible=false
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
    world.scene.add(batch)
  }
  save():SpillSave{
    return this.bed.save().concat(this.drops.map(d=>[d.mass,...d.p.toArray(),...d.v.toArray(),d.stretch,0]))
  }
  reset(record?:SpillSave){
    this.drops=[];this.index=0;this.bed.clear()
    for(const a of record??[]){
      if(!a.every(Number.isFinite))continue
      if(a.length===3){this.bed.restore(a[0],a[1],a[2]);continue}
      if(a.length!==9||a[0]<=0)continue
      const p=new V().fromArray(a,1),v=new V().fromArray(a,4)
      if(a[8])this.bed.impact(p,v,a[0])
      else this.add(a[0],p,v,a[7])
    }
    this.revision=this.world.site.earth.revision
    this.dirty=true;this.draw()
  }
  get kilograms(){return this.drops.reduce((sum,d)=>sum+d.mass,this.bed.kilograms)}
  get flying(){return !!this.drops.length}
  get settling(){return this.bed.active}
  get settled(){return this.bed.occupied}
  add(mass:number,point:T.Vector3,v:T.Vector3,stretch=1){
    if(this.drops.length===maxParcels){
      const a=this.drops.shift()!
      this.bed.impact(a.p,a.v,a.mass)
    }
    this.drops.push({mass,p:point.clone(),v:v.clone(),stretch})
    this.dirty=true
  }
  discharge(kg:number,low:T.Vector3,tray:T.Group,yaw:number,speed:number,lift:number){
    const count=Math.min(9,Math.ceil(kg/.32))
    const a=Math.atan2(low.x/.35,low.z/.483)
    for(let i=0;i<count;i++){
      const n=++this.index
      // Adjacent portions leave across a curved section of the rolled
      // edge. Broaden the fan as the tray loses its load sideways.
      const shift=.118*sin(n*.079)+.081*cos(n*.153)
      const offset=shift+((n*.61803398875)%1-.5)*(lift>.1?.89+.14*cos(n*.23):1.55)
      const sx=sin(a+offset),sz=cos(a+offset)
      const scale=(Math.abs(sx)**(1/.60)+Math.abs(sz)**(1/.60))**(-.60)
      const x=.344*scale*sx,z=.471*scale*sz
      const point=new V(x,.715+.05*z,z).applyMatrix4(tray.matrixWorld)
      const outward=new V(sx*.64,0,sz).normalize().applyQuaternion(tray.quaternion)
      const impulse=.52+.74*lift+.17*sin(n*3.71)+.24*sin(n*.105)
      outward.multiplyScalar(impulse)
      outward.x+=sin(yaw)*speed;outward.z+=cos(yaw)*speed
      outward.y-=.09
      this.add(kg/count,point,outward,1.25+.23*cos(n*2.7))
    }
  }
  contact(ray:T.Ray){return this.bed.contact(ray)}
  collect(point:T.Vector3){
    const kg=this.bed.collect(point)
    this.bed.draw()
    return kg
  }
  step(dt:number){
    const site=this.world.site
    if(site.earth.revision!==this.revision){
      this.revision=site.earth.revision
      this.bed.terrain()
    }
    for(let i=this.drops.length-1;i>=0;i--){
      const d=this.drops[i]
      this.dirty=true
      d.v.y-=gravity*dt
      const x=d.p.x+d.v.x*dt,z=d.p.z+d.v.z*dt
      if(this.bed.blocked(x,d.p.y,z))d.v.x=d.v.z=0
      d.p.addScaledVector(d.v,dt)
      if(d.p.y<=site.ground(d.p.x,d.p.z)+radius(d.mass)){
        this.bed.impact(d.p,d.v,d.mass)
        this.drops.splice(i,1)
      }
    }
    this.bed.step(dt)
  }
  draw(){
    this.bed.draw()
    if(!this.dirty)return
    this.dirty=false
    this.batch.count=this.drops.length;this.batch.visible=this.batch.count>0
    this.drops.forEach((d,i)=>{
      const r=radius(d.mass),stretch=d.stretch+min(.64,hypot(d.v.x,d.v.y,d.v.z)*.18)
      const w=r/Math.sqrt(stretch)
      this.form.position.copy(d.p)
      this.form.scale.set(w,r*stretch,w)
      this.form.quaternion.setFromUnitVectors(this.up,this.axis.copy(d.v).normalize())
      this.form.updateMatrix()
      this.batch.setMatrixAt(i,this.form.matrix)
    })
    this.batch.instanceMatrix.needsUpdate=true
  }
}
