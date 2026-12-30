import {cases,rowCount,validRow,type BoxRow} from './box-row'
import {clamp,type Plan,type WallPlan} from './plan'
import {occupiedByFixture} from './house/renovation'
import {accessError} from './plan-access'
import {socketRoutes,validFeed,type Feed,type FloorTask} from './socket-routes'

// Coordinates are measured in metres in the actual wall's local frame.
// The drawing, validation and spray transfer all use the same centreline.
type Point={x:number,y:number}
export type PlanFixing=BoxRow&{via?:Feed,id:number,wall:number,back?:boolean,circuit:number}
export type PlanRoute={floor?:FloorTask,wall:number,back:boolean,circuit:number,from:number,to?:number,points:Point[]}
const inks=[0xffb415,0x00bbff,0xff6a8b,0x30d5a5,0xbf93ff,0xff713b]
export const circuitColor=(circuit:number)=>inks[(circuit-1)%inks.length]
const limitX=(wall:WallPlan)=>wall.width/2-.13
// Keep the same headroom on every wall, including short window sills.
export const maxFixingHeight=(wall:WallPlan)=>Math.floor((wall.height-.20)*100+1e-8)/100
const centimetres=(n:number)=>Math.round(n*100)/100

export function snapFixing(wall:WallPlan,x:number,y:number,via?:Feed):Point{
  const base=via==='floor'||via==='over'?.037:0
  return {x:clamp(centimetres(x),-limitX(wall),limitX(wall)),y:clamp(centimetres(y-base)+base,.32,maxFixingHeight(wall))}
}

function connect(a:Point,b:Point){
  const {x,y}=a,end={x:b.x,y:b.y}
  if(x===b.x||y===b.y)return [{x,y},end]
  // Keep the first and last 14 cm straight so a real knockout and throat
  // fit ahead of each bend, including on the wider double box.
  if(Math.abs(x-b.x)>=.28){
    const mid=(x+b.x)/2
    return [{x,y},{x:mid,y},{x:mid,y:b.y},end]
  }
  if(Math.abs(y-b.y)>=.28){
    const mid=(y+b.y)/2
    return [{x,y},{x,y:mid},{x:b.x,y:mid},end]
  }
  return [{x,y},{x:b.x,y},end]
}

export function planRoutes(plan:Plan,points:PlanFixing[]):PlanRoute[]{
  const routes:PlanRoute[]=[],groups=new Map<string,PlanFixing[]>()
  for(const p of points){
    const key=[p.wall,!!p.back,p.circuit].join('/')
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(p)
  }
  for(const group of groups.values()){
    const {wall,circuit}=group[0],back=!!group[0].back
    const spec=plan.walls.find(w=>w.id===wall)
    if(!spec)continue
    if(group[0].via==='floor'||group[0].via==='over'){
      routes.push(...socketRoutes(group,spec))
      continue
    }
    if(group.length===1){
      const {x,y,id}=group[0]
      const top=Math.min(y+.52,spec.height-.06)
      routes.push({wall,back,circuit,from:id,points:[{x,y},{x,y:top-y>=.25?top:Math.max(.06,y-.52)}]})
      continue
    }
    // Visit each vertical stack just once. Join adjacent stacks at their
    // nearest end, keeping the return path out of already installed PVC.
    group.sort((a,b)=>a.x-b.x||a.y-b.y)
    const chain:PlanFixing[]=[]
    for(let i=0;i<group.length;){
      let end=i+1
      while(end<group.length&&Math.abs(group[end].x-group[i].x)<1e-8)end++
      const column=group.slice(i,end),last=chain.at(-1)
      if(last&&Math.abs(last.y-column.at(-1)!.y)<Math.abs(last.y-column[0].y))column.reverse()
      chain.push(...column)
      i=end
    }
    // Every continuation cuts towards the shared, already fitted box.
    for(let i=1;i<chain.length;i++){
      const a=chain[i],b=chain[i-1]
      let path=connect(a,b)
      // The couplers occupy the inner side ports. Route across the free
      // top/bottom entries when a sideways lead would cut through a mate.
      if(a.x!==b.x&&((a.x<b.x)!==back?a:b).attached?.length){
        const high=Math.max(a.y,b.y)+.18,low=Math.min(a.y,b.y)-.18
        const y=high<=spec.height-.04?high:low
        path=[{x:a.x,y:a.y},{x:a.x,y},{x:b.x,y},{x:b.x,y:b.y}]
      }
      routes.push({wall,back,circuit,from:a.id,to:b.id,points:path})
    }
  }
  // Independent feeds in a column must not pass through the next box.
  // Give full chains priority, then try each free outlet of a single box.
  const taken=routes.filter(r=>r.to!==undefined)
  for(const r of routes)if(r.to===undefined&&!r.floor&&points.find(p=>p.id===r.from)?.via!=='over'){
    const {x,y}=r.points[0],edge=plan.walls.find(w=>w.id===r.wall)!.width/2-.06
    const ends=[r.points[1],{x,y:Math.max(.06,y-.52)},
      {x:Math.min(edge,x+.52),y},{x:Math.max(-edge,x-.52),y}]
    for(const end of ends){
      if(Math.hypot(end.x-x,end.y-y)<.25)continue
      const span={a:r.points[0],b:end}
      if(points.some(p=>blocksRoute(p,r,[span])))continue
      if(taken.some(other=>other.wall===r.wall&&other.back===r.back&&segments(other).some(s=>collision(s,span))))continue
      r.points[1]=end
      break
    }
    taken.push(r)
  }
  return routes
}

