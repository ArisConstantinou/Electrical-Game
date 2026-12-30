import {MathUtils,Vector3 as V,Quaternion as Q} from 'three'
import {frame,walk,gait,type Frame} from './sequence'
import {place,type Place} from './handling'
import {barrowAt,pickAt,pickEnd,pickLength,stops,stopAt} from './barrow-round'
import type {Grip} from '../tools'
import type {Point} from './ring'

export {barrowAt,pickAt,pickEnd,pickLength,siteAt,showAt,collecting,stops} from './barrow-round'

type Piece={site:Point,final:V,size:V,path:number[]}
const {sin,cos,hypot,atan2,PI}=Math
const {lerp,smoothstep:ease,clamp}=MathUtils
const up=new V(0,1,0)
const fromBody=(b:Place,x:number,y:number,d:number)=>new V(b.x+x*cos(b.yaw)-d*sin(b.yaw),y,b.z-x*sin(b.yaw)-d*cos(b.yaw))
const station=(x:number,z:number,yaw:number)=>place(x,z,yaw*PI/180)
const blend=(a:Place,b:Place,u:number)=>place(lerp(a.x,b.x,u),lerp(a.z,b.z,u),
  a.yaw+atan2(sin(b.yaw-a.yaw),cos(b.yaw-a.yaw))*u)

function loadAt(f:Piece,index:number,worker:number,bay:number,start:number,bearing:number){
  const cart=stops[bay].stop,p=f.final
  // Put the right palm on this actual fragment. Once upright, plant
  // beside the pile and step round to the tray without carrying it away.
  const yaw=bearing*PI/180+atan2(.202,.47)
  const pickup=place(p.x-.202*cos(yaw)+.47*sin(yaw),p.z+.202*sin(yaw)+.47*cos(yaw),yaw)
  const drop=place(pickup.x,pickup.z,atan2(pickup.x-cart.x,pickup.z-cart.z)+.12)
  const stoop=start+.54,grasp=stoop+.551,lift=grasp+.113,carry=lift+.497
  const arrive=carry+.50,release=arrive+.19,end=release+.225
  const launch=fromBody(drop,.156,1.016,.428)
  const rest=new Q().setFromAxisAngle(up,f.site.yaw).multiply(new Q().fromArray(f.path,f.path.length-4))
  const dir=new V(cos(yaw),0,-sin(yaw)).applyQuaternion(rest.clone().invert())
  const edge=Math.min(.064,...(['x','y','z'] as const).map(k=>.5*f.size[k]/Math.max(.001,Math.abs(dir[k]))))
  return {index,worker,bay,site:f.site,point:p,size:f.size,rest,edge,cart,pickup,drop,launch,start,stoop,grasp,lift,carry,arrive,release,end}
}
export type Trip=ReturnType<typeof loadAt>
type Move={start:number,end:number,from:Place,to:Place,via:Place[]}
type Route={worker:number,home:Frame,trips:Trip[],moves:Move[]}

