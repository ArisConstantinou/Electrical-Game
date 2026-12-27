import * as T from 'three'
import {WallRay} from './wall-ray'
import {SkinBounds} from './skin-bounds'
import type {PieceBounds} from './site-kit'

const V=T.Vector3
type SkinBlock={index:number,centre:T.Vector3,half:T.Vector3}[]
type Span=PieceBounds&{skin?:SkinBlock}

// The apprentice has about 90k animated triangles. Keep neighbouring triangles
// together and bound a range by all the bones that can influence it. Linear
// skinning lies in their convex hull. Only deform vertices in surviving ranges.
function splitSpans(g:T.BufferGeometry,skinned:boolean,first=0,limit=g.index?.count??g.attributes.position.count,size=72){
  const pos=g.attributes.position,joint=g.attributes.skinIndex,weight=g.attributes.skinWeight
  const spans:Span[]=[],at=new V()
  for(let start=first;start<limit;start+=3*size){
    const end=Math.min(start+3*size,limit),box=new T.Box3(),rest=skinned?new Map<number,T.Box3>():null
    for(let i=start;i<end;i++){
      const v=g.index?g.index.getX(i):i
      box.expandByPoint(at.fromBufferAttribute(pos,v))
      // Do not rotate a whole trouser leg around a toe just because one
      // triangle at the hem carries a small amount of its weight.
      if(rest)for(let j=0;j<4;j++){
        if(!weight.getComponent(v,j))continue
        const k=joint.getComponent(v,j)
        let part=rest.get(k)
        if(!part){part=new T.Box3();rest.set(k,part)}
        part.expandByPoint(at)
      }
    }
    const skin=rest?Array.from(rest,([index,b])=>({
      index,centre:b.getCenter(new V()),half:b.getSize(new V()).multiplyScalar(.5)
    })):undefined
    spans.push({start,end,box,skin})
  }
  return spans
}

export type Contact={
  mesh:T.Mesh,point:T.Vector3,normal:T.Vector3,anchor:T.Object3D,instance?:number,
  triangle?:{a:number,b:number,c:number,bary:T.Vector3}
}

type FixedHit={
  geometry:T.BufferGeometry,ray:T.Ray,world:T.Matrix4,side:number,
  instances:number,version:number,far:number,hit:Contact|null
}

export class WetRay{
  private caster=new T.Raycaster()
  private indexed=new WallRay()
  private local=new T.Ray()
  private inverse=new T.Matrix4()
  private box=new T.Box3()
  private readonly transformed=new V()
  private readonly radius=new V()
  private sphere=new T.Sphere()
  private a=new V()
  private b=new V()
  private c=new V()
  private point=new V()
  private normal=new V()
  private normalMatrix=new T.Matrix3()
  private proxy=new T.Mesh()
  private skins=new WeakMap<T.BufferGeometry,Span[]>()
  private readonly refined=new WeakMap<Span,Span[]>()
  private readonly skinBounds=new SkinBounds()
  private joints:T.Matrix4[]=[]
  private pose?:T.SkinnedMesh
  private contact:Contact|null=null
  private readonly fixed=new Map<T.Mesh,FixedHit>()

  // Only the direct, immutable geometry batches built by the site kits.
  // A moving parent invalidates the saved ray via the world matrix.
  // Do not infer immutability from usage flags on arbitrary scene objects.
  setFixed(roots:readonly T.Object3D[]){
    this.fixed.clear()
    for(const root of roots)for(const o of root.children){
      if(!(o instanceof T.Mesh)||o instanceof T.SkinnedMesh||o instanceof T.BatchedMesh||
         o.morphTargetInfluences||Array.isArray(o.material)||
         (o instanceof T.InstancedMesh&&o.instanceMatrix.usage!==T.StaticDrawUsage))continue
      this.fixed.set(o,{geometry:o.geometry,ray:new T.Ray(),world:new T.Matrix4(),side:-1,
        instances:0,version:0,far:-1,hit:null})
    }
  }

  start(ray:T.Ray,limit:number){
    this.caster.ray.copy(ray)
    this.caster.far=limit+.0001
    this.contact=null
    this.pose=undefined
  }

  get hit(){return this.contact}