// Keep the spacing below the 25 mm limit used by the chisel's continuous
// sweep. Include the corner itself exactly once, and both endpoint centres.
export function* routeDabs(route:PlanRoute){
  const {points}=route
  yield points[0]
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i]
    if(route.floor?.kind==='drops'&&i===2){yield b;continue}
    const count=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/.016)
    for(let n=1;n<count;n++)yield {x:a.x+(b.x-a.x)*n/count,y:a.y+(b.y-a.y)*n/count}
    yield b
  }
}

type Segment={a:Point,b:Point,start?:number,end?:number}
function blocksRoute(p:PlanFixing,route:PlanRoute,spans:Segment[]){
  if(p.wall!==route.wall||!!p.back!==route.back)return false
  const own=p.id===route.from||p.id===route.to
  return cases(p,p.back).some((p,i)=>!(own&&!i)&&spans.some(({a,b})=>Math.abs(p.x-clamp(p.x,Math.min(a.x,b.x),Math.max(a.x,b.x)))<(p.gang===1?.11:.145)-(own?.05:0)&&
    Math.abs(p.y-clamp(p.y,Math.min(a.y,b.y),Math.max(a.y,b.y)))<.11))
}
function segments(route:PlanRoute):Segment[]{
  return route.points.slice(1).map((b,i)=>({a:route.points[i],b,
    start:i===0?route.from:undefined,end:i===route.points.length-2?route.to:undefined}))
}
function collision(s:Segment,t:Segment){
  // Consecutive runs may meet at a common box, but may not leave on the
  // same side and double back through the installed PVC.
  if(s.start!==undefined&&s.start===t.end||s.end!==undefined&&s.end===t.start)
    return (s.b.x-s.a.x)*(t.b.x-t.a.x)+(s.b.y-s.a.y)*(t.b.y-t.a.y)<0
  const gap=(a:number,b:number,c:number,d:number)=>
    Math.max(0,Math.max(Math.min(a,b),Math.min(c,d))-Math.min(Math.max(a,b),Math.max(c,d)))
  return Math.hypot(gap(s.a.x,s.b.x,t.a.x,t.b.x),gap(s.a.y,s.b.y,t.a.y,t.b.y))<.085
}

export function fixingError(plan:Plan,points:PlanFixing[]):string{
  if(!points.length)return 'Add a fixing to the plan.'
  if(points.length>36)return 'Use up to 36 fixings per plan.'
  const ids=new Set<number>()
  for(const [i,p] of points.entries()){
    if(!p||!Number.isSafeInteger(p.id)||ids.has(p.id)||!validRow(p)||![1,2].includes(p.gang)||
      !Number.isSafeInteger(p.circuit)||p.circuit<1||p.back!==undefined&&typeof p.back!=='boolean')return 'Check the fixing and circuit.'
    ids.add(p.id)
    const w=plan.walls.find(w=>w.id===p.wall)
    if(!w)return 'Select a wall in this room.'
    if(!validFeed(p.via))return 'Check the pipe direction.'
    const earlier=points.slice(0,i).filter(q=>q.wall===p.wall&&!!q.back===!!p.back)
    if(earlier.some(q=>q.circuit===p.circuit&&(q.via??'wall')!==(p.via??'wall')))return 'Keep one feed direction per circuit on this wall.'
    if(p.via&&p.via!=='wall'&&earlier.some(q=>q.via===p.via&&Math.abs(q.x-p.x)<.34-1e-8))
      return 'Leave 34 cm between pipe drops.'
    const access=accessError(plan,w,!!p.back)
    if(access)return access
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.abs(p.x)>limitX(w)+1e-8||p.y<.32||p.y>maxFixingHeight(w)+1e-8)
      return 'Wall '+p.wall+' · Keep the fixing on reachable brick.'
    for(const part of cases(p,p.back)){
      if(Math.abs(part.x)>limitX(w)+1e-8)return 'Move the joined boxes away from the wall edge.'
      if(points.slice(0,i).some(b=>b.wall===part.wall&&cases(b,b.back).some(q=>Math.hypot(part.x-q.x,part.y-q.y)<.30-1e-8)))
        return 'Wall '+p.wall+' · Leave 30 cm between fixings.'
      if(plan.finished&&p.wall===1&&!p.back){
        const h=part.gang===1?.04:.075
        for(let x=-h;x<=h+.001;x+=.01)for(let y=-.04;y<=.041;y+=.01)
          if(occupiedByFixture(part.x+x,part.y+y))return 'Wall 1 · Move the box clear of the existing installation.'
      }
    }
  }
  if(rowCount(points)>36)return 'Use up to 36 boxes per plan.'
  const lines=planRoutes(plan,points).filter(r=>r.floor?.kind!=='drops').map(route=>({route,spans:segments(route)}))
  for(const [i,{route,spans}] of lines.entries()){
    if(plan.finished&&route.wall===1&&!route.back){
      for(const p of routeDabs(route))if(occupiedByFixture(p.x,p.y))return 'Wall 1 · Route around the existing installation.'
    }
    if(points.some(p=>blocksRoute(p,route,spans)))return 'Wall '+route.wall+' · Move the fixing clear of the pipe.'
    for(const line of lines.slice(0,i)){
      if(line.route.wall!==route.wall||line.route.back!==route.back)continue
      // Pairs of parallel knockouts belong to the same run. Unlike a
      // generic line they do not share a centre point on the moulding.
      if(route.circuit===line.route.circuit&&(route.floor||points.find(p=>p.id===route.from)?.via==='over'))continue
      if(spans.some(s=>line.spans.some(t=>collision(s,t))))return 'Wall '+route.wall+' · Separate the pipe routes.'
    }
  }
  return ''
}
