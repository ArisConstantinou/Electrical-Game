import {MathUtils} from 'three'
import {trolley,place} from './handling'

// The installation clock holds between the last box check and the brooms.
// Steering, picking up, throwing and the follow cameras share this clock.
export const pickAt=165.7,pickLength=141.5,pickEnd=pickAt+pickLength
export const showAt=(t:number)=>t>pickAt?t+pickLength:t
export const siteAt=(time:number)=>time<=pickAt?time:time<pickEnd?pickAt:time-pickLength
export const collecting=(time:number)=>time>=pickAt&&time<pickEnd
const {cos,sin,PI,hypot,atan2}=Math
const {smoothstep:ease,clamp}=MathUtils
const start=trolley(pickAt)
const axleOffset=.58,reach=1.242,rollReach=1.20
const origin={x:start.x,z:start.z-axleOffset,yaw:start.yaw,distance:start.distance}
type Axle=typeof origin
type Steering=[degrees:number,metres?:number]
const bend=(radius:number)=>radius*PI/2
// Integrate a circular arc at the tyre, including reverse travel and
// turns on the spot. Interpolating tray centres makes the wheel skate.
function steer(a:Axle,turn:number,travel:number,u:number){
  const half=.5*turn*u,yaw=a.yaw+half
  const d=travel*u*(half?sin(half)/half:1)
  return {x:a.x-d*sin(yaw),z:a.z-d*cos(yaw),yaw:yaw+half,distance:a.distance+travel*u}
}
function cart(p:Axle,lift:number){
  const yaw=p.yaw,x=p.x+axleOffset*sin(yaw),z=p.z+axleOffset*cos(yaw)
  const arm=reach+(rollReach-reach)*lift
  return {x,z,yaw,distance:p.distance,lift,load:0,driver:place(x+arm*sin(yaw),z+arm*cos(yaw),yaw)}
}
const intoWest=.576/sin(44*PI/180)
const pullBack=1.4-1.674+intoWest*cos(44*PI/180)
// Two equal arcs straighten the handles by the door after the last bay.
const straighten=2*atan2(.163,1.08)
const advance=.54*straighten/sin(straighten)
function round(){
  let tyre=origin
  const leg=(from:number,park:number,until:number,label:string,parts:Steering[])=>{
    let length=0
    const path=parts.map(([degrees,travel=0])=>{
      const a=tyre,turn=degrees*PI/180
      const d=hypot(travel,turn*(rollReach+axleOffset))
      tyre=steer(a,turn,travel,1)
      length+=d
      return {a,turn,travel,d,end:length}
    })
    const last=tyre
    const sample=(s:number)=>{
      const r=clamp(s,0,1)*length
      const part=path.find(p=>p.end>=r)
      if(!part)return last
      const {a,turn,travel,d,end}=part
      const u=clamp(1+(r-end)/d,0,1)
      return steer(a,turn,travel,.86*u+.14*ease(u,0,1))
    }
    const roll=from+.38,rest=park-.38
    function pose(t:number){
      const lift=ease(t,from,roll)-ease(t,rest,park)
      const u=clamp((t-roll)/(rest-roll),0,1)
      return cart(sample(u*.88+.12*ease(u,0,1)),lift)
    }
    return {from,park,until,roll,rest,label,length,pose,stop:cart(last,0)}
  }
  return [
    leg(1.86,6.65,34.85,'DB & first socket',[[90],[0,1.61]]),
    leg(34.85,40.35,50.95,'West wall',[[0,-pullBack],[44],[0,intoWest],[46],[0,1.224]]),
    leg(50.95,56.15,61.6,'Centre socket',[[0,-1.224],[-46],[0,-intoWest],[-44],[0,-.565]]),
    leg(61.6,70.8,81.56,'Far corner',[[0,pullBack-1.131],[-90],[0,.95],[-90],[0,1.034],[90]]),
    leg(81.56,88.25,94.15,'Window',[[0,-1.439],[-180],[0,1.616]]),
    leg(94.15,97.55,108.25,'Garden door',[[0,2.77]]),
    leg(108.25,115.5,127.65,'South wall',[[0,-2.895],[-90,bend(1.6)],[0,1.37]]),
    leg(127.65,139.1,pickLength,'Clear the floor',[[0,-1.113],[90,-bend(.9)],[0,-.55],[-180],[0,1.05],
      [straighten*180/PI,advance],[-straighten*180/PI,advance]])
  ]
}
export const stops=round()
export const stopAt=(elapsed:number)=>stops.findIndex(b=>elapsed<b.until)
export function barrowAt(time:number){
  if(time<pickAt)return trolley(time)
  if(time>=pickEnd){
    const r=trolley(siteAt(time))
    r.distance+=stops.at(-1)!.stop.distance-start.distance
    return r
  }
  const elapsed=time-pickAt
  return stops[stopAt(elapsed)].pose(elapsed)
}
