import {pairs,cableAt,finalCheck,type CableState} from './cable-pull'
import {MathUtils,Vector3} from 'three'
import {assembly,cleanup,clean,stageStock,stockClear,fetchBarrow,parkBarrow,takeWheel,lockWheel,deliver,parked,laserStart,laserAt,laserEnd,duration,drumStart,equipmentClear,finish,hub,moveDrum,moveLevel,moveStock,place,securing,stock,tripod,trolley,type Place} from './handling'
export {assembly,cleanup,duration,finish,hub,tripod,trolley,type Place} from './handling'
import {planStock,insertion} from './pipe-stock'
import {footSupport} from './support'
import {sweeps,dumps,panState} from './cleanup'
import {points,runs,strikes,hitAt,bore,boreFace,type Point,type Blow} from './ring'
import {floorMeshPath} from '../floor-route'
import {chiselReach,type CrewPose} from '../crew-task'
import type {Wall} from '../world'

const {PI,sin,cos,atan2,hypot}=Math
const {smoothstep,lerp,clamp}=MathUtils
export type Foot=Place&{lift:number,grade?:number}
export type Frame={body:Place,feet:[Foot,Foot],sway:number,moving:number,work:number,crouch:number,pose:CrewPose|null,
  action:string,label:string,subject?:number,repositioning?:boolean,carrying?:boolean,sight?:number,hinge?:number,
  pad?:Place,phase?:number,focus?:Vector3,strip?:number,brace?:number,cable?:CableState,giving?:boolean}
type Task={at:number,end:number,place:Place,action:string,label:string,subject?:number,goal?:Vector3,tool?:string,
  drive?:(t:number)=>Place,inlet?:Vector3,beats?:Blow[],link?:Vector3[],via?:Place[],pad?:Place,strip?:number}
const xyz=(x:number,y:number,z:number)=>new Vector3(x,y,z)
export const countdown=3
export {laserAt}
export const chapters=[
  [0,'Spray marks'],[3,'Chiselling'],[10.15,'Mixing mortar'],[stageStock,'Clear cement & sand'],
  [fetchBarrow,'Park the barrow'],[takeWheel,'Turn the handwheel'],[deliver,'Delivery'],
  [laserStart,'Laser · 50 cm'],[47.1,'First box'],[54,'Switch chases'],
  [70,'Chisel light boxes'],[78.9,'Fit DB-01'],[bore.at,'Drill at floor level'],
  [106.2,'All three fitting'],[122.5,'Indoor light boxes'],[131.44,'Switch boxes'],[156.08,'Porch light box'],
  [cleanup,'Sweep the porch'],[171.5,'Empty rubble into tub'],[drumStart,'Move the mixer'],[191.8,'Sweep the floor'],[203.85,'Clean the mixing area'],[220.8,'Empty the pan'],
  [assembly,'Bend & lay PVC'],[246,'Two-way routes'],[259,'Porch conduit'],[272,'Run to DB-01'],
  [281.45,'Cross the pipes'],[285,'A2 to L2'],[293,'Saved offcuts'],[298,'L2 to L1'],[306.4,'Push into factory bell'],[securing,'Tie wire & rebar'],[331,'Secure light drops'],
  [finish,'Inspect first fix'],...pairs.map(p=>[p.start,'Cable · '+p.label] as const),[finalCheck,'Isolated · no fittings']
] as const
const mouth=hub.clone().add(xyz(0,.188,-.257))
const feed=hub.clone().add(xyz(-.531,-.765,-.24))
const angle=(a:number,b:number,q:number)=>a+atan2(sin(b-a),cos(b-a))*q
const mix=(a:Place,b:Place,q:number)=>place(lerp(a.x,b.x,q),lerp(a.z,b.z,q),angle(a.yaw,b.yaw,q))
const distance=(a:Place,b:Place)=>hypot(a.x-b.x,a.z-b.z)
const stand=(p:Point,d:number,u=0)=>{
  const v=p.world(u,0,d)
  return place(v.x,v.z,p.yaw)
}
export const tracks:Task[][]=[[],[],[]]
function add(worker:number,t:Task){tracks[worker].push(t);return t}

