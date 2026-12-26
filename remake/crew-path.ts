import type {Plan,Solid} from './plan'

export type GroundPoint={x:number,z:number}
export type Traffic=GroundPoint&{r:number}
export const gap=(a:GroundPoint,b:GroundPoint)=>Math.hypot(a.x-b.x,a.z-b.z)

const dx=48,dz=38,width=2*dx+1,count=width*(2*dz+1)
const centre=(x:number,z:number)=>(z+dz)*width+x+dx
const point=(k:number)=>({x:(k%width-dx)*.1,z:(Math.floor(k/width)-dz)*.1})
const moves=[-1,1,-width,width,-width-1,-width+1,width-1,width+1]

// Cache only the fixed slab footprint. Player, footstep reservations and
// other workers are sampled again at the start of every new stride.
export class CrewPath {
  private panels:{x:number,z:number,c:number,s:number,w:number,d:number}[]=[]
  private grid?:Uint8Array
  private next=new Int32Array(count)
  private queue=new Int32Array(count)
  constructor(plan:Plan,solids:Solid[]){
    for(const w of plan.walls){
      const c=Math.cos(w.yaw),s=Math.sin(w.yaw)
      this.panels.push({x:w.x-s*w.depth/2,z:w.z-c*w.depth/2,c,s,w:w.width/2,d:w.depth/2})
    }
    for(const b of solids){
      if(b.top<.05||Math.abs(b.x)>5.4+b.w*.5||Math.abs(b.z)>4.4+b.d*.5)continue
      this.panels.push({x:b.x,z:b.z,c:1,s:0,w:b.w/2,d:b.d/2})
    }
  }
  open(x:number,z:number){
    if(Math.abs(x)>4.70||Math.abs(z)>3.70)return false
    for(const b of this.panels){
      const u=x-b.x,v=z-b.z
      const a=Math.max(0,Math.abs(b.c*u-b.s*v)-b.w)
      const h=Math.max(0,Math.abs(b.s*u+b.c*v)-b.d)
      if(a*a+h*h<.316*.316)return false
    }
    return true
  }
  // An approaching player can enter the safety margin between steps.
  // Allow retreat from an initial overlap, never travel through it.
  clear(a:GroundPoint,b:GroundPoint,traffic:Traffic[]){
    const u=b.x-a.x,v=b.z-a.z,len=u*u+v*v
    for(const p of traffic){
      const x=p.x-a.x,z=p.z-a.z,along=x*u+z*v
      if(along<=0&&len>0)continue
      const t=len?Math.min(1,along/len):0
      if((x-t*u)**2+(z-t*v)**2<p.r*p.r)return false
    }
    const n=Math.max(1,Math.ceil(Math.sqrt(len)/.043))
    for(let i=1;i<=n;i++)if(!this.open(a.x+u*i/n,a.z+v*i/n))return false
    return true
  }
  // Trace backwards through a 10 cm grid, then pull the route taut with
  // continuous clearance checks. The final stance is never grid-snapped.
  waypoint(a:GroundPoint,b:GroundPoint,traffic:Traffic[]):GroundPoint|null{
    if(!this.open(b.x,b.z)||traffic.some(p=>gap(b,p)<p.r))return null
    if(this.clear(a,b,traffic))return b
    if(!this.grid){
      this.grid=new Uint8Array(count)
      for(let k=0;k<count;k++){
        const {x,z}=point(k)
        this.grid[k]=+this.open(x,z)
      }
    }
    const allowed=this.grid.slice()
    for(const p of traffic){
      const r=p.r+.017
      for(let x=Math.ceil((p.x-r)*10);x<=(p.x+r)*10;x++)for(let z=Math.ceil((p.z-r)*10);z<=(p.z+r)*10;z++){
        if(Math.abs(x)>dx||Math.abs(z)>dz)continue
        if((.1*x-p.x)**2+(.1*z-p.z)**2<r*r)allowed[centre(x,z)]=0
      }
    }
    let head=0,tail=0
    const next=this.next,queue=this.queue
    next.fill(-1)
    const gx=Math.round(b.x*10),gz=Math.round(b.z*10)
    for(let x=gx-1;x<=gx+1;x++)for(let z=gz-1;z<=gz+1;z++){
      const k=centre(x,z)
      if(allowed[k]&&this.clear(point(k),b,traffic)){queue[tail++]=k;next[k]=k}
    }
    // A worker leaving a just-released stance may already stand inside
    // somebody else's newly claimed target. Include the nearest outward
    // step beyond that reservation in the search for an escape segment.
    let reach=.35
    for(const p of traffic)reach=Math.max(reach,p.r-gap(a,p)+.25)
    while(head<tail){
      const k=queue[head++],at=point(k)
      if(gap(at,a)<reach&&this.clear(a,at,traffic)){
        let best:GroundPoint|null=null
        for(let i=k;;i=next[i]){
          const q=point(i)
          if(gap(q,a)>.04&&this.clear(a,q,traffic))best=q
          if(i===next[i])break
        }
        if(best)return best
      }
      for(const m of moves){
        const j=k+m
        if(!allowed[j]||next[j]!==-1)continue
        if(Math.abs(m)>1&&Math.abs(m)!==width){
          const z=m>0?width:-width
          if(!allowed[k+z]||!allowed[j-z])continue
        }
        next[j]=k;queue[tail++]=j
      }
    }
    return null
  }
}
