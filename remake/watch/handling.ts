import {cableStart,cableEnd} from './cable-pull'
import {MathUtils,Vector3} from 'three'

const {sin,cos,PI}=Math
const {smoothstep:ease}=MathUtils
export type Place={x:number,z:number,yaw:number}
export const place=(x:number,z:number,yaw=0)=>({x,z,yaw})
export const hub=new Vector3(-.59,.872,1.30)
export const tripod=new Vector3(-.82,0,-.12)
export const stock=new Vector3(.30,0,1.34)
export const cleanup=166,equipmentClear=189.3,clean=228,assembly=233
export const securing=311,finish=345,pull=cableStart,duration=cableEnd

function handle(x:number,z:number,yaw:number,d:number){
  return place(x+sin(yaw)*d,z+cos(yaw)*d,yaw)
}
// The operator clears the stock first, parks the barrow, changes grips
// to the tilt wheel and returns to the barrow after locking the drum.
export const stageStock=14.32,stockClear=21.44,fetchBarrow=25.65,parkBarrow=29.25
export const takeWheel=30.1,lockWheel=34.3,deliver=35.2,parked=39.85
export const laserStart=40.8,laserAt=42.7,laserEnd=43.65
export const pourFlight=.215
const emptyAt=3
export function handwheel(t:number){
  const u=t-takeWheel
  // Hold the tipping position until the last mortar is in the barrow.
  const back=emptyAt+pourFlight+.155
  const forward=ease(u,.31,1.12),returning=ease(u,back,back+.60)
  // Looking along the shared axle, both rotations tip towards the tray.
  // Use the signed wheel angle for the gearing, its travel for the flow.
  const turn=(.79+.18*ease(u,1.06,emptyAt))*forward*(returning-1)
  const engaged=t>=takeWheel&&t<lockWheel
  // The flow begins when the lip tips past the charge. Account for the
  // short flight into the tray before its weight starts to increase.
  const flow=ease(-turn,.51,.73)*(1-ease(u,emptyAt-.26,emptyAt))
  const discharged=ease(u,.94,emptyAt),load=ease(u-pourFlight,.94,emptyAt)
  return {turn,tip:turn*.624,flow,discharged,engaged,load}
}
export function trolley(t:number){
  const load=handwheel(t).load
  const lift=ease(t,fetchBarrow,26.05)-ease(t,28.87,parkBarrow)+ease(t,deliver,35.66)-ease(t,39.32,parked)
    +ease(t,169.1,169.7)-ease(t,174.76,175.4)
  // Steer on the one pneumatic tyre. The axle follows the tangent to
  // the arc and the handles describe the longer arc behind the tray.
  const arc=PI*.5*ease(t,26.05,28.05),radius=.917,front=ease(t,28.05,28.87)
  const back=ease(t,35.66,36.86),turn=ease(t,36.86,37.87),push=ease(t,37.87,39.32)
  const leave=ease(t,169.7,171.1),out=ease(t,171.1,174.76)
  const yaw=PI-arc+PI/2*(leave-turn)+.56*(turn-ease(t,38.85,39.32))-PI/2*ease(t,173.8,174.88)
  const x=-.82+radius*cos(arc)+.58*sin(arc)-.32*front+1.57*back-.80*push-3.68*out
  const z=.65-radius+radius*sin(arc)-.58*cos(arc)-1.27*push+.54*ease(out,0,.54)-1.44*ease(t,173.67,175.1)
  const distance=radius*arc+.32*front-1.57*back+.56*turn+1.5*push-.65*leave+3.75*out
  const driver=handle(x,z,yaw,1.242-.042*lift)
  return {x,z,yaw,lift,load,distance,driver}
}
export function moveLevel(t:number){
  const lift=ease(t,cleanup,166.74)-ease(t,169.12,169.78)
  const u=ease(t,166.74,169.12)
  const x=tripod.x-2.67*u,z=tripod.z+.04*u+.88*ease(u,.75,1)
  return {x,z,lift,driver:place(x-.41,z,-PI/2)}
}
export function moveStock(t:number){
  const u=ease(t,15.05,19.64)
  const x=stock.x+.982*ease(u,0,.52),z=stock.z+2.61*u+1.66*ease(t,19.64,stockClear)
  const yaw=PI+.39*(ease(u,.10,.26)-ease(u,.32,.54))
  return {x,z,yaw,driver:handle(x,z,yaw,.934)}
}
// Wheel centres are fixed on a common axle. Heading changes are pivots
// about that axle with opposite wheel travel. Never drag a fixed tyre sideways.
export const drumStart=177.96
export const axleHeight=.128,trackHalf=.312,tyreRadius=.128
export function moveDrum(t:number){
  const lift=ease(t,drumStart,178.88)-ease(t,188.38,equipmentClear)
  const turn=ease(t,178.88,180.72)-ease(t,182.43,184.23)
  const forward=1.38*ease(t,180.72,182.43),exit=3.14*ease(t,184.23,188.38)
  const ax=hub.x-.39-exit,az=hub.z-forward,yaw=-PI/2*turn
  const tilt=.205*lift,dx=cos(yaw),dz=-sin(yaw)
  const x=ax+.39*dx,z=az+.39*dz
  const travel=forward+exit
  const spin=(side:number)=>(travel-side*trackHalf*yaw)/tyreRadius-tilt
  const driver=place(ax+dx*1.262,az+dz*1.262,yaw+PI/2)
  return {x,z,ax,az,yaw,tilt,lift,spin,driver}
}
