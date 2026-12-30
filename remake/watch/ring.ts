import {MathUtils,Vector3} from 'three'
import {initialPlan,type WallPlan} from '../plan'
import {dbBottom,dbHalf,dbOpening,dbPipe,dbPorts,dbRequired} from '../db-spec'
import {pipeZ} from '../route'
import {brickCourseHeight} from '../fracture'

const {cos,sin,PI}=Math
const {lerp,clamp,smoothstep}=MathUtils
export const datum=.50,boardHeight=1.44,switchHeight=1.1,finishPlane=.018
export const onWall=(w:WallPlan,u:number,y:number,d=0)=>
  new Vector3(w.x+u*cos(w.yaw)+d*sin(w.yaw),y,w.z-u*sin(w.yaw)+d*cos(w.yaw))

function point(id:number,wall:number,x:number,name:string,kind:'board'|'double'|'two-way'|'outside'|'lamp',entries:number[],back=false){
  const w=initialPlan.walls.find(a=>a.id===wall)!
  const lamp=kind==='lamp',control=kind==='two-way'||kind==='outside',light=control||lamp
  const y=lamp?(back?1.98:2.1):control?switchHeight:id?datum+.037:boardHeight
  // The moulded box rim is 3 mm proud of its seating origin. The DB
  // model is already referenced to its face. Both meet the ruled guides.
  const seat=finishPlane-(id?.003:0)
  const gang=light?1 as const:2 as const
  const side=back?-1:1,yaw=w.yaw+(back?Math.PI:0)
  const world=(u:number,v:number,d=0)=>onWall(w,x+side*u,v,side*d-(back?w.depth:0))
  return {id,name,kind,light,control,lamp,back,side,yaw,gang,w,x,y,entries,half:light?.037:id?.072:dbHalf,h:id?.037:dbBottom,
    seat,centre:world(0,y,seat),world}
}
export type Point=ReturnType<typeof point>
const socket=(id:number,wall:number,x:number)=>point(id,wall,x,'S'+id,'double',[-.014,.014])
// The west return belongs only to DB-01. The two-way pair serves the two
// entrances. The right-hand single switch at the garden door is independent.
export const points=[point(0,2,.02,'DB-01','board',dbPorts),
  socket(1,1,-1.5),socket(2,1,0),socket(3,1,1.48),
  socket(4,11,-.68),socket(5,11,.48),socket(6,5,.05),
  socket(7,7,-.768),socket(8,7,.35),socket(9,3,-.17),socket(10,3,.57),
  point(11,3,1.078,'A1','two-way',[-.014,.014]),
  point(12,7,-1.300,'A2','two-way',[-.014,.014]),
  point(13,7,-1.39,'EXT','outside',[-.014,.014]),
  point(14,1,-1.11,'L1','lamp',[.014]),
  point(15,1,1.11,'L2','lamp',[-.014,.014]),
  point(16,8,.112,'P1','lamp',[-.014],true)]
// The two 74 mm cases share one bed at the garden door. Leave 16 mm
// between the rims, including while the neighbouring bed is still wet.
export const pairMid=(points[12].x+points[13].x)/2
export const ringCount=11
const porch=points[16]
export const bore={
  x:porch.x+porch.side*porch.entries[0],y:.023,r:.030,
  at:93.25,feed:94.02,through:97.22,end:98.52,steps:14
}
export const boreFace=onWall(porch.w,bore.x,bore.y)
export const boreDepth=(t:number)=>porch.w.depth*clamp((t-bore.feed)/(bore.through-bore.feed),0,1)
export const drilling=Array.from({length:bore.steps},(_,i)=>({
  x:bore.x,y:bore.y,at:lerp(bore.feed,bore.through,(i+1)/bore.steps),r:bore.r+.009
}))
const normal=(p:Point)=>new Vector3(sin(p.yaw),0,cos(p.yaw))
const floor=.012,radius=.10
function drop(p:Point,entry:number){
  const u=p.entries[entry]
  if(!p.id)return dbPipe({x:p.x,y:p.y,back:false},entry).slice(0,-41).map(a=>p.world(a.x,a.y+p.y,a.z+p.seat))
  return [p.world(u,p.y-.031,pipeZ+p.seat),p.world(u,floor+radius,pipeZ+p.seat)]
}