// The same folding platform is used for cutting, fitting and the late
// cable draw. Both travel and the climb land on known tread positions.
const climbTime=1.84
const approach=(p:Place)=>place(p.x+.61*sin(p.yaw),p.z+.61*cos(p.yaw),p.yaw)
function climb(worker:number,subject:number,pad:Place,at:number,up:boolean,via?:Place[]){
  return add(worker,{at,end:at+climbTime,subject,action:up?'ascend':'descend',pad,
    label:(up?'Climb · ':'Step down · ')+points[subject].name,place:up?approach(pad):pad,via})
}
const porch=[place(1.29,2.77),place(1.29,3.83)]
const fromPorch=[...porch].reverse()
function highChase(worker:number,subject:number,at:number,via?:Place[]){
  const p=points[subject],pad=stand(p,.86)
  const up=climb(worker,subject,pad,at,true,via)
  const all=strikes(p,up.end,at+15)
  const high=all.filter(b=>b.y>1.63),low=all.slice(high.length)
  const down=climb(worker,subject,pad,at+5.88,false)
  const end=at+15.2
  for(const [beats,a,b,station] of [[high,up.end,down.at,pad],[low,down.end+.63,end,undefined]] as const){
    for(let i=0;i<beats.length;i++)beats[i].at=lerp(a,b,(i+.7)/beats.length)
    add(worker,{at:a,end:b,subject,action:'chisel',label:'Chisel '+p.name,tool:'hammer',
      place:station??stand(p,chiselReach(beats[0].y)),pad:station,beats})
  }
  return {at:up.end,end,subject,beats:all,via}
}
function chase(worker:number,subject:number,at:number,end:number){
  const p=points[subject],beats=strikes(p,at,end)
  return add(worker,{at,end,subject,action:'chisel',label:'Chisel '+p.name,tool:'hammer',
    place:stand(p,chiselReach(p.y)),beats})
}
// Complete each bay with three downstrokes. Work S1 first
// so S2 and the barrow handles stay clear while Leo picks it up.
export const chasing=[
  chase(0,0,countdown,20),chase(0,1,21.2,27.6),chase(0,2,29.68,36.08),
  chase(1,3,3,9.4),chase(1,4,11.6,18),chase(1,5,19.65,26.05),chase(1,6,28,34.4),
  chase(1,7,37,43.4),chase(1,8,45,51.4),chase(0,9,48.9,55.3),chase(0,10,39.9,47.25),
  chase(0,11,57.2,65.8),chase(1,12,53.55,61.2),chase(1,13,61.85,69.5),
  highChase(0,14,70,[place(-1.69,.13),place(-1.61,-1.06)]),highChase(0,15,87.55,[place(.18,-2.16),place(1.11,-2.01)]),
  highChase(1,16,72.25,porch)
]
chasing[7].via=[place(1.13,2.16)]
chasing[10].via=[place(-1.49,-1.15),place(-1.66,.29)]

// Return through the doorway and bore from the inside at slab level.
add(1,{at:bore.at,end:bore.end,action:'drill',label:'Drill inside · P1',subject:16,
  place:place(boreFace.x,boreFace.z-.808,PI),via:fromPorch,goal:boreFace})

const filling=[
  [3,4.45,'scoop','Load sand',xyz(stock.x-.029,.228,stock.z-.302),.87],
  [5.4,6.85,'empty','Tip in sand',mouth,1.14],
  [7.75,9.2,'cement','Load cement',xyz(stock.x-.080,.503,stock.z+.219),.92],
  [10,11.45,'tipCement','Add cement',mouth,1.14],
  [12.1,13.55,'water','Water & mix',mouth,.61]
] as const
export const motorStart=13, motorEnd=17
for(const [at,end,action,label,goal,d] of filling){
  // Stand clear of the parked front wheel with both boots. Face the
  // open end of the sack so the shovel still enters along its shaft.
  const side=action==='cement'?.19:0
  add(2,{at,end,place:place(goal.x-side,goal.z-d,PI+atan2(side,d)),action,label,goal,
    tool:action==='water'?'hose':'shovel',inlet:action==='water'?feed:undefined})
}
job(2,stageStock,stockClear,'stock','Roll out cement & sand',t=>moveStock(t).driver)
job(2,fetchBarrow,parkBarrow,'barrow','Position wheelbarrow',t=>trolley(t).driver,
  [...fromPorch,place(.94,.16),place(.89,-1.69)])
add(2,{at:takeWheel,end:lockWheel,place:place(hub.x+.858,hub.z+.016,PI/2),action:'pour',label:'Turn wheel · pour mortar'})
job(2,deliver,parked,'barrow','Deliver mortar',t=>trolley(t).driver)
add(2,{at:laserStart,end:laserEnd,place:place(tripod.x+.484,tripod.z,PI/2),action:'laser',label:'Set laser · 50 cm'})

function collect(worker:number,at:number,side:number,via?:Place[]){
  const pos=trolley(parked),goal=xyz(pos.x,.625,pos.z)
  const placeAt=side===0?place(pos.x+.28,pos.z-.65,PI-.39):place(pos.x+side*.56,pos.z,side*PI/2)
  add(worker,{at,end:at+1.05,place:placeAt,goal,tool:'trowel',action:'collect',label:'Collect mortar',via})
}

// The builders' finished screeds predate the electrical survey. Positions
// are measured along each face, including the sill wall and outside pier.
export type Strip={point:Point,u:number,lo:number,hi:number}
export const guides:Strip[]=[
  [4,-1.01,.92],[6,-.39,.38],[0,.61,-.58],[1,-.702,.702],
  [9,.818,.181,-.77],[7,-1.003,-.222,.973],[16,-.243,.156]
].flatMap(([id,...columns])=>{
  const p=points[id]
  return columns.map(x=>({point:p,u:x-p.side*p.x,lo:0,hi:p.w.height}))
})

