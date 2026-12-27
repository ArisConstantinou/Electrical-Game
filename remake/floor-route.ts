import {Vector3} from 'three'
import {solidLocal,toLocal} from './plan'
import {pipeRadius,pipeZ} from './route'
import type {XY} from './tracing'
import {covers,ports,type Box,type Link,type Port} from './ports'
import type {Work} from './work'
import type {Wall} from './world'

// Floor routes live in the first wall's local frame. Only the two short
// legs participate in 2D chase, fitting and impact checks.
export type FloorLinks=[Link,Link]
export type Leg={wall:Wall,back:boolean,path:Vector3[]}
export type FloorRoute={legs:[Leg,Leg],path:Vector3[],links:FloorLinks,turns:number}
export type FloorTail={legs:[Leg],path:Vector3[],links:[Link,null],turns:1}
export type FloorRun=FloorRoute|FloorTail
type Result={error:string,route?:FloorRoute}
const elbow=.095, tolerance=.012
const tangent=.038, maxRadius=.38, tailLength=.216
// Clearance to include both bends and the wall of the widest tube in a
// same-face inspection, without pulling the neighbouring room into view.
export const slabReach=pipeZ+elbow+tangent+maxRadius+pipeRadius+.025
const toWorld=(box:Box,p:Vector3)=>p.clone().applyMatrix4(box.wall.root.matrixWorld)
const relative=(box:Box,p:Vector3)=>box.wall.root.worldToLocal(p.clone())
const normal=(box:Box)=>new Vector3(0,0,box.back?-1:1).transformDirection(box.wall.root.matrixWorld)
const towards=(box:Box,to:Box)=>relative(box,toWorld(to,new Vector3(to.x,0,to.back?-to.wall.spec.depth:0))).x-box.x
const fail=(error:string):Result=>({error})
function drop(b:Box,p:Port,height:number){
  return {wall:b.wall,back:b.back,path:bendDown(p.tip.clone(),b.back?-1:1,height)}
}
function bendDown(base:Vector3,sign:number,height:number){
  const path=[base]
  const top=height+elbow,n=Math.ceil((base.y-top)/.004)
  for(let i=1;i<=n;i++)path.push(new Vector3(base.x,base.y+(top-base.y)*i/n,base.z))
  for(let i=1;i<=40;i++){
    const a=i*Math.PI/80
    path.push(new Vector3(base.x,top-elbow*Math.sin(a),base.z+sign*elbow*(1-Math.cos(a))))
  }
  return path
}
function checkLeg(b:Box,leg:Leg,cases:Box[],occupied:Vector3[][],preview=false){
  const {wall,back}=b,sign=back?-1:1,face=back?-wall.spec.depth:0
  const fixtures=cases.filter(c=>c.id!==b.id&&c.wall===wall&&c.back===back)
  // Never punch a solid wall as a side effect of connecting boxes.
  for(const p of leg.path){
    const out=sign*(p.z-face)
    if(out>.035)break
    if(fixtures.some(c=>covers(c,p,.011)))return 'Another box blocks the drop'
    if(occupied.some(path=>path.some(q=>q.distanceToSquared(p)<.021**2)))return 'Another pipe blocks the drop'
    if(preview||p.y>b.y-.043)continue
    for(const dx of [-.011,0,.011]){
      const x=p.x+dx,d=wall.body.contactDepth(x,p.y,back)
      if(!back&&wall.frontAt?.(x,p.y)||d+out<.012)return 'Chisel a clear drop below the box to the floor'
    }
  }
  return ''
}