// One interior sweep, tangent to the low hole before it enters the pier.
// The outside elbow faces into the house. No PVC loops around the jamb.
function porchPath(start:Vector3[],end:Vector3[]){
  const a=start.at(-1)!.clone().setY(floor),b=end.at(-1)!.clone().setY(floor)
  const n=normal(porch),across=b.clone().sub(a).setZ(0)
  const entry=boreFace.clone().setY(floor).addScaledVector(n,-.08)
  const c=a.clone().addScaledVector(across,.42).addScaledVector(n,-.42)
  const d=entry.clone().addScaledVector(n,-.42)
  const edge=(u:number)=>a.clone().multiplyScalar((1-u)**3)
    .addScaledVector(c,3*u*(1-u)**2).addScaledVector(d,3*u*u*(1-u)).addScaledVector(entry,u**3)
  const first=radius/(3*c.distanceTo(a)),delta=b.distanceTo(entry)-radius
  for(let i=1;i<=40;i++){
    const angle=i*PI/80,h=radius*(1-cos(angle)),y=floor+radius*(1-sin(angle))
    start.push(edge(first*h/radius).setY(y))
    end.push(b.clone().addScaledVector(n,-h).setY(y))
  }
  for(let i=1;i<=160;i++)start.push(edge(lerp(first,1,i/160)))
  for(let i=1;i<20;i++)start.push(entry.clone().addScaledVector(n,delta*i/20))
  return [...start,...end.reverse()]
}

// Turn straight out of the vertical into the bearing of the destination.
// A shared wall gets one shallow sweep, never a pair of square doglegs.
// The first and last 100 mm follow that same curve while changing height.
function route(id:number,a:Point,ai:number,b:Point,bi:number,bow?:number){
  const start=drop(a,ai),end=drop(b,bi)
  if(b.back)return {id,a,b,ai,bi,path:porchPath(start,end),length:0,sweep:.42,turns:2,ring:false}
  const A=start.at(-1)!.clone().setY(floor),B=end.at(-1)!.clone().setY(floor)
  const n=normal(a),length=A.distanceTo(B)
  const sweep=bow??(n.dot(normal(b))>.999?clamp(.24*length,.205,.44):0)
  // Keep the two closely spaced 1G entries parallel where they meet
  // the face. The wider return runs outside both control ducts.
  const bias=id===11||id===12||id===10?.145:0
  const depth=(u:number)=>sweep+bias*(id===10?1-u:u)
  const point=(u:number)=>A.clone().lerp(B,u).addScaledVector(n,4*u*(1-u)*depth(u))
  const d=radius/Math.hypot(length,4*depth(0)),e=radius/Math.hypot(length,4*depth(1))
  for(let i=1;i<=40;i++){
    const angle=i*PI/80,u=d*(1-cos(angle)),y=floor+radius*(1-sin(angle))
    start.push(point(u).setY(y));end.push(point(1-e*(1-cos(angle))).setY(y))
  }
  const span:Vector3[]=[],steps=Math.ceil(length/.012)
  for(let i=1;i<steps;i++)span.push(point(lerp(d,1-e,i/steps)))
  const path=[...start,...span,...end.reverse()]
  return {id,a,b,ai,bi,path,length:0,sweep,turns:2,ring:id<ringCount}
}
export const runs=[
  ...Array.from({length:10},(_,i)=>route(i,points[i],i?1:5,points[i+1],0)),
  route(10,points[10],1,points[0],2,.47),
  route(11,points[0],0,points[11],1,.29),
  route(12,points[0],1,points[11],0,.37),
  route(13,points[0],3,points[12],1),
  route(14,points[0],4,points[13],1),
  route(15,points[12],0,points[15],1),
  route(16,points[15],0,points[14],0,.56),
  route(17,points[13],0,points[16],0)
]
// Keep the plan bearing through each crossing. Raise only the upper run
// by one pipe diameter plus clearance, with a smooth approach and landing.
function bridge(id:number,from:'a'|'b',lo:number,up:number,down:number,hi:number,rise=.024){
  const r=runs[id],p=r[from],tip=p.world(p.entries[from==='a'?r.ai:r.bi],floor,pipeZ+p.seat)
  for(const v of r.path){
    if(v.y!==floor)continue
    const u=v.distanceTo(tip)
    if(u<hi)v.y+=rise*smoothstep(u,lo,up)*(1-smoothstep(u,down,hi))
  }
}
// The close pair leaves too little straight pipe for a separate rise.
// Form A2's first elbow higher, clearing the return below in one arc.
for(const v of runs[15].path.slice(1)){
  const a=runs[15].path[0],distance=Math.hypot(v.x-a.x,v.z-a.z)
  if(distance>.36)break
  v.y+=.030*(1-smoothstep(distance,.154,.36))
}
bridge(15,'b',.10,.23,.31,.50)
bridge(16,'a',.26,.48,.62,.86)
bridge(16,'b',.26,.48,.62,.86)
bridge(6,'b',.10,.28,.86,1.16,.028)
for(const run of runs){
  run.length=run.path.reduce((sum,v,i)=>sum+(i?v.distanceTo(run.path[i-1]):0),0)
}

