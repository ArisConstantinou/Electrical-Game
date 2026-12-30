import {MathUtils,Vector3} from 'three'
import {place,type Place} from './handling'
import {points} from './ring'

const {PI,cos,sin}=Math
const {lerp,clamp,smoothstep}=MathUtils
const up=new Vector3(0,1,0)
export const strokeTime=1.1,lowerTime=.58,liftTime=.70
export const panX=-.343,panZ=-.458,lipX=panX+.226
// Local +X is the worker's right. The long-handled pan stays to the
// left of the pile. The broom crosses the slab from right to left.
function station(id:number,u=-.165,d=.694){
  const p=points[id],v=p.world(u,0,d)
  return place(v.x,v.z,p.yaw)
}
function bay(worker:number,start:number,spot:Place,ids:number[],passes=2,via?:Place[]){
  const at=start+lowerTime,end=at+passes*strokeTime
  return {worker,start,spot,ids,passes,at,end,leave:end+liftTime,via}
}
const yard=[place(1.29,2.77),place(1.29,3.83)],toRoom=[...yard].reverse()
const west=[place(-1.82,-.063),place(-2.51,-.173)],inWest=[...west].reverse()
const east=[place(2.07,2.071),place(2.67,2.071)],inEast=[...east].reverse()
export const mixing=[
  bay(1,203.85,place(.405,1.703),[]),
  bay(1,208.04,place(-.276,1.647),[]),
  bay(1,212.64,place(-.973,1.688),[])
]
export const sweeps=[
  bay(0,191.8,station(1,.018),[1,14],2,inWest),
  bay(0,196.7,station(0,-.191),[0],3),
  bay(0,208.96,station(11),[11],2,inWest),
  bay(0,212.9,station(10),[10]),
  bay(0,217.53,station(9),[9]),
  bay(1,166.2,station(16),[16]),
  bay(1,176.69,place(2.003,2.516,PI),[17],2,toRoom),
  bay(1,181.76,station(12,-.208),[12,13]),
  bay(1,186.29,station(7),[7]),
  bay(1,198.74,station(8),[8],2,toRoom),
  ...mixing,
  bay(2,179.3,station(2),[2],2,[place(-3.02,-.06),place(-1.95,-.06),place(-1.5,-1.34)]),
  bay(2,184.35,station(3,-.379),[3,15],3),
  bay(2,190.15,station(4),[4]),
  bay(2,203.34,station(6),[6],2,inEast),
  bay(2,208.03,station(5),[5])
]
export type Bay=typeof sweeps[number]
function bin(x:number,z:number,yaw:number){
  const driver=place(x+.19*cos(yaw)+.575*sin(yaw),z-.19*sin(yaw)+.575*cos(yaw),yaw)
  return {x,z,driver}
}
export const bins=[bin(-2.987,.621,PI-.5),bin(.32,4.25,PI/2),bin(3.43,1.79,-PI/2)]
function dump(worker:number,at:number,via?:Place[]){
  return {worker,at,end:at+2.52,spot:bins[worker].driver,via}
}
export const dumps=[
  dump(0,204,west),dump(0,224,west),
  dump(1,171.5),dump(1,192.76,yard),dump(1,220.8,yard),
  dump(2,197.72,east),dump(2,214,east)
]
export const shifts=bins.map((_,worker)=>{
  const trips=dumps.filter(d=>d.worker===worker)
  const jobs=sweeps.filter(s=>s.worker===worker)
  return {jobs,trips,start:jobs[0].start,stop:trips.at(-1)!.end}
})
export function pickup(s:Bay,x:number,z:number){
  const {x:ox,z:oz,yaw}=s.spot,c=cos(yaw),d=sin(yaw)
  const u=(x-ox)*c-(z-oz)*d,v=(x-ox)*d+(z-oz)*c
  const pass=clamp(Math.round((v+.527)/.194*(s.passes-1)),0,s.passes-1)
  const at=s.at+pass*strokeTime
  // Contact follows the leading edge, then the chip reaches the lip.
  const touch=at+strokeTime*(.12+.60*clamp((.59-u)/.743,0,.98))
  const clear=at+strokeTime*(.775+.061*clamp(-v,.1,1))
  const pan=new Vector3(panX+.172,.017,panZ+.053*sin(148*u+77*v)).applyAxisAngle(up,yaw)
  pan.x+=ox;pan.z+=oz
  return {touch,clear,pan}
}
export function swept(id:number,x:number,z:number){
  const s=id===-1?mixing[x>.32?0:x>-.352?1:2]:sweeps.find(k=>k.ids.includes(id))!
  return pickup(s,x,z)
}
export function panState(worker:number,t:number){
  const {jobs,trips,start,stop}=shifts[worker]
  const bay=jobs.find(a=>t>=a.start&&t<a.leave)
  const tip=trips.find(a=>t>=a.at&&t<a.end)
  const rest=t>=stop,last=tip===trips.at(-1)
  const planted=bay?smoothstep(t,bay.start,bay.at)-smoothstep(t,bay.end,bay.leave):0
  const q=tip?(t-tip.at)/(tip.end-tip.at):0
  // Lift before crossing the rim and stay above it on the return trip.
  const approach=trips.reduce((v,d)=>Math.max(v,smoothstep(t,d.at-.98,d.at-.22)-smoothstep(t,d.end+.18,d.end+.86)),0)
  const raise=smoothstep(q,0,.28)-smoothstep(q,.73,.975)
  const empty=smoothstep(q,.253,.479)-smoothstep(q,.597,.758)
  const park=rest?1:last?smoothstep(q,.77,1):0
  const spread=rest?1:last?smoothstep(q,.693,.82):0
  const at=trips.reduce((prev,d)=>d.end<=t?d.end:prev,-1)
  const loads=jobs.filter(b=>b.start>at&&b.start<t)
  const contents=loads.reduce((n,b)=>{
    for(let i=0;i<b.passes;i++){
      const at=b.at+i*strokeTime
      n+=smoothstep(t,at+strokeTime*.57,at+strokeTime*.85)/b.passes
    }
    return n
  },0)
  const phase=bay?clamp((t-bay.at)/strokeTime,0,bay.passes):0
  const index=Math.min(bay?bay.passes-1:0,Math.floor(phase))
  const u=phase-index
  const pass=clamp((u-.12)/.60,0,1),returning=smoothstep(u,.78,1)
  const reach=pass-returning
  const depth=clamp((index+returning)/Math.max(1,(bay?.passes??2)-1),0,1)
  const floor=lerp(-.527,-.333,depth)
  return {visible:t>=start,rest,planted,approach,raise,empty,park,spread,contents,q,
    x:lerp(.59,lipX+.012,reach),z:lerp(floor,panZ,reach),
    lift:.012*smoothstep(reach,.87,1)+.09*(smoothstep(u,.732,.83)-smoothstep(u,.93,1))}
}