// Span the two nearest screeds at every box. The beam moves in the
// operator’s hands near door jambs to keep both ends on the masonry.
export function levelSpan(p:Point){
  const centre=p.side*p.x,length=Math.min(2.5,p.w.width-.095),half=length/2
  const refs=guides.filter(g=>g.point.w===p.w).map(g=>g.point.side*g.point.x+g.u)
    .sort((a,b)=>Math.abs(a-centre)-Math.abs(b-centre)).slice(0,2)
  const limit=p.w.width/2-half-.024
  const left=Math.max(-limit,Math.max(...refs)+.044-half)
  const right=Math.min(limit,Math.min(...refs)-.044+half)
  const offset=clamp(centre,left,right)-centre
  return {length,offset}
}

function fixing(worker:number,subject:number,at:number,via?:Place[]){
  const p=points[subject],location=stand(p,.445),pad=p.lamp?location:undefined
  const start=pad?climb(worker,subject,pad,at,true,via).end:at
  const goal=p.centre
  const bed=add(worker,{at:start,end:start+1.64,place:location,pad,goal,tool:'trowel',action:'bed',subject,label:'Bed '+p.name,via:pad?undefined:via})
  const fit=add(worker,{at:bed.end,end:bed.end+1.56,place:location,pad,goal,tool:subject?'box':'db',action:'fit',subject,label:'Fit '+p.name})
  const level=add(worker,{at:fit.end,end:fit.end+1.8,place:location,pad,goal,action:'level',subject,label:'Level '+p.name})
  const end=pad?climb(worker,subject,pad,level.end,false).end:level.end
  return {worker,start,bed:bed.at+1.13,fit:fit.at+1.092,level:level.at+1.35,end}
}

const east=[place(1.09,1.99),place(1.1,.15)]
const west=[place(-1.68,.22),place(-1.38,-.75)]
const north=[place(-1.41,-1.64),place(-.17,-1.61),place(.43,-1.53)]
const outEast=[...east].reverse(),outWest=[...west].reverse()
const doorway=[...outEast,...porch]
collect(2,44.94,1,[place(-.22,.1),place(.74,.11)])
collect(2,53.79,1)
collect(2,63.37,1)
collect(2,75.44,-1,[place(1.23,.12),place(.89,-1.35),...north.slice(1).reverse(),place(-.51,-1.44)])
collect(2,87.36,0,[place(-1.39,-1.07),...north])
collect(2,99.02,0,[place(-.51,-1.68),place(.43,-1.53)])
collect(2,107.84,0)
collect(2,119.35,0)
collect(2,134.37,0)
collect(0,105.45,-1,[place(.09,-1.65),place(-.366,-1.59)])
collect(0,117.35,-1,west)
collect(0,128.76,-1,west)
const fromSouth=[place(-.51,2.09),place(1.11,2.05),place(1.10,.09)]
collect(1,102.1,1,east)
collect(1,114.2,1,east)
collect(1,126.7,1,fromSouth)
collect(1,139.45,1,east)
collect(1,151.45,1,east)
export const collections=tracks.flat().filter(a=>a.action==='collect').sort((a,b)=>a.at-b.at)
export const fittings=[
  fixing(2,0,78.9,[place(-1.63,-.61)]),
  fixing(2,1,91.25,[place(.44,-1.55),place(-.54,-1.65)]),fixing(2,2,101.15),
  fixing(2,3,110.69),fixing(2,4,47.1),fixing(2,5,56.55),fixing(2,6,66.3),
  fixing(1,7,106.2,outEast),fixing(1,8,118.25,[...fromSouth].reverse()),
  fixing(0,9,109.46,outWest),fixing(0,10,120.8,outWest),fixing(0,11,132.1,outWest),
  fixing(1,12,131.44,outEast),fixing(1,13,143.45,outEast),
  fixing(2,14,137.95,[place(.44,-1.55),place(-.48,-1.66)]),fixing(2,15,122.5),
  fixing(1,16,156.08,doorway)
]
function job(worker:number,at:number,end:number,action:string,label:string,drive:(t:number)=>Place,via?:Place[]){
  return add(worker,{at,end,place:drive(at),action,label,drive,via})
}
// While the light boxes are bedded, recheck neighbouring runs against
// the common plane. This pass never resets a previously levelled box.
function recheck(worker:number,subject:number,at:number,end:number,via?:Place[]){
  const p=points[subject]
  add(worker,{at,end,place:stand(p,.445),action:'level',subject,goal:p.centre,via,label:'Check flush · '+p.name})
}
recheck(0,9,138.9,141.7)
recheck(0,8,143.8,146.6)
recheck(0,7,148.6,151.9)
recheck(0,10,155.3,158.63,[place(-1.55,2.44)])
recheck(0,0,161.14,163.8,[place(-1.86,-.04)])
recheck(2,2,148.8,151.24)
recheck(2,3,153.35,155.86)
recheck(2,4,157.5,160.8)
recheck(2,5,162.6,165.53)
job(0,cleanup,169.78,'tripod','Pack the laser',t=>moveLevel(t).driver)
job(2,169.1,175.4,'barrow','Clear the barrow',t=>trolley(t).driver,[place(1.21,.48)])
job(0,171.88,175.08,'inspect','Prepare the mixer',()=>place(-1.72,.59,-2.16),
  [place(-3.42,-.08),place(-1.72,-.03)])
