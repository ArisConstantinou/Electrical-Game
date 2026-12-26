import * as T from 'three'

// The wall builders emit neighbouring cells consecutively. A linear pass over
// the index is enough to bound short runs, even on a freshly remeshed lip.
const span=64*3
function batches(position:T.BufferAttribute,index:T.BufferAttribute){
  const p=position.array,ix=index.array
  const boxes=new Float32Array(6*Math.ceil(ix.length/span))
  for(let i=0,k=0;i<ix.length;i+=span,k+=6){
    let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity
    const end=Math.min(ix.length,i+span)
    for(let j=i;j<end;j++){
      const a=ix[j]*3,u=p[a],v=p[a+1],w=p[a+2]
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
  return {boxes,position,index,pv:position.version,iv:index.version}
}

/** Narrow only World.aim's candidate set. Three still intersects the original
 * vertices, using the active material, face winding, draw range and near/far. */
export class WallRay{
  private cache=new WeakMap<T.BufferGeometry,ReturnType<typeof batches>>()
  private local=new T.Ray()
  private inverse=new T.Matrix4()
  private box=new T.Box3()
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
    if(!index||index.count<4*span||!(p instanceof T.BufferAttribute)||p.itemSize!==3||
       p.normalized||!(p.array instanceof Float32Array)||mesh.morphTargetInfluences||
       mesh.getVertexPosition!==T.Mesh.prototype.getVertexPosition||range.start%3||
       (multi&&g.groups.some(group=>group.start%3))){
      mesh.raycast(ray,this.hits)
      return
    }
    const local=this.local.copy(ray.ray).applyMatrix4(this.inverse.copy(mesh.matrixWorld).invert())
    if(g.boundingBox&&!local.intersectsBox(g.boundingBox))return
    let cache=this.cache.get(g)
    if(!cache||cache.index!==index||cache.position!==p||cache.iv!==index.version||cache.pv!==p.version){
      cache=batches(p,index)
      this.cache.set(g,cache)
    }
    // A scratch geometry borrows the live buffers. Its groups clip the draw
    // to candidate runs without mutating the real mesh or any shared material.
    const proxy=this.candidate,view=proxy.geometry,boxes=cache.boxes
    view.clearGroups()
    for(let group=0;group<(multi?g.groups.length:1);group++){
      const part=multi?g.groups[group]:undefined
      const start=Math.max(range.start,part?.start??0)
      const stop=Math.min(index.count,range.start+range.count,part?part.start+part.count:Infinity)
      for(let i=Math.floor(start/span)*span;i<stop;i+=span){
        const k=i/span*6
        this.box.min.fromArray(boxes,k);this.box.max.fromArray(boxes,k+3)
        if(!local.intersectsBox(this.box))continue
        const first=Math.max(i,start)
        view.addGroup(first,Math.min(i+span,stop)-first,part?.materialIndex??0)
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
