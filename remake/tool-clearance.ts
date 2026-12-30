import {Box3,BufferGeometry,Group,MathUtils,Matrix4,Mesh,Object3D,PerspectiveCamera,Plane,Vector3} from 'three'
import type {Wall} from './world'
import type {Plan,Solid} from './plan'
import type {GloveHull} from './glove-hull'
import type {PieceBounds} from './site-kit'
import {stockLength} from './pvc-stock'
import {HammerView} from './hammer-view'

// Compact the visible triangles once per geometry. Bins preserve the narrow
// bit and independent moving parts instead of fitting one box around the gun.
const profiles=new WeakMap<BufferGeometry,Box3[]>()
// Deforming tubes publish their updated centreline bounds in place.
export function movingProfile(g:BufferGeometry,boxes:Box3[]){
  profiles.set(g,boxes)
}
export function cells(g:BufferGeometry){
  const cached=profiles.get(g)
  if(cached)return cached
  const p=g.getAttribute('position'),q=new Vector3()
  const bins=new Map<number,Box3>()
  for(let i=0;i<p.count;i++){
    q.fromBufferAttribute(p,i)
    const key=Math.floor(q.x*32)+256*Math.floor(q.y*32)+65536*Math.floor(q.z*32)
    let b=bins.get(key)
    if(!b)bins.set(key,b=new Box3())
    b.expandByPoint(q)
  }
  const out=[...bins.values()]
  profiles.set(g,out)
  return out
}

type Surface=Pick<Wall,'overhead'|'spec'|'root'|'frontAt'|'pipeDepth'|'boxDepth'|'dbDepth'> & {body?:Wall['body']}
type Face={wall:Surface,local:Matrix4,box:Box3,pivot:Vector3}
type Prop={solid:Solid,local:Matrix4,world:Matrix4,box:Box3,bounds:Box3,yaw?:number}
const axes=['x','y','z'] as const
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const margin=.0015
const tubeRadius=.0101 // 20 mm pipe, including the two raised witness lines
const handSpan=.127+.045 // centre of each palm plus the outer fingers
const stockCoat=(wall:Surface)=>wall.frontAt ? .030 : 0 // maximum painted finish

// Same clamped point and sum as Box3.distanceToPoint, with one square
// root at the end of the nearest-surface search.
function distanceSq(box:Box3,p:Vector3){
  const {min,max}=box
  const x=MathUtils.clamp(p.x,min.x,max.x)-p.x
  const y=MathUtils.clamp(p.y,min.y,max.y)-p.y
  const z=MathUtils.clamp(p.z,min.z,max.z)-p.z
  return x*x+y*y+z*z
}

// Each output axis of an affine transform reaches its extrema at the
// corners selected by the signs of its three coefficients. Keep Three's
// multiply/add order so a point exactly on a jamb stays on the same side.
function extremum(e:Matrix4['elements'],i:number,a:Vector3,b:Vector3){
  const x=e[i],y=e[i+4],z=e[i+8]
  return x*(x<0?b.x:a.x)+y*(y<0?b.y:a.y)+z*(z<0?b.z:a.z)+e[i+12]
}
function transformBounds(out:Box3,box:Box3,m:Matrix4){
  const e=m.elements,{min,max}=box
  if(e[3]||e[7]||e[11]||e[15]!==1||box.isEmpty())return out.copy(box).applyMatrix4(m)
  out.min.set(extremum(e,0,min,max),extremum(e,1,min,max),extremum(e,2,min,max))
  out.max.set(extremum(e,0,max,min),extremum(e,1,max,min),extremum(e,2,max,min))
  return out
}

export class ToolClearance{
  private walls:Face[]=[]
  private obstacles:Box3[]=[]
  private batches:{bounds:Box3,boxes:Box3[]}[]=[]
  private props:Prop[]=[]
  private activeProps:Prop[]=[]
  private worldBounds=new Box3()
  private meshes:Mesh[]=[]
  private bounds=new Box3()
  private sample=new Box3()
  private matrix=new Matrix4()
  private eye=v()
  private shift=v()
  private move=v()
  private normal=v()
  private correction=v()
  private best=0
  private ground?:(x:number,z:number)=>number
  private stock?:Object3D
  private origin=v()
  private direction=v()
  private left=0
  private right=0

