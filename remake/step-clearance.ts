import {clamp,type Plan,type Solid} from './plan'

type Point={x:number,z:number}
const {abs,cos,sin,sign}=Math
const eps=1e-10
// In a direction parallel to a face choose the nearest point on that face,
// avoiding jumps to a distant corner when two edges line up.
const edge=(axis:number,half:number,near:number)=>
  abs(axis)<eps?clamp(near,-half,half):sign(axis)*half

export function blockedStep(box:Solid,plan:Plan,solids:Solid[],player?:Point,ignore?:Solid):Point|undefined{
  const {x,z,yaw=0}=box,hx=box.w/2,hz=box.d/2
  if(!Number.isFinite(x+z+yaw+hx+hz)||hx<=0||hz<=0)return {x:0,z:0}
  const c=cos(yaw),s=sin(yaw)
  const world=(u:number,v:number)=>({x:x+c*u+s*v,z:z-s*u+c*v})

  // The feet spread monotonically from the hinge. Their fully open
  // footprint encloses the intermediate poses as well.
  if(abs(x)+abs(c)*hx+abs(s)*hz>4.96+eps){
    const end=world(edge(c*sign(x),hx,0),edge(s*sign(x),hz,0))
    return {x:sign(x)*4.96,z:clamp(end.z,-3.96,3.96)}
  }
  if(abs(z)+abs(s)*hx+abs(c)*hz>3.96+eps){
    const end=world(edge(-s*sign(z),hx,0),edge(c*sign(z),hz,0))
    return {x:clamp(end.x,-4.96,4.96),z:sign(z)*3.96}
  }
  if(player){
    const dx=player.x-x,dz=player.z-z
    const u=c*dx-s*dz,v=s*dx+c*dz
    const a=clamp(u,-hx,hx),b=clamp(v,-hz,hz)
    if((u-a)**2+(v-b)**2<.24**2-eps)return world(a,b)
  }

  function overlap(ox:number,oz:number,w:number,d:number,co:number,so:number,gap:number){
    const dx=ox-x,dz=oz-z
    // Project the centre offset onto each pair of local axes. Width is
    // along (cos,-sin) and depth along (sin,cos), as in the scene graph.
    const u=c*dx-s*dz,v=s*dx+c*dz
    const a=co*dx-so*dz,b=so*dx+co*dz
    const dot=c*co+s*so,cross=c*so-s*co
    const C=abs(dot),S=abs(cross)
    const du=hx+C*w+S*d-abs(u),dv=hz+S*w+C*d-abs(v)
    const da=w+C*hx+S*hz-abs(a),db=d+S*hx+C*hz-abs(b)
    const depth=Math.min(du,dv,da,db)
    if(depth+gap<=eps)return

    // Mark the point on the obstruction along the least-penetrating axis.
    // When the limiting axis belongs to the obstacle, project the nearest
    // ladder corner onto its face, keeping the marker in world coordinates.
    if(depth===du||depth===dv){
      const U=depth===du?(sign(u)||1):0,V=depth===du?0:(sign(v)||1)
      const i=edge(-dot*U+cross*V,w,-a),j=edge(-cross*U-dot*V,d,-b)
      return {x:ox+co*i+so*j,z:oz-so*i+co*j}
    }
    const A=depth===da?(sign(a)||1):0,B=depth===da?0:(sign(b)||1)
    const p=edge(dot*A+cross*B,hx,u),q=edge(-cross*A+dot*B,hz,v)
    // At a diagonal near miss, only the clearance bands may touch. Clip
    // the projected contact to the physical length of the obstacle face.
    const i=A?-A*w:clamp(dot*p-cross*q-a,-w,w)
    const j=B?-B*d:clamp(cross*p+dot*q-b,-d,d)
    return {x:ox+co*i+so*j,z:oz-so*i+co*j}
  }

  for(const wall of plan.walls){
    // Partitions are anchored on their front face, solids at the centre.
    const co=cos(wall.yaw),so=sin(wall.yaw),d=wall.depth/2
    const hit=overlap(wall.x-so*d,wall.z-co*d,wall.width/2,d,co,so,.05)
    if(hit)return hit
  }
  for(const b of solids){
    if(b===ignore||b.held||b.top<=.01||b.movable&&(b.base??0)>=box.top-.003)continue
    const angle=b.yaw??0
    const hit=overlap(b.x,b.z,b.w/2,b.d/2,cos(angle),sin(angle),.036)
    if(hit)return hit
  }
}
