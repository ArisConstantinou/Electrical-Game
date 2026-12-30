import {Vector3} from 'three'
import type {Wall} from './world'
import type {XY} from './tracing'
import {pipeZ} from './route'

export type Box={wall:Wall,id:number,back:boolean,x:number,y:number,gang:1|2,coupled?:number,angle?:number,mortar?:number,levelled?:boolean}
export type Link={box:number,port:string}
export type Links=[Link|null,Link|null]
export type Port={link:Link,tip:Vector3,normal:Vector3}
export const halfWidth=(box:Box)=>box.gang===1?.037:.072
// Facing cases: upper spigot on the left, lower spigot on the right.
// Socket axes are 34 mm apart. A 16 mm gap leaves an 11 mm engagement.
export const jointGap=.016
export const sideBit=(b:Box,worldSign:number)=>worldSign*(b.back?-1:1)>0?2:1
export const joined=(a:Box,b:Box)=>a!==b&&a.wall===b.wall&&a.back===b.back&&
  Math.abs(a.y-b.y)<1e-6&&Math.abs(Math.abs(a.x-b.x)-halfWidth(a)-halfWidth(b)-jointGap)<1e-6
export const covers=(b:Box,p:XY,pad=0)=>Math.abs(p.x-b.x)<=halfWidth(b)+pad&&Math.abs(p.y-b.y)<=.037+pad
export const lead=(p:Port,d:number)=>p.tip.clone().addScaledVector(p.normal,d)

// Port labels stay local to the moulded case. Turning a box over to serve
// the far face mirrors its X axis, including its side entries.
export function ports(b:Box){
  const list:Port[]=[],sign=b.back?-1:1,z=b.back?-b.wall.spec.depth-pipeZ:pipeZ
  const add=(port:string,x:number,y:number,u:number,v:number)=>{
    const normal=new Vector3(u*sign,v,0)
    const tip=new Vector3(b.x+sign*x,b.y+y,z).addScaledVector(normal,-.006)
    list.push({link:{box:b.id,port},tip,normal})
  }
  for(const s of [-1,1]){
    for(const n of b.gang===2?[-48,-14,14,48]:[-14,14])add((s>0?'T':'B')+n,n/1000,.037*s,0,s)
    if((b.coupled??0)&(s>0?2:1))continue
    for(const n of [-17,17])add((s>0?'R':'L')+n,halfWidth(b)*s,n/1000,s,0)
  }
  return list
}

// Only the straight throat is available while checking the swept volume.
// A path cannot cross the box interior or exit through an unpunched side.
export function inThroat(p:Port,x:number,y:number){
  const dx=x-p.tip.x,dy=y-p.tip.y
  const along=dx*p.normal.x+dy*p.normal.y
  return along>=-.00001&&along<=.009&&Math.abs(dx*p.normal.y-dy*p.normal.x)<=.01151
}
