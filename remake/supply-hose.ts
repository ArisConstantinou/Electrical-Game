import * as T from 'three'
import {SlabShade} from './slab-shade'

const rings=44,sides=14
const radial=Array.from({length:sides},(_,i)=>[Math.cos(i*Math.PI*2/sides),Math.sin(i*Math.PI*2/sides)])

// A worker connects the nozzle only at the mixer. Shape the flexible line
// after the gloves and rigid housing have settled. The coupling stays put
// while the handle turns. Each worker owns a small, reusable vertex buffer.
export class SupplyHose {
  readonly geometry=new T.BufferGeometry()
  readonly shade=new SlabShade(16)
  private point=new T.BufferAttribute(new Float32Array((rings+1)*sides*3),3).setUsage(T.DynamicDrawUsage)
  private normal=new T.BufferAttribute(new Float32Array((rings+1)*sides*3),3).setUsage(T.DynamicDrawUsage)
  private knots=Array.from({length:8},()=>new T.Vector3())
  private curve=new T.CatmullRomCurve3(this.knots)
  private path=Array.from({length:rings+1},()=>new T.Vector3())
  private direction=new T.Vector3()
  private u=new T.Vector3()
  private v=new T.Vector3()
  private inv=new T.Matrix4()

  constructor(){
    const index:number[]=[]
    for(let i=0;i<rings;i++)for(let j=0;j<sides;j++){
      const a=i*sides+j,b=i*sides+(j+1)%sides
      index.push(a,b,a+sides,b,b+sides,a+sides)
    }
    this.geometry.setAttribute('position',this.point)
    this.geometry.setAttribute('normal',this.normal)
    this.geometry.setIndex(index)
  }

  update(root:T.Group,feed:T.Vector3){
    root.updateWorldMatrix(true,false)
    this.inv.copy(root.matrixWorld).invert()
    const {knots:k,path,curve,u,v,direction:d,point,normal}=this
    k[0].set(0,-.211,.135)
    k[1].set(0,-.339,.135)
    // Let the line descend beside the right boot, away from the pail and
    // wheel, before turning into the horizontal quick-release socket.
    k[2].set(.284,.275,-.334).add(feed).applyMatrix4(this.inv)
    k[3].set(.174,-.038,-.417).add(feed).applyMatrix4(this.inv)
    k[4].set(.080,-.094,-.406).add(feed).applyMatrix4(this.inv)
    k[5].set(.011,-.065,-.25).add(feed).applyMatrix4(this.inv)
    k[6].set(0,0,-.083).add(feed).applyMatrix4(this.inv)
    k[7].copy(feed).applyMatrix4(this.inv)
    for(let i=0;i<=rings;i++)curve.getPoint(i/rings,path[i])
    u.set(1,0,0)
    for(let i=0;i<=rings;i++){
      const p=path[i]
      d.subVectors(path[Math.min(i+1,rings)],path[Math.max(0,i-1)]).normalize()
      v.crossVectors(d,u).normalize()
      u.crossVectors(v,d).normalize()
      for(let j=0;j<sides;j++){
        const [c,s]=radial[j],n=i*sides+j
        const x=u.x*c+v.x*s,y=u.y*c+v.y*s,z=u.z*c+v.z*s
        normal.setXYZ(n,x,y,z)
        point.setXYZ(n,p.x+.011*x,p.y+.011*y,p.z+.011*z)
      }
    }
    point.needsUpdate=normal.needsUpdate=true
    this.geometry.computeBoundingSphere()

    // Only the fixed bend between the third and fifth spans lies on the
    // screed. Project that arc once in fitting space, then cancel the moving
    // nozzle's transform so the contact stays with the bend on either site.
    if(!this.shade.visible){
      this.shade.begin()
      const a=new T.Vector3(),b=new T.Vector3()
      for(let i=Math.ceil(3*rings/7);i<5*rings/7;i++){
        a.copy(path[i]).applyMatrix4(root.matrixWorld).sub(feed)
        b.copy(path[i+1]).applyMatrix4(root.matrixWorld).sub(feed)
        const gap=(a.y+b.y)*.5+feed.y-.011
        if(gap>=.065)continue
        this.shade.pad((a.x+b.x)*.5,(a.z+b.z)*.5,Math.hypot(a.x-b.x,a.z-b.z),.016,
          Math.atan2(a.z-b.z,b.x-a.x),.028,.54,gap)
      }
      this.shade.end()
    }
    this.shade.matrix.makeTranslation(feed.x,0,feed.z).premultiply(this.inv)
    this.shade.matrixWorldNeedsUpdate=true
  }

  dispose(){
    this.shade.dispose()
    this.geometry.dispose()
  }
}
