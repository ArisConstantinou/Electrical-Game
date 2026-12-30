import {headerPlans,lintelThickness} from './villa'
import type {Vector3} from 'three'
import type {Plan,Solid,WallPlan} from './plan'

export const gravity=9.81
export const tileHeight=.014
export const substeps=(dt:number)=>Math.max(1,Math.ceil(dt*120))

// Dimensions used for movement include hand clearance and the feet of
// ladders. Only the actual load-bearing part catches falling material.
type Surface={hole?:number,x:number,z:number,c:number,s:number,hx:number,hz:number,top:number,base:number}
function surface(b:Solid):Surface{
  const deck=b.bearing==='deck'||b.platform
  return {hole:b.hole,x:b.x,z:b.z,c:Math.cos(b.yaw??0),s:Math.sin(b.yaw??0),
    hx:deck?.2575:b.w/2,hz:deck?.1555:b.d/2,top:b.top,base:deck?b.top-.026:b.base??0}
}

export class Physics {
  private fixed:Surface[]=[]
  private movable:Solid[]=[]
  private surfaces:Surface[]=[]
  revision=0
  constructor(plan:Plan,private solids:Solid[],private ground:(x:number,z:number)=>number){
    for(const w of plan.walls){
      const offset=w.depth/2
      this.fixed.push(surface({x:w.x-Math.sin(w.yaw)*offset,z:w.z-Math.cos(w.yaw)*offset,
        yaw:w.yaw,w:w.width,d:w.depth,top:w.height}))
    }
    // The thin steel seat can catch a piece. Fragments thrown clear
    // of the lip continue to the actual floor on either side.
    for(const {base,spec:w} of headerPlans(plan)){
      this.fixed.push(surface({x:w.x-Math.sin(w.yaw)*w.depth/2,z:w.z-Math.cos(w.yaw)*w.depth/2,
        yaw:w.yaw,w:w.width+.244,d:w.depth+.058,base:base-lintelThickness,top:base}))
    }
    for(const b of solids)if(b.bearing===true&&!b.movable)this.fixed.push(surface(b))
    this.surfaces=this.fixed
    this.sync()
  }
  // A pickup removes one support. Subsequent motion in the player's hands
  // must not wake resting debris until the prop is released again.
  sync(){
    let i=0,changed=false
    for(const b of this.solids){
      if(b.held||!(b.platform||b.bearing==='deck'||b.movable&&b.bearing===true))continue
      const prev=this.surfaces[this.fixed.length+i]
      if(this.movable[i]!==b||!prev||prev.x!==b.x||prev.z!==b.z||prev.top!==b.top||
        b.movable&&(prev.hx!==b.w/2||prev.hz!==b.d/2||prev.base!==(b.base??0)||prev.hole!==b.hole)||
        prev.c!==Math.cos(b.yaw??0)||prev.s!==Math.sin(b.yaw??0))changed=true
      this.movable[i++]=b
    }
    if(!changed&&i===this.movable.length)return
    this.movable.length=i
    this.surfaces=this.fixed.concat(this.movable.map(surface))
    this.revision++
  }
  frame(wall?:WallPlan,base=0){return new ContactFrame(this,wall,base)}