  private stockLine(root:Object3D,stock:Object3D,local?:Matrix4){
    const m=local?this.matrix.multiplyMatrices(local,root.matrixWorld):root.matrixWorld
    this.origin.copy(stock.position).applyMatrix4(m)
    this.direction.setFromMatrixColumn(m,0)
  }

  // Signed distance to the nearest point of the expanded slab along the
  // shaft. Intersect all three intervals so a doorway or a short return
  // doesn't stop a diagonal pipe that passes entirely beside it.
  private stockHit(box:Box3,pad:number,coat=0){
    let start=-Infinity,end=Infinity
    for(const axis of axes){
      const d=this.direction[axis],p=this.origin[axis]
      const a=box.min[axis]-pad-p,b=box.max[axis]+pad+(axis==='z'?coat:0)-p
      if(Math.abs(d)<1e-8){
        if(a>0||b<0)return Infinity
      }else{
        start=Math.max(start,(d>0?a:b)/d)
        end=Math.min(end,(d>0?b:a)/d)
        if(start>end)return Infinity
      }
    }
    return start>0?start:end<0?end:0
  }

  private limitStock(box:Box3,coat=0){
    const t=this.stockHit(box,tubeRadius+margin,coat)
    // A solid at the grip needs a whole-tool correction from resolve().
    if(t>0)this.right=Math.min(this.right,t)
    if(t<0)this.left=Math.min(this.left,-t)
  }

  private floorOverlap(t:number){
    const {origin:p,direction:d}=this
    return this.ground!(p.x+t*d.x,p.z+t*d.z)+tubeRadius+margin-p.y-t*d.y
  }

  private floorLimit(sign:number,reach:number){
    const n=Math.ceil(reach/.06)
    for(let i=1;i<=n;i++){
      let end=reach*i/n
      if(this.floorOverlap(sign*end)<=0)continue
      let start=reach*(i-1)/n
      for(let j=0;j<9;j++){
        const mid=(start+end)*.5
        if(this.floorOverlap(sign*mid)>0)end=mid
        else start=mid
      }
      return start
    }
    return reach
  }

  // The grips remain fixed in root space. Feed only the tube through them,
  // allowing enough room on the opposite side for the displaced length.
  slideStock(root:Object3D,stock:Object3D){
    this.stock=stock
    stock.position.x=0
    if(!root.visible)return
    const half=stockLength*.5*Math.abs(stock.scale.y)
    const limit=Math.max(0,half-handSpan)
    if(!limit)return
    this.left=this.right=half+limit
    root.updateWorldMatrix(true,false)
    this.stockLine(root,stock)
    for(const box of this.obstacles)this.limitStock(box)
    if(this.ground&&this.floorOverlap(0)<=0){
      this.left=this.floorLimit(-1,this.left)
      this.right=this.floorLimit(1,this.right)
    }
    for(const prop of this.syncProps()){
      this.stockLine(root,stock,prop.local)
      this.limitStock(prop.box)
    }
    for(const face of this.walls){
      this.stockLine(root,stock,face.local)
      const {box}=face,p=this.origin,coat=stockCoat(face.wall)
      // When the hands already overlap a return, don't feed the full stick
      // through it. Keep the end on the player's side as resolve retracts.
      if(root.parent&&p.x>=box.min.x&&p.x<=box.max.x&&p.y>=0&&p.y<=box.max.y){
        this.eye.setFromMatrixPosition(root.parent.matrixWorld).applyMatrix4(face.local)
        const side=this.eye.z>0?1:this.eye.z<box.min.z?-1:0
        if(side&&side*p.z<=(side>0?coat:-box.min.z)+tubeRadius+margin){
          const d=side*this.direction.z
          if(d>.0001)this.left=0
          if(d<-.0001)this.right=0
          continue
        }
      }
      this.limitStock(box,coat)
    }
    const min=half-this.left,max=this.right-half
    const shift=min<=max?Math.max(min,Math.min(0,max)):(min+max)*.5
    stock.position.x=Math.max(-limit,Math.min(limit,shift))
  }

