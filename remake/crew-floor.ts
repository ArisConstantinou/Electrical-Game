import {Vector3} from 'three'
import {cutList} from './pvc-stock'
import {floorMeshPath,type FloorLinks,type FloorRun} from './floor-route'
import type {CrewPose} from './crew-task'

export type FloorCommand={worker:number,kind:'floor',links:FloorLinks,step:number}

// Keep the real stock cuts, bends and final seat as separate actions. The
// apprentice approaches each box in its own wall frame, including rear faces.
export function floorMotion(route:FloorRun,step:number){
  const stock=cutList(route.path),cut=step<stock.cuts.length
  const bend=step-stock.cuts.length,seat=bend>=route.turns
  const last=seat||!cut&&bend>=Math.ceil(route.turns/2)
  const {wall,back,path}=last&&route.legs[1]||route.legs[0],tip=path[0]
  const side=back?-1:1,face=back?-wall.spec.depth:0
  const yaw=wall.spec.yaw+(back?Math.PI:0)
  const point=tip.clone()
  if(!seat){point.y=Math.max(.82,Math.min(1.05,tip.y+.26));point.z=face+side*.16}
  const stand=wall.root.localToWorld(new Vector3(tip.x,0,face+side*(seat?.43:.55)))
  const pose:CrewPose={x:stand.x,z:stand.z,yaw,target:wall.root.localToWorld(point),phase:0,gang:1,
    angle:seat?Math.PI/2:0,action:cut?'cut':seat?'seat':'bendStock',tool:cut?'cutter':seat?'pvc':'bendStock'}
  if(seat){
    const inverse=wall.root.matrixWorld.clone().invert().multiply(route.legs[0].wall.root.matrixWorld)
    pose.pipe=floorMeshPath(route.path).map(p=>{
      const q=p.clone().applyMatrix4(inverse).sub(tip)
      return q.set(side*q.x,q.y,.01+side*q.z)
    })
  }
  const label=cut?'Cut PVC · '+Math.round(stock.cuts[step]*1000)+' mm':
    seat?(route.links[1]?'Connect both boxes':'Leave open floor bend'):'Bend floor PVC · '+(bend+1)+' / '+route.turns
  return {pose,label,duration:cut?1.18:seat?1.43:1.68,seat}
}
