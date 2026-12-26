export type WallPlan = {id:number,x:number,z:number,yaw:number,width:number, height:number, depth:number}
export type Outlet = {wall:number,x:number,y:number,gang:1|2,rise?:number,run?:number}
export type Plan = {finished?:boolean,name:string, sun:number, walls:WallPlan[], outlets:Outlet[], spawn:{x:number,z:number,yaw:number}}
export const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
export const initialPlan:Plan={
  name:'Hillside villa',sun:17,
  walls:[
    {id:1,x:0,z:-2.8,yaw:0,width:4.8,height:2.8,depth:.20},

    {id:2,x:-2.40,z:-1.73,yaw:Math.PI/2,width:2.14,height:2.8,depth:.20},
    {id:3,x:-2.40,z:1.85,yaw:Math.PI/2,width:2.7,height:2.8,depth:.20},
    {id:4,x:2.4,z:-2.45,yaw:-Math.PI/2,width:.70,height:2.8,depth:.20},
    {id:5,x:2.4,z:.96,yaw:-Math.PI/2,width:1.18,height:2.8,depth:.20},
    {id:6,x:2.4,z:2.94,yaw:-Math.PI/2,width:.52,height:2.8,depth:.20},
    {id:7,x:-.80,z:3.20,yaw:Math.PI,width:3.20,height:2.8,depth:.20},
    {id:8,x:2.08,z:3.20,yaw:Math.PI,width:.64,height:2.8,depth:.20},
    {id:9,x:-3.60,z:-2.80,yaw:0,width:2,height:2.8,depth:.20},
    {id:10,x:-4.60,z:-.65,yaw:Math.PI/2,width:1.6,height:2.8,depth:.20},
    {id:11,x:2.40,z:-.865,yaw:-Math.PI/2,width:2.47,height:.81,depth:.20}
  ],
  outlets:[{wall:1,x:0,y:1.32,gang:1,rise:.72,run:.57},{wall:1,x:1.32,y:.64,gang:2,rise:1.4,run:-.57}],
  spawn:{x:-1.38,z:.62,yaw:-.555}
}
// An opt-in room. Construction remains the default even after visiting.
export const finishedPlan:Plan={
  ...structuredClone(initialPlan),name:'Utility room',finished:true,sun:14.5,
  spawn:{x:-.47,z:1.55,yaw:-.09},
  outlets:[{wall:2,x:.18,y:1.26,gang:1},{wall:3,x:.36,y:.68,gang:2}]
}
export const widthOf=(o:Outlet)=>o.gang===1?.074:.144
export function toLocal(w:WallPlan,x:number,z:number) {
  const c=Math.cos(w.yaw),s=Math.sin(w.yaw)
  return {x:c*(x-w.x)-s*(z-w.z),z:s*(x-w.x)+c*(z-w.z)}
}
const planEpsilon=1e-8
function onSlab(w:WallPlan){
  // The wall origin is on its front face. The back is at local z = -depth.
  const c=Math.cos(w.yaw),s=Math.sin(w.yaw)
  const backX=w.x-s*w.depth,backZ=w.z-c*w.depth
  return Math.max(Math.abs(w.x),Math.abs(backX))+Math.abs(c)*w.width/2<=5+planEpsilon
    &&Math.max(Math.abs(w.z),Math.abs(backZ))+Math.abs(s)*w.width/2<=4+planEpsilon
}
function overlappingWalls(a:WallPlan,b:WallPlan){
  const cosA=Math.cos(a.yaw),sinA=Math.sin(a.yaw),cosB=Math.cos(b.yaw),sinB=Math.sin(b.yaw)
  if(Math.abs(cosA*sinB-sinA*cosB)>planEpsilon)return false
  const front=toLocal(a,b.x,b.z)
  if(Math.abs(front.x)>=(a.width+b.width)/2-planEpsilon)return false
  if(Math.abs(front.z)<=planEpsilon)return true
  const back=front.z-(cosA*cosB+sinA*sinB)*b.depth
  return Math.min(front.z,back)<-planEpsilon&&Math.max(front.z,back)>-a.depth+planEpsilon
}
export function checkPlan(p:Plan):string {
  const fits=(n:number,lo:number,hi:number)=>Number.isFinite(n)&&n>=lo&&n<=hi
  if(!p||typeof p.name!=='string'||p.name.length>48||!p.name.trim()||!fits(p.sun,6,18))return 'Check the site name and sunlight.'
  if(!Array.isArray(p.walls)||p.walls.length<1||p.walls.length>24)return 'Use between 1 and 24 walls.'
  if(!Array.isArray(p.outlets)||p.outlets.length<1||p.outlets.length>36)return 'Place at least one work point, up to 36.'
  if(!p.spawn||!fits(p.spawn.x,-4.8,4.8)||!fits(p.spawn.z,-3.8,3.8)||!Number.isFinite(p.spawn.yaw))return 'Place the starting point inside the frame.'
  const ids=new Set<number>()
  for(const [i,w] of p.walls.entries()){
    if(!w||!Number.isSafeInteger(w.id)||ids.has(w.id)||!fits(w.x,-5,5)||!fits(w.z,-4,4)||!fits(w.width,.45,10)||!fits(w.depth,.1,.32)||!fits(w.height,.6,2.8)||!Number.isFinite(w.yaw))return 'Invalid wall dimensions or duplicate identifier.'
    ids.add(w.id)
    if(!onSlab(w))return 'Keep all four corners of each wall inside the slab.'
    if(p.walls.slice(0,i).some(other=>overlappingWalls(w,other)))return 'Move overlapping walls apart or join them end to end.'
    const v=toLocal(w,p.spawn.x,p.spawn.z)
    if(Math.abs(v.x)<w.width/2+.34&&v.z>-.34-w.depth&&v.z<.34)return 'Move the starting point clear of walls.'
  }
  const points:{x:number,y:number,z:number}[]=[]
  for(const o of p.outlets){
    const w=p.walls.find(w=>w.id===o?.wall)
    if(!w||![1,2].includes(o.gang)||!Number.isFinite(o.x)||!fits(Math.abs(o.x),0,w.width/2-.13)||!fits(o.y,.32,Math.min(1.95,w.height-.20)))return 'Keep work points on a reachable brick face.'
    if((o.rise!==undefined&&!fits(o.rise,.15,2.4))||(o.run!==undefined&&!fits(o.run,-10,10)))return 'Check the chase rise and horizontal run.'
    const x=w.x+Math.cos(w.yaw)*o.x,z=w.z-Math.sin(w.yaw)*o.x
    if(points.some(b=>Math.hypot(x-b.x,o.y-b.y,z-b.z)<.27-planEpsilon))return 'Allow at least 27 cm between work points.'
    points.push({x,y:o.y,z})
  }
  return ''
}
export type Solid={x:number,z:number,w:number,d:number,top:number}
export class Player {
  x=0;z=0;y=0;yaw=0;pitch=-.11;vx=0;vz=0;vy=0;crouch=0;grounded=true;stride=0;bob=0
  reset(plan:Plan){Object.assign(this,new Player());this.x=plan.spawn.x;this.z=plan.spawn.z;this.yaw=plan.spawn.yaw}
  get eye(){return this.y+1.62-this.crouch*.62+this.bob}
  step(dt:number,forward:number,right:number,sprint:boolean,crouch:boolean,jump:boolean,plan:Plan,solids:Solid[],ground:(x:number,z:number)=>number,speedScale=1){
    this.crouch+=((crouch?1:0)-this.crouch)*(1-Math.exp(-dt*12))
    const speed=(sprint?4.7:2.58)*(1-.59*this.crouch)*speedScale/Math.max(1,Math.hypot(forward,right))
    const s=Math.sin(this.yaw),c=Math.cos(this.yaw)
    const accel=1-Math.exp(-dt*(this.grounded?17:3.2))
    this.vx+=((right*c-forward*s)*speed-this.vx)*accel
    this.vz+=((-forward*c-right*s)*speed-this.vz)*accel
    if(jump&&this.grounded){this.vy=4.2;this.grounded=false}
    const px=this.x,pz=this.z
    this.x=clamp(this.x+this.vx*dt,-22,22)
    this.z=clamp(this.z+this.vz*dt,-22,22)
    const radius=.245
    for(let k=0;k<3;k++){
      const push=(lx:number,lz:number,hw:number,hd:number,angle:number)=>{
        const dx=lx-clamp(lx,-hw,hw),dz=lz-clamp(lz,-hd,hd),d=Math.hypot(dx,dz)
        if(d>=radius||!d)return
        const sn=Math.sin(angle),cs=Math.cos(angle),nx=(dx*cs+dz*sn)/d,nz=(-dx*sn+dz*cs)/d
        this.x+=nx*(radius-d);this.z+=nz*(radius-d)
        const into=Math.min(0,this.vx*nx+this.vz*nz)
        this.vx-=nx*into;this.vz-=nz*into
      }
      for(const w of plan.walls){
        if(this.y>=w.height)continue
        const q=toLocal(w,this.x,this.z)
        push(q.x,q.z+w.depth/2,w.width/2,w.depth/2,w.yaw)
      }
      for(const b of solids)if(this.y+.18<b.top)push(this.x-b.x,this.z-b.z,b.w/2,b.d/2,0)
    }
    let floor=ground(this.x,this.z)
    for(const b of solids)if(this.y+.18>=b.top&&Math.abs(this.x-b.x)<b.w/2&&Math.abs(this.z-b.z)<b.d/2)floor=Math.max(floor,b.top)
    if(floor-this.y>.275&&this.grounded){this.x=px;this.z=pz;floor=ground(px,pz)}
    this.vy-=9.81*dt;this.y+=this.vy*dt
    if(Math.abs(this.x)<5&&Math.abs(this.z)<4){
      const cap=2.8-(1.83-this.crouch*.62)
      if(this.y>cap){this.y=cap;this.vy=Math.min(0,this.vy)}
    }
    this.grounded=this.y<=floor+.001 || (this.grounded&&this.y-floor<.11)
    if(this.grounded){this.y=floor;this.vy=0}
    const travelled=Math.hypot(this.x-px,this.z-pz)
    if(this.grounded)this.stride+=travelled*4.85
    this.bob+=((this.grounded?.015*Math.min(1,travelled/dt)*Math.sin(2*this.stride):0)-this.bob)*(1-Math.exp(-dt*22))
  }
}
