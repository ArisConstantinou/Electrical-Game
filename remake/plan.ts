export type WallPlan = {id:number,x:number,z:number,yaw:number,width:number, height:number, depth:number}
export type Outlet = {wall:number,x:number,y:number,gang:1|2,rise?:number,run?:number}
export type Plan = {finished?:boolean,name:string, sun:number, walls:WallPlan[], outlets:Outlet[], spawn:{x:number,z:number,yaw:number}}
export const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
export const initialPlan:Plan={
  name:'Hillside villa',sun:6.25,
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
  if(!p||typeof p.name!=='string'||p.name.length>48||!p.name.trim()||!fits(p.sun,0,24)||p.sun===24)return 'Check the site name and sunlight.'
  if(!Array.isArray(p.walls)||p.walls.length<1||p.walls.length>48)return 'Use between 1 and 48 walls.'
  if(!Array.isArray(p.outlets)||p.outlets.length<1||p.outlets.length>36)return 'Place at least one work point, up to 36.'
  if(!p.spawn||!fits(p.spawn.x,-4.8,4.8)||!fits(p.spawn.z,-3.8,3.8)||!Number.isFinite(p.spawn.yaw))return 'Place the starting point inside the frame.'
  const ids=new Set<number>()
  for(const [i,w] of p.walls.entries()){
    if(!w||!Number.isSafeInteger(w.id)||ids.has(w.id)||!fits(w.x,-5,5)||!fits(w.z,-4,4)||!fits(w.width,.45,10)||!fits(w.depth,.1,.4)||!fits(w.height,.6,2.8)||!Number.isFinite(w.yaw))return 'Invalid wall dimensions or duplicate identifier.'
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
// Solids are centred on their footprint. Width and depth stay in local axes.
export type Solid={x:number,z:number,w:number,d:number,top:number,stockpile?:boolean,platform?:boolean,yaw?:number,bearing?:true|'deck',base?:number,hole?:number,tower?:boolean,movable?:boolean,held?:boolean}
export function solidLocal(b:Solid,x:number,z:number){
  const dx=x-b.x,dz=z-b.z
  if(!b.yaw)return {x:dx,z:dz}
  const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  return {x:c*dx-s*dz,z:s*dx+c*dz}
}

// Test the approach ray in each obstacle's own coordinates. The ordinary
// capsule solver still constrains every substep, including moving workers.
function crossing(p:Player,plan:Plan,solids:Solid[]){
  const sx=-Math.sin(p.yaw),sz=-Math.cos(p.yaw)
  let first=.89,exit=0,top=0,platform=false
  function test(x:number,z:number,hx:number,hz:number,angle:number,y:number,deck=false){
    if(y<=p.y+.255)return
    const dx=Math.sin(angle-p.yaw),dz=-Math.cos(angle-p.yaw)
    if(Math.abs(dx)<1e-7&&Math.abs(x)>=hx||Math.abs(dz)<1e-7&&Math.abs(z)>=hz)return
    const u=Math.abs(dx)<1e-7?1e-8:dx,v=Math.abs(dz)<1e-7?1e-8:dz
    const a=-x/u,b=-z/v,c=hx/Math.abs(u),d=hz/Math.abs(v)
    const near=Math.max(a-c,b-d),far=Math.min(a+c,b+d)
    if(near>.15&&near<first&&far>near+.035){
      first=near;exit=far;top=y;platform=deck
    }
  }
  for(const w of plan.walls){
    const q=toLocal(w,p.x,p.z)
    test(q.x,q.z+w.depth*.5,w.width*.5,w.depth*.5,w.yaw,w.height)
  }
  for(const b of solids){
    if(b.held)continue
    const q=solidLocal(b,p.x,p.z)
    test(q.x,q.z,b.w*.5,b.d*.5,b.yaw??0,b.top,b.platform)
  }
  if(!exit||top-p.y>.94||top>.97)return
  // A step platform is a destination. A sill is a route through.
  const mount=platform||exit-first>.68
  const end=mount?Math.min(first+.40,(first+exit)*.5):exit+.29
  const start=Math.max(0,first-.23)
  return {x:p.x,z:p.z,y:p.y,sx,sz,top,start,end,mount,t:0,
    duration:(mount?.37:.25)+start*.13+(end-start)/4.3}
}
export class Player {
  x=0;z=0;y=0;yaw=0;pitch=-.11;vx=0;vz=0;vy=0;crouch=0;grounded=true;stride=0;bob=0
  private jumpBuffer=0
  private grace=0
  private crossing?:ReturnType<typeof crossing>
  reset(plan:Plan){Object.assign(this,new Player());this.x=plan.spawn.x;this.z=plan.spawn.z;this.yaw=plan.spawn.yaw}
  cancelJump(){this.jumpBuffer=0;this.crossing=undefined}
  get eye(){return this.y+1.62-this.crouch*.62+this.bob}
  // Each trough of sin(2 * stride) is a foot plant, including short steps.
  get footfall(){return Math.floor(this.stride/Math.PI+.25)}
  step(dt:number,forward:number,right:number,sprint:boolean,crouch:boolean,jump:boolean,plan:Plan,solids:Solid[],ground:(x:number,z:number)=>number){
    this.crouch+=((crouch?1:0)-this.crouch)*(1-Math.exp(-dt*18))
    const input=Math.hypot(forward,right)
    const speed=(sprint?5.6:3.15)*(1-.55*this.crouch)/Math.max(1,input)
    const s=Math.sin(this.yaw),c=Math.cos(this.yaw)
    // Settle quickly on a precise work position. In the air, a deliberate
    // change of direction is stronger than the drag from releasing the keys.
    const response=this.grounded?(input?38:58):(input?11:4.5)
    const accel=1-Math.exp(-dt*response)
    this.vx+=((right*c-forward*s)*speed-this.vx)*accel
    this.vz+=((-forward*c-right*s)*speed-this.vz)*accel
    if(!input&&Math.abs(this.vx)+Math.abs(this.vz)<.006)this.vx=this.vz=0

    // A single press can straddle a landing or just miss the edge of a step.
    // Consuming both timers prevents a second jump from the same takeoff.
    this.jumpBuffer=jump&&!this.crossing ? .12 : Math.max(0,this.jumpBuffer-dt)
    this.grace=this.grounded ? .085 : Math.max(0,this.grace-dt)
    if(this.jumpBuffer>0&&this.grace>0){
      this.jumpBuffer=this.grace=0
      if(this.grounded&&forward>.35&&Math.abs(right)<.45&&!crouch)this.crossing=crossing(this,plan,solids)
      this.vy=this.crossing?0:4.2
      this.grounded=false
    }
    const px=this.x,pz=this.z
    const move=this.crossing
    if(move){
      // Lift first, then carry momentum over the lip. No camera steering,
      // teleport or forced run on landing. A backstep interrupts the assist.
      if(forward<-.2||Math.abs(right)>.6){this.crossing=undefined}
      else{
        const u=Math.min(1,move.t+=dt/move.duration)
        const a=Math.min(1,u/.56),b=clamp((u-.56)/.44,0,1)
        const height=a*a*(3-2*a)
        const drift=move.mount?b*b*(3-2*b):b*b*(2-b)
        const along=move.start*height+(move.end-move.start)*drift
        this.y=move.y+(move.top-move.y)*height+(move.mount?0:.03*b*(1-b))
        this.vx=(move.x+move.sx*along-this.x)/dt
        this.vz=(move.z+move.sz*along-this.z)/dt
        this.vy=0
        if(u===1)this.crossing=undefined
      }
    }
    this.x=clamp(this.x+this.vx*dt,-22,22)
    this.z=clamp(this.z+this.vz*dt,-22,22)
    const radius=.23
    const cap=Math.abs(this.x)<5&&Math.abs(this.z)<4?2.8-(1.83-this.crouch*.62):Infinity
    const clearance=Math.min(cap,this.y+(this.grounded ? .255 : 0))
    const push=(lx:number,lz:number,hw:number,hd:number,angle:number)=>{
      let dx=lx-clamp(lx,-hw,hw),dz=lz-clamp(lz,-hd,hd)
      const dist2=dx*dx+dz*dz
      if(dist2>=radius*radius)return
      const d=Math.sqrt(dist2)
      let offset=radius-d
      if(d>0){dx/=d;dz/=d}
      else if(hw-Math.abs(lx)<hd-Math.abs(lz)){dx=lx<0?-1:1;offset+=hw-Math.abs(lx)}
      else{dz=lz<0?-1:1;offset+=hd-Math.abs(lz)}
      const sn=Math.sin(angle),cs=Math.cos(angle),nx=dx*cs+dz*sn,nz=-dx*sn+dz*cs
      this.x+=nx*offset;this.z+=nz*offset
      const into=Math.min(0,this.vx*nx+this.vz*nz)
      this.vx-=nx*into;this.vz-=nz*into
    }
    for(let k=0;k<3;k++){
      const beforeX=this.x,beforeZ=this.z
      for(const w of plan.walls){
        if(clearance>=w.height)continue
        const q=toLocal(w,this.x,this.z)
        push(q.x,q.z+w.depth/2,w.width/2,w.depth/2,w.yaw)
      }
      for(const b of solids){
        if(b.held||clearance>=b.top||(b.base??0)>this.eye+.16)continue
        let x=this.x-b.x,z=this.z-b.z
        if(b.yaw){
          const q=solidLocal(b,this.x,this.z)
          x=q.x;z=q.z
        }
        if(Math.abs(x)>=b.w/2+radius||Math.abs(z)>=b.d/2+radius)continue
        push(x,z,b.w/2,b.d/2,b.yaw??0)
      }
      if(beforeX===this.x&&beforeZ===this.z)break
    }
    let floor=ground(this.x,this.z)
    // Once the feet clear a low wall or a step, support them on its top.
    // Step up near the toes and support a landing until the feet clear the edge.
    const support=(top:number)=>this.y>=top?radius:.085
    for(const b of solids){
      if(b.held||clearance<b.top)continue
      const q=solidLocal(b,this.x,this.z)
      const dx=Math.max(0,Math.abs(q.x)-b.w/2),dz=Math.max(0,Math.abs(q.z)-b.d/2)
      if(dx*dx+dz*dz<support(b.top)**2)floor=Math.max(floor,b.top)
    }
    for(const w of plan.walls){
      if(clearance<w.height)continue
      const q=toLocal(w,this.x,this.z)
      const dx=Math.max(0,Math.abs(q.x)-w.width/2),dz=q.z-clamp(q.z,-w.depth,0)
      if(dx*dx+dz*dz<support(w.height)**2)floor=Math.max(floor,w.height)
    }
    if(floor-this.y>.275&&(this.grounded||!this.crossing&&ground(px,pz)<floor-.275)){
      this.x=px;this.z=pz;floor=ground(px,pz)
    }
    if(!this.crossing){this.vy-=9.81*dt;this.y+=this.vy*dt}
    if(this.y>cap){this.y=cap;this.vy=Math.min(0,this.vy)}
    this.grounded=!this.crossing&&(this.y<=floor+.001 || (this.grounded&&this.y-floor<.11))
    if(this.grounded){this.y=floor;this.vy=0}
    const travelled=Math.hypot(this.x-px,this.z-pz)
    if(this.grounded)this.stride+=travelled*(sprint?2.12:2.72)
    this.bob+=((this.grounded ? .008*Math.min(1,travelled/dt)*Math.sin(2*this.stride) : 0)-this.bob)*(1-Math.exp(-dt*22))
  }
}