// Connect the two outgoing tangents. The U has two quarter circles and a
// straight centre. Around an inside corner the tangents share one fillet.
function bridge(a:Vector3,b:Vector3,u:Vector3,v:Vector3){
  const d=b.clone().sub(a),length=d.length(),dot=u.dot(v)
  const path=[a]
  function line(q:Vector3){
    const p=path.at(-1)!,n=Math.ceil(p.distanceTo(q)/.009)
    if(p.distanceToSquared(q)<1e-12)return
    for(let i=1;i<=n;i++)path.push(p.clone().lerp(q,i/n))
  }
  function arc(start:Vector3,dir:Vector3,endDir:Vector3,r:number){
    line(start)
    const n=Math.max(24,Math.ceil(Math.PI*r/.018))
    for(let i=1;i<=n;i++){
      const t=Math.PI*i/(2*n)
      path.push(start.clone().addScaledVector(dir,r*Math.sin(t)).addScaledVector(endDir,r*(1-Math.cos(t))))
    }
  }
  if(dot>.99999&&Math.abs(d.dot(u))<.001){
    if(length<.21)return
    const across=d.normalize(),r=Math.max(elbow,Math.min(maxRadius,length*.34))
    arc(a.clone().addScaledVector(u,tangent),u,across,r)
    arc(b.clone().addScaledVector(v,r+tangent).addScaledVector(across,-r),across,v.clone().negate(),r)
    line(b)
    return {path,turns:2}
  }
  if(Math.abs(dot)<.00001){
    const x=d.dot(u),z=-d.dot(v),r=Math.min(.34,x-.018,z-.018)
    if(r<elbow)return
    arc(a.clone().addScaledVector(u,x-r),u,v.clone().negate(),r)
    line(b)
    return {path,turns:1}
  }
  if(dot<-.99999&&d.dot(u)>.32){
    const span=d.dot(u),lateral=d.clone().addScaledVector(u,-span)
    if(lateral.length()>span*span/(6*elbow))return
    const n=Math.ceil(length/.008)
    for(let i=1;i<=n;i++){
      const t=i/n
      path.push(a.clone().addScaledVector(u,t*span).addScaledVector(lateral,t*t*(3-2*t)))
    }
    return {path,turns:lateral.length()>.002?2:0}
  }
}
// Camera-facing coordinates for the dashed plan. Use the same physical
// arcs as installation and project them before drawing on the flat sheet.
export function slabGuide(from:XY,to?:XY){
  const leg=(p:XY)=>bendDown(new Vector3(p.x,p.y,pipeZ),1,pipeRadius)
  const a=leg(from),outward=new Vector3(0,0,1)
  if(!to)return [...a,a.at(-1)!.clone().addScaledVector(outward,tailLength)]
  const b=leg(to),span=bridge(a.at(-1)!,b.at(-1)!,outward,outward)
  if(!span)return []
  return [...a,...span.path.slice(1,-1),...b.reverse()]
}
function blocked(work:Work,path:Vector3[],other:Vector3[][]){
  const {plan,site,crew}=work.world
  // Workers move through the same list as stationary site obstacles. Their
  // boots must not invalidate their own route on arrival or during reload.
  const obstacles=site?.solids.filter(s=>!crew?.isWorkerCollider?.(s))??[]
  for(const p of path){
    if(Math.abs(p.x)>5-tolerance||Math.abs(p.z)>4-tolerance)return 'Keep the pipe on the slab'
    for(const wall of plan.walls){
      const q=toLocal(wall,p.x,p.z)
      if(Math.hypot(Math.max(0,Math.abs(q.x)-wall.width/2),Math.max(0,q.z,-wall.depth-q.z))<tolerance)return 'A wall blocks the floor route'
    }
    for(const s of obstacles){
      if(s.top<=0)continue
      const q=solidLocal(s,p.x,p.z)
      if(Math.hypot(Math.max(0,Math.abs(q.x)-s.w/2),Math.max(0,Math.abs(q.z)-s.d/2))<tolerance)return 'Clear the floor between the boxes'
    }
    if(other.some(pts=>pts.some(q=>q.distanceToSquared(p)<.023**2)))return 'A pipe blocks the floor route'
  }
  return ''
}

