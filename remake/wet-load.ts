import * as T from 'three'
import {wetPaste} from './wet-paste'
import {mortarSurfaceGeometry,mortarReliefAt,MORTAR_DIRECTIONS,MORTAR_RINGS,MORTAR_SEGMENTS} from '../src/systems/MortarAppearance'
import {MortarSlump} from '../src/systems/MortarSlump'
import {createWheelbarrow} from '../src/world/SiteEquipmentModels'
import {wear} from './stock-wear'

export const capacity=114,kgPerLitre=1.9
const {abs,sin,cos,exp}=Math
const {clamp,lerp,smoothstep}=T.MathUtils
export type Scar={x:number,z:number,angle:number,amount:number}
export function cartModel(){
  const m=createWheelbarrow(new T.MeshStandardMaterial({color:0xf2bc2e,map:wear('alloy'),roughness:.65,metalness:.18,side:T.DoubleSide}))
  for(const s of [-1,1]){
    const brace=m.group.getObjectByName('under-tray-spreader-'+s)!
    brace.position.y-=.046
  }
  return m
}

// Shared by interactive transport and the seekable crew sequence. Material
// coordinates move with the cohesive patches while the rim stays on steel.
export class WetLoad{
  readonly material=wetPaste()
  readonly slump=new MortarSlump(0xa770ce)
  private field=new Float32Array(33*49)
  private level=0
  private previousMass=-1
  private shownMass=-1
  private previousRevision=-1
  private previousMark=-1
  private revision=0
  private dents:Scar[]=[]
  private geo=mortarSurfaceGeometry()
  private color=new T.BufferAttribute(new Float32Array(this.geo.attributes.position.count*3),3)
  private contact?:Scar
  private mound=0
  private lift=0
  private depositX=0
  private depositZ=.058
  private fill=1
  constructor(readonly mesh:T.Mesh){
    const old=mesh.material as T.MeshStandardMaterial
    old.bumpMap?.dispose();old.dispose()
    mesh.geometry.dispose()
    mesh.material=this.material
    this.geo.setAttribute('color',this.color)
    mesh.geometry=this.geo
    mesh.castShadow=mesh.receiveShadow=true
  }
  reset(){
    this.slump.reset(0xa770ce)
    this.previousMass=-1;this.dents=[];this.contact=undefined
    this.revision++
  }
  scrape(s:Scar){
    // A fresh groove starts at the contact, then travels with the paste.
    const delta=this.slump.displacement
    this.dents.push({...s,x:s.x-delta.x,z:s.z-delta.y})
    if(this.dents.length>16)this.dents.shift()
    this.revision++
  }
  marks(){return this.dents.map(q=>({...q}))}
  surface(mass:number){
    if(mass===this.previousMass)return
    if(this.previousMass>=0&&mass>this.previousMass)this.slump.replenish(mass-this.previousMass)
    this.previousMass=mass
    this.fill=clamp(mass/14,0,1)
    const f=clamp(mass/capacity,0,1)
    // Invert the flared tray section by volume, with headroom at the lip.
    const volume=(h:number)=>.215*.297*h+(.215*.168+.297*.125)*h*h/2+.125*.168*h*h*h/3
    let lo=0,hi=1
    for(let i=0;i<18;i++){
      const m=(lo+hi)*.5
      if(volume(m)<f*volume(1))lo=m
      else hi=m
    }
    this.level=.44+.248*(lo+hi)*.5-.039*f
  }
  height(x:number,z:number){
    return this.level+.05*z+.72*this.slump.height(x,z)*this.fill
  }
  private furrow(x:number,z:number,d:Scar){
    const u=x-d.x,v=z-d.z
    if(abs(u)>.19||abs(v)>.19)return 0
    const a=cos(d.angle)*u-sin(d.angle)*v,b=sin(d.angle)*u+cos(d.angle)*v
    const across=abs(a+.009*sin(25*b)),shoulder=(across-.058)/.019
    return d.amount*exp(-((b/.12)**4))*(.011*exp(-shoulder*shoulder)-.034*exp(-((across/.045)**2)))
  }
  private sample(x:number,z:number){
    const u=clamp((x/.8+.5)*32,0,31.999),v=clamp((z/1.1+.5)*48,0,47.999)
    const i=Math.floor(u),j=Math.floor(v),n=j*33+i,fx=u-i,fz=v-j,g=this.field
    return lerp(lerp(g[n],g[n+1],fx),lerp(g[n+33],g[n+34],fx),fz)
  }
  show(mass:number,mound=0,contact?:Scar,depositX=0,depositZ=.058,lift=0){
    this.surface(mass)
    this.mesh.visible=mass>.00005
    if(!this.mesh.visible)return
    if(lift===this.lift&&!contact&&!this.contact&&this.previousMark===this.revision&&this.shownMass===mass&&
       this.mound===mound&&this.depositX===depositX&&this.depositZ===depositZ&&this.previousRevision===this.slump.revision)return
    this.lift=lift;this.depositX=depositX;this.depositZ=depositZ
    this.previousMark=this.revision;this.shownMass=mass;this.previousRevision=this.slump.revision
    this.mound=mound;this.contact=contact
    const {position,uv}=this.geo.attributes,{x:dx,y:dz}=this.slump.displacement
    for(let j=0;j<49;j++)for(let i=0;i<33;i++){
      const x=(i/32-.5)*.8,z=(j/48-.5)*1.1
      let h=this.height(x,z)+mound*.076*exp(-(((x-depositX)/.13)**2+((z-depositZ)/.155)**2))
      if(lift){
        const depth=this.level-.44
        const toe=.47-Math.sqrt(depth*1.48)
        const front=.433+.05*z+clamp(.65*(z-toe),0,.273)
        h=lerp(h,front+.18*(h-this.level-.05*z),lift)
      }
      for(const d of this.dents)h+=this.furrow(x-dx,z-dz,d)*this.fill
      if(contact)h+=this.furrow(x,z,contact)*this.fill
      this.field[33*j+i]=h
    }
    const relief=(x:number,z:number)=>.59*mortarReliefAt(x-dx,z-dz)*this.fill
    const vertex=(k:number,x:number,z:number,r:number)=>{
      const h=this.sample(x,z),grain=relief(x,z)
      const top=.709+.05*z
      const y=Math.max(.433+.05*z,top-.5*(top-h+Math.sqrt((top-h)**2+.00034))+grain)
      position.setXYZ(k,x,y,z)
      uv.setXY(k,.5+(x-dx)*1.36,.5+(z-dz)*1.36)
      const crest=clamp((h-this.level-.05*z)*2.1,-.19,.12)
      const aggregate=.065*sin(175*x+67*z)+.039*cos(63*x-244*z)
      const shade=(.925+aggregate*.52+grain*19+crest)*(1-.24*smoothstep(r,.9,1))
      this.color.setXYZ(k,shade*1.04,shade,shade*.95)
    }
    vertex(0,0,0,0)
    for(let i=0;i<MORTAR_SEGMENTS;i++){
      const d=MORTAR_DIRECTIONS[i]
      // Match the pressed inner wall from the rounded bottom to the
      // rolled edge. Slip the last millimetres under the steel.
      const width=(u:number)=>u<.306?.217+.046*u/.306:.263+.074*(u-.306)/.694
      const length=(u:number)=>u<.306?.299+.060*u/.306:.359+.105*(u-.306)/.694
      let lo=0,hi=1.07
      for(let j=0;j<10;j++){
        const mid=(lo+hi)*.5,x=d.x*width(mid),z=d.z*length(mid)
        if(this.sample(x,z)+relief(x,z)>.439+.242*mid+.05*z)lo=mid
        else hi=mid
      }
      const f=(lo+hi)*.5,x=d.x*width(f),z=d.z*length(f)
      for(let j=1;j<=MORTAR_RINGS;j++){
        const r=j/MORTAR_RINGS
        vertex(1+(j-1)*MORTAR_SEGMENTS+i,x*r,z*r,r)
      }
    }
    position.needsUpdate=uv.needsUpdate=this.color.needsUpdate=true
    this.geo.computeVertexNormals();this.geo.computeBoundingSphere()
  }
}