  // A body contacts a top only from above. In particular, a deployed
  // platform cannot pull a fragment up from the floor underneath it.
  resolve(frame:ContactFrame,previousBottom:number,r:number,bounce:number){
    let floor=-Infinity,corrected=false
    for(const b of this.surfaces){
      const dx=frame.x-b.x,dz=frame.z-b.z
      if(Math.abs(dx)>b.hx+b.hz+r||Math.abs(dz)>b.hx+b.hz+r)continue
      const x=dx*b.c-dz*b.s,z=dx*b.s+dz*b.c
      const ax=Math.abs(x)-b.hx,az=Math.abs(z)-b.hz
      if(ax>r||az>r)continue
      if(b.hole){
        const dist=Math.hypot(x,z)
        if(dist>b.hx+r||dist<b.hole-r)continue
        if(previousBottom>=b.top-.0005){
          if(dist>=b.hole&&dist<=b.hx)floor=Math.max(floor,b.top)
          continue
        }
        if(frame.bottom>=b.top||frame.bottom+2*r<=b.base||dist<1e-8)continue
        const outside=dist>(b.hx+b.hole)*.5
        const sign=outside?1:-1
        const nx=dx/dist*sign,nz=dz/dist*sign
        const step=outside?b.hx+r-dist:dist+r-b.hole
        frame.x+=nx*step;frame.z+=nz*step
        const into=Math.min(0,frame.vx*nx+frame.vz*nz)*(1+bounce)
        frame.vx-=into*nx;frame.vz-=into*nz
        corrected=true
        continue
      }
      if(previousBottom>=b.top-.0005){
        if(ax<=0&&az<=0)floor=Math.max(floor,b.top)
        continue
      }
      if(frame.bottom>=b.top||frame.bottom+2*r<=b.base)continue
      // Closest point on an oriented rectangle, with a least-penetration
      // fallback when the centre slipped just inside a face.
      let nx=0,nz=0,d=0
      if(ax>0&&az>0){
        d=Math.hypot(ax,az)
        if(d>=r)continue
        nx=Math.sign(x)*ax/d;nz=Math.sign(z)*az/d
      }else if(ax>az){nx=x<0?-1:1;d=ax}
      else{nz=z<0?-1:1;d=az}
      const u=nx*b.c+nz*b.s,v=nz*b.c-nx*b.s
      corrected=true
      frame.x+=u*(r-d);frame.z+=v*(r-d)
      const into=Math.min(0,frame.vx*u+frame.vz*v)*(1+bounce)
      frame.vx-=into*u;frame.vz-=into*v
    }
    // Side contacts can push us across a slab seam or off a neighbouring
    // support. Only re-scan when the first pass actually changed X or Z.
    if(corrected){
      floor=-Infinity
      for(const b of this.surfaces){
        if(previousBottom<b.top-.0005)continue
        const x=frame.x-b.x,z=frame.z-b.z
        if(b.hole){
          const d=x*x+z*z
          if(d<b.hole*b.hole||d>b.hx*b.hx)continue
        }else if(Math.abs(x*b.c-z*b.s)>b.hx||Math.abs(x*b.s+z*b.c)>b.hz)continue
        floor=Math.max(floor,b.top)
      }
    }
    return Math.max(floor,this.ground(frame.x,frame.z))
  }
}

// Masonry batches stay in wall-local coordinates. Resolve in the same
// world as the player without allocating vectors in the particle loop.
export class ContactFrame {
  private ox:number
  private oz:number
  private c:number
  private s:number
  x=0;z=0;vx=0;vz=0;bottom=0
  get revision(){return this.physics.revision}
  constructor(private physics:Physics,wall?:WallPlan,readonly base=0){
    this.ox=wall?.x??0;this.oz=wall?.z??0
    this.c=Math.cos(wall?.yaw??0);this.s=Math.sin(wall?.yaw??0)
  }
  hit(p:Vector3,v:Vector3,r:number,below:number,previousBottom:number,bounce=.2){
    const {c,s,ox,oz}=this
    this.x=ox+c*p.x+s*p.z;this.z=oz+c*p.z-s*p.x
    this.vx=c*v.x+s*v.z;this.vz=c*v.z-s*v.x
    this.bottom=this.base+p.y-below
    const floor=this.physics.resolve(this,previousBottom+this.base,r,bounce)-this.base
    p.x=c*(this.x-ox)-s*(this.z-oz);p.z=c*(this.z-oz)+s*(this.x-ox)
    v.x=c*this.vx-s*this.vz;v.z=c*this.vz+s*this.vx
    return floor
  }
}
