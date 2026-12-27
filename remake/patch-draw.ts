import * as T from 'three'

type Face=T.Mesh<T.BufferGeometry,T.MeshStandardMaterial[]>
const sizes={position:3,normal:3,uv:2,color:3}
const fields=Object.entries(sizes)
const vertices=24576,indices=vertices*6

function upload(a:T.BufferAttribute,first:number,end:number){
  // Several blows can land before a draw, or while the wall is culled.
  first=Math.min(first,a.updateRanges[0]?.start??Infinity)
  if(first>=end)return
  a.clearUpdateRanges()
  a.addUpdateRange(first,end-first)
  a.needsUpdate=true
}

// A cluster is a render-only copy of nearby, already excavated tiles. A
// replacement changes only one cluster, never the complete wall. The small
// original meshes still own ray tests, individual depth probes and edits.
class Cluster {
  readonly tiles=new Set<Face>()
  readonly geometry=new T.BufferGeometry()
  readonly mesh:Face
  private count=0
  private elements=0
  private order:number[]=[]
  private readonly origin=new T.Vector3()
  dirty=true

  constructor(mesh:Face){
    const g=this.geometry
    // r185's WebGPU backend unconditionally writes DynamicDraw buffers,
    // including the unused tail of each quiet cluster. StreamDraw honours
    // the version and the explicit subranges collected by upload().
    for(const [key,n] of fields)
      g.setAttribute(key,new T.BufferAttribute(new Float32Array(vertices*n),n).setUsage(T.StreamDrawUsage))
    g.setIndex(new T.BufferAttribute(new Uint16Array(indices),1).setUsage(T.StreamDrawUsage))
    g.boundingBox=new T.Box3()
    g.boundingSphere=new T.Sphere()
    this.mesh=new T.Mesh(g,mesh.material)
    this.mesh.name='Excavated clay and exposed joints'
    this.mesh.castShadow=this.mesh.receiveShadow=true
    this.mesh.raycast=()=>{}
    mesh.parent!.add(this.mesh)
    this.origin.copy(mesh.geometry.boundingSphere!.center)
  }
  fits(g:T.BufferGeometry){
    return this.count+g.attributes.position.count<=vertices&&this.elements+g.index!.count<=indices&&
      g.boundingSphere!.center.distanceToSquared(this.origin)<.87*.87
  }
  remove(tile:Face,g:T.BufferGeometry){
    this.tiles.delete(tile)
    this.count-=g.attributes.position.count
    this.elements-=g.index!.count
    this.dirty=true
  }
  add(tile:Face){
    this.tiles.add(tile)
    this.count+=tile.geometry.attributes.position.count
    this.elements+=tile.geometry.index!.count
    this.dirty=true
  }
  flush(){
    this.dirty=false
    const g=this.geometry,box=g.boundingBox!.makeEmpty(),index=g.index!
    // Replaced tiles go to the end of the Set. Keep the unchanged prefix
    // in place, including its indices in each of the two material groups.
    const oldStart=g.groups[1]?.start??0
    let v=0,start=0,i=0,keep=0,base=0,clay=0,mortar=0
    for(const tile of this.tiles){
      const src=tile.geometry
      if(i===keep&&this.order[i]===src.id){
        keep++
        base+=src.attributes.position.count
        clay+=src.groups[0].count
        mortar+=src.index!.count-src.groups[0].count
      }else{
        for(const [key,n] of fields)g.attributes[key].array.set(src.attributes[key].array,v*n)
      }
      this.order[i++]=src.id
      box.union(src.boundingBox!)
      v+=src.attributes.position.count
      start+=src.groups[0].count
    }
    this.order.length=i
    const firstVertex=base,firstIndex=clay
    if(mortar&&start!==oldStart)index.array.copyWithin(start,oldStart,oldStart+mortar)
    let joint=start+mortar
    for(const tile of this.tiles){
      if(keep>0){keep--;continue}
      const source=tile.geometry,ix=source.index!.array,bound=source.groups[0].count
      for(let j=0;j<bound;j++)index.array[clay++]=ix[j]+base
      for(let j=bound;j<ix.length;j++)index.array[joint++]=ix[j]+base
      base+=source.attributes.position.count
    }
    for(const [key,n] of fields)upload(g.attributes[key] as T.BufferAttribute,n*firstVertex,n*v)
    // The shadow cache also tracks the index version on a pure removal.
    upload(index,Math.min(firstIndex,joint-1),joint)
    g.clearGroups()
    g.addGroup(0,start,0)
    g.addGroup(start,joint-start,1)
    g.setDrawRange(0,joint)
    box.getBoundingSphere(g.boundingSphere!)
  }
  dispose(){this.mesh.removeFromParent();this.geometry.dispose()}
}

export class PatchDraw {
  private clusters=new Set<Cluster>()
  private slots=new Map<Face,Cluster>()
  change(tile:Face,old?:T.BufferGeometry){
    let target=this.slots.get(tile)
    if(target&&old)target.remove(tile,old)
    const g=tile.geometry
    if(!g.index||!g.boundingSphere||!g.index.count||g.index.count>indices||g.attributes.position.count>vertices){
      this.slots.delete(tile)
      tile.visible=true
      return
    }
    if(!target?.fits(g)){
      target=undefined
      for(const c of this.clusters)if(c.fits(g)){target=c;break}
      if(!target){target=new Cluster(tile);this.clusters.add(target)}
    }
    target.add(tile)
    this.slots.set(tile,target)
    tile.visible=false
  }
  flush(){
    for(const cluster of this.clusters)if(cluster.dirty){
      if(cluster.tiles.size)cluster.flush()
      else{this.clusters.delete(cluster);cluster.dispose()}
    }
  }
  dispose(){
    for(const cluster of this.clusters)cluster.dispose()
    this.clusters.clear();this.slots.clear()
  }
}
