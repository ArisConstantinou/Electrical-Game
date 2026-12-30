import {Vector3} from 'three'
import {lead,type Port} from './ports'
import {clearance,pipeRadius} from './route'

export type XY={x:number,y:number}
type Read=(x:number,y:number)=>number
type Trace={path:Vector3[],error:string,problem?:XY}
const pitch=.004
const norm=Math.hypot
const valid=(depth:number)=>Number.isFinite(depth)&&depth>=clearance
const disk:[number,number][]=[]
for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)if(i*i+j*j<=10)disk.push([i,j])
disk.sort((a,b)=>a[0]**2+a[1]**2-b[0]**2-b[1]**2)
const directions=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]

// A sparse grid follows the real cavity. No outlet, work order, hammer log
// or guide is needed. Probe only the component reachable from the first end.
class Chase {
  private open=new Map<number,boolean>()
  private costs=new Map<number,number>()
  private stride:number
  private half:number
  private high:number
  constructor(width:number,height:number,private read:Read,private z:number){
    this.half=Math.floor((width*.5-.001)/pitch)
    this.high=Math.floor((height-.001)/pitch)
    this.stride=2*this.half+1
  }
  key(x:number,y:number){return x+this.half+y*this.stride}
  point(key:number){
    return new Vector3((key%this.stride-this.half)*pitch,Math.floor(key/this.stride)*pitch,this.z)
  }
  private clear(x:number,y:number){
    if(Math.abs(x)>this.half||y<1||y>this.high)return false
    const k=this.key(x,y),cached=this.open.get(k)
    if(cached!==undefined)return cached
    const ok=valid(this.read(x*pitch,y*pitch))
    this.open.set(k,ok)
    return ok
  }
  private cost(x:number,y:number){
    if(Math.abs(x)>this.half-3||y<4||y>this.high-3)return Infinity
    const k=this.key(x,y),known=this.costs.get(k)
    if(known!==undefined)return known
    for(const [u,v] of disk)if(!this.clear(x+u,y+v)){
      this.costs.set(k,Infinity)
      return Infinity
    }
    // Prefer a supported bend in the middle of the opening over dragging
    // the pipe along the inside edge of a freshly chipped corner.
    let penalty=1
    for(const [u,v] of directions){
      if(!this.clear(x+4*u,y+4*v))penalty+=.085
      else if(!this.clear(x+6*u,y+6*v))penalty+=.034
    }
    this.costs.set(k,penalty)
    return penalty
  }
  snap(q:XY){
    const x=Math.round(q.x/pitch),y=Math.round(q.y/pitch)
    let best=Infinity,cell=-1
    for(let i=x-9;i<=x+9;i++)for(let j=y-9;j<=y+9;j++){
      const d=norm(q.x-i*pitch,q.y-j*pitch)
      if(d>.035||d>=best)continue
      const score=d+(this.cost(i,j)-1)*.018
      if(score<best){best=score;cell=this.key(i,j)}
    }
    return cell
  }
  // Weighted A* with an octile distance bound. Movement is in wall-local
  // metres and is symmetric for upward, downward and diagonal work.
  connect(start:number,end:number){
    type Entry={id:number,cost:number,rank:number}
    const heap:Entry[]=[]
    const push=(item:Entry)=>{
      let i=heap.length
      while(i>0){
        const p=(i-1)>>1
        if(heap[p].rank<=item.rank)break
        heap[i]=heap[p];i=p
      }
      heap[i]=item
    }
    const pop=()=>{
      const first=heap[0],last=heap.pop()!
      if(heap.length){
        let i=0
        while(i*2+1<heap.length){
          let child=i*2+1
          if(child+1<heap.length&&heap[child+1].rank<heap[child].rank)child++
          if(last.rank<=heap[child].rank)break
          heap[i]=heap[child];i=child
        }
        heap[i]=last
      }
      return first
    }
    const goal=this.point(end),ex=Math.round(goal.x/pitch),ey=Math.round(goal.y/pitch)
    const previous=new Map<number,number>(),costs=new Map([[start,0]])
    let closest=start,best=Infinity
    push({id:start,cost:0,rank:0})
    while(heap.length){
      const {id,cost}=pop()
      if(cost!==costs.get(id))continue
      if(id===end){
        const result=[goal]
        let current=end
        while(current!==start){current=previous.get(current)!;result.push(this.point(current))}
        return {points:result.reverse(),problem:undefined}
      }
      const x=id%this.stride-this.half,y=Math.floor(id/this.stride)
      const dist=norm(ex-x,ey-y)
      if(dist<best){best=dist;closest=id}
      for(const [dx,dy] of directions){
        const u=x+dx,v=y+dy,step=this.cost(u,v)
        if(!Number.isFinite(step))continue
        if(dx&&dy&&!Number.isFinite(this.cost(u,y)+this.cost(x,v)))continue
        const n=this.key(u,v)
        const g=cost+step*(dx&&dy?Math.SQRT2:1)
        if(g>=(costs.get(n)??Infinity)-1e-8)continue
        costs.set(n,g);previous.set(n,id)
        const a=Math.abs(ex-u),b=Math.abs(ey-v)
        push({id:n,cost:g,rank:g+Math.max(a,b)+.41421356*Math.min(a,b)})
      }
    }
    return {points:[] as Vector3[],problem:this.point(closest)}
  }
}

