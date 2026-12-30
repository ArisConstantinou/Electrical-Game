import type {Earth} from './earth'
import type {Plan,Solid} from './plan'
import type {CrewPose} from './crew-task'

export type GroundPoint={x:number,z:number}
export type Traffic=GroundPoint&{r:number}
export const gap=(a:GroundPoint,b:GroundPoint)=>Math.hypot(a.x-b.x,a.z-b.z)

const dx=84,dz=74,width=2*dx+1,count=width*(2*dz+1)
const centre=(x:number,z:number)=>(z+dz)*width+x+dx
const point=(k:number)=>({x:(k%width-dx)*.1,z:(Math.floor(k/width)-dz)*.1})
const moves=[-1,1,-width,width,-width-1,-width+1,width-1,width+1]

// Cache only the fixed slab footprint. Player, footstep reservations and
// other workers are sampled again at the start of every new stride.
export class CrewPath {
  private panels:{x:number,z:number,c:number,s:number,w:number,d:number,top:number}[]=[]
  private wallCount:number
  private fixedCount:number
  private props:Solid[]=[]
  private grid?:Uint8Array
  private yard?:Earth
  private terrainRevision=-1
  private stands:Solid[]=[]
  private platform?:Solid
  private deckCos=1
  private deckSin=0
  private next=new Int32Array(count)
  private queue=new Int32Array(count)
  constructor(plan:Plan,solids:Solid[]){
    this.wallCount=plan.walls.length
    for(const w of plan.walls){
      const c=Math.cos(w.yaw),s=Math.sin(w.yaw)
      this.panels.push({x:w.x-s*w.depth/2,z:w.z-c*w.depth/2,c,s,w:w.width/2,d:w.depth/2,top:w.height})
    }
    for(const b of solids){
      if(b.movable)this.props.push(b)
      else if(!b.platform&&b.top>=.05)this.panel(b,this.panels.length)
    }
    this.fixedCount=this.panels.length
    this.refreshProps()
  }
  private panel(b:Solid,i:number){
    const c=Math.cos(b.yaw??0),s=Math.sin(b.yaw??0),w=b.w/2,d=b.d/2
    if(Math.abs(b.x)>8.9+Math.abs(c)*w+Math.abs(s)*d||
       Math.abs(b.z)>7.9+Math.abs(s)*w+Math.abs(c)*d)return false
    const old=this.panels[i]
    if(!old||old.x!==b.x||old.z!==b.z||old.c!==c||old.s!==s||old.w!==w||old.d!==d){
      this.panels[i]={x:b.x,z:b.z,c,s,w,d,top:b.top}
      this.grid=undefined
    }
    return true
  }
  // Keep the worker's own collider and ladder out of the cached floor.
  // Moving an object in the player's hands leaves the open cells intact.
  // Keep the normal work area on the slab. Open the perimeter for
  // lighting runs, including the route back to a suspended job.
  perimeter(yard?:Earth){
    const revision=yard?.revision??-1
    if(this.yard===yard&&this.terrainRevision===revision)return
    this.yard=yard;this.terrainRevision=revision;this.grid=undefined
  }
  towers(stands:Solid[]){
    this.stands=stands
    this.refreshProps()
  }
  elevation(x:number,z:number){return this.yard?.height(x,z)??0}
  private footing(x:number,z:number){
    const ground=this.yard!
    if(!ground.edited||Math.abs(x)<4.82&&Math.abs(z)<3.82)return true
    for(let i=0;i<5;i++){
      const d=ground.depth(x+(i===1?.225:i===2?-.225:0),z+(i===3?.225:i===4?-.225:0))
      if(d>.105||d<-.165)return false
    }
    return true
  }
  refreshProps(){
    let count=this.fixedCount
    for(const b of this.props){
      if(!b.held&&b.top>0&&(b.base??0)<1.8&&this.panel(b,count))count++
    }
    for(const b of this.stands)if(this.panel(b,count))count++
    if(count!==this.panels.length)this.grid=undefined
    this.panels.length=count
  }
  setPlatform(b?:Solid){
    this.platform=b
    this.deckCos=Math.cos(b?.yaw??0)
    this.deckSin=Math.sin(b?.yaw??0)
    this.grid=undefined
  }
  open(x:number,z:number){
    if(this.yard){
      if(Math.abs(x)>8.2||Math.abs(z)>7.2||!this.footing(x,z))return false
    }else if(Math.abs(x)>4.70||Math.abs(z)>3.70)return false
    const deck=this.platform
    if(deck){
      const u=x-deck.x,v=z-deck.z,c=this.deckCos,s=this.deckSin
      if(Math.abs(c*u-s*v)<deck.w*.5+.316&&Math.abs(s*u+c*v)<deck.d*.5+.316)return false
    }
    for(const b of this.panels){
      const u=x-b.x,v=z-b.z
      const a=Math.max(0,Math.abs(b.c*u-b.s*v)-b.w)
      const h=Math.max(0,Math.abs(b.s*u+b.c*v)-b.d)
      if(a*a+h*h<.316*.316)return false
    }
    return true
  }
  // A clear patch around a corner is useless if a partition separates
  // the apprentice from the mark. Test the line to the buried contact,
  // excluding only the wall face on which the operation takes place.
  private reaches(x:number,z:number,p:CrewPose){
    const t=p.target
    for(let i=0;i<this.wallCount;i++){
      const b=this.panels[i]
      if(b.top<Math.min(1.3,t.y))continue
      const a=b.c*(x-b.x)-b.s*(z-b.z),h=b.s*(x-b.x)+b.c*(z-b.z)
      const u=b.c*(t.x-x)-b.s*(t.z-z),v=b.s*(t.x-x)+b.c*(t.z-z)
      if(Math.abs(h+v)<=b.d+.04&&Math.abs(a+u)<=b.w+.002&&
        Math.abs(b.c*Math.sin(p.yaw)-b.s*Math.cos(p.yaw))<.0001)continue
      if(Math.abs(u)<1e-8&&Math.abs(a)>b.w||Math.abs(v)<1e-8&&Math.abs(h)>b.d)continue
      const dx=Math.abs(u)<1e-8?1e-8:u,dz=Math.abs(v)<1e-8?1e-8:v
      if(Math.max(0,-a/dx-b.w/Math.abs(dx),-h/dz-b.d/Math.abs(dz))<=
         Math.min(1,-a/dx+b.w/Math.abs(dx),-h/dz+b.d/Math.abs(dz)))return false
    }
    return true
  }
  // Fan the stance around the exact target, on its own side of the wall.
  // Prefer a small turn over repeatedly crossing between nearby openings.
  chiselStance(p:CrewPose,previous:CrewPose|null){
    if(this.open(p.x,p.z))return
    const t=p.target
    const reach=(p.x-t.x)*Math.sin(p.yaw)+(p.z-t.z)*Math.cos(p.yaw)
    const side=(p.x-t.x)*Math.cos(p.yaw)-(p.z-t.z)*Math.sin(p.yaw)
    const last=previous?.action==='chisel'&&previous.target.distanceToSquared(t)<.18*.18?previous:null
    let best=Infinity,bx=p.x,bz=p.z,facing=p.yaw
    for(let i=-30;i<=30;i++){
      const angle=i*.04,yaw=p.yaw+angle,s=Math.sin(yaw),c=Math.cos(yaw)
      // The intended stance is clamped away from the jamb. Do not send
      // the feet back around that jamb when the mark is near its edge.
      if(angle*side<-.0001)continue
      for(let j=-4;j<=7;j++){
        const r=reach+j*.02
        const x=t.x+r*s,z=t.z+r*c
        const cost=Math.abs(angle)*.15+Math.abs(r-reach)+
          (last?.085*Math.hypot(last.x-x,last.z-z):0)
        if(cost>=best||!this.open(x,z)||!this.reaches(x,z,p))continue
        best=cost;bx=x;bz=z;facing=yaw
      }
    }
    p.x=bx;p.z=bz;p.yaw=facing
  }
  // An approaching player can enter the safety margin between steps.
  // Allow retreat from an initial overlap, never travel through it.
  clear(a:GroundPoint,b:GroundPoint,traffic:Traffic[]){
    const u=b.x-a.x,v=b.z-a.z,len=u*u+v*v
    if(this.yard?.edited&&len>.012){
      const samples=Math.ceil(Math.sqrt(len)/.10)
      for(let i=1;i<samples;i++)if(!this.footing(a.x+u*i/samples,a.z+v*i/samples))return false
    }
    for(const p of traffic){
      const x=p.x-a.x,z=p.z-a.z,along=x*u+z*v
      if(along<=0&&len>0)continue
      const t=len?Math.min(1,along/len):0
      if((x-t*u)**2+(z-t*v)**2<p.r*p.r)return false
    }
    // Sweep the complete centre segment against each rounded footprint.
    // Sampling along a step can jump over a thin corner near a doorway.
    if(!this.open(b.x,b.z))return false
    const radius=.316
    for(const box of this.panels){
      const x=a.x-box.x,z=a.z-box.z
      const px=box.c*x-box.s*z,pz=box.s*x+box.c*z
      const sx=box.c*u-box.s*v,sz=box.s*u+box.c*v
      const ax=Math.abs(sx),az=Math.abs(sz)
      const dx=Math.abs(px+.5*sx)-.5*ax-box.w,dz=Math.abs(pz+.5*sz)-.5*az-box.d
      if(dx>=radius||dz>=radius)continue
      // The rounded rectangle is two crossing strips and four disks.
      const separation=Math.abs(px*sz-pz*sx)-box.w*az-box.d*ax
      if(dz<0&&separation<=radius*az||dx<0&&separation<=radius*ax)return false
      for(let i=-1;i<=1;i+=2)for(let j=-1;j<=1;j+=2){
        const cx=px-i*box.w,cz=pz-j*box.d
        const t=len?Math.max(0,Math.min(1,-(cx*sx+cz*sz)/len)):0
        if((cx+t*sx)**2+(cz+t*sz)**2<radius*radius)return false
      }
    }
    const deck=this.platform
    if(deck){
      const x=a.x-deck.x,z=a.z-deck.z,c=this.deckCos,s=this.deckSin
      const px=c*x-s*z,pz=s*x+c*z,sx=c*u-s*v,sz=s*u+c*v
      const w=deck.w*.5+radius,d=deck.d*.5+radius
      if(Math.abs(px+sx*.5)<w+Math.abs(sx)*.5&&Math.abs(pz+sz*.5)<d+Math.abs(sz)*.5&&
         Math.abs(px*sz-pz*sx)<=w*Math.abs(sz)+d*Math.abs(sx))return false
    }
    return true
  }
  private cells(traffic:Traffic[]){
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
    return allowed
  }
  private expand(k:number,allowed:Uint8Array,tail:number){
    const {next,queue}=this
    for(const m of moves){
      const j=k+m
      if(!allowed[j]||next[j]!==-1)continue
      if(Math.abs(m)>1&&Math.abs(m)!==width){
        const z=m>0?width:-width
        if(!allowed[k+z]||!allowed[j-z])continue
      }
      next[j]=k;queue[tail++]=j
    }
    return tail
  }
  // Many candidate stances share the same origin and traffic during one
  // lighting request. Flood once, retaining exact sweeps at both ends.
  // Never reuse this snapshot across ticks or after a stand is planted.
  reachability(a:GroundPoint,traffic:Traffic[]){
    let reached:Uint8Array|undefined
    const flood=()=>{
      const allowed=this.cells(traffic),{next,queue}=this
      let tail=0,reach=.35
      for(const p of traffic)reach=Math.max(reach,p.r-gap(a,p)+.25)
      next.fill(-1)
      for(let x=Math.ceil((a.x-reach)*10);x<=(a.x+reach)*10;x++)
        for(let z=Math.ceil((a.z-reach)*10);z<=(a.z+reach)*10;z++){
          if(Math.abs(x)>dx||Math.abs(z)>dz)continue
          const k=centre(x,z)
          if(allowed[k]&&gap(a,point(k))<reach&&this.clear(a,point(k),traffic)){
            queue[tail++]=k;next[k]=k
          }
        }
      for(let head=0;head<tail;head++){
        const k=queue[head]
        tail=this.expand(k,allowed,tail)
        allowed[k]=2
      }
      return allowed
    }
    return (b:GroundPoint)=>{
      if(traffic.some(p=>gap(b,p)<p.r))return false
      if(!reached&&this.clear(a,b,traffic))return true
      reached??=flood()
      const gx=Math.round(b.x*10),gz=Math.round(b.z*10)
      for(let x=gx-1;x<=gx+1;x++)for(let z=gz-1;z<=gz+1;z++){
        const k=centre(x,z)
        if(reached[k]===2&&this.clear(point(k),b,traffic))return true
      }
      return this.clear(a,b,traffic)
    }
  }
  // Trace backwards through a 10 cm grid, then pull the route taut with
  // continuous clearance checks. The final stance is never grid-snapped.
  waypoint(a:GroundPoint,b:GroundPoint,traffic:Traffic[]):GroundPoint|null{
    if(!this.open(b.x,b.z)||traffic.some(p=>gap(b,p)<p.r))return null
    if(this.clear(a,b,traffic))return b
    const allowed=this.cells(traffic)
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
      tail=this.expand(k,allowed,tail)
    }
    return null
  }
}