  private accept(mesh:T.Mesh,world:T.Matrix4,at:T.Vector3,n:T.Vector3,vertex:number,instance?:number,offset?:number){
    const ray=this.caster.ray,distance=ray.origin.distanceTo(at)
    if(distance>=this.caster.far||distance<.005)return
    this.caster.far=distance
    n.applyNormalMatrix(this.normalMatrix.getNormalMatrix(world))
    if(n.dot(ray.direction)>0)n.negate()
    let anchor:T.Object3D=mesh
    let triangle:Contact['triangle']
    if(mesh instanceof T.SkinnedMesh&&offset!==undefined){
      const attrs=mesh.geometry.attributes,index=mesh.geometry.index
      // Retain the barycentric address at a bending elbow or knee. A single
      // bone anchor would leave water hovering as the sleeve creases.
      const bary=new V()
      T.Triangle.getBarycoord(this.transformed.copy(at).applyMatrix4(this.inverse),this.a,this.b,this.c,bary)
      triangle={a:vertex,b:index?index.getX(offset+1):offset+1,c:index?index.getX(offset+2):offset+2,bary}
      let weight=-1
      for(let i=0;i<4;i++){
        const w=attrs.skinWeight.getComponent(vertex,i)
        if(w<=weight)continue
        weight=w
        anchor=mesh.skeleton.bones[attrs.skinIndex.getComponent(vertex,i)]
      }
    }
    this.contact={mesh,point:at.clone(),normal:n.clone(),anchor,instance,triangle}
  }

  private vertex(mesh:T.Mesh,index:number,out:T.Vector3){
    if(!(mesh instanceof T.SkinnedMesh))return mesh.getVertexPosition(index,out)
    // All four bone matrices already include the bind transforms. Reuse
    // them across triangles instead of multiplying two matrices per weight.
    const {position,skinWeight,skinIndex}=mesh.geometry.attributes
    const x=position.getX(index),y=position.getY(index),z=position.getZ(index)
    let u=0,v=0,w=0
    for(let i=0;i<4;i++){
      const weight=skinWeight.getComponent(index,i)
      if(!weight)continue
      const m=this.joints[skinIndex.getComponent(index,i)].elements
      u+=weight*(x*m[0]+y*m[4]+z*m[8]+m[12])
      v+=weight*(x*m[1]+y*m[5]+z*m[9]+m[13])
      w+=weight*(x*m[2]+y*m[6]+z*m[10]+m[14])
    }
    return out.set(u,v,w)
  }

  private bound(block:SkinBlock){
    const box=this.box.makeEmpty()
    for(const {index,centre,half} of block){
      const {x,y,z}=half
      const matrix=this.joints[index],m=matrix.elements,p=this.transformed.copy(centre).applyMatrix4(matrix)
      const r=this.radius.set(Math.abs(m[0])*x+Math.abs(m[4])*y+Math.abs(m[8])*z,
        Math.abs(m[1])*x+Math.abs(m[5])*y+Math.abs(m[9])*z,
        Math.abs(m[2])*x+Math.abs(m[6])*y+Math.abs(m[10])*z)
      box.expandByPoint(p.sub(r))
      box.expandByPoint(p.addScaledVector(r,2))
    }
    return box.expandByScalar(.00001)
  }