  // A plan has navigation footprints only. Use the actual structure
  // meshes for obstructions once World has built the finished site.
  bindPlan(plan:Plan){
    this.bind(plan.walls.map(spec=>{
      const root=new Group()
      root.position.set(spec.x,0,spec.z)
      root.rotation.y=spec.yaw
      root.updateMatrixWorld(true)
      return {spec,root}
    }),[],[])
  }

  bind(walls:Surface[],structure:Object3D[],solids:Solid[],ground?:(x:number,z:number)=>number){
    this.ground=ground
    this.walls=walls.map(wall=>{
      const {width,height,depth}=wall.spec
      return {wall,local:wall.root.matrixWorld.clone().invert(),pivot:v(),
        box:new Box3(v(-width/2,0,-depth),v(width/2,height,0))}
    })
    this.obstacles=[]
    this.stockpiles.clear()
    this.batches.length=0
    this.bendFaces.length=0
    this.props=[]
    this.activeProps.length=0
    for(const s of solids){
      if(s.movable)this.props.push({solid:s,local:new Matrix4(),world:new Matrix4(),box:new Box3(),bounds:new Box3()})
      else{
        const box=new Box3(v(s.x-s.w/2,s.base??0,s.z-s.d/2),v(s.x+s.w/2,s.top,s.z+s.d/2))
        this.obstacles.push(box)
        if(s.stockpile)this.stockpiles.add(box)
      }
    }
    for(const mesh of structure)for(const {box,section} of (mesh.userData.pieces??[]) as PieceBounds[]){
      if(section==='lintel')this.lintels.add(box)
      if(!box.isEmpty())this.obstacles.push(box)
    }
    // Consecutive pieces of the fixed structure often belong to one
    // opening. Keep their order so equal corrections still resolve alike.
    for(let i=0;i<this.obstacles.length;i+=12){
      const bounds=new Box3(),boxes=this.obstacles.slice(i,i+12)
      for(const box of boxes)bounds.union(box)
      this.batches.push({bounds,boxes})
    }
  }

  // A replay replaces the loose supplies with its own staged equipment.
  // Leave the actual site solids, fixed structure and masonry untouched.
  suspendMovables(){
    const saved=this.props,empty:Prop[]=[]
    this.props=empty
    this.activeProps.length=0
    return ()=>{if(this.props===empty)this.props=saved}
  }

  // Only the broad phase uses a world AABB. A diagonal three-metre
  // bundle must not obstruct the empty corners of that rectangle.
  private syncProps(){
    const active=this.activeProps
    let count=0
    for(const prop of this.props){
      const {solid:s,box,world,local,bounds}=prop
      if(s.held)continue
      // Check live values even between two queries in the same frame.
      const yaw=s.yaw??0,w=s.w/2,d=s.d/2,base=s.base??0
      if(prop.yaw!==yaw||world.elements[12]!==s.x||world.elements[14]!==s.z||
         box.max.x!==w||box.max.z!==d||box.min.y!==base||box.max.y!==s.top){
        prop.yaw=yaw
        box.min.set(-w,base,-d)
        box.max.set(w,s.top,d)
        world.makeRotationY(yaw).setPosition(s.x,0,s.z)
        local.copy(world).invert()
        transformBounds(bounds,box,world)
      }
      active[count++]=prop
    }
    active.length=count
    return active
  }

  private gather=(node:Object3D)=>{
    if(node instanceof Mesh&&node.geometry.getAttribute('position'))this.meshes.push(node)
  }

  private measure(local?:Matrix4){
    this.bounds.makeEmpty()
    for(const m of this.meshes){
      if(local)this.matrix.multiplyMatrices(local,m.matrixWorld)
      else this.matrix.copy(m.matrixWorld)
      for(const b of cells(m.geometry)){
        transformBounds(this.sample,b,this.matrix)
        this.bounds.union(this.sample)
      }
    }
    this.bounds.translate(this.shift)
  }