job(0,drumStart,equipmentClear,'drum','Tip & roll the mixer',t=>moveDrum(t).driver,
  [place(-1.42,.34),place(.28,.34)])
// A sweep is a planted task. Only the walks between stations can move
// the pan across the room, with the broom in the other hand.
for(const s of sweeps){
  const fixed=()=>s.spot
  job(s.worker,s.start,s.at,'setPan','Set down dustpan',fixed,s.via)
  job(s.worker,s.at,s.end,'sweep',s.ids.length?'Sweep into pan':'Sweep spilled mix',fixed)
  job(s.worker,s.end,s.leave,'pickup','Lift dustpan',fixed)
}
for(const d of dumps)job(d.worker,d.at,d.end,'tipPan','Empty into rubble bin',()=>d.spot,d.via)
job(2,219.82,222.45,'inspect','Check east floor',()=>place(1.59,1.52,-.65),[place(2.26,2.1)])
job(2,225.76,229.24,'inspect','Check cleared threshold',()=>place(-.85,2.05,-2.46))
function conduit(worker:number,subject:number,start:number,far=false,via?:Place[]){
  const run=runs[subject],p=far?run.b:run.a
  const tip=far?run.path.at(-1)!:run.path[0]
  const prep=stand(p,.62),goal=p.world(0,1.005,.13),location=stand(p,.45)
  const link=floorMeshPath(run.path).map(v=>{
    const a=v.clone().sub(tip).applyAxisAngle(xyz(0,1,0),-p.yaw)
    a.z+=.01
    return a
  })
  const title=run.a.name+' → '+run.b.name
  add(worker,{at:start,end:start+1.32,place:prep,action:'cut',tool:'cutter',goal,subject,label:'Cut · '+title,via})
  for(let i=0;i<2;i++)add(worker,{at:start+1.32+i*1.67,end:start+1.32+(i+1)*1.67,place:prep,
    action:'bendStock',tool:'bendStock',goal,subject,label:'Bend · '+title})
  const pad=p.lamp?location:undefined
  const at=pad?climb(worker,p.id,pad,start+5.23,true).end:start+5
  const seat=add(worker,{at,end:at+2.25,place:location,pad,action:'seat',tool:'pvc',goal:tip,link,subject,label:'Lay · '+title})
  const end=pad?climb(worker,p.id,pad,seat.end,false).end:seat.end
  return {worker,start,seat:seat.at+1.575,secure:Infinity,end}
}
// Every raised crossing goes in after the straight run beneath it.
export const conduits=[
  conduit(0,0,272,false,[...fromPorch,place(-.85,.08)]),
  conduit(1,1,233,false,[...fromPorch,place(.53,.04)]),conduit(1,2,246),conduit(1,3,259),conduit(1,4,272),conduit(1,5,285),
  conduit(2,6,298,true),conduit(2,7,233),conduit(2,8,246),
  conduit(0,9,233,false,[place(-2.51,.018),place(-1.82,-.063)]),conduit(0,10,298,true),conduit(0,11,246,true),conduit(0,12,285,true),
  conduit(2,13,259,true),conduit(2,14,272,true),conduit(2,15,285),
  conduit(1,16,298),conduit(0,17,257.25,true,[place(-.23,1.48),...porch])
]
export const stockPlan=planStock(conduits)
const support=footSupport(conduits,stockPlan.plans)
for(const track of tracks)for(const task of track)if(task.action==='cut'){
  const plan=stockPlan.plans[task.subject!]
  if(plan.saved)task.label='Reuse '+Math.round(plan.saved*1000)+' mm · '+task.label.slice(6)
}

// The last ring leg is assembled in view. Locate its factory mouth by
// the same measured centreline used to cut the stock. Both gloves and
// the pipe ends follow the same insertion and release in either direction.
function returnJoint(){
  const id=10,at=306.4,end=309.86,path=runs[id].path
  const joint=stockPlan.plans[id].joints[0],along=[0]
  for(let i=1;i<path.length;i++)along.push(along[i-1]+path[i].distanceTo(path[i-1]))
  const n=along.findIndex(s=>s>=joint)
  const axis=path[n].clone().sub(path[n-1]).normalize()
  const origin=path[n-1].clone().addScaledVector(axis,joint-along[n-1])
  const yaw=atan2(-axis.z,axis.x),out=xyz(sin(yaw),0,cos(yaw))
  const station=origin.clone().addScaledVector(out,.48)
  const position=(t:number)=>{
    const phase=clamp((t-at)/(end-at),0,1)
    const gap=(insertion+.032)*(1-smoothstep(phase,.33,.68))
    const lift=.151*(smoothstep(phase,0,.28)-smoothstep(phase,.72,1))
    return {gap,lift}
  }
  add(0,{at,end,action:'join',label:'S10 → DB · push fit',place:place(station.x,station.z,yaw),subject:id,goal:origin})
  return {id,at,end,joint,along,axis,origin,out,position}
}
export const joint=returnJoint()