// Two people work opposite sides of the tray. Leo walks with both
// handles. Clearance moves keep the collectors out of his turning arc.
export function planCollection(pieces:Piece[]){
  const routes:Route[]=[0,1,2].map(worker=>({worker,home:frame(worker,pickAt),trips:[],moves:[]}))
  const pile=(id:number)=>pieces.map((f,index)=>({f,index})).filter(a=>a.f.site.id===id)
    .sort((a,b)=>b.f.final.y-a.f.final.y)
  const db=pile(0).sort((a,b)=>a.f.final.z-b.f.final.z)
  const high=(group:typeof db)=>group.sort((a,b)=>b.f.final.y-a.f.final.y)
  function load(worker:number,bay:number,delay:number,group:typeof db,bearing:number|((p:V)=>number)){
    const start=pickAt+stops[bay].park+delay
    for(const [i,{f,index}] of group.entries()){
      const a=loadAt(f,index,worker,bay,start+2.60*i,typeof bearing==='number'?bearing:bearing(f.final))
      routes[worker].trips.push(a)
    }
  }
  load(0,0,-.34,high(db.slice(6)),p=>p.x> -2?4:24)
  load(1,0,.61,high(db.slice(0,6)),p=>p.x> -2?170:142)
  load(1,0,16.23,pile(1),15)
  load(1,0,21.64,pile(14),12)
  load(0,1,-.38,pile(11),36)
  load(0,1,4.81,pile(10),36)
  load(1,2,-.37,pile(2),-26)
  load(0,3,.44,pile(15),-49)
  load(1,3,-.54,pile(3),55)
  load(1,3,5.01,pile(4),-20)
  load(0,4,-.54,pile(6),-34)
  load(1,4,.10,pile(5),-171)
  load(0,5,-.34,pile(12),196)
  load(0,5,4.87,pile(13),196)
  load(1,5,.64,pile(16),-34)
  load(0,6,-.46,pile(9),-5)
  load(1,6,.22,pile(7),-84)
  load(1,6,5.92,pile(8),-88)

  for(const r of routes){
    let last=r.home.body
    const move=(start:number,end:number,to:Place,...via:Place[])=>{
      r.moves.push({start:pickAt+start,end:pickAt+end,from:last,to,via})
      last=to
    }
    const group=(bay:number,at:number,ready?:number,...via:Place[])=>{
      const work=r.trips.filter(t=>t.bay===bay)
      const first=work[0]
      move(at,ready??first.stoop-pickAt,first.pickup,...via)
      if(ready!==undefined)move(ready,first.stoop-pickAt,first.pickup)
      for(const a of work){
        const prev=r.trips[r.trips.indexOf(a)-1]
        if(a!==first)move(prev.end-pickAt,a.stoop-pickAt,a.pickup)
        last=a.drop
      }
    }
    if(!r.worker){
      group(0,0,1.37)
      group(1,31.45,34.34,place(-1.99,-.42))
      move(52.79,56.15,station(-1.87,-1.47,-54),place(-1.98,.25))
      move(57.5,61,station(-1.88,-1.11,-60))
      group(3,69.59,undefined,place(-.13,-1.16),place(.69,-1.43))
      group(4,76.94,81.29,place(.26,-1.82),place(.48,.22),place(1.29,1.61))
      group(5,93.08,96.32,place(.62,2.1))
      group(6,108.02,111.15,place(-.45,2.89),place(-1.88,2.78))
      move(124.16,132.16,r.home.body,place(-2.05,1.78),place(-1.77,.14))
    }else if(r.worker===1){
      group(0,0,6.12,place(1.28,3.54),place(1.28,2.89),place(1.76,.88),place(1.75,-2.24))
      move(33.55,35.63,station(1.4,-2.14,56))
      group(2,54.88)
      group(3,61.06,63.14)
      group(4,81.15,85.4)
      group(5,93.59,96.19,place(2.07,1.77),place(1.29,2.96),place(1.29,3.76))
      group(6,109.62,114.43,place(1.29,3.57),place(1.29,2.95),place(.16,2.97))
      move(130,136.72,r.home.body,place(.65,2.87),place(1.28,2.9),place(1.28,3.54))
    }else{
      move(0,stops[0].from,stops[0].pose(0).driver,place(1.1,.49))
      const clear=stops.at(-1)!
      last=clear.stop.driver
      move(clear.park,pickLength-.18,r.home.body,place(1.1,.55))
    }
  }
  return routes
}

const pitch=new V(1,0,0)
const handPose=(yaw:number,tilt:number)=>new Q().setFromAxisAngle(up,yaw).multiply(new Q().setFromAxisAngle(pitch,tilt))
const floorTilt=-1.52
function rotation(a:Trip,hand:Q){
  return hand.clone().multiply(handPose(a.pickup.yaw,floorTilt).invert()).multiply(a.rest)
}
export const releasePose=(a:Trip)=>rotation(a,handPose(a.drop.yaw,-.45))


function walkStep(m:Move,time:number){
  const u=clamp((time-m.start)/(m.end-m.start),0,1)
  if(!m.via.length&&hypot(m.from.x-m.to.x,m.from.z-m.to.z)<.48){
    const d=Math.abs(atan2(sin(m.from.yaw-m.to.yaw),cos(m.from.yaw-m.to.yaw)))
    return gait(q=>blend(m.from,m.to,ease(q,0,1)),Math.max(.26*d,hypot(m.from.x-m.to.x,m.from.z-m.to.z)),u)
  }
  return walk(m.from,m.to,m.via,u,true)
}

