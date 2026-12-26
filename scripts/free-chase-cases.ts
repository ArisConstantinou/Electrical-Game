import { tracePipe } from '../remake/tracing'

// Analytic cuts in wall-local metres. No planned work points or game state.
type Point = { x:number, y:number }
type Depth = (x:number,y:number)=>number
const width=1.6,height=1.4,radius=.010,clearance=.0315
const at=(x:number,y:number):Point=>({x,y})
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)

function seated(name:string,a:Point,b:Point,depth:Depth,z=-.0185){
  const {path,error}=tracePipe(a,b,width,height,depth,z)
  if(error!==''||path.length<2)throw new Error(`${name}: expected a complete pipe (${error})`)
  if(distance(path[0],a)>.035001)throw new Error(`${name}: start moved outside snap range`)
  if(distance(path[path.length-1],b)>.035001)throw new Error(`${name}: end moved outside snap range`)
  for(const p of path){
    if(![p.x,p.y,p.z].every(Number.isFinite)||Math.abs(p.z-z)>=1e-7)throw new Error(`${name}: wrong wall plane`)
  }
  // Independently sweep the whole diameter along every chord, including
  // transitions after smoothing. Checking just the waypoints misses shortcuts.
  for(let i=1;i<path.length;i++){
    const p=path[i-1],q=path[i],length=distance(p,q)
    if(!length)continue
    const nx=(q.y-p.y)/length,ny=(p.x-q.x)/length,n=Math.ceil(length/.001)
    for(let k=0;k<=n;k++)for(let j=-10;j<=10;j++){
      const offset=radius*j/10
      const x=p.x+(q.x-p.x)*k/n+nx*offset,y=p.y+(q.y-p.y)*k/n+ny*offset
      const d=depth(x,y)
      if(Math.abs(x)>width/2||y<0||y>height||!Number.isFinite(d)||d<clearance){
        throw new Error(`${name}: PVC outside the cut at (${x.toFixed(5)}, ${y.toFixed(5)}), depth ${d}`)
      }
    }
  }
}

function rejected(name:string,a:Point,b:Point,depth:Depth){
  const {path,error}=tracePipe(a,b,width,height,depth,-.0185)
  if(path.length)throw new Error(`${name}: invalid or partial pipe returned`)
  if(!error.trim())throw new Error(`${name}: missing rejection reason`)
}

const start=at(-.46,.48),end=at(.46,.48)
const straight:Depth=(x,y)=>Math.abs(x)<.53&&Math.abs(y-.48)<=.024?clearance:0
seated('Horizontal at the depth limit',start,end,straight)
seated('Rising diagonal',at(-.44,.38),at(.44,1.04),
  (x,y)=>Math.abs(y-.75*x-.71)<.038?.052:0)
seated('Descending on the rear face',at(.26,1.18),at(.26,.24),
  x=>Math.abs(x-.26)<.026?.049:0,-.2+.0185)
seated('Snap both clicks from outside the cut',at(start.x,.512),at(end.x,.448),straight)

// A direct chord and a shortcut across either inside corner both hit clay.
seated('Dogleg',at(-.43,.34),at(.42,.89),(x,y)=>{
  const lower=x>=-.49&&x<=-.07&&Math.abs(y-.34)<=.04
  const riser=Math.abs(x+.11)<=.04&&y>=.30&&y<=.93
  const upper=x>=-.15&&x<=.48&&Math.abs(y-.89)<=.04
  return (lower||riser||upper) ? .052 : 0
})
seated('Semicircular chase',at(-.32,.57),at(.32,.57),
  (x,y)=>y>=.52&&Math.abs(Math.hypot(x,y-.57)-.32)<.031?.051:0)

rejected('Bridge of uncut clay',start,end,(x,y)=>Math.abs(x-.063)<.018?0:straight(x,y))
// Place this ridge between 4 mm lattice stations to exercise the final sweep.
rejected('Shallow ridge',start,end,(x,y)=>Math.abs(x+.074)<.0011?Math.min(straight(x,y),.0314):straight(x,y))
rejected('Through-hole without backing',start,end,(x,y)=>Math.abs(x)<.022?Infinity:straight(x,y))
rejected('16 mm bottleneck in a wide chase',start,end,
  (x,y)=>Math.abs(x)<.035&&Math.abs(y-.48)>.008?0:straight(x,y))
// Even if the depth callback reports air beyond the wall, the full width of
// the pipe must fit on its face. Only 16 mm of this cut is on the wall.
rejected('Outer wall edge',at(-.792,.29),at(-.792,1.04),x=>x<-.784?.05:0)
rejected('Endpoint beyond snap range',start,at(end.x,.60),straight)
console.log('Free chases: straight, diagonal, rear, snap, dogleg, arc and six obstructed routes passed.')