  // At a jamb the closest separating face can be the end of the wall.
  // Always move to the eye side, including when a short tool is entirely
  // beyond a thin partition after a quick turn.
  private separate(box:Box3,face?:Face|Prop,front=box.max.z,back=box.min.z,bounds=this.bounds){
    const {min,max}=bounds
    const eye=this.eye
    if(min.x>box.max.x||max.x<box.min.x||min.y>box.max.y||max.y<box.min.y)return
    if(min.z>front||max.z<back){
      if(!face||'solid' in face||min.z>front&&eye.z>=back||max.z<back&&eye.z<=front)return
    }
    let distance=Infinity
    for(const axis of axes){
      const high=axis==='z'?front:box.max[axis],low=axis==='z'?back:box.min[axis]
      const sign=eye[axis]>high?1:eye[axis]<low?-1:0
      if(!sign)continue
      const d=(sign>0?high-min[axis]:max[axis]-low)+margin
      if(d<distance){
        distance=d
        this.normal.set(0,0,0)[axis]=sign
      }
    }
    if(!Number.isFinite(distance)||distance<=this.best)return
    if(face)this.normal.transformDirection('solid' in face?face.world:face.wall.root.matrixWorld)
    this.correction.copy(this.normal).multiplyScalar(distance)
    this.best=distance
  }

  private wallTest(face:Face,hammer:boolean){
    const {wall,box,local}=face
    const back=this.eye.z<box.min.z*.5
    const limits=this.bounds
    if(limits.min.x>box.max.x+.005||limits.max.x<box.min.x-.005||
       limits.min.y>box.max.y||limits.max.y<0)return
    const leading=back?box.min.z-limits.max.z:limits.min.z
    if(leading>.048)return
    // A crosswise approach sees the finite thickness of the return.
    const side=this.eye.x>=0?1:-1
    const outside=side*this.eye.x-box.max.x
    const span=outside+box.max.x-(side>0?limits.min.x:-limits.max.x)
    const zAtEnd=outside>0&&span>0?this.eye.z+((limits.min.z+limits.max.z)*.5-this.eye.z)*outside/span:this.eye.z
    // The powered bit already resolves individual probe contacts on
    // this return. A second box correction dislodges it on every flute.
    if(hammer&&outside>0&&zAtEnd>=box.min.z&&zAtEnd<=0)return
    if(this.eye.z>=box.min.z&&this.eye.z<=0||outside>0&&span>0&&zAtEnd>=box.min.z&&zAtEnd<=0){
      if(this.eye.x>=box.min.x&&this.eye.x<=box.max.x){
        this.separate(box,face,.012,box.min.z-.012)
        return
      }
      // Only cells inside the thickness can hit the short end. A single
      // bounding box would snag the nose even after it passed the corner.
      const sign=this.eye.x>=0?1:-1
      let overlap=0
      for(const mesh of this.meshes){
        this.matrix.multiplyMatrices(local,mesh.matrixWorld)
        for(const b of cells(mesh.geometry)){
          const part=transformBounds(this.sample,b,this.matrix).translate(this.shift)
          if(part.min.z>.012||part.max.z<box.min.z-.012||part.max.y<0||part.min.y>box.max.y)continue
          const into=(sign>0?box.max.x-part.min.x:part.max.x-box.min.x)+margin
          if(into<=overlap)continue
          let depth=0
          const field=wall.body?.field
          if(field?.changes.size&&part.max.z<=0&&part.min.z>=box.min.z){
            depth=Infinity
            for(const y of [part.min.y,(part.min.y+part.max.y)*.5,part.max.y])
              for(const z of [part.min.z,(part.min.z+part.max.z)*.5,part.max.z])
                depth=Math.min(depth,field.endDepth(sign,y,z))
          }
          overlap=Math.max(overlap,into-depth)
        }
      }
      if(overlap>this.best){
        this.best=overlap
        this.correction.set(sign,0,0).transformDirection(wall.root.matrixWorld).multiplyScalar(overlap)
      }
      return
    }
    // HammerContact already samples the actual chisel edge and shaft
    // against both sides of the damaged wall. Avoid a second plane at
    // the mouth of a chase that would push the chisel off its backing.
    if(hammer&&this.eye.x>=box.min.x&&this.eye.x<=box.max.x&&(this.eye.y>=0||wall.overhead)&&this.eye.y<=box.max.y)return
    let deepest=0
    for(const mesh of this.meshes){
      this.matrix.multiplyMatrices(local,mesh.matrixWorld)
      for(const b of cells(mesh.geometry)){
        const part=transformBounds(this.sample,b,this.matrix).translate(this.shift)
        const z=back?box.min.z-part.max.z:part.min.z
        if(z>.048||part.min.x>box.max.x||part.max.x<box.min.x||part.min.y>box.max.y||part.max.y<0)continue
        const l=Math.max(part.min.x,box.min.x),r=Math.min(part.max.x,box.max.x)
        const bottom=Math.max(0,part.min.y),top=Math.min(part.max.y,box.max.y)
        for(let i=0;i<5;i++){
          const x=i===4?(l+r)*.5:i&1?l:r,y=i===4?(bottom+top)*.5:i&2?bottom:top
          const coat=back?0:wall.frontAt?.(x,y)??0
          const d=coat>0?-coat:Math.min(wall.body?.contactDepth(x,y,back)??0,wall.pipeDepth?.(x,y,back)??Infinity,wall.boxDepth?.(x,y,back)??Infinity,wall.dbDepth?.(x,y,back)??Infinity)
          deepest=Math.max(deepest,-z-d+margin)
        }
      }
    }
    if(deepest<=this.best)return
    // Use the finite slab edge if clearing a return takes less travel.
    if(back)this.separate(box,face,0,limits.max.z-deepest+margin)
    else this.separate(box,face,limits.min.z+deepest-margin)
  }

