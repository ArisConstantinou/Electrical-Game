import * as T from 'three'
import type {Aim,Wall} from './world'
import type {PieceBounds} from './site-kit'
import {clamp} from './plan'

const {sin,cos,min,max,abs}=Math
const vec=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const shaft=vec(0,0,1)
export const sideHandleAngle=-.38
type Probe={p:T.Vector3,edge:boolean}
function profile(width:number,pointed:boolean,roll:number){
  const probes:Probe[]=[]
  const add=(x:number,y:number,z:number,edge=false)=>probes.push({p:vec(x,y,z),edge})
  const bit=(x:number,y:number,z:number)=>add(x*cos(roll)-y*sin(roll),x*sin(roll)+y*cos(roll),z,z<.015)
  // Probe the corners as well as the centre. The centre ray alone can
  // pass through the hollow web while a corner is still sitting on clay.
  bit(0,0,0)
  if(!pointed)
    for(const z of [0,.012,.034,.056])for(const side of [-1,1]){
    const h=T.MathUtils.lerp(width/2,.009,clamp((z-.012)/.058,0,1))
    for(let i=-6;i<=6;i++)bit(h*i/6,side*.004,z)
  }
  for(let i=1;i<=29;i++){
    const z=i*.01,r=pointed?min(.010,z*.15):.010
    for(let j=0;j<8;j++)bit(r*cos(j*Math.PI/4),r*sin(j*Math.PI/4),z)
  }
  for(const [z,r] of [[.294,.033],[.34,.044],[.38,.049],[.44,.053],[.51,.059],[.60,.062],[.65,.061],[.72,.04]]){
    for(let i=0;i<12;i++)add(r*cos(i*Math.PI/6),r*sin(i*Math.PI/6),z)
    if(z>.50)for(const y of [-.08,-.16])for(const x of [-r,r])add(x,y,z)
  }
  // Outer corners of the extended-capacity 18 V battery and rubber shoe.
  for(const z of [.504,.626])for(const x of [-.042,.042])for(const y of [-.214,-.158])add(x,y,z)
  // Match the dropped support grip, including the guard and end cap.
  const a=sideHandleAngle
  for(const [t,r] of [[.06,.013],[.09,.038],[.15,.022],[.208,.026]]){
    for(let i=0;i<8;i++){
      const lateral=r*cos(i*Math.PI/4)
      add(t*sin(a)+lateral*cos(a),-t*cos(a)+lateral*sin(a),.409+r*sin(i*Math.PI/4))
    }
  }
  return probes
}

export type Stop={distance:number,normal:T.Vector3}
// Structural batches are already in world space. Keep the actual closest
// triangle and its normal, including bevels, beams and door returns.
export function structureHit(parts:T.Object3D[],ray:T.Ray,camera:T.PerspectiveCamera,limit:number):Stop|null{
  const a=vec(),b=vec(),c=vec(),point=vec(),normal=vec()
  let found=false
  for(const part of parts){
    const p=(part as T.Mesh).geometry.getAttribute('position')
    for(const piece of part.userData.pieces as PieceBounds[]){
      if(!ray.intersectBox(piece.box,point))continue
      if(!piece.box.containsPoint(ray.origin)&&point.distanceTo(ray.origin)>limit)continue
      for(let i=piece.start;i<piece.end;i+=3){
        a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,i+1);c.fromBufferAttribute(p,i+2)
        if(!ray.intersectTriangle(a,b,c,false,point))continue
        const d=point.distanceTo(ray.origin)
        if(d>limit)continue
        limit=d;found=true
        T.Triangle.getNormal(a,b,c,normal)
        if(normal.dot(ray.direction)>0)normal.negate()
      }
    }
  }
  if(Math.abs(ray.direction.y)>.0001){
    const d=-ray.origin.y/ray.direction.y
    ray.at(d,point)
    if(d>0&&d<=limit&&Math.abs(point.x)<=5&&Math.abs(point.z)<=4){
      normal.set(0,1,0);found=true;limit=d
    }
  }
  return found?{distance:limit,normal:normal.transformDirection(camera.matrixWorldInverse)}:null
}

export class HammerContact{
  readonly rotation=new T.Quaternion()
  readonly position=vec(0,0,-1.065)
  readonly eyeOffset=new T.Vector2(.291*Math.SQRT1_2,-.291*Math.SQRT1_2)
  private axis=vec(0,0,1)
  private probes:Probe[]=[]
  private lastProfile=''
  private latched=false
  private lateral=0
  private bracedWall?:Wall
  get cuttingFace(){return this.bracedWall}
  blocked=false
  visible=true