export function collectFrame(route:Route,time:number){
  const {home,worker,moves,trips}=route
  const elapsed=time-pickAt,bay=stopAt(elapsed),station=stops[bay]
  const move=moves.find(m=>m.end>time)??moves.at(-1)!
  let step=walkStep(move,time),grip:Grip|undefined,held:{index:number,p:V,q:Q}|undefined
  let action='walk',label='Next pile',low=0,work=0,look=.34
  const a=trips.find(t=>time>=t.stoop&&time<t.end)
  if(worker===2&&elapsed>=stops[0].from&&elapsed<stops.at(-1)!.park){
    const cart=barrowAt(time),u=clamp((elapsed-station.roll)/(station.rest-station.roll),0,1)
    step=gait(q=>station.pose(lerp(station.roll,station.rest,q)).driver,station.length,u)
    step.body=cart.driver
    if(!cart.lift)step=gait(()=>cart.driver,0,0)
    const crouch=.23+.30*(1-cart.lift)
    const f:Frame={...step,crouch,pose:null,work:1,sight:.40+.21*ease(crouch,.23,.53),hinge:.11,action:'barrow',
      label:elapsed<station.park?'Move · '+station.label:'Hold barrow',focus:new V(cart.x,.67,cart.z)}
    return {f,held,grip,trip:a}
  }
  if(a){
    const {site,stoop,grasp,lift,carry,arrive,release,end}=a
    const turn=clamp((time-carry)/(arrive-carry),0,1)
    step=gait(u=>blend(a.pickup,a.drop,ease(u,0,1)),.63,turn)
    low=ease(time,stoop,grasp-.045)-ease(time,lift,carry)
    const reach=ease(time,stoop,stoop+.24)
    work=reach*(1-ease(time,release+.14,end))
    const ready=ease(time,carry,release-.24),swing=MathUtils.clamp(1+(time-release)/.24,0,1)
    const out=swing*swing,follow=ease(time,release,release+.19)
    look=.43+.19*low-.24*ready
    const x=lerp(.202,.156,ready)
    const y=lerp(.923-.038*ready+.131*out-.154*follow,a.point.y,low)
    const d=lerp(.24-.072*ready+.26*out-.128*follow,.47,low)
    const centre=fromBody(step.body,x,y,d)
    const q=handPose(step.body.yaw,lerp(-.84+.39*out+.11*follow,floorTilt,low))
    const curl=ease(time,grasp-.11,lift-.025)-ease(time,release-.04,release+.058)
    const palm=centre.clone().add(new V(.78*a.edge,0,.006).applyQuaternion(q))
    palm.y=Math.max(.052,palm.y)
    grip={p:palm,q,pose:'auxiliary',thickness:MathUtils.clamp(.018+a.size.z*.27,.021,.036),roll:0,brick:{curl,weight:work}}
    if(time>=lift&&time<release)held={index:a.index,p:centre,q:rotation(a,q)}
    if(time<carry){action='pickBrick';label='Pick up · '+site.name}
    else if(time<arrive){action='carryBrick';label='Turn to barrow'}
    else {action='throwBrick';label='Throw into barrow'}
  }else if(worker===2)label=elapsed<2?'Take handles':'Step clear'
  else if(time<move.start||time>=move.end||move.from===move.to){
    action='inspect';label='Check clearance'
    const target=barrowAt(time)
    const w=ease(time,moves[moves.indexOf(move)-1]?.end??pickAt,(moves[moves.indexOf(move)-1]?.end??pickAt)+.4)*(1-ease(time,move.start-.4,move.start))
    look=.33+.08*sin(elapsed*1.65)*w
    step.body={...step.body,yaw:blend(step.body,place(0,0,atan2(step.body.x-target.x,step.body.z-target.z)),.19*w).yaw}
  }
  const f:Frame={...step,work:work*(.17+.54*low),crouch:1.47*low+.10*work*(1-low),sight:look,hinge:.67*low+.076*work,pose:null,
    action,label,subject:a?.site.id,focus:grip?.p,
    phase:a?ease(time,a.carry,a.arrive):1}
  const blendIn=ease(time,pickAt,pickAt+.32)*(1-ease(time,pickEnd-.32,pickEnd))
  if(blendIn<1){
    f.body=blend(home.body,f.body,blendIn)
    for(const [i,p] of f.feet.entries()){
      const q=home.feet[i]
      f.feet[i]={...blend(q,p,blendIn),lift:lerp(q.lift,p.lift,blendIn)}
    }
    f.crouch=lerp(home.crouch,f.crouch,blendIn)
    f.sway=lerp(home.sway,f.sway,blendIn)
    f.moving=lerp(home.moving,f.moving,blendIn)
    f.sight=lerp(home.sight??0,look,blendIn)
  }
  return {f,held,grip,trip:a}
}
export type CollectionFrame=ReturnType<typeof collectFrame>
