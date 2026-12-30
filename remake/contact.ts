import * as T from 'three'
import type {Aim,Wall} from './world'
import type {PieceBounds} from './site-kit'
import {clamp} from './plan'
import {WallRay} from './wall-ray'

const {sin,cos,min,max,abs}=Math
const vec=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const shaft=vec(0,0,1)
export const sideHandleAngle=-.38
export const hammerReach=1.29
export const contactTolerance=.0026
type Probe={p:T.Vector3,edge:boolean}
function profile(width:number,pointed:boolean,roll:number){
  const probes:Probe[]=[]
  const add=(x:number,y:number,z:number,edge=false)=>probes.push({p:vec(x,y,z),edge})
  const bit=(x:number,y:number,z:number,edge=false)=>add(x*cos(roll)-y*sin(roll),x*sin(roll)+y*cos(roll),z,edge)
  // Probe the corners as well as the centre. The centre ray alone can
  // pass through the hollow web while a corner is still sitting on clay.
  if(pointed)bit(0,0,0,true)
  else{
    // Match the narrow edge and bevel of the visible SDS blade. Contacts
    // further up the shank can stop the feed but cannot deliver a blow.
    for(let i=-6;i<=6;i++)bit(width*i/12,0,0,true)
    for(const z of [.004,.012,.034,.056])for(const side of [-1,1]){
      const h=width*.5*T.MathUtils.lerp(1,.36,clamp((z-.012)/.058,0,1))
      for(let i=-6;i<=6;i++)bit(h*i/6,side*.004,z,z===.004)
    }
  }
  // The round shank only starts 63 mm behind a flat cutting edge.
  for(let i=pointed?1:6;i<=29;i++){
    const z=pointed?i*.01:max(.063,i*.01),r=pointed?min(.010,z*.15):.010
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
  // Along the sightline. High above shoulder level the supporting hand
  // has to reach up to the front grip as well as forward. Ease the bit
  // back before that grip could pull the shoulder above the helmet.
  reach=hammerReach
  readonly rotation=new T.Quaternion()
  readonly position=vec(0,0,-1.065)
  readonly eyeOffset=new T.Vector2(.291*Math.SQRT1_2,-.291*Math.SQRT1_2)
  private axis=vec(0,0,1)
  private probes:Probe[]=[]
  private lastProfile=''
  private latched=false
  private lateral=0
  private onStructure=false
  private bracedWall?:Wall
  get cuttingFace(){return this.bracedWall}
  // The reticle can look past the cutter into another chamber. Only a
  // confirmed contact on the final, collision-resolved edge carries load.
  strike:Aim|null=null
  penetration=0
  feeding=false
  private readonly ray=new T.Raycaster()
  private readonly surfaceRay=new WallRay()
  private readonly edgePoint=vec()
  private readonly inverted=new T.Quaternion()

  touches(position:T.Vector3,rotation:T.Quaternion,travel=0){
    if(!this.strike||this.blocked||!this.visible)return false
    const p=this.edgePoint.copy(this.contactView).sub(position).applyQuaternion(this.inverted.copy(rotation).invert())
    const x=p.x*this.ca+p.y*this.sa,y=p.y*this.ca-p.x*this.sa,z=p.z-travel
    if(this.halfWidth===0)return Math.hypot(x,y,z)<=contactTolerance
    const bevel=clamp((abs(y)+z)*.5,0,.004)
    return Math.hypot(max(0,abs(x)-this.halfWidth),abs(y)-bevel,z-bevel)<=contactTolerance
  }
  private readonly contactView=vec()
  private halfWidth=0
  private ca=1
  private sa=0
  blocked=false
  visible=true

  solve(camera:T.PerspectiveCamera,walls:Wall[],aim:Aim|null,dt:number,held:boolean,width:number,pointed:boolean,roll:number,tilt:number,barrier?:Stop|null){
    const id=[width,pointed,roll].join('/')
    if(id!==this.lastProfile){this.lastProfile=id;this.probes=profile(width,pointed,roll)}
    this.blocked=false;this.visible=true;this.strike=null
    this.halfWidth=pointed?0:width/2
    this.ca=cos(roll);this.sa=sin(roll)
    const frames=walls.map(w=>{
      const toWall=w.root.matrixWorld.clone().invert().multiply(camera.matrixWorld)
      const eye=vec().setFromMatrixPosition(toWall)
      const back=eye.z< -w.spec.depth*.5
      const fromWall=toWall.clone().invert()
      const n=vec(0,0,back?-1:1).transformDirection(fromWall)
      const retreat=shaft.clone().transformDirection(toWall)
      // Entering a finite wall through its jamb uses the short end face.
      // The centre of the wall thickness is not a separating plane: choosing
      // front/back there swings the bit an entire brick width in one frame.
      const outside=abs(eye.x)-w.spec.width/2,sign=Math.sign(eye.x)
      const toward=sign*retreat.x
      const z=eye.z-(toward>.0001?outside*retreat.z/toward:0)
      const inside=eye.z<=0&&eye.z>=-w.spec.depth
      const depth=min(-z,w.spec.depth+z)
      const end=outside>0&&(inside||toward>.0001&&depth>=0)?sign:0
      let face=n
      if(end||outside>0&&toward>.0001&&depth>-.045){
        const jamb=vec(sign,0,0).transformDirection(fromWall)
        // Blend steering across the arris, keeping collision on the actual
        // first surface. The two faces meet at right angles.
        face=n.clone().lerp(jamb,inside?1:T.MathUtils.smoothstep(depth,-.045,.045)).normalize()
        if(end)n.copy(jamb)
      }
      return {w,toWall,eye,back,n,retreat,end,face}
    }).filter(({w,eye})=>abs(eye.x)<w.spec.width/2+1.66&&eye.y>=-1.6&&eye.y<w.spec.height+1.6&&abs(eye.z)<1.65)
    // A cut-through temporarily loses the ray hit. While the trigger is
    // held retain the face we were bracing against through that opening.
    const primary=frames.find(f=>f.w===aim?.wall)
    // Bridge only an actual opening in this wall. A ray out through a
    // doorway, into sky or across a corner must release the old brace.
    const previous=held&&this.latched&&!barrier&&!primary?frames.find(f=>{
      if(f.w!==this.bracedWall||f.n.z<.15||f.end)return false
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
    this.reach=hammerReach-.118*T.MathUtils.smoothstep(up,.03,.82)-.152*T.MathUtils.smoothstep(up,.867,1)
    const wall=primary??previous
    // A concrete post and flush masonry must have the same approach angle.
    // Limit steering on sharp changes of structure, never the mouse aim.
    const face=wall?.face??barrier?.normal
    const blend=previous?1:1-T.MathUtils.smoothstep(surface?.distance??2,1.30,1.60)
    const lateral=(face?.x??0)*blend
    if(!face)this.lateral=T.MathUtils.damp(this.lateral,0,16,dt)
    else if(this.latched&&(barrier||this.onStructure))
      this.lateral+=clamp(lateral-this.lateral,-5*dt,5*dt)
    else this.lateral=lateral
    this.onStructure=!!barrier
    const side=this.lateral
    const brace=near||!!previous
    const rest=held&&surface&&!barrier?this.reach:min(this.reach,1.065)
    const distance=previous?min(this.reach,(abs(previous.eye.z+(previous.back?previous.w.spec.depth:0))+previous.w.spec.depth+.012)/previous.n.z)
      :surface?T.MathUtils.lerp(rest,min(this.reach,surface.distance),blend):rest
    const plane=wall?(wall.end?abs(wall.eye.x)-wall.w.spec.width/2:
      abs(wall.eye.z+(wall.back?wall.w.spec.depth:0)))/max(.2,wall.n.z):distance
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
    // Preserve the signed lean on either side of the sight, but limit
    // how far the motor can rise across the view on a steep descent.
    const bearing=Math.PI/4-.90*Math.tanh(3.2*sweep)
    const relief=.291+.042*close
    this.eyeOffset.set(relief*sin(bearing)-.68*this.axis.x/this.axis.z,
      -relief*cos(bearing)-.67*this.axis.y/this.axis.z)
    const last=-this.position.z
    // Never smooth through an approaching surface. Only feed into newly
    // available space at a limited rate, holding steady across small voids.
    const feed=held&&this.latched?1.18:2.1
    let range=min(distance,last+feed*dt)
    if(!brace)range=T.MathUtils.damp(last,distance,12,dt)
    range=min(range,this.reach)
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
      for(const {w,toWall,n,back,retreat,end} of frames){
        const {height,width,depth}=w.spec
        matrix.multiplyMatrices(toWall,basis)
        local.copy(this.position).applyMatrix4(toWall)
        matrix.setPosition(local)
        // The entire profile lies within 0.79 m of its origin.
        if(abs(local.x)>width/2+.79||local.y<-.79||local.y>height+.79||local.z>.79||local.z< -depth-.79)continue
        for(const probe of this.probes){
          q.copy(probe.p).applyMatrix4(matrix)
          if(end){
            // Read the two skins at the end of the actual wall. The finite
            // depth test leaves the doorway clear beyond either corner.
            const outside=end*q.x-width/2
            if(outside>.0035||q.y<0||q.y>height||q.z< -depth-.012||q.z>.046)continue
            const field=q.z<0&&q.z> -depth?w.body.field:undefined
            const recess=field?field.endDepth(end,q.y,q.z):0
            const gap=outside+recess
            if(gap>.0035)continue
            const x=end*(width/2-recess-.0005)
            const coat=w.frontAt?.(x,q.y)??0
            const front=coat>0?coat:field?0:-w.body.contactDepth(x,q.y,false)
            if(q.z>front+.0035)continue
            const rear=field?-depth:-depth+w.body.contactDepth(x,q.y,true)
            if(q.z<rear-.0035||front<rear)continue
            // A wide blade can clear the arris before clearing the whole
            // end plane. Stop at the first exit along the sight instead of
            // jumping away each time the outer corner changes sides.
            const crossGap=max(q.z-front,rear-q.z)
            let push=.0009-gap
            if(n.z>.34||n===primary?.n&&n.z>.12){
              if(retreat.z>.0001)push=min(push,(front-q.z+.0009)*n.z/retreat.z)
              if(retreat.z<-.0001)push=min(push,(rear-q.z-.0009)*n.z/retreat.z)
            }
            if(crossGap<=0&&push>deepest){deepest=push;normal=n;lip=null}
            if(probe.edge&&w===aim?.wall&&gap>=-.00006&&max(gap,crossGap)<edgeGap){
              edgeGap=max(gap,crossGap)
              const p=vec(x+end*.0005,q.y,clamp(q.z,rear,front)),world=p.clone().applyMatrix4(w.root.matrixWorld)
              physical={wall:w,local:p,world,distance:world.distanceTo(camera.position),back,render:coat>0&&q.z>0}
            }
            continue
          }
          const z=back?-depth-q.z:q.z
          if(z>.046||abs(q.x)>width/2||q.y<0||q.y>height)continue
          const cover=back?0:w.frontAt?.(q.x,q.y)??0
          const clay=Math.min(w.body.contactDepth(q.x,q.y,back),w.pipeDepth?.(q.x,q.y,back)??Infinity,w.boxDepth?.(q.x,q.y,back)??Infinity,w.dbDepth?.(q.x,q.y,back)??Infinity)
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
                if(abs(x)>width/2||y<0||y>height)return Infinity
                const coat=back?0:w.frontAt?.(x,y)??0
                const depth=coat>0?-coat:Math.min(w.body.contactDepth(x,y,back),w.pipeDepth?.(x,y,back)??Infinity,w.boxDepth?.(x,y,back)??Infinity,w.dbDepth?.(x,y,back)??Infinity)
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
                  const d=coat>0?-coat:Math.min(w.body.contactDepth(p.x,p.y,back),w.pipeDepth?.(p.x,p.y,back)??Infinity,w.boxDepth?.(p.x,p.y,back)??Infinity,w.dbDepth?.(p.x,p.y,back)??Infinity)
                  // On a step in the depth field the contact is on the
                  // exposed side of the rib. Snapping z to its front skin
                  // used to move the blow many centimetres off the blade.
                  const skin=back?d-depth:-d
                  if(abs(skin-p.z)<.0012)p.z=skin
                  const world=p.clone().applyMatrix4(w.root.matrixWorld)
                  side={wall:w,local:p,world,distance:world.distanceTo(camera.position),back,render:coat>0}
                }
              }
            }
            if(push>deepest){deepest=push;normal=n;lip=side}
          }
          if(probe.edge&&w===aim?.wall&&gap>=-.00006&&gap<.0016&&gap<edgeGap){
            edgeGap=gap
            const p=vec(q.x,q.y,back?d-depth:-d)
            const world=p.clone().applyMatrix4(w.root.matrixWorld)
            physical={wall:w,local:p,world,distance:world.distanceTo(camera.position),back,render}
          }
        }
      }
      if(deepest<.00006){physical??=lip;break}

      // Retract on the sightline for steep aimed cuts too. Normal-only
      // separation is for adjacent faces that are nearly edge-on.
      if(normal.z>.34||normal===primary?.n&&normal.z>.12)this.position.z+=deepest/normal.z
      else this.position.addScaledVector(out.copy(normal),deepest)
      if(pass===11||this.position.z>-.10){this.visible=false;this.blocked=true}
    }
    if(close>.2&&near&&this.position.z>-.14)this.visible=false
    this.penetration=brace&&wall&&!wall.end?clamp(-this.position.z-plane,0,.24):0
    if(physical&&!barrier&&this.visible&&near&&physical.distance<=this.reach){
      const {wall:w,local:p,back}=physical
      const skin=back?w.body.contactDepth(p.x,p.y,true)-w.spec.depth:-w.body.contactDepth(p.x,p.y,false)
      // A height sample can only describe the first shell. Confirm a
      // side hit against the actual triangle in the cavity, within 2 mm.
      if(!physical.render&&w.body.group&&abs(skin-p.z)>.002){
        this.ray.ray.direction.set(0,0,-1).transformDirection(camera.matrixWorld)
        const tolerance=wall?.end?.006:.002
        this.ray.ray.origin.copy(physical.world).addScaledVector(this.ray.ray.direction,-tolerance)
        this.ray.far=2*tolerance
        const hit=this.surfaceRay.hit(this.ray,w.body.group)
        if(hit){
          physical.world.copy(hit.point)
          p.copy(w.root.worldToLocal(hit.point.clone()))
          physical.distance=physical.world.distanceTo(camera.position)
        }else physical=null
      }
      if(physical&&physical.distance<=this.reach){
        this.contactView.copy(physical.world).applyMatrix4(camera.matrixWorldInverse)
        this.strike=physical
        if(!this.touches(this.position,this.rotation))this.strike=null
      }
    }
    this.blocked=!this.strike
    this.feeding=this.blocked&&this.visible&&near&&!barrier&&range<distance-.0001&&abs(this.position.z+range)<.0001
    return this.strike??aim
  }
}