  private spans(mesh:T.Mesh,pieces:Span[]){
    const world=mesh.matrixWorld
    const ray=this.local.copy(this.caster.ray).applyMatrix4(this.inverse.copy(world).invert())
    // The same worker can intercept the jet with multiple overlapping
    // garments. Evaluate a shared skeleton only once per ray and bind space.
    const pose=this.pose
    if(mesh instanceof T.SkinnedMesh&&(!pose||pose.skeleton!==mesh.skeleton||
       !pose.bindMatrix.equals(mesh.bindMatrix)||!pose.bindMatrixInverse.equals(mesh.bindMatrixInverse))){
      const {bones,boneInverses}=mesh.skeleton
      for(let i=0;i<bones.length;i++){
        const joint=this.joints[i]??=new T.Matrix4()
        joint.multiplyMatrices(mesh.bindMatrixInverse,bones[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix)
      }
      this.pose=mesh
    }
    // The local ray is normalized. Transform its endpoint too, so scaled
    // props behind the slab do not send the hose through their triangle lists.
    this.caster.ray.at(this.caster.far,this.point).applyMatrix4(this.inverse)
    this.intersect(mesh,pieces,ray.origin.distanceToSquared(this.point)+1e-8)
  }

  private intersect(mesh:T.Mesh,pieces:Span[],limitSq:number){
    const {a,b,c,point,local:ray}=this,g=mesh.geometry,world=mesh.matrixWorld
    for(const span of pieces){
      const box=span.skin?this.bound(span.skin):span.box
      if(!box.containsPoint(ray.origin)&&
        (!ray.intersectBox(box,point)||point.distanceToSquared(ray.origin)>limitSq))continue
      // Only refine large immutable pieces the beam actually reaches.
      // Keep triangle order and recompute each leaf's bounds in the live pose.
      if(span.end-span.start>48&&g.drawRange.start%3===0){
        let leaves=this.refined.get(span)
        if(!leaves){
          leaves=splitSpans(g,!!span.skin,span.start,span.end,span.skin&&span.end-span.start>216?72:8)
          this.refined.set(span,leaves)
        }
        this.intersect(mesh,leaves,limitSq)
        continue
      }
      const end=Math.min(span.end,g.drawRange.start+g.drawRange.count)
      for(let i=Math.max(g.drawRange.start,span.start);i+2<end;i+=3){
        const id=g.index?g.index.getX(i):i
        this.vertex(mesh,id,a)
        this.vertex(mesh,g.index?g.index.getX(i+1):i+1,b)
        this.vertex(mesh,g.index?g.index.getX(i+2):i+2,c)
        if(ray.intersectTriangle(a,b,c,false,point))
          this.accept(mesh,world,point.applyMatrix4(world),T.Triangle.getNormal(a,b,c,this.normal),id,undefined,i)
      }
    }
  }

  private single(mesh:T.Mesh,world:T.Matrix4,instance?:number){
    // Use a lightweight view for instances and objects that deliberately
    // ignore the building-tool ray (grass, chips and tree crowns).
    const proxy=this.proxy
    proxy.matrixWorld.copy(world)
    proxy.geometry=mesh.geometry
    proxy.material=mesh.material
    const hit=this.indexed.hit(this.caster,proxy,false)
    if(hit?.face)this.accept(mesh,world,hit.point,this.normal.copy(hit.face.normal),hit.face.a,instance)
  }

  prepare(mesh:T.SkinnedMesh){
    const g=mesh.geometry
    // Test a broad section before transforming each 72-triangle span.
    // The groups are contiguous so equal-distance hits keep their order.
    if(!this.skins.has(g))this.skins.set(g,splitSpans(g,true,0,undefined,576))
  }

  mesh(mesh:T.Mesh){
    const saved=this.fixed.get(mesh)
    if(!saved||saved.geometry!==mesh.geometry||Array.isArray(mesh.material))return this.trace(mesh)
    const {ray,far}=this.caster
    const batch=mesh instanceof T.InstancedMesh?mesh:null
    const instances=batch?.count??0,version=batch?.instanceMatrix.version??0
    // A hit is the closest surface of this batch. A miss is only valid up
    // to the old endpoint, which may have been shortened by a moving prop.
    // Replay in traversal order with accept()'s strict tie rule.
    if((saved.hit||far<=saved.far)&&saved.instances===instances&&saved.version===version&&
       saved.side===mesh.material.side&&saved.ray.equals(ray)&&saved.world.equals(mesh.matrixWorld)){
      if(saved.hit&&saved.far<far){
        this.contact=saved.hit
        this.caster.far=saved.far
      }
      return
    }
    const previous=this.contact
    this.contact=null
    this.trace(mesh)
    saved.ray.copy(ray)
    saved.world.copy(mesh.matrixWorld)
    saved.instances=instances
    saved.version=version
    saved.side=mesh.material.side
    saved.far=this.caster.far
    saved.hit=this.contact
    this.contact??=previous
  }

  private trace(mesh:T.Mesh){
    const g=mesh.geometry
    if(mesh instanceof T.SkinnedMesh){
      // Reject the whole garment (including its 72-triangle spans) if the
      // water segment ends before it. Rays starting inside still need a hit.
      const bounds=this.skinBounds.worldBox(mesh),{ray,far}=this.caster
      if(bounds&&!bounds.containsPoint(ray.origin)&&
        (!ray.intersectBox(bounds,this.point)||ray.origin.distanceToSquared(this.point)>far*far))return
      this.prepare(mesh)
      this.spans(mesh,this.skins.get(g)!)
      return
    }
    const instanced=mesh instanceof T.InstancedMesh
    const bounds=instanced?mesh:g
    if(!bounds.boundingSphere)bounds.computeBoundingSphere()
    const sphere=this.sphere.copy(bounds.boundingSphere!).applyMatrix4(mesh.matrixWorld)
    const {ray,far}=this.caster
    if(ray.origin.distanceTo(sphere.center)>far+sphere.radius||!ray.intersectsSphere(sphere))return
    const parts=mesh.userData.pieces as PieceBounds[]|undefined
    if(instanced){
      if(!g.boundingSphere)g.computeBoundingSphere()
      for(let i=0;i<mesh.count;i++){
        const world=this.inverse
        mesh.getMatrixAt(i,world);world.premultiply(mesh.matrixWorld)
        sphere.copy(g.boundingSphere!).applyMatrix4(world)
        if(ray.origin.distanceTo(sphere.center)<=this.caster.far+sphere.radius&&ray.intersectsSphere(sphere))
          this.single(mesh,world,i)
      }
    }else if(parts&&!g.index){
      // Three clones userData through JSON on the apprentice's helmet
      // and glasses. Restore their local boxes once, before the first hit.
      if(parts.length&&!(parts[0].box instanceof T.Box3)){
        for(const p of parts)if(!(p.box instanceof T.Box3))p.box=new T.Box3().fromJSON(p.box)
      }
      this.spans(mesh,parts)
    }else this.single(mesh,mesh.matrixWorld)
  }
}
