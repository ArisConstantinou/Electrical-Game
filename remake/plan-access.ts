import type {Plan,WallPlan} from './plan'

// Project the entire walkable rectangle from CrewPath.open onto the face's
// outward normal. Even the most favourable stance must clear the brick by
// the crew radius. Leave corners, angled approaches and traffic to CrewPath.
export function accessError(_plan:Plan,wall:WallPlan,back:boolean):string{
  const side=back?-1:1
  const nx=side*Math.sin(wall.yaw),nz=side*Math.cos(wall.yaw)
  const face=nx*wall.x+nz*wall.z+(back?wall.depth:0)
  const edge=4.70*Math.abs(nx)+3.70*Math.abs(nz)
  if(edge-face>=.316-1e-8)return ''
  return 'Wall '+wall.id+' · No room for the crew on this side. Choose another face.'
}