  private readonly hammerView=new HammerView()

  frameHammer(root:Object3D,camera:PerspectiveCamera,offset:Vector3,advance:number,axis:Vector3){
    const view=this.hammerView
    const props=this.syncProps()
    const startX=offset.x,startY=offset.y
    let ready=false
    for(let pass=0;pass<3;pass++){
      let moved=false
      for(const {box,wall,local} of this.walls){
        this.eye.copy(camera.position).applyMatrix4(local)
        if(box.distanceToPoint(this.eye)>1.65)continue
        if(!ready){view.prepare(root,offset,advance);ready=true}
        if(view.limit(offset,camera.matrixWorld,box,local,wall))moved=true
      }
      for(const box of this.obstacles){
        // Upright structure alongside the weapon, including concrete
        // posts at the ends of brick walls.
        if(camera.position.y<box.min.y||camera.position.y>box.max.y||box.distanceToPoint(camera.position)>1.65)continue
        if(!ready){view.prepare(root,offset,advance);ready=true}
        if(view.limit(offset,camera.matrixWorld,box))moved=true
      }
      for(const {box,local,bounds} of props){
        if(camera.position.y<box.min.y||camera.position.y>box.max.y||bounds.distanceToPoint(camera.position)>1.65)continue
        if(!ready){view.prepare(root,offset,advance);ready=true}
        if(view.limit(offset,camera.matrixWorld,box,local))moved=true
      }
      if(!moved)break
      // When the wall takes away the usual over-shoulder view, tuck
      // the handles down so the chuck does not mask the cutting edge.
      // Re-test the new framing against every nearby face before use.
      if(pass===0&&axis.z>.5){
        const lateral=Math.abs(offset.x+axis.x/axis.z)
        const shift=Math.hypot(offset.x-startX,offset.y-startY)
        const tuck=(1-MathUtils.smoothstep(lateral,.16,.28))*MathUtils.smoothstep(shift,0,.09)
        const drop=offset.y+axis.y/axis.z+.24
        if(drop>0)offset.y-=tuck*Math.min(.34,drop)
      }
    }
  }