// A free tail is a real pipe with one knockout. Its open mouth continues
// along the tangent of the 95 mm bend and rests on the slab.
export function floorTail(work:Work,b:Box,cases:Box[],port:string,preview=false):{error:string,route?:FloorTail}{
  const p=ports(b).find(q=>q.link.port===port&&q.normal.y===-1)
  if(!p||b.angle||b.levelled===false||b.y<.17||work.pvc.used(b.id).includes(port))return {error:'Check the free bottom entry'}
  const leg=drop(b,p,pipeRadius),path=leg.path.slice(),end=path.at(-1)!
  for(let i=1;i<=27;i++)path.push(end.clone().add(new Vector3(0,0,(b.back?-1:1)*tailLength*(i/27))))
  const busy=work.pvc.wallPaths(b.wall,b.back)
  if(!b.back)work.outlets.forEach((o,i)=>{if(o.wall===b.wall.spec.id&&work.jobs[i].pipe)busy.push(work.paths[i])})
  const existing=work.pvc.pipes.filter(p=>p.floor).map(p=>p.path.map(q=>q.clone().applyMatrix4(p.wall.root.matrixWorld)))
  const outside=path.filter(v=>(b.back?-b.wall.spec.depth-v.z:v.z)>.035)
  const error=checkLeg(b,leg,cases,busy,preview)||blocked(work,outside.map(v=>toWorld(b,v)),existing)
  if(error)return {error}
  return {error:'',route:{path,legs:[leg],links:[p.link,null],turns:1}}
}
export function floorRoute(work:Work,a:Box,b:Box,cases:Box[],fixed?:FloorLinks,preview=false):Result{
  if(a.id===b.id)return fail('Choose two different boxes')
  if(a.angle||b.angle||a.levelled===false||b.levelled===false)return fail('Level both boxes first')
  if(Math.min(a.y,b.y)<.17)return fail('Leave room below each box for the bend')
  const pvc=work.pvc
  const height=pipeRadius
  const choices=(box:Box,to:Box,which:number)=>{
    const dir=Math.sign(towards(box,to)),used=pvc.used(box.id).concat(fixed?[]:pvc.reserved?.(box.id)??[])
    return ports(box).filter(p=>p.normal.y===-1&&!used.includes(p.link.port)&&
      (!fixed||fixed[which]?.port===p.link.port&&fixed[which]?.box===box.id))
      .sort((p,q)=>dir*(q.tip.x-p.tip.x))
  }
  const first=choices(a,b,0),last=choices(b,a,1)
  if(!first.length||!last.length)return fail('No free entry under this box')
  const existing=pvc.pipes.filter(p=>p.floor).map(p=>p.path.map(q=>q.clone().applyMatrix4(p.wall.root.matrixWorld)))
  let problem=''
  const legs=(box:Box,picks:Port[])=>{
    const busy=pvc.wallPaths(box.wall,box.back)
    if(!box.back)work.outlets.forEach((o,i)=>{if(o.wall===box.wall.spec.id&&work.jobs[i].pipe)busy.push(work.paths[i])})
    return picks.flatMap(port=>{
      const leg=drop(box,port,height)
      const outside=leg.path.filter(p=>(box.back?-box.wall.spec.depth-p.z:p.z)>.035)
      const error=checkLeg(box,leg,cases,busy,preview)||blocked(work,outside.map(p=>toWorld(box,p)),existing)
      if(error){problem||=error;return []}
      return [{leg,port}]
    })
  }
  const starts=legs(a,first),ends=legs(b,last)
  if(!starts.length||!ends.length)return fail(problem)
  problem=''
  for(const start of starts)for(const end of ends){
    const left=start.leg.path,right=end.leg.path
    const middle=bridge(toWorld(a,left.at(-1)!),toWorld(b,right.at(-1)!),normal(a),normal(b))
    if(!middle)continue
    const obstruction=blocked(work,middle.path,existing)
    if(obstruction){problem||=obstruction;continue}
    const path=[...left,...middle.path.slice(1,-1).map(p=>relative(a,p)),
      ...right.slice().reverse().map(p=>relative(a,toWorld(b,p)))]
    return {error:'',route:{path,legs:[start.leg,end.leg],links:[start.port.link,end.port.link],turns:2+middle.turns}}
  }
  return fail(problem||'Choose boxes with room for a floor bend')
}

// Keep the audited path for length and collision queries. The draw mesh
// needs no intermediate rings on straight sections of the same tube.
export function floorMeshPath(path:Vector3[]){
  return path.filter((p,i)=>{
    if(i<7||i>=path.length-7)return true
    const a=p.clone().sub(path[i-1]).normalize(),b=path[i+1].clone().sub(p).normalize()
    return a.dot(b)<1-1e-14
  })
}
