import {Vector3} from 'three'
import type {World} from './world'
import type {CrewPose} from './crew-task'
import {gap,type CrewPath,type GroundPoint} from './crew-path'
import {handleHeight} from './tower-light'

const {sin,cos,PI,abs}=Math
export type Pad={name:string,x:number,z:number,inside:boolean}
const pad=(name:string,x:number,z:number,inside=false):Pad=>({name,x,z,inside})
// Two opposing work lights, then six overlapping arcs around the house.
// The pads are preferences. Footing, doors and access are checked at dusk.
export const pads=[
  pad('Inside · north',-1.93,-2.16,true),pad('Inside · south',.196,2.685,true),
  pad('Front',.38,6.45),pad('Rear',-.38,-6.45),
  pad('Northwest',-6.49,-3.93),pad('Northeast',6.49,-3.93),
  pad('Southwest',-6.49,3.93),pad('Southeast',6.49,3.93)
]
export type Position={id:number,x:number,z:number,yaw:number}
export type Placement=Position&{pose:CrewPose}
export function steady(w:World,floor:CrewPath,p:GroundPoint){
  if(!floor.open(p.x,p.z)||gap(w.player,p)<.64)return false
  const y=floor.elevation(p.x,p.z)
  for(let i=0;i<8;i++){
    const a=PI*i/4
    if(abs(y-floor.elevation(p.x+.337*sin(a),p.z+.337*cos(a)))>.048)return false
  }
  return true
}
// A stand can fit between the mixer and a parked barrow yet seal its
// installer into a pocket. Check the return with the future tripod's
// rounded footprint already blocking the route. Do this again at contact
// since a barrow can move during the run.
export function exitRoute(floor:CrewPath,p:GroundPoint,at:GroundPoint,origin:GroundPoint){
  if(!floor.open(at.x,at.z))return false
  const stand=[{x:p.x,z:p.z,r:.588}]
  if(gap(origin,p)>1.05&&floor.open(origin.x,origin.z))return !!floor.waypoint(at,origin,stand)
  const yaw=Math.atan2(at.x-p.x,at.z-p.z)
  for(let i=0;i<16;i++){
    const a=yaw+(i%2?1:-1)*Math.ceil(i/2)*PI/8
    if(floor.clear(at,{x:at.x+sin(a)*.78,z:at.z+cos(a)*.78},stand))return true
  }
  return false
}
export function placement(w:World,floor:CrewPath,id:number,other:Placement[],from?:GroundPoint,retry=0,
  reachable?: (at:GroundPoint)=>boolean):Placement|undefined{
  const pad=pads[id]
  if(from)reachable??=floor.reachability(from,[{x:w.player.x,z:w.player.z,r:.647}])
  // Walk outward from a preferred anchor and rotate the installer's
  // stance independently of the final light direction. Never pick a pad
  // across a partition merely because it looks close in plan view.
  for(let n=0;n<73;n++){
    const i=retry?(n+retry*5)%73:n
    const a=i*2.39996323,r=i?Math.sqrt(i)*(pad.inside?.172:.296):0
    const x=pad.x+cos(a)*r,z=pad.z+sin(a)*r,point={x,z}
    if(pad.inside?(abs(x)>2.02||z< -2.42||z>2.73):abs(x)<5.48&&abs(z)<4.48)continue
    // The PVC bench, the mixer and the two doorway approaches must
    // remain usable after the installer returns to their normal queue.
    // Keep a full walking lane between the south tripod and a worker
    // at the last bending station (1.53, 1.70), including on retries.
    if(pad.inside&&(x>.81&&z>-.54||z>1.17&&(x<.02||x>.39)||abs(x+2.4)<.85&&abs(z)<.79))continue
    if(!steady(w,floor,point)||other.some(o=>gap(point,o)<1.76||gap(point,o.pose)<1.02))continue
    if(w.crew.operators.some(q=>q.body!==from&&gap(point,q.body)<.64))continue
    const yaw=Math.atan2(x,z)
    const y=floor.elevation(x,z)
    for(let j=0;j<16;j++){
      const direction=yaw+(j%2?1:-1)*Math.ceil(j/2)*PI/8
      const u=x+sin(direction)*.595,v=z+cos(direction)*.595
      const at={x:u,z:v}
      if(from&&(!floor.open(u,v)||gap(at,w.player)<.7||abs(y-floor.elevation(u,v))>.077||
        !floor.clear(at,point,[])||other.some(o=>gap(at,o.pose)<1.05||gap(at,o)<.84)))continue
      if(from&&(!reachable!(at)||!exitRoute(floor,point,at,from)))continue
      const pose:CrewPose={...at,yaw:direction,action:'tower',tool:'tower',phase:0,gang:1,
        angle:yaw-direction,target:new Vector3(x,y+handleHeight,z)}
      return {id,x,z,yaw,pose}
    }
  }
}