  // Track the actual glove independently of the tool. A gloved hand can
  // be on the far side of the slab even if every tool vertex cleared it.
  private gloveBounds=new Box3()
  private fingerTest(hands:readonly GloveHull[],face?:Face|Prop){
    for(const hand of hands){
      const b=hand.expand(this.gloveBounds.makeEmpty(),face?.local).expandByScalar(.009).translate(this.shift)
      if(face&&'solid' in face){
        if(!b.intersectsBox(face.box))continue
        this.bounds.copy(b)
        this.separate(face.box,face)
      }else if(face){
        const {box,wall}=face
        if(b.max.x<box.min.x||b.min.x>box.max.x||b.max.y<0||b.min.y>box.max.y||
           b.min.z>.04&&this.eye.z>0||b.max.z<box.min.z&&this.eye.z<box.min.z)continue
        let coat=0
        if(wall.frontAt&&b.min.z<=.04&&b.max.z>=0){
          for(let i=0;i<5;i++){
            const x=i===4?(b.min.x+b.max.x)*.5:i&1?b.min.x:b.max.x
            const y=i===4?(b.min.y+b.max.y)*.5:i&2?b.min.y:b.max.y
            coat=Math.max(coat,wall.frontAt(x,y))
          }
        }
        this.bounds.copy(b)
        this.separate(box,face,coat)
      }else{
        this.bounds.copy(b)
        for(const box of this.obstacles)if(b.intersectsBox(box))this.separate(box)
      }
    }
  }

  // Project a joint onto the allowed part of its fixed-length arc. Work
  // in actor space so a turn never leaves an elbow at last frame's angle.
  private joint=v()
  private jointLocal=v()
  private arc=v()
  private pivot=v()
  private tangent=v()
  private radius=v()
  private bendFaces:Face[]=[]
  bend(actor:Object3D,centre:Vector3,joint:Vector3,length:number,padding:number,startPadding=padding){
    let changed=false
    const props=this.syncProps()
    // Only the free joint moves during the solver. The pivot and the
    // wall reach test are identical at all five samples of all passes.
    this.pivot.copy(centre).applyMatrix4(actor.matrixWorld)
    const faces=this.bendFaces
    faces.length=0
    for(const face of this.walls){
      face.pivot.copy(this.pivot).applyMatrix4(face.local)
      if(face.box.distanceToPoint(face.pivot)>length+padding+.04)continue
      faces.push(face)
    }
    // The two ends can both be clear on different sides of a return.
    // Test the span too, scaling displacement by leverage about the pivot.
    for(let pass=0;pass<5;pass++){
      this.best=0
      for(let j=5;j>=1;j--){
        const t=j/5
        this.joint.lerpVectors(centre,joint,t).applyMatrix4(actor.matrixWorld)
        const r=MathUtils.lerp(startPadding,padding,Math.min(1,1.5*t))
        this.radius.setScalar(2*r)
        this.bounds.setFromCenterAndSize(this.joint,this.radius)
        this.eye.copy(this.pivot)
        const before=this.best
        for(const batch of this.batches){
          if(!this.bounds.intersectsBox(batch.bounds))continue
          for(const box of batch.boxes)if(this.bounds.intersectsBox(box))this.separate(box)
        }
        for(const prop of props){
          if(Math.sqrt(distanceSq(prop.bounds,this.joint))>r)continue
          this.eye.copy(this.pivot).applyMatrix4(prop.local)
          this.bounds.setFromCenterAndSize(this.jointLocal.copy(this.joint).applyMatrix4(prop.local),this.radius)
          this.separate(prop.box,prop)
        }
        for(const face of faces){
          this.eye.copy(face.pivot)
          const local=this.jointLocal.copy(this.joint).applyMatrix4(face.local)
          this.bounds.setFromCenterAndSize(local,this.radius)
          this.separate(face.box,face,face.wall.frontAt?.(local.x,local.y)??0)
        }
        if(this.best>before)this.best/=t
      }
      if(this.best<.00005)break
      if(!changed)this.inverse.copy(actor.matrixWorld).invert()
      const n=this.correction.transformDirection(this.inverse)
      const axis=this.arc.subVectors(joint,centre).normalize()
      const along=MathUtils.clamp(axis.dot(n)+this.best/length,-1,1)
      this.tangent.copy(axis).addScaledVector(n,-axis.dot(n))
      if(this.tangent.lengthSq()<1e-8)this.tangent.set(0,-1,0).addScaledVector(n,n.y)
      joint.copy(centre).addScaledVector(n,length*along)
        .addScaledVector(this.tangent.normalize(),length*Math.sqrt(1-along*along))
      changed=true
    }
    return changed
  }

