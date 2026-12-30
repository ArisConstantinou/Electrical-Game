import {grain,type Bond} from './fracture'
import type {LooseUnit} from './bearing'
import type {Vector3} from 'three'

// Specific impact energy expressed as the free-fall distance that would
// produce it. These are gameplay thresholds for hollow fired clay.
export function shardCount(b:Bond,p:LooseUnit,speed:number){
  const height=speed*speed/(2*9.81)
  const threshold=(b.upright?.30:.38)*(.9+.2*grain(p.x,p.y,b.seed))
  if(height<threshold)return 1
  const volume=p.count*b.dx*b.dy*b.dz
  return Math.max(1,Math.min(9,Math.floor(volume/.000085),2+Math.floor((height-threshold)/.31)))
}

// Split the actual remaining clay. The first fracture starts at the
// contact and the other seeds are spaced across surviving webs. Multiple
// fronts propagate through material only, so no shard spans empty air.
export function fractureImpact(b:Bond,p:LooseUnit,point:Vector3,n:number){
  if(n<2)return [p]
  const {w,h,bits}=p,plane=w*h
  const cells=new Int32Array(p.count)
  let length=0
  for(let i=0;i<plane;i++)for(let m=bits[i];m;m&=m-1){
    cells[length++]=i+plane*(31-Math.clz32(m&-m))
  }
  const seeds:number[]=[],nearest=new Float32Array(length).fill(Infinity)
  let x=point.x+b.width/2-(p.x+.5)*b.dx,y=point.y-(p.y+.5)*b.dy,z=-point.z-b.dz/2
  for(let i=0;i<n;i++){
    let best=i?0:Infinity,seed=-1
    for(let j=0;j<length;j++){
      const c=cells[j],dx=c%w*b.dx-x,dy=Math.floor(c%plane/w)*b.dy-y,dz=Math.floor(c/plane)*b.dz-z
      const d=dx*dx+dy*dy+dz*dz
      if(!i){
        if(d<best){best=d;seed=c}
      }else{
        nearest[j]=Math.min(nearest[j],d)
        const score=nearest[j]*(.68+.32*grain(c,i,b.seed))
        if(score>best){best=score;seed=c}
      }
    }
    if(seed<0)break
    seeds.push(seed)
    x=seed%w*b.dx;y=Math.floor(seed%plane/w)*b.dy;z=Math.floor(seed/plane)*b.dz
  }
  const parts=seeds.map(()=>({...p,bits:new Uint32Array(plane),count:0}))
  const pending=bits.slice(),buckets:number[][]=[]
  const stride=plane*b.nz,depthCost=Math.round(4*b.dz/b.dx)
  function push(c:number,part:number,at:number){
    const column=c%plane,bit=1<<Math.floor(c/plane)
    if(!(pending[column]&bit))return
    const delay=at+((Math.imul(c^b.seed,0x9e3779b1)>>>30)&1)
    const bucket=buckets[delay]??=[]
    bucket.push(c+part*stride)
  }
  seeds.forEach((c,i)=>push(c,i,0))
  for(let t=0;t<buckets.length;t++){
    const queue=buckets[t]
    if(!queue)continue
    for(const entry of queue){
      const c=entry%stride,k=c%plane,layer=Math.floor(c/plane),bit=1<<layer
      if(!(pending[k]&bit))continue
      pending[k]&=~bit
      const i=Math.floor(entry/stride),piece=parts[i]
      piece.bits[k]|=bit
      piece.count++
      if(k%w)push(c-1,i,t+4)
      if(k%w<w-1)push(c+1,i,t+4)
      if(k>=w)push(c-w,i,t+4)
      if(k+w<plane)push(c+w,i,t+4)
      if(layer)push(c-plane,i,t+depthCost)
      if(layer+1<b.nz)push(c+plane,i,t+depthCost)
    }
  }
  return parts
}