// Finish the cabinet first. Below it each new bay is three brick
// courses high. Lift clear before moving to the next downward cut.
type Downstroke={section:number,lane:number,top:number,bottom:number}
export type Blow={at:number,x:number,y:number,stroke?:Downstroke}
export function strikes(p:Point,start:number,end:number){
  const beats:Blow[]=[]
  if(p.kind==='board'){
    const pitch=brickCourseHeight(p.w.height)
    const levels=[p.y+p.h+.024,p.y-p.h]
    for(let n=Math.floor((p.y-p.h)/pitch)-2;n>0;n-=3)levels.push(n*pitch)
    levels.push(0)
    const powered=.65,period=(end-start-.12)/(3*(levels.length-1)-1+powered)
    for(let section=0;section<levels.length-1;section++){
      const top=levels[section],bottom=levels[section+1]
      const high=section?top-.006:p.y+p.h-.006,low=bottom+.006
      const steps=Math.ceil((high-low)/.018)
      for(let lane=0;lane<3;lane++){
        const stroke={section,lane,top,bottom}
        const x=p.x+(lane-1)*dbHalf*2/3
        for(let j=0;j<=steps;j++){
          const u=j/steps,y=lerp(high,low,u)
          beats.push({at:start+.06+period*(section*3+lane+powered*u),x,y,stroke})
        }
      }
    }
    return beats
  }
  const rows=3,columns=p.light?3:5
  const stroke=(x:number,y:number)=>beats.push({at:0,x:p.x+p.side*x,y})
  for(let row=0;row<rows;row++)for(let i=0;i<columns;i++){
    const u=(row%2?-1:1)*(2*i/(columns-1)-1)*(p.half-.006)
    stroke(u,p.y+(1-2*row/(rows-1))*(p.h-.007))
  }
  const last=p.y-p.h-.023,n=Math.ceil((last-.006)/.038)
  // Twin entries share one central throat.
  for(let j=0;j<=n;j++)stroke(p.entries.length===2?0:p.entries[0],lerp(last,.006,j/n))
  for(let i=0;i<beats.length;i++)beats[i].at=start+(end-start)*(i+.7)/beats.length
  return beats
}

const mouthFlare=(y:number)=>y<.113?.106*(1-smoothstep(y,0,.112)):0
// Cut both masonry and plaster down to the slab. The mouth of each slot
// follows the actual outgoing elbow, including oblique corner exits.
export function cutSample(p:Point,beats:Blow[],x:number,y:number){
  const dx=Math.abs(x-p.x),dy=Math.abs(y-p.y),drop=p.y-p.h-y
  const grain=.0025*sin(372*x+613*y)+.0015*sin(881*x-221*y)
  const recess=dx<p.half+.018+grain&&(dy<p.h+.017+grain||!p.id&&drop>=0&&drop<.05+grain)
  const flare=p.back?0:mouthFlare(y)
  const throat=p.entries.length===2?dx<.038+grain+flare:Math.abs(x-p.x-p.side*p.entries[0])<.025+grain+flare
  const ch=drop>=-.012&&(p.id?throat:dx<dbHalf+.016+grain+flare)
  if(!recess&&!ch)return
  // Three adjacent fracture zones open only behind the descending
  // blade. Leave neighbouring clay and the bay below in place.
  const seam=.007*sin(97*y)+.005*sin(149*y+330*x)
  const lane=x-p.x<-dbHalf/3+seam?0:x-p.x>dbHalf/3+seam?2:1
  let height=Infinity,across=Infinity,at=0
  for(const b of beats){
    if(b.stroke&&(y<b.stroke.bottom||y>=b.stroke.top||lane!==b.stroke.lane))continue
    const h=Math.abs(b.y-y),u=Math.abs(b.x-x)
    if(h<height||h===height&&u<across){height=h;across=u;at=b.at}
  }
  if(!Number.isFinite(height))return
  // Allow for uneven joints at the bottom of the wall as well as the
  // chipped lip. The nominal column depth and the drawn surface can differ.
  const depth=p.id?(recess?.057:.054):recess?dbOpening+.012:dbRequired(drop)+.018
  const through=p.back&&Math.hypot(x-bore.x,y-bore.y)<bore.r+grain*.42
  return {at,depth:depth+grain,frontDrill:through?drilling:undefined}
}
export function hitAt(beats:Blow[],at:number){
  const last=beats.at(-1)!
  if(at<=beats[0].at||at>=last.at){
    const b=at<=beats[0].at?beats[0]:last
    return {x:b.x,y:b.y,withdraw:0,phase:.70}
  }
  const i=beats.findIndex(b=>b.at>=at),a=beats[i-1],b=beats[i]
  const u=(at-a.at)/(b.at-a.at)
  if(b.stroke&&a.stroke!==b.stroke){
    // Leave the brick before raising or shifting the hammer. No chip,
    // impact or change to the spray during the unpowered return.
    const withdraw=smoothstep(u,0,.24)*(1-smoothstep(u,.76,1))
    const k=smoothstep(u,.16,.84)
    return {x:lerp(a.x,b.x,k),y:lerp(a.y,b.y,k),withdraw,phase:withdraw>0?0:.70}
  }
  const k=b.stroke?u:smoothstep(u,0,1)
  return {x:lerp(a.x,b.x,k),y:lerp(a.y,b.y,k),withdraw:0,phase:(u+.70)%1}
}