// One ribbed bar bridges the chase. Bind the adjacent conduits as a pair.
// The wider DB has three pairs per row, each with a separate twist.
function tie(worker:number,subject:number,at:number,via?:Place[]){
  const p=points[subject],ys=p.lamp?[.29,.88,1.47,1.8]:p.control?[.29,.81]:p.id?[.275]:[.275,.72,1.07]
  const pairs=p.id?1:3,rows=[]
  let start=at
  for(const [row,y] of ys.entries())for(let j=0;j<pairs;j++){
    const i=2*(row%2?pairs-1-j:j),wires=p.entries.slice(i,i+2)
    const u=(wires[0]+wires.at(-1)!)*.5
    const end=start+(p.id?1.86:1.55)
    const goal=p.world(u,y,.017)
    add(worker,{at:start,end,action:'tie',label:'Tie · '+p.name,goal,place:stand(p,y<.5?.558:.434,p.id?0:u*.54),
      subject,via:start===at?via:undefined})
    rows.push({start,end,y,row,i,u,anchor:start+.45,twist:start+(end-start)*.68})
    start=end
  }
  return {at,end:start,rows}
}
export const bindings=[
  tie(0,0,311),tie(0,1,341.9),tie(1,2,321.3),tie(1,3,332.08),tie(1,4,335.35),tie(1,5,338.67),tie(1,6,342.16),
  tie(2,7,315.15),tie(2,8,311),tie(0,9,328.56),tie(0,10,331.34),tie(0,11,334.05),
  tie(2,12,318.24),tie(2,13,322.62),tie(1,14,312.25),tie(1,15,323.98),tie(2,16,329.35,porch)
]
for(const r of runs)conduits[r.id].secure=Math.max(bindings[r.a.id].end,bindings[r.b.id].end)

export type Draw={point:number,entry:number,start:number,end:number,run:number}
export const draws:Draw[]=[]
// Both ends share one interval and one measured pull. Nobody starts a
// new run before the other end has dressed the previous one.
function draw(pair:typeof pairs[number],far:boolean){
  const {start,end,id:run}=pair,worker=far?pair.puller:pair.giver
  const r=runs[run],p=far?r.b:r.a,entry=far?r.bi:r.ai
  const location=stand(p,p.id===0?.434:p.light?.42:.479,p.id===0?p.entries[entry]*.64:0)
  const pad=p.lamp?location:undefined
  let via:Place[]|undefined
  if(worker===2&&run===16)via=[...fromPorch,place(-.13,.77)]
  if(run===11)via=far?[place(-.32,-1.57),place(-.27,.46)]:[place(-1.76,-.28)]
  if(run===0&&far)via=[place(-1.16,-.02),place(-1.09,-1.54)]
  if(run<11&&run>0&&far){
    // Step around the stationary partner rather than walking through
    // them on a straight wall or cutting through the corner.
    const around=stand(r.a,1.21)
    via=run===9?[around,stand(r.b,1.21)]:run===10?[stand(points[9],1.21),around]:[around]
  }
  if(pad)climb(worker,p.id,pad,start-climbTime,true,via)
  add(worker,{at:start,end,subject:p.id,action:'draw',label:(far?'Pull · ':'Feed · ')+p.name,place:location,
    goal:p.world(p.entries[entry],p.y-.014,.045),pad,via:pad?undefined:via,strip:entry})
  if(pad)climb(worker,p.id,pad,end,false)
  draws.push({point:p.id,entry,start,end,run})
}
for(const pair of pairs){draw(pair,false);draw(pair,true)}
const byRun=(id:number)=>pairs.find(p=>p.id===id)!
job(1,349,byRun(15).start-5.3,'inspect','Check indoor draw line',()=>place(.85,-.44,-.13))
job(0,byRun(15).end+3.8,byRun(11).start-5.5,'inspect','Check DB entries',()=>place(-.79,.41,.31))
job(1,byRun(16).end+5.3,byRun(13).start-4.9,'inspect','Check second two-way',()=>place(.98,1.26,2.77))
job(2,byRun(12).end+3.3,byRun(0).start-5.5,'inspect','Check socket route',()=>place(-.65,.30,.78))
job(1,byRun(14).end+4.3,duration,'inspect','Watch the ring',()=>place(.11,.12,.43))
job(0,finalCheck,duration,'inspect','Check ring return',()=>place(-1.13,.94,1.54))
job(2,finalCheck,duration,'inspect','Check isolated ends',()=>place(-1.06,-.79,1.22))
for(const track of tracks)track.sort((a,b)=>a.at-b.at)