// Smooth lattice turns at several scales without replacing a bend by a
// straight chord. The original two seated ends stay fixed.
function bend(points:Vector3[],span:number,lockA=0,lockB=0){
  let track=points
  for(let pass=0;pass<3;pass++){
    const prefix=[new Vector3()]
    for(const p of track)prefix.push(prefix.at(-1)!.clone().add(p))
    track=track.map((p,i)=>{
      const r=Math.max(0,Math.min(span,i-lockA,track.length-1-i-lockB))
      return r?prefix[i+r+1].clone().sub(prefix[i-r]).multiplyScalar(1/(2*r+1)).setZ(p.z):p
    })
  }
  const dense=[track[0]]
  for(let i=1;i<track.length;i++){
    const a=track[i-1],b=track[i],n=Math.ceil(a.distanceTo(b)/.00395)
    for(let j=1;j<=n;j++)dense.push(a.clone().lerp(b,j/n))
  }
  return dense
}

// Check the swept width including both open lips, independently of grid
// traversal. A narrow web anywhere in the cross section invalidates the run.
export function obstruction(path:Vector3[],read:Read):XY|undefined{
  const margin=pipeRadius+.0015
  for(let i=0;i<path.length;i++){
    const a=path[i],b=path[Math.min(i+1,path.length-1)]
    const n=Math.max(1,Math.ceil(a.distanceTo(b)/.00125))
    const prev=path[Math.max(0,i-1)],dx=b.x-prev.x,dy=b.y-prev.y
    const length=norm(dx,dy)
    if(!length)return a
    for(let k=0;k<n;k++){
      const x=a.x+(b.x-a.x)*k/n,y=a.y+(b.y-a.y)*k/n
      for(let j=-9;j<=9;j++){
        const s=j*margin/(9*length)
        const u=x+dy*s,v=y-dx*s
        if(!valid(read(u,v)))return {x:u,y:v}
      }
    }
  }
}

export function snapPipe(q:XY,width:number,height:number,read:Read,z:number){
  const grid=new Chase(width,height,read,z),start=grid.snap(q)
  return start<0?null:grid.point(start)
}
// Hold the bore axis through the punched wall, then blend into the
// excavated run. The box itself remains an obstacle to the pathfinder.
export function tracePipe(start:XY,end:XY,width:number,height:number,depth:Read,z:number,
    from?:Port,to?:Port,verify:Read=depth):Trace{
  const grid=new Chase(width,height,depth,z)
  const a=grid.snap(from?lead(from,.032):start),b=grid.snap(to?lead(to,.032):end)
  if(a<0||b<0)return {path:[],error:'Open a wider, deeper seat at this end',problem:a<0?start:end}
  if(!from&&!to&&grid.point(a).distanceTo(grid.point(b))<.035)return {path:[],error:'Choose two different ends'}
  const {points,problem}=grid.connect(a,b)
  if(!points.length)return {path:[],error:'Chase interrupted · widen or deepen the gap',problem}
  const stem=(port:Port)=>[0,.003,.006,.009,.012,.015,.018,.021].map(d=>lead(port,d))
  if(from)points.unshift(...stem(from))
  if(to)points.push(...stem(to).reverse())
  if(points.length<2||points[0].distanceTo(points.at(-1)!)<.035)return {path:[],error:'Choose two different ends'}
  let blocked:XY|undefined
  // A chipped web can project into the inside of a turn. Try a more
  // local fillet last, with the same full-width clearance check.
  for(const span of [16,10,6,3,2]){
    const path=bend(points,span,from?4:0,to?4:0)
    blocked=obstruction(path,verify)
    if(!blocked)return {path,error:''}
  }
  return {path:[],error:'Open the tight spot for the bend',problem:blocked}
}
