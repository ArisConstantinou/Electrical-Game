import type {PlanFixing,PlanRoute} from './plan-layout'
import type {WallPlan} from './plan'

// Heights in a plan are centre lines. The socket datum on site is the
// underside of the actual 74 mm moulding, independent of its gang count.
export const socketBase=.50, socketCentre=socketBase+.037
export type Feed='wall'|'over'|'floor'
export type FloorTask={kind:'drops'}|{kind:'pipe',from:string,to?:string,step:number}
export const validFeed=(v:unknown)=>v===undefined||v==='wall'||v==='over'||v==='floor'
export const lowerPort=(a:PlanFixing,s:number)=>'B'+(a.back?-s:s)*(a.gang===2?48:14)
const xPort=(a:PlanFixing,s:number)=>a.x+s*(a.gang===2?.048:.014)
export const dropEnd=.028

// Keep each route open. There is deliberately no last-to-first segment.
export function socketRoutes(group:PlanFixing[],spec:WallPlan):PlanRoute[]{
  const sorted=group.slice().sort((a,b)=>a.x-b.x),left=sorted[0],right=sorted.at(-1)!
  const {wall,circuit}=left,back=!!left.back,below=left.via==='floor'
  const output:PlanRoute[]=[]
  const leg=(a:PlanFixing,s:number,y:number)=>{
    const x=xPort(a,s)
    return [{x,y:a.y+(below?-.031:.031)},{x,y}]
  }
  const rail=below?.012:Math.min(spec.height-.08,Math.max(...group.map(a=>a.y))+.42)
  if(below){
    // Start at opposite ends so two helpers can work clear of the
    // distribution board while its wide recess occupies the middle.
    const order=sorted.length>2?[left,right,...sorted.slice(1,-1)]:sorted
    for(const a of order){
      const points=[...leg(a,-1,dropEnd),...leg(a,1,dropEnd).reverse()]
      output.push({wall,back,circuit,from:a.id,points,floor:{kind:'drops'}})
    }
  }
  for(let i=1;i<sorted.length;i++){
    const a=sorted[i-1],b=sorted[i]
    const points=[...leg(a,1,rail),...leg(b,-1,rail).reverse()]
    const floor:FloorTask|undefined=below?{kind:'pipe',from:lowerPort(a,1),to:lowerPort(b,-1),step:0}:undefined
    output.push({wall,back,circuit,from:a.id,to:b.id,points,floor})
  }
  for(const s of [-1,1]){
    const a=s<0?left:right
    const points=leg(a,s,rail)
    const floor:FloorTask|undefined=below?{kind:'pipe',from:lowerPort(a,s),step:0}:undefined
    output.push({wall,back,circuit,from:a.id,points,floor})
  }
  if(!below&&sorted.length>2){
    // Work on both open ends and alternate inner spans first. The same
    // case is never assigned to two workers, even after reloading a job.
    const spans=output.slice(0,-2)
    return [...output.slice(-2),...spans.filter((_,i)=>i%2===1),...spans.filter((_,i)=>i%2===0)]
  }
  return output
}

export function socketRow(wall:WallPlan,back:boolean,circuit:number,via:Feed='floor'):PlanFixing[]{
  const pitch=Math.min(1,Math.floor((wall.width-.97)/3*50+1e-8)/50)
  if(pitch<.68||wall.height<.74)return []
  return [-1.5,-.5,.5,1.5].map((x,i)=>({
    id:i+1,gang:2,wall:wall.id,back,x:Math.round(x*pitch*100)/100,y:socketCentre,circuit,via
  }))
}
