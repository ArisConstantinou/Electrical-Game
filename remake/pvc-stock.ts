import {Vector3} from 'three'

export const stockLength=3
export const sleeveHalf=.024
export type CutList={total:number,cuts:number[],joints:number[],offcut:number}

// Centreline distances include the pipe inserted into each box. Prefer
// straight portions for the sockets and avoid a tiny last piece at 3 m.
export function cutList(path:Vector3[]):CutList{
  const travel=[0]
  for(let i=1;i<path.length;i++)travel.push(travel[i-1]+path[i].distanceTo(path[i-1]))
  const total=travel[travel.length-1],cuts:number[]=[],joints:number[]=[]
  const at=(s:number)=>{
    let i=1,j=travel.length-1
    while(i<j){const mid=(i+j)>>1;if(travel[mid]<s)i=mid+1;else j=mid}
    return path[i-1].clone().lerp(path[i],(s-travel[i-1])/Math.max(1e-10,travel[i]-travel[i-1]))
  }
  let start=0
  while(total-start>stockLength+1e-8){
    const limit=Math.min(start+stockLength,total-.115)
    let joint=limit
    // A bend may end right at the factory length. Look back for a straight
    // 60 mm seat rather than fitting a rigid coupling around the corner.
    for(let d=limit;d>start+.13;d-=.005){
      if(at(d-.03).distanceTo(at(d+.03))>.059999999){joint=d;break}
    }
    cuts.push(joint-start)
    joints.push(joint)
    start=joint
  }
  if(total>start)cuts.push(Math.min(stockLength,total-start))
  return {total,cuts,joints,offcut:Math.max(0,cuts.length*stockLength-total)}
}

export function cutMessage(plan:CutList){
  const mm=(m:number)=>Math.round(m*1000)
  return plan.cuts.length>1?plan.cuts.map(mm).join(' + ')+' mm · '+plan.joints.length+' coupling'+(plan.joints.length===1?'':'s'):
    mm(plan.total)+' mm · '+mm(plan.offcut)+' mm left'
}
