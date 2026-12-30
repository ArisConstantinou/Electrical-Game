import {initialPlan,type Plan,type WallPlan} from './plan'

// Coordinates are the inside faces. Infill stops at the six existing
// 400 mm concrete columns. The roof beam underside is at 2.575 m.
const walls:WallPlan[]=[]
const half=Math.PI/2
function run(x:number,z:number,yaw:number,width:number,depth=.4,height=depth===.4?2.575:2.8){
  walls.push({id:walls.length+1,x,z,yaw,width,depth,height})
}
type Opening={x:number,z:number,alongZ:boolean,width:number,depth:number,top:number,sill:number,wall:number}
export const spans:Opening[]=[]
function opening(x:number,z:number,alongZ:boolean,width:number,depth:number,sill=0){
  spans.push({x,z,alongZ,width,depth,sill,top:depth===.4?2.575:2.8,wall:walls.length})
}
run(0,-3.6,0,4.8)
for(const s of [-1,1])run(s*3.5,-3.6,0,2.2)
run(-1.9,3.6,Math.PI,5.4)
opening(1.34,3.8,false,1.08,.4)
run(3.24,3.6,Math.PI,2.72)
for(const s of [-1,1])for(const end of [-1,1]){
  const wet=s===1&&end===1
  const sill=wet?1.52:.86
  const gap=wet?1.10:1.9,side=(3.4-gap)/2
  const shift=wet?.38:0,mid=end*1.9+shift
  run(s*4.6,mid-(gap+side+shift)/2,-s*half,side+shift)
  opening(s*4.8,mid,true,gap,.4,sill)
  run(s*4.6,mid,-s*half,gap,.4,sill)
  run(s*4.6,mid+(gap+side-shift)/2,-s*half,side-shift)
}
// West bedrooms. Both doors open onto the common living area.
run(-1.85,-2.65,half,1.9,.1)
opening(-1.9,-1.2,true,1,.1)
run(-1.85,0,half,1.4,.1)
opening(-1.9,1.2,true,1,.1)
run(-1.85,2.65,half,1.9,.1)
run(-3.275,.05,0,2.65,.1)
// Open kitchen and two independent sanitary rooms to the east.
run(3.6,-.95,0,2,.1)
run(3.6,1.37,0,2,.1)
run(2.5,-.815,-half,.47,.1)
opening(2.55,-.10,true,.96,.1)
run(2.5,1.11,-half,1.46,.1)
opening(2.55,2.32,true,.96,.1)
run(2.5,3.2,-half,.8,.1)

// Keep both north-wall kneeling positions clear of the three-metre pipe bundle.
export const stockRack={x:-4.32,z:-1.84,yaw:0}
export const villaPlan:Plan={...structuredClone(initialPlan),walls}
export function villaLayout(plan:Plan){
  return plan.walls.length>=walls.length&&walls.every(ref=>plan.walls.some(w=>w.id===ref.id&&
    (['x','z','yaw','width','height','depth'] as const).every(k=>Math.abs(w[k]-ref[k])<1e-6)))
}
// Opening infills live above the steel, outside the floor plan. Their
// IDs follow the neighbouring run so saves don't depend on array order.
export const lintelBase=(s:Opening)=>s.sill?2.218:2.148
export const lintelThickness=.008
export function headerPlans(plan:Plan){
  if(!villaLayout(plan))return []
  return spans.map(s=>{
    const base=lintelBase(s)+lintelThickness,offset=s.depth/2
    const spec:WallPlan={id:1000+s.wall,width:s.width,depth:s.depth,height:s.top-base,
      x:s.x+(s.alongZ?offset:0),z:s.z+(s.alongZ?0:offset),yaw:s.alongZ?half:0}
    return {base,spec}
  })
}
export const rooms:[string,number,number][]=[
  ['Bedroom 1',-3.27,-1.85],['Bedroom 2',-3.27,1.85],['Kitchen',3.55,-2.3],
  ['Bath',3.55,.18],['WC',3.55,2.48],['Living',.27,.6]
]