// Alternate support feet at fixed footprints. Fractional seeking evaluates
// the same swing and heel lift as normal play, in either time direction.
export function walk(from:Place,to:Place,via:Place[],u:number,loaded=false){
  const path=[from,...via,to]
  const lengths=path.slice(1).map((b,i)=>distance(path[i],b))
  const length=lengths.reduce((a,b)=>a+b,0)
  const sample=(k:number)=>{
    if(k<=0)return from
    if(k>=1)return to
    if(length<.48||loaded&&!via.length&&length<1.3)return mix(from,to,smoothstep(k,0,1))
    let l=length*(k*.88+.12*smoothstep(k,0,1))
    const segment=(i:number)=>atan2(path[i].x-path[i+1].x,path[i].z-path[i+1].z)
    // Do not whip the loaded pan around on the first step away from
    // a tub. Start turning before the corner and finish on the next step.
    let yaw=from.yaw
    if(loaded){
      const blend=Math.min(.87,length*.44)
      for(let j=0,at=0;j<=lengths.length;j++){
        const span=j===0||j===lengths.length?blend:.478
        yaw=angle(yaw,j===lengths.length?to.yaw:segment(j),
          smoothstep(l,Math.max(0,at-span),Math.min(length,at+span)))
        at+=lengths[j]??0
      }
    }
    for(let i=0;i<lengths.length;i++){
      const d=lengths[i]
      if(l>d){l-=d;continue}
      const q=mix(path[i],path[i+1],l/Math.max(.0001,d))
      const face=segment(i)
      const before=i?angle(segment(i-1),face,.5):from.yaw
      const after=i+1<lengths.length?angle(face,segment(i+1),.5):to.yaw
      q.yaw=loaded?yaw:angle(angle(before,face,smoothstep(l,0,Math.min(.4,d/2))),after,1-smoothstep(d-l,0,Math.min(.4,d/2)))
      return q
    }
    return to
  }
  return gait(sample,length,u)
}
export function gait(sample:(u:number)=>Place,length:number,u:number){
  const steps=Math.max(2,Math.ceil(length/.39)+1),step=clamp(Math.floor(u*steps),0,steps-1)
  const v=u*steps-step,sign=step%2?1:-1
  const rest=sample(step/(steps-1)),a=sample(Math.max(0,step-1)/(steps-1))
  const b=sample(Math.min(1,(step+1)/(steps-1))),swing=mix(a,b,smoothstep(v,0,1))
  const strength=Math.min(1,length/.38),moving=strength*Math.min(1,Math.min(u,1-u)*steps*1.8)
  const still={...rest,lift:0},heel={...swing,lift:strength*.093*sin(PI*v)}
  const feet:[Foot,Foot]=sign===1?[still,heel]:[heel,still]
  const body=sample(u)
  return {body,feet,moving,sway:sign*moving*sin(PI*v)}
}
// Match the exact stance at each end of a walk. Seeking and reverse
// scrubbing must follow the same motion as uninterrupted playback.
function stance(a:string,t:number){
  switch(a){
    case 'laser':return 1.09-.12*smoothstep(t,laserStart+.2,laserAt-.15)
    case 'tripod':return .33+.64*(1-moveLevel(t).lift)
    case 'pour':return .31
    case 'barrow':return .23+.30*(1-trolley(t).lift)
    case 'drum':return .38-.27*moveDrum(t).lift
    case 'setPan':return .06
    case 'scoop':return .786*.58
    case 'cement':return .34*.58
    case 'collect':return .16
    default:return 0
  }
}
const chiselStance=(y:number)=>1-smoothstep(y,.64,1.22)
function endStance(task:Task,atStart:boolean){
  if(task.beats){
    const y=(atStart?task.beats[0]:task.beats.at(-1)!).y
    // Once the tool is withdrawn, match the extra hip drop of a kneeling
    // hammer operator before easing back into the walk.
    return chiselStance(y)+.27*(1-smoothstep(y,.045,.36))
  }
  if(task.action==='drill')return 1.26
  if(task.action==='join')return 1.30
  if(['level','tie','draw','bed','fit'].includes(task.action))return 1-smoothstep(task.goal!.y,.59,1.19)
  return stance(task.action,atStart?task.at:task.end)
}
function posture(a:string,crouch:number,walking=false){
  if(walking&&a==='chisel')return {sight:.75*Math.min(1,crouch),hinge:.18*smoothstep(crouch,1,1.27)}
  switch(a){
    case 'laser':case 'tripod':return {sight:.78,hinge:.39}
    case 'pour':return {sight:.27,hinge:.155}
    case 'barrow':return {sight:.40+.21*smoothstep(crouch,.23,.53),hinge:.11}
    case 'scoop':case 'cement':return {sight:0,hinge:.10*crouch}
    case 'drum':return {sight:.28,hinge:.13}
    case 'collect':return {sight:0,hinge:.21*crouch}
    default:return {sight:0,hinge:0}
  }
}
function climbPose(pad:Place,u:number){
  const progress=5*clamp(u,0,1),step=Math.min(4,Math.floor(progress)),half=progress-step
  const height=[0,.19,.38,.57,.78],d=(n:number)=>n===0?.61:n===4?0:.36-Math.tan(.254)*height[n]
  const feet:[Foot,Foot]=[0,1].map(side=>{
    const swing=side===step%2,from=Math.max(0,step-(swing?1:0)),to=swing?Math.min(4,step+1):step
    const lift=swing?.067*sin(PI*half):0
    const q=lerp(d(from),d(to),smoothstep(half,.23,.96))
    return {...pad,x:pad.x+q*sin(pad.yaw),z:pad.z+q*cos(pad.yaw),lift,
      grade:lerp(height[from],height[to],smoothstep(half,0,.68))}
  }) as [Foot,Foot]
  return {body:mix(feet[0],feet[1],.5),feet,moving:sin(PI*u),sway:.38*sin(PI*progress)}
}