  // Match a planned work face in world space. Only the tool placing a
  // fitting in its recess may enter it. Gloves still see the full face.
  workFace(target:Vector3,yaw:number){
    let id:number|undefined,best=Infinity
    for(const {wall,local,box} of this.walls){
      this.joint.copy(target).applyMatrix4(local)
      const d=box.distanceToPoint(this.joint)
      if(d>.04)continue
      // The worker may lean in from a different bearing near a return.
      const cost=d+.04*Math.abs(Math.sin(wall.spec.yaw-yaw))
      if(cost<best){best=cost;id=wall.spec.id}
    }
    return id
  }

  distance(point:Vector3){
    let d=Infinity
    for(const face of this.walls)d=Math.min(d,distanceSq(face.box,this.joint.copy(point).applyMatrix4(face.local)))
    for(const prop of this.syncProps()){
      // Rigid yaw preserves distance. Leave room for roundoff between
      // the forward world bound and the inverse local transform.
      if(distanceSq(prop.bounds,point)>d+1e-10*(1+d))continue
      d=Math.min(d,distanceSq(prop.box,this.joint.copy(point).applyMatrix4(prop.local)))
    }
    for(const batch of this.batches){
      if(distanceSq(batch.bounds,point)>=d)continue
      for(const box of batch.boxes)d=Math.min(d,distanceSq(box,point))
    }
    return Math.sqrt(d)
  }

  // The operator stands on the eye side of each finite slab. Use the
  // nearest point on the jamb at a doorway. An infinite face there would
  // push the sleeves away even after the player cleared the opening.
  private planes:Plane[]=[]
  shadowPlanes(camera:PerspectiveCamera){
    let count=0
    for(const {box,local,wall} of this.walls){
      const eye=this.eye.copy(camera.position).applyMatrix4(local)
      if(eye.y<0||eye.y>box.max.y)continue
      box.clampPoint(eye,this.jointLocal)
      const offset=eye.sub(this.jointLocal)
      const distance=offset.length()
      if(distance<.0001||distance>1.1)continue
      const plane=this.planes[count]??=new Plane()
      plane.normal.copy(offset).transformDirection(wall.root.matrixWorld).transformDirection(camera.matrixWorldInverse)
      plane.constant=distance
      count++
    }
    this.planes.length=count
    return this.planes
  }

