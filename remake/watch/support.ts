import type {Vector3} from 'three'
import {runs} from './ring'
import type {Place} from './handling'
import type {Takeoff} from './pipe-stock'

type Sample={x:number,z:number,top:number,radius:number,id:number}
const pitch=.25
// Convex contact hull of the skinned tread, in millimetres measured
// from the ankle. +U is outboard on either boot. +V points at the toe.
const tread=[[-50,-13],[-39,-37],[-22,-48],[3,-47],[25,-37],[46,-13],[96,177],
  [98,217],[86,247],[58,255],[32,255],[1,247],[-22,217],[-33,176],[-37,135],[-50,-7]]
const edges=tread.map(([a,b],i)=>{
  const [x,y]=tread[(i+1)%tread.length],d=Math.hypot(x-a,y-b)
  return {x:a*.001,y:b*.001,nx:(b-y)/d,ny:(x-a)/d}
})
// At the edge the rounded sole touches the side of the pipe, not a
// linear ramp through its centre. Ease the final millimetre of release.
function footprint(u:number,v:number,p:Sample){
  if(v<-.064||v>.271||u<-.065||u>.115)return 0
  let edge=Infinity
  for(const e of edges){
    const d=(u-e.x)*e.nx+(v-e.y)*e.ny
    if(d<=-p.radius-.001)return 0
    edge=Math.min(edge,d)
  }
  if(edge>=.001)return p.top
  const r=p.radius+.001,offset=.001-edge
  const height=p.top-r+Math.sqrt(Math.max(0,r*r-offset*offset))
  return height*Math.min(1,1+(p.radius+edge)*1000)
}
// A sole can straddle two courses or just catch an elbow under the toe.
// Bucket the floor portion only. The wall risers are never walkable.
export function footSupport(timing:{seat:number}[],stock:Takeoff[]){
  const grid=new Map<number,Sample[]>()
  function register(p:Vector3,id:number,at:number){
    if(p.y>.065)return
    const radius=stock[id].joints.some(j=>at>=j-.008&&at<=j+.024)?.01168:.01
    const key=Math.floor(p.x/pitch)+128*Math.floor(p.z/pitch)
    let cell=grid.get(key)
    if(!cell)grid.set(key,cell=[])
    cell.push({x:p.x,z:p.z,top:p.y+radius,radius,id})
  }
  for(const {path,id} of runs){
    let at=0
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],d=a.distanceTo(b)
      if(Math.min(a.y,b.y)<.065){
        const n=Math.ceil(d/.008)
        for(let j=1;j<=n;j++)register(a.clone().lerp(b,j/n),id,at+j*d/n)
      }
      at+=d
    }
  }
  return (s:Place,side:number,t:number)=>{
    const yaw=s.yaw-side*.12,c=Math.cos(yaw),n=Math.sin(yaw)
    const x=s.x+Math.cos(s.yaw)*side*.117
    const z=s.z-Math.sin(s.yaw)*side*.117
    const key=Math.floor((x-n*.104)/pitch)+128*Math.floor((z-c*.104)/pitch)
    let top=0
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const cell=grid.get(key+i+128*j)
      if(!cell)continue
      for(const p of cell){
        if(p.top<=top||t<timing[p.id].seat)continue
        const dx=p.x-x,dz=p.z-z
        top=Math.max(top,footprint(side*(dx*c-dz*n),-dx*n-dz*c,p))
      }
    }
    return top
  }
}
