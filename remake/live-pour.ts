import * as T from 'three'
import {gravity} from './physics'
import type {Barrow} from './barrow'

const sides=14, stride=sides+1, limit=72
type Parcel={p:T.Vector3,v:T.Vector3,litres:number,age:number,flow:number,inside?:boolean}

// The visible stream follows the same finite parcels that carry the load.
// Disconnect separate pours instead of stretching a ribbon between them.
export class LivePour {
  private stream:T.Mesh
  private drops:Parcel[]=[]
  private position=new T.BufferAttribute(new Float32Array(stride*limit*3),3)
  private uv=new T.BufferAttribute(new Float32Array(stride*limit*2),2)
  private clock=0
  private tick=0
  constructor(private cart:Pick<Barrow,'catchMortar'|'spillMortar'> & {cargo:{material:T.Material}},scene:T.Scene){
    const g=new T.BufferGeometry(),indices:number[]=[]
    for(let row=1;row<limit;row++)for(let i=0;i<sides;i++){
      const n=row*stride+i
      indices.push(n-stride,n,n+1,n-stride,n+1,n+1-stride)
    }
    const tint=new T.BufferAttribute(new Float32Array(stride*limit*3).fill(1),3)
    g.setIndex(indices);g.setAttribute('position',this.position);g.setAttribute('uv',this.uv);g.setAttribute('color',tint)
    this.stream=new T.Mesh(g,cart.cargo.material)
    this.stream.name='Mixer · live wet mortar'
    this.stream.frustumCulled=this.stream.visible=false
    this.stream.castShadow=this.stream.receiveShadow=true
    scene.add(this.stream)
  }
  save(){
    return this.drops.map(d=>[...d.p.toArray(),...d.v.toArray(),d.litres,d.age,d.flow,d.inside===undefined?-1:+d.inside])
  }
  reset(record?:number[][]){
    this.drops=[]
    this.stream.visible=false;this.clock=this.tick=0
    for(const a of record?.slice(0,limit)??[]){
      if((a.length!==9&&a.length!==10)||!a.every(Number.isFinite)||a[6]<=0||a[6]>.3)continue
      this.drops.push({p:new T.Vector3().fromArray(a),v:new T.Vector3().fromArray(a,3),litres:a[6],age:a[7],flow:a[8],
        inside:a[9]>=0?!!a[9]:undefined})
    }
  }
  get active(){return !!this.drops.length}
  step(dt:number,lip:T.Vector3,flow:number,available:number){
    this.tick+=dt
    let emitted=0
    const h=1/120
    while(this.tick>=h){
      this.tick-=h;this.clock+=h
      for(let i=this.drops.length-1;i>=0;i--){
        const d=this.drops[i]
        d.age+=h
        d.v.y-=gravity*h
        d.p.addScaledVector(d.v,h)
        if(this.cart.catchMortar(d.p,d.litres,d))this.drops.splice(i,1)
        else if(d.p.y<.03||d.age>.55){
          this.cart.spillMortar(d.p,d.litres)
          this.drops.splice(i,1)
        }
      }
      const litres=Math.min(available-emitted,h*5.8*flow)
      if(litres>0){
        const p=lip.clone(),v=new T.Vector3(.05*Math.sin(this.clock*9),-.11,-1.95-.52*flow)
        this.drops.push({p,v,litres,age:0,flow})
        emitted+=litres
      }
      if(!this.active&&(!flow||emitted>=available)){this.tick%=h;break}
    }
    this.draw()
    return emitted
  }
  private draw(){
    const n=this.drops.length,g=this.stream.geometry
    this.stream.visible=n>1
    if(n<2)return
    for(let j=0;j<n;j++){
      const {p,v,age,flow}=this.drops[j],speed=v.length(),phase=(this.clock-age)*46
      const gap=j&&this.drops[j-1].age-age>.02||j<n-1&&age-this.drops[j+1].age>.02
      const r=gap?0:Math.sqrt(flow*.0058/(Math.PI*speed))*(1+.18*Math.cos(phase)+.10*Math.sin(phase*2.7))
      for(let i=0;i<=sides;i++){
        const a=i*Math.PI*2/sides,k=j*stride+i
        const radius=r*(1+.17*Math.sin(3*a+phase)+.10*Math.sin(5*a-phase*1.3))
        const b=Math.sin(a)*radius*.76/speed
        this.position.setXYZ(k,p.x+Math.cos(a)*radius*1.35,p.y-v.z*b,p.z+v.y*b)
        this.uv.setXY(k,i/sides*.26,(age-this.clock)*3)
      }
    }
    g.setDrawRange(0,(n-1)*sides*6)
    this.position.needsUpdate=this.uv.needsUpdate=true
    g.computeVertexNormals()
  }
}