  solve(camera:T.PerspectiveCamera,walls:Wall[],aim:Aim|null,dt:number,held:boolean,width:number,pointed:boolean,roll:number,tilt:number,barrier?:Stop|null){
    const id=[width,pointed,roll].join('/')
    if(id!==this.lastProfile){this.lastProfile=id;this.probes=profile(width,pointed,roll)}
    this.blocked=false;this.visible=true
    const frames=walls.map(w=>{
      const toWall=w.root.matrixWorld.clone().invert().multiply(camera.matrixWorld)
      const eye=vec().setFromMatrixPosition(toWall)
      const back=eye.z< -w.spec.depth*.5
      const n=vec(0,0,back?-1:1).transformDirection(toWall.clone().invert())
      const retreat=shaft.clone().transformDirection(toWall)
      return {w,toWall,eye,back,n,retreat}
    }).filter(({w,eye})=>abs(eye.x)<w.spec.width/2+1.66&&eye.y>=-1.6&&eye.y<w.spec.height+1.6&&abs(eye.z)<1.65)
    // A cut-through temporarily loses the ray hit. While the trigger is
    // held retain the face we were bracing against through that opening.
    const primary=frames.find(f=>f.w===aim?.wall)
    // Bridge only an actual opening in this wall. A ray out through a
    // doorway, into sky or across a corner must release the old brace.
    const previous=held&&this.latched&&!barrier&&!primary?frames.find(f=>{
      if(f.w!==this.bracedWall||f.n.z<.15)return false
      const d=(f.eye.z+(f.back?f.w.spec.depth:0))/f.retreat.z
      return d>0&&d<=1.30&&abs(f.eye.x-d*f.retreat.x)<=f.w.spec.width/2&&
        f.eye.y-d*f.retreat.y>=0&&f.eye.y-d*f.retreat.y<=f.w.spec.height
    }):undefined
    const surface=barrier??aim
    const near=!!surface&&surface.distance<=1.30
    const n=near?barrier?.normal??primary?.n??shaft:shaft
    // The local +Z axis runs from the cutting edge to the D handle.
    // Aim relative to the intact wall, never a triangle in the chipped face.
    // Reversing the wall normal on the back also reverses its lateral basis.
    const up=clamp(-camera.matrixWorld.elements[9],-1,1)
    const wall=primary??previous
    // Keep an idle hammer in a single carry pose. Structure and distant
    // surfaces can stop the tool but cannot steer it from side to side.
    const face=wall?.n
    const blend=previous?1:1-T.MathUtils.smoothstep(surface?.distance??2,1.30,1.60)
    const lateral=(face?.x??0)*blend
    this.lateral=face?lateral:T.MathUtils.damp(this.lateral,0,16,dt)
    const side=this.lateral
    const brace=near||!!previous
    const distance=previous?-this.position.z:surface?T.MathUtils.lerp(1.065,min(1.30,surface.distance),blend):1.065
    const plane=wall?abs(wall.eye.z+(wall.back?wall.w.spec.depth:0))/max(.2,wall.n.z):distance
    const close=1-T.MathUtils.smoothstep(plane,.23,.90)
    // Follow the sight immediately. The handle trails the signed elevation
    // and azimuth independently. Ease both back toward the sight at grazing
    // incidence, where an oblique housing could catch on the brickwork.
    const facing=Math.sqrt(max(0,1-up*up))
    const lean=(.25+.08*close)*T.MathUtils.lerp(1,T.MathUtils.smoothstep(face?.z??1,.25,.72),blend)
    // Bracket trim fine-tunes the inclination without reversing a shallow
    // mouse aim or tipping the tool over the vertical at the pitch stop.
    const trim=.10*clamp(tilt,-1,1)*T.MathUtils.smoothstep(abs(up),0,.16)*T.MathUtils.smoothstep(facing,0,.24)
    this.axis.set(-side*lean,-up*facing*lean-trim,1).normalize()
    if(near&&this.axis.dot(n)<.22)this.axis.addScaledVector(n,.24-this.axis.dot(n)).normalize()
    // At steep incidence the dropped side grip can arrive ahead of the
    // cutter. Pivot about the tip until the end cap clears the uncut face.
    const orient=()=>this.rotation.setFromEuler(new T.Euler(-Math.asin(clamp(this.axis.y,-1,1)),Math.atan2(this.axis.x,this.axis.z),0,'YXZ'))
    orient()
    if(near&&this.axis.dot(n)<.61){
      const end=vec(.208*sin(sideHandleAngle),-.208*cos(sideHandleAngle),.409)
      const p=vec()
      for(let i=0;i<4;i++){
        const margin=p.copy(end).applyQuaternion(this.rotation).dot(n)
        if(margin>=.041)break
        this.axis.addScaledVector(n,(.042-margin)/.409).normalize()
        orient()
      }
    }
    // Use one continuous view of both handles. Small changes of pitch
    // used to orbit the eye around the shaft even in open air. Keep a
    // neutral shoulder view in air and turn it only for braced cuts.
    const sweep=max(0,side)+min(0,up)*blend
    const bearing=Math.PI/4-1.10*Math.tanh(2.55*sweep)
    const relief=.291+.042*close
    this.eyeOffset.set(relief*sin(bearing)-.68*this.axis.x/this.axis.z,
      -relief*cos(bearing)-.67*this.axis.y/this.axis.z)
    const last=-this.position.z
    // Never smooth through an approaching surface. Only feed into newly
    // available space at a limited rate, holding steady across small voids.
    const feed=held&&this.latched?.46:2.1
    let range=min(distance,last+feed*dt)
    if(!brace)range=T.MathUtils.damp(last,distance,12,dt)
    this.latched=brace
    this.bracedWall=brace?wall?.w:undefined
    this.position.set(0,0,-range)
    let physical:Aim|null=null,lip:Aim|null=null
    const q=vec(),local=vec(),out=vec(),matrix=new T.Matrix4(),basis=new T.Matrix4().makeRotationFromQuaternion(this.rotation)
    for(let pass=0;pass<12;pass++){
      // Only a cutting edge touching the settled pose can transfer an impact.
      // Intermediate points are invalid after the housing clears another lip.
      let deepest=.00003,normal=shaft,edgeGap=Infinity
      physical=lip
      lip=null
      if(near&&barrier){
        for(const probe of this.probes){
          q.copy(probe.p).applyQuaternion(this.rotation).add(this.position)
          q.z+=barrier.distance
          const overlap=.0014-q.dot(n)
          if(overlap>deepest){deepest=overlap;normal=n}
        }
      }
      for(const {w,toWall,n,back,retreat} of frames){
        const {height,width,depth}=w.spec
        matrix.multiplyMatrices(toWall,basis)
        local.copy(this.position).applyMatrix4(toWall)
        matrix.setPosition(local)
        // The entire profile lies within 0.79 m of its origin.
        if(abs(local.x)>width/2+.79||local.y<-.79||local.y>height+.79||local.z>.79||local.z< -depth-.79)continue
        for(const probe of this.probes){
          q.copy(probe.p).applyMatrix4(matrix)
          const z=back?-depth-q.z:q.z
          if(z>.046||abs(q.x)>width/2||q.y<0||q.y>height)continue
          const cover=back?0:w.frontAt?.(q.x,q.y)??0
          const clay=Math.min(w.body.contactDepth(q.x,q.y,back),w.pipeDepth?.(q.x,q.y,back)??Infinity,w.boxDepth?.(q.x,q.y,back)??Infinity)
          const render=cover>0&&cover> -clay
          const d=render?-cover:clay
          const gap=z+d,overlap=.0009-gap
          if(overlap>deepest){
            let push=overlap
            let side:Aim|null=null
            // Feed along the sightline. At a hollow rib the depth field can
            // jump by several cm over a fraction of a millimetre. Projecting
            // that full depth causes a repeated recoil into empty space.
            if((n.z>.34||n===primary?.n&&n.z>.12)&&overlap>.00012){
              const gapAt=(t:number)=>{
                const x=q.x+retreat.x*t,y=q.y+retreat.y*t
                const coat=back?0:w.frontAt?.(x,y)??0
                const depth=coat>0?-coat:Math.min(w.body.contactDepth(x,y,back),w.pipeDepth?.(x,y,back)??Infinity,w.boxDepth?.(x,y,back)??Infinity)
                return z+t*n.z+depth
              }
              let low=0,high=overlap/n.z
              if(gapAt(high)>.0011){
                for(let k=0;k<12&&high-low>.000022;k++){
                  const mid=(low+high)*.5
                  if(gapAt(mid)<.0009)low=mid
                  else high=mid
                }
                push=high*n.z
                if(probe.edge&&w===aim?.wall){
                  const p=q.clone().addScaledVector(retreat,low)
                  const coat=back?0:w.frontAt?.(p.x,p.y)??0
                  const d=coat>0?-coat:Math.min(w.body.contactDepth(p.x,p.y,back),w.pipeDepth?.(p.x,p.y,back)??Infinity,w.boxDepth?.(p.x,p.y,back)??Infinity)
                  p.z=back?d-depth:-d
                  const world=p.clone().applyMatrix4(w.root.matrixWorld)
                  side={wall:w,local:p,world,distance:world.distanceTo(camera.position),back,render:coat>0}
                }
              }
            }
            if(push>deepest){deepest=push;normal=n;lip=side}
          }
          if(probe.edge&&w===aim?.wall&&gap<.0035&&gap<edgeGap){
            edgeGap=gap
            const p=vec(q.x,q.y,back?d-depth:-d)
            const world=p.clone().applyMatrix4(w.root.matrixWorld)
            physical={wall:w,local:p,world,distance:world.distanceTo(camera.position),back,render}
          }
        }
      }
      if(deepest<.00006)break

      // Retract on the sightline for steep aimed cuts too. Normal-only
      // separation is for adjacent faces that are nearly edge-on.
      if(normal.z>.34||normal===primary?.n&&normal.z>.12)this.position.z+=deepest/normal.z
      else this.position.addScaledVector(out.copy(normal),deepest)
      if(pass===11||this.position.z>-.10){this.visible=false;this.blocked=true}
    }
    // A deep hole may reveal a web behind the back of the blade. No
    // remote strike until the feed actually brings the edge into contact.
    const contact=physical??aim
    if(near&&!physical&&(barrier||contact))this.blocked=true
    if(close>.2&&near&&this.position.z>-.14)this.visible=false
    return contact
  }
}
