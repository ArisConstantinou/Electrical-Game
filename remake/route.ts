import {Vector3} from 'three'
import {Outlet, WallPlan, clamp} from './plan'

// One design path, measured in metres and in the local frame of the wall.
// Its first 10 mm are inside the box. All PVC is below the original face.
export const pipeZ=-.0185
export const pipeRadius=.010
export const clearance=.0315
export const halfChase=.014
// Legacy plans without routing keep their short practice bends. New
// installations can run up to an overhead service band and turn either way.
export function dimensions(o:Outlet,w:WallPlan){
  const x=o.x+.014,limit=w.width/2-.028
  const side=w.width/2-x>.30?1:-1
  const rise=clamp(o.rise??.52,.15,Math.min(w.height-.036,2.4)-o.y)
  const run=clamp(o.run??side*.25,-limit-x,limit-x)
  return {rise,run:Math.abs(run)<.025?0:run}
}
export function route(o:Outlet,w:WallPlan):Vector3[]{
  const points:Vector3[]=[]
  const start=o.x+.014
  const {rise,run}=dimensions(o,w)
  const side=Math.sign(run),len=Math.abs(run),top=o.y+rise
  const r=Math.min(.09,(rise-.055)*.62,len*.84)
  const p=(x:number,y:number)=>new Vector3(x,y,pipeZ)
  const add=(a:Vector3,b:Vector3)=>{
    const n=Math.ceil(a.distanceTo(b)/.004)
    for(let i=1;i<=n;i++)points.push(a.clone().lerp(b,i/n))
  }
  points.push(p(start,o.y+.027))
  add(points[0],p(start,top-r))
  if(!len)return points
  const n=Math.ceil(r*Math.PI/.008)
  for(let i=1;i<=n;i++){
    const a=i*Math.PI*.5/n
    points.push(p(start+side*r*(1-Math.cos(a)),top-r+r*Math.sin(a)))
  }
  add(points.at(-1)!,p(start+side*len,top))
  return points
}
export function distanceToRun(q:{x:number,y:number},path:Vector3[]){
  let d=Infinity
  for(const p of path)d=Math.min(d,(q.x-p.x)**2+(q.y-p.y)**2)
  return Math.sqrt(d)
}
export function survey(path:Vector3[],depth:(x:number,y:number)=>number,fine=false){
  if(fine){
    const dense=[path[0]]
    for(let i=1;i<path.length;i++)for(let n=1;n<=4;n++)dense.push(path[i-1].clone().lerp(path[i],n/4))
    path=dense
  }
  let clear=0,min=Infinity,n=0
  let next=path[0].clone(),found=false
  const edge=[[],[]] as [Vector3[],Vector3[]]
  for(let i=0;i<path.length;i++){
    const p=path[i], tangent=path[clamp(i+1,0,path.length-1)].clone().sub(path[Math.max(i-1,0)]).normalize()
    const nx=tangent.y,ny=-tangent.x
    for(const side of [-1,1])edge[side===1?0:1].push(new Vector3(p.x+nx*side*halfChase,p.y+ny*side*halfChase,.019))
    if(p.y<path[0].y+.010)continue
    const bands=fine?14:4
    for(let j=-bands;j<=bands;j++){
      const lateral=j*halfChase/bands,x=p.x+nx*lateral,y=p.y+ny*lateral
      const d=depth(x,y);min=Math.min(d,min);n++
      if(d>=clearance)clear++
      else if(!found){next.set(x,y,-d);found=true}
    }
  }
  return {fraction:clear/Math.max(1,n),min,next,edge}
}
export function supportSpans(path:Vector3[],depth:(x:number,y:number)=>number,thickness:number){
  return [.24,.54,.86].map(f=>{
    const i=Math.round((path.length-1)*f)
    const p=path[i],d=path[i+1].clone().sub(path[i-1]).normalize()
    const sides=[-1,1].map(s=>{
      for(let r=.015;r<=.105;r+=.002){
        const h=depth(p.x+s*r*d.y,p.y-s*r*d.x)
        if(h<.022)return r+.003
      }
      return 0
    })
    return {sides,back:depth(p.x,p.y)<thickness-.001}
  })
}