function poseAt(worker:number,t:number,walls?:Wall[],offset?:number):Frame{
  const track=tracks[worker],i=track.findIndex(a=>a.end>t)
  const task=track[i<0?track.length-1:i],prev=track[i-1]
  const {action,label,subject}=task
  const transit=!!prev&&t<task.at
  let body=task.place
  let step=gait(()=>body,0,0)
  const q=clamp((t-task.at)/(task.end-task.at),0,1)
  const k=smoothstep(t,task.at,task.at+.26)*(1-smoothstep(t,task.end-.23,task.end))
  let work=k,crouch=0,pose:CrewPose|null=null,repositioning=false
  const origin=(a:Task,time:number)=>a.drive?.(time)??(a.pad?
    ((a.action==='ascend'&&time===a.at||a.action==='descend'&&time===a.end)?approach(a.pad):a.pad):
    a.beats?stand(points[a.subject!],chiselReach(hitAt(a.beats,time).y)):a.place)
  if(transit){
    const from=origin(prev,prev.end),to=origin(task,task.at)
    const span=task.at-prev.end
    const travel=task.via?span:Math.min(span,.48+distance(from,to)/.92)
    const u=clamp(1-(task.at-t)/travel,0,1)
    const cleaning=(prev.action==='pickup'||prev.action==='tipPan')&&(action==='setPan'||action==='tipPan')
    step=walk(from,to,task.via??[],u,cleaning)
    if(cleaning){
      const loaded=prev.action==='pickup'
      return {...step,work:1,crouch:.06,pose,action:'carryPan',
        label:loaded?action==='tipPan'?'Carry rubble to bin':'Carry pan':'Return with empty pan',sight:.36}
    }
    const carrying=['empty','tipCement','bed'].includes(action)
    if(carrying)pose={...step.body,tool:task.tool!,target:task.goal!,action:action==='bed'?'refill':action,phase:.08,angle:0,gang:2}
    const d=Math.min(.42,span*.5),out=1-smoothstep(t,prev.end,prev.end+d),into=smoothstep(t,task.at-d,task.at)
    const start=endStance(prev,false),end=endStance(task,true)
    const p0=posture(prev.action,start,true),p1=posture(action,end,true)
    crouch=start*out+end*into
    const sight=p0.sight*out+p1.sight*into,hinge=p0.hinge*out+p1.hinge*into
    return {...step,work:0,crouch,sight,hinge,pose,action:u?'walk':'inspect',label:u?'To '+label.toLowerCase():'Check work',subject,carrying}
  }
  if(action==='ascend'||action==='descend'){
    const u=action==='ascend'?q:1-q
    const step=climbPose(task.pad!,smoothstep(u,.13,1))
    return {...step,work:0,crouch:.12*sin(PI*u),pose:null,action,label,subject,pad:task.pad,phase:u,sight:.45*sin(PI*u)}
  }
  if(action==='setPan'||action==='sweep'||action==='pickup'||action==='tipPan'){
    const {planted,park,raise}=panState(worker,t)
    const lean=planted+park
    return {...step,work:1,crouch:.06+.21*lean-.06*raise,pose,action,label,phase:q,sight:.39+.38*lean,hinge:.05*lean}
  }
  if(action==='drill'){
    return {...step,work,crouch:1.26,pose,action,label,subject,phase:q,focus:task.goal,brace:1.06}
  }
  if(action==='join'){
    const {lift}=joint.position(t)
    const focus=joint.origin.clone().setY(joint.origin.y+lift)
    return {...step,work,crouch:1.30-.20*lift/.151,pose,action,label,subject,phase:q,focus,brace:1.08}
  }
  if(action==='draw'){
    const cable=cableAt(t,offset)!,giving=worker===cable.pair.giver
    const focus=task.goal!,low=1-smoothstep(focus.y,.5,1.12)
    const recoil=giving?-.042*cable.arm:.085*cable.tug+.085*cable.strain
    return {...step,work,crouch:low*.99+Math.max(0,recoil)*.26,pose,action,subject,phase:q,pad:task.pad,focus,
      label:(giving?'Feed · ':cable.phase==='lubricate'?'Lubricate · ':'Pull · ')+points[subject!].name,
      strip:task.strip,brace:low,sight:.23+.50*low+recoil*.35,hinge:.075+.131*low-recoil,cable,giving}
  }
  if(action==='level'||action==='tie'){
    let focus=task.goal
    if(action==='tie'){
      // Withdraw, shift the pliers along the bar and close at the next
      // knot. Moving between rows must not snap the wrists or knees.
      const last=track[i-1],next=track[i+1]
      const continuing=(a?:Task)=>a?.action==='tie'&&a.subject===subject
      const shift=(a:Task,b:Task)=>{
        const travel=clamp((t-a.end+.34)/.68,0,1)
        focus=a.goal!.clone().lerp(b.goal!,smoothstep(travel,.12,.89))
        step=gait(u=>mix(a.place,b.place,u),distance(a.place,b.place),travel)
      }
      if(q<.32&&continuing(last))shift(last,task)
      if(q>.65&&continuing(next))shift(task,next)
    }
    crouch=1-smoothstep(focus!.y,.59,1.19)
    const brace=(action==='tie'||action==='level')?crouch:0
    return {...step,work,crouch,pose,action,label,subject,phase:q,pad:task.pad,focus,strip:task.strip,brace}
  }
  if(task.drive){
    const sample=task.drive
    const a=task.at,b=task.end
    const span=action==='inspect'?0:(b-a)*.98
    step=gait(u=>sample(lerp(a,b,u)),span,q)
    crouch=stance(action,t)
    if(action==='inspect')work=0
  }else if(action==='pour'||action==='laser'){
    crouch=stance(action,t)
  }else{
    let goal=task.goal!,phase=q,chisel:CrewPose['chisel']
    if(task.beats){
      // Keep pressure on the bit through the last blow at slab height.
      // Rise in the following walk, never in the bottom course.
      work=1
      const p=points[subject!],hit=hitAt(task.beats,t)
      repositioning=hit.withdraw>0
      goal=p.world(p.side*(hit.x-p.x),hit.y,.065*hit.withdraw)
      const wall=walls?.find(w=>w.spec.id===p.w.id)
      if(wall){
        const depth=wall.body.contactDepth(hit.x,hit.y,p.back)
        const feed=Number.isFinite(depth)?Math.min(p.kind==='board'?.016:.056,depth):0
        const d=lerp(feed,-.065,hit.withdraw)
        const local=xyz(hit.x,hit.y,p.back?d-p.w.depth:-d)
        goal=local.clone().applyMatrix4(wall.root.matrixWorld)
        chisel={wall,local,world:goal,distance:.78,back:p.back}
      }
      phase=p.kind==='board'?hit.phase:(q*task.beats.length)%1
      body=task.pad??stand(p,chiselReach(hit.y))
      step=gait(()=>body,0,0)
      step.body=body
    }
    pose={...step.body,action,target:goal,phase,tool:task.tool!,chisel,traversing:action==='chisel'&&subject===0,inlet:task.inlet,pipe:task.link,
      pipeStock:task.link?stockPlan.plans[subject!]:undefined,gang:subject!==undefined&&points[subject]?.light?1:2,angle:action==='seat'?PI/2:action==='level'||action==='fit'?.045:0}
    crouch=action==='bed'||action==='fit'?1-smoothstep(goal.y,.59,1.19):chiselStance(goal.y)*work
    if(action==='collect'){
      const left=1-collections.indexOf(task)/collections.length
      pose.target=goal.clone().setY(.445+.127*left+.037*left*(1-left))
      crouch=.16+(.78-.12*left)*(smoothstep(q,0,.51)-smoothstep(q,.74,1))
    }
    if(action==='cement'||action==='scoop')crouch=(action==='scoop'?.786:.34)*(.58+.42*(smoothstep(q,0,.42)-smoothstep(q,.69,1)))
  }
  return {...step,work,crouch,pose,action,label,subject,repositioning,phase:q,pad:task.pad,...posture(action,crouch)}
}