  private inverse=new Matrix4()
  private actorEye=v()
  private stockpiles=new Set<Box3>()
  private lintels=new WeakSet<Box3>()
  // A diagonal chisel can clear a thin flange while the empty corner
  // of the tool's combined bounds still overlaps it. Use the same
  // per-part bounds as the wall contact pass for these narrow members.
  private lintelTest(box:Box3){
    for(const mesh of this.meshes)for(const cell of cells(mesh.geometry)){
      const part=transformBounds(this.sample,cell,mesh.matrixWorld).translate(this.shift)
      if(part.intersectsBox(box))this.separate(box,undefined,box.max.z,box.min.z,part)
    }
  }
  resolve(root:Object3D,camera:Object3D,cuttingFace?:Wall,keepAim=0,
          hands:readonly GloveHull[]=[],installWall?:number,cuttingSoil=false,openTray?:Solid){
    if(!root.visible&&!hands.length||!this.walls.length&&!this.obstacles.length&&!this.props.length&&!this.ground)return 0
    root.updateWorldMatrix(true,true)
    this.meshes.length=0
    root.traverseVisible(this.gather)
    if(!this.meshes.length&&!hands.length)return 0
    for(const hand of hands)hand.update()
    this.actorEye.copy(camera.position)
    if(!(camera instanceof PerspectiveCamera))this.actorEye.y+=1.3
    const stock=this.stock?.parent===root?this.stock:undefined
    const half=stock?stockLength*.5*Math.abs(stock.scale.y):0
    const props=this.syncProps()
    this.move.set(0,0,0)
    for(let pass=0;pass<6;pass++){
      this.best=0
      this.shift.copy(this.move)
      this.eye.copy(this.actorEye)
      if(hands.length)this.fingerTest(hands)
      this.measure()
      if(stock){
        this.stockLine(root,stock)
        this.origin.add(this.move)
      }
      const floorStart=this.best
      if(this.ground&&this.meshes.length&&!cuttingSoil){
        const {min,max}=this.bounds
        if(stock){
          const n=Math.max(1,Math.ceil(half*2/.06))
          for(let i=0;i<=n;i++)this.best=Math.max(this.best,this.floorOverlap(half*(2*i/n-1)))
        }else this.best=Math.max(this.best,this.ground((min.x+max.x)*.5,(min.z+max.z)*.5)+margin-min.y)
        if(this.best>floorStart)this.correction.set(0,this.best,0)
      }
      for(const box of this.obstacles){
        if(cuttingSoil&&this.stockpiles.has(box))continue
        if(!this.bounds.intersectsBox(box))continue
        if(!stock&&this.lintels.has(box))this.lintelTest(box)
        else if(!stock||Math.abs(this.stockHit(box,tubeRadius))<=half)this.separate(box)
      }
      this.worldBounds.copy(this.bounds)
      for(const prop of props){
        const {box,local,bounds}=prop
        const tool=this.meshes.length&&bounds.intersectsBox(this.worldBounds)
        if(!tool&&(!hands.length||bounds.distanceToPoint(this.actorEye)>1.85))continue
        this.eye.copy(this.actorEye).applyMatrix4(local)
        this.shift.copy(this.move).applyMatrix4(local).sub(this.normal.setFromMatrixPosition(local))
        if(hands.length)this.fingerTest(hands,prop)
        // The dipping blade may enter the hollow tray. The glove, adjacent rails and every other obstacle remain solid.
        if(!tool||prop.solid===openTray)continue
        if(stock){
          this.stockLine(root,stock,local)
          this.origin.add(this.shift)
          if(Math.abs(this.stockHit(box,tubeRadius))>half)continue
        }
        this.measure(local)
        this.separate(box,prop)
      }
      for(const face of this.walls){
        this.eye.copy(this.actorEye).applyMatrix4(face.local)
        if(!stock&&face.box.distanceToPoint(this.eye)>1.85)continue
        this.shift.copy(this.move).applyMatrix4(face.local).sub(this.normal.setFromMatrixPosition(face.local))
        if(hands.length)this.fingerTest(hands,face)
        if(!this.meshes.length||installWall!==undefined&&face.wall.spec.id===installWall)continue
        if(stock){
          this.stockLine(root,stock,face.local)
          this.origin.add(this.shift)
          const box=face.box
          const grip=this.normal.copy(this.origin).addScaledVector(this.direction,-stock.position.x)
          const crossed=grip.x>=box.min.x&&grip.x<=box.max.x&&grip.y>=0&&grip.y<=box.max.y&&
            (this.eye.z>0&&grip.z<box.min.z||this.eye.z<box.min.z&&grip.z>0)
          const coat=stockCoat(face.wall)
          if(!crossed&&Math.abs(this.stockHit(box,tubeRadius,coat))>half)continue
          this.measure(face.local)
          this.separate(box,face,coat)
          continue
        }
        this.measure(face.local)
        this.wallTest(face,face.wall===cuttingFace)
      }
      if(this.best<.00001)break
      if(keepAim>0){
        // Back the jaws off along the sightline while preserving the
        // required separation along the wall normal. At grazing angles
        // use the ordinary correction to avoid pulling into the camera.
        const back=this.direction.setFromMatrixColumn(camera.matrixWorld,2)
        const cosine=this.correction.dot(back)/this.best
        if(cosine>.5)this.correction.lerp(back.multiplyScalar(this.best/cosine),keepAim)
      }
      this.move.add(this.correction)
    }
    const distance=this.move.length()
    if(distance>0){
      // The portable ladder is a world-space sibling of the camera.
      // Tools inherit the camera rotation and need the inverse transform.
      if(root.parent?.type!=='Scene')this.move.transformDirection(this.inverse.copy(camera.matrixWorld).invert())
      root.position.addScaledVector(this.move,distance)
    }
    return distance
  }
}
