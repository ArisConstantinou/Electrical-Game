import * as T from 'three'

// Runs follow the builders' original triangle order, including for solid
// fittings emitted without an index. Only refine the runs a ray reaches.
const span=64*3,leaf=4*3
type Positions=T.BufferAttribute|T.InterleavedBufferAttribute
function bounds(position:Positions,index:T.BufferAttribute|null,start:number,stop:number,step:number){
  const p=position.array,ix=index?.array
  const packed=position instanceof T.InterleavedBufferAttribute
  const stride=packed?position.data.stride:3,offset=packed?position.offset:0
  const boxes=new Float32Array(6*Math.ceil((stop-start)/step))
  for(let i=start,k=0;i<stop;i+=step,k+=6){
    let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity
    const end=Math.min(stop,i+step)
    for(let j=i;j<end;j++){
      const a=(ix?ix[j]:j)*stride+offset,u=p[a],v=p[a+1],w=p[a+2]
      if(u<x)x=u
      if(v<y)y=v
      if(w<z)z=w
      if(u>X)X=u
      if(v>Y)Y=v
      if(w>Z)Z=w
    }
    boxes[k]=x;boxes[k+1]=y;boxes[k+2]=z
    boxes[k+3]=X;boxes[k+4]=Y;boxes[k+5]=Z
  }
  return boxes
}

// Aim, tool contact and hose rays can all visit the same cut in one frame.
// Only local-space geometry is shared. Transforms, groups and draw ranges
// belong to the live mesh and are read on every query.
const cache=new WeakMap<T.BufferGeometry,{
  position:Positions,index:T.BufferAttribute|null,pv:number,iv:number|undefined,
  boxes:Float32Array,leaves:Float32Array[]
}>()

/** Narrow only the candidate set. Three still intersects the original
 * vertices, using the active material, face winding, draw range and near/far. */
export class WallRay{
  private local=new T.Ray()
  private inverse=new T.Matrix4()
  private box=new T.Box3()
  private sphere=new T.Sphere()
  private candidate=new T.Mesh<T.BufferGeometry,T.Material[]>(new T.BufferGeometry(),[])
  private hits:T.Intersection[]=[]

  hit(ray:T.Raycaster,root:T.Object3D,recursive=true){
    this.hits.length=0
    this.visit(ray,root,recursive)
    let best:T.Intersection|undefined
    for(const hit of this.hits)if(!best||hit.distance<best.distance)best=hit
    return best
  }

  private visit(ray:T.Raycaster,node:T.Object3D,recursive:boolean){
    // The masonry group tracks the union of its actual section and patch
    // bounds. Installations are siblings, so their rays are never rejected.
    const bounds=node.userData.raycastBounds as T.Box3|undefined
    if(bounds&&!this.local.copy(ray.ray).applyMatrix4(this.inverse.copy(node.matrixWorld).invert()).intersectsBox(bounds))return
    if(node.layers.test(ray.layers)){
      if(node instanceof T.Mesh&&node.raycast===T.Mesh.prototype.raycast){
        this.mesh(ray,node)
      }else if(node.raycast!==T.Object3D.prototype.raycast){
        // Keep custom raycasts (including ignored debris) and their recursion.
        ray.intersectObject(node,recursive,this.hits)
        return
      }
    }
    if(recursive)for(const child of node.children)this.visit(ray,child,true)
  }

  private mesh(ray:T.Raycaster,mesh:T.Mesh){
    const g=mesh.geometry,p=g.attributes.position,index=g.index,range=g.drawRange
    const multi=Array.isArray(mesh.material)
    const count=index?.count??p?.count
    if(count<=span||!p||p.itemSize!==3||
       (index&&(index.itemSize!==1||index.normalized))||
       p.normalized||!(p.array instanceof Float32Array)||mesh.morphTargetInfluences||
       mesh.getVertexPosition!==T.Mesh.prototype.getVertexPosition||range.start%3||
       (multi&&g.groups.some(group=>group.start%3))){
      mesh.raycast(ray,this.hits)
      return
    }
    // Many fittings have no box. Do Three's sphere test before allocating
    // bounds for a detailed fitting on the opposite side of the room.
    if(!g.boundingBox){
      if(!g.boundingSphere)g.computeBoundingSphere()
      const sphere=this.sphere.copy(g.boundingSphere!).applyMatrix4(mesh.matrixWorld)
      const line=this.local.copy(ray.ray).recast(ray.near)
      if(!sphere.containsPoint(line.origin)&&(!line.intersectSphere(sphere,this.box.min)||
         line.origin.distanceToSquared(this.box.min)>(ray.far-ray.near)**2))return
    }
    const local=this.local.copy(ray.ray).applyMatrix4(this.inverse.copy(mesh.matrixWorld).invert())
    if(g.boundingBox&&!local.intersectsBox(g.boundingBox))return
    let runs=cache.get(g)
    // The WebGPU hammer packs its position stream alongside normals
    // and finish attributes. Track the backing buffer's update counter.
    const pv=p instanceof T.InterleavedBufferAttribute?p.data.version:p.version
    if(!runs||runs.index!==index||runs.position!==p||runs.iv!==index?.version||runs.pv!==pv){
      runs={boxes:bounds(p,index,0,count,span),leaves:[],position:p,index,pv,iv:index?.version}
      cache.set(g,runs)
    }
    // A scratch geometry borrows the live buffers. Its groups clip the draw
    // to candidate runs without mutating the real mesh or any shared material.
    const proxy=this.candidate,view=proxy.geometry,boxes=runs.boxes
    view.groups.length=0
    for(let group=0;group<(multi?g.groups.length:1);group++){
      const part=multi?g.groups[group]:undefined
      const start=Math.max(range.start,part?.start??0)
      const stop=Math.min(count,range.start+range.count,part?part.start+part.count:Infinity)
      for(let i=Math.floor(start/span)*span;i<stop;i+=span){
        const slot=i/span,k=slot*6
        this.box.min.fromArray(boxes,k);this.box.max.fromArray(boxes,k+3)
        if(!local.intersectsBox(this.box))continue
        const fine=runs.leaves[slot]??=bounds(p,index,i,Math.min(count,i+span),leaf)
        const end=Math.min(i+span,stop)
        for(let j=i,b=0;j<end;j+=leaf,b+=6){
          if(j+leaf<=start)continue
          this.box.min.fromArray(fine,b);this.box.max.fromArray(fine,b+3)
          if(!local.intersectsBox(this.box))continue
          const first=Math.max(j,start)
          view.addGroup(first,Math.min(j+leaf,end)-first,part?.materialIndex??0)
        }
      }
    }
    if(!view.groups.length)return
    if(!g.boundingSphere)g.computeBoundingSphere()
    view.boundingSphere=g.boundingSphere
    view.index=index
    view.attributes=g.attributes
    proxy.matrixWorld.copy(mesh.matrixWorld)
    proxy.material=Array.isArray(mesh.material)?mesh.material:[mesh.material]
    const offset=this.hits.length
    proxy.raycast(ray,this.hits)
    for(let i=offset;i<this.hits.length;i++)this.hits[i].object=mesh
  }
}