export function frame(worker:number,t:number,walls?:Wall[],offset?:number):Frame{
  const f=poseAt(worker,t,walls,offset)
  for(const [i,foot] of f.feet.entries()){
    if(foot.grade!==undefined)continue
    if(f.pad)foot.grade=.78
    else if(t>=assembly)foot.grade=support(foot,i?1:-1,t)*(1-smoothstep(foot.lift,.018,.065))
  }
  return f
}

export function progress(t:number){
  const chased=chasing.filter(a=>t>=a.end&&(!points[a.subject!].back||t>=bore.through)).length
  const boxes=fittings.slice(1,11).filter(a=>t>=a.level).length
  const switches=fittings.slice(11,14).filter(a=>t>=a.level).length
  const lampBoxes=fittings.slice(14).filter(a=>t>=a.level).length
  const board=t>=fittings[0].level
  const pipes=conduits.filter(a=>t>=a.seat).length,tied=conduits.filter(a=>t>=a.secure).length
  const closed=board&&boxes===10&&conduits.slice(0,11).every(a=>t>=a.secure)
  const tails=draws.filter(d=>t>=d.end).length
  const coatPasses=guides.length*3
  return {chased,bored:t>=bore.through,boxes,switches,lampBoxes,board,pipes,tied,closed,tails,coatPasses,
    plates:0,powered:false,lights:{indoor:false,outdoor:false},
    equipmentClear:t>=equipmentClear,clean:t>=clean,laser:t>=laserAt&&t<cleanup,
    litres:t>=cleanup?0:Math.max(0,2*collections.length*trolley(t).load-2*collections.filter(a=>t>=a.at+.735).length)}
}
