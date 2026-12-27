import {Box3,BufferAttribute,BufferGeometry,Sphere,Vector3} from 'three'
import {Bond,Surface} from './fracture'
import type {WallPlan} from './plan'

// One partition for the startup worker, the synchronous editor path and
// replacement of a damaged tile. Individual impacts keep their original grid.
export const sectionColumns=16,sectionRows=9
export const wallSeed=(id:number)=>821+id*71

export type PackedMesh={
  position:Float32Array,normal:Float32Array,color:Float32Array,uv:Float32Array
  index:Uint16Array|Uint32Array,skin:number,sphere:number[],bounds:number[]
}
export function packMesh(g:BufferGeometry,transfer:Transferable[]):PackedMesh{
  const a=g.attributes,s=g.boundingSphere!
  if(!g.boundingBox)g.computeBoundingBox()
  const box=g.boundingBox!
  const p:PackedMesh={
    bounds:[...box.min.toArray(),...box.max.toArray()],
    position:a.position.array as Float32Array,normal:a.normal.array as Float32Array,
    uv:a.uv.array as Float32Array,color:a.color.array as Float32Array,
    index:g.index!.array as Uint16Array|Uint32Array,
    skin:g.groups[0].count,sphere:[...s.center.toArray(),s.radius]}
  for(const field of [p.position,p.normal,p.uv,p.color,p.index])transfer.push(field.buffer as ArrayBuffer)
  return p
}
export function unpackMesh(p:PackedMesh){
  const mesh=new BufferGeometry()
  mesh.setAttribute('position',new BufferAttribute(p.position,3))
  mesh.setAttribute('normal',new BufferAttribute(p.normal,3))
  mesh.setAttribute('color',new BufferAttribute(p.color,3))
  mesh.setAttribute('uv',new BufferAttribute(p.uv,2))
  mesh.setIndex(new BufferAttribute(p.index,1))
  mesh.addGroup(0,p.skin,0)
  mesh.addGroup(p.skin,p.index.length-p.skin,1)
  mesh.boundingSphere=new Sphere(new Vector3().fromArray(p.sphere),p.sphere[3])
  mesh.boundingBox=new Box3(new Vector3().fromArray(p.bounds),new Vector3().fromArray(p.bounds,3))
  return mesh
}

type Part<T>={geometry:T,fine:Map<number,T>}
type Section=Part<BufferGeometry>&{surface:Surface}
type PackedSection=Part<PackedMesh>&{ranges:Map<number,number[]>}
export type InitialWall={spec:WallPlan,parts:PackedSection[]}

export function* buildSections(b:Bond,prepared?:InitialWall):Generator<Section>{
  const {seed,width,height,depth}=b,expected=Math.ceil(b.rows/sectionRows)*Math.ceil(b.across/sectionColumns)
  if(prepared&&prepared.parts.length===expected&&wallSeed(prepared.spec.id)===seed&&
      prepared.spec.width===width&&prepared.spec.height===height&&prepared.spec.depth===depth&&
      !b.changes.size&&!b.blows){
    for(const part of prepared.parts){
      const surface=new Surface(b,part.ranges,part.geometry.skin)
      const fine=new Map<number,BufferGeometry>()
      for(const [tile,data] of part.fine){
        fine.set(tile,unpackMesh(data))
        b.dirty.delete(tile)
      }
      yield {surface,geometry:unpackMesh(part.geometry),fine}
    }
    return
  }
  for(let y=0;y<b.rows;y+=sectionRows)for(let x=0;x<b.across;x+=sectionColumns){
    const surface=new Surface(b),fine=new Map<number,BufferGeometry>()
    const endX=Math.min(x+sectionColumns,b.across),endY=Math.min(y+sectionRows,b.rows)
    for(let j=y;j<endY;j++)for(let i=x;i<endX;i++){
      const tile=j*b.across+i
      if(!b.dirty.has(tile)){surface.patch(tile,false);continue}
      const patch=new Surface(b)
      patch.patch(tile,true)
      const geometry=patch.geometry()
      fine.set(tile,geometry)
      surface.append(tile,geometry)
      b.dirty.delete(tile)
    }
    yield {surface,geometry:surface.geometry(),fine}
  }
}

// Only pristine, known initial walls are sent here. Never transfer live
// geometry, changes, worker orders, user layouts or save data.
export function packWall(spec:WallPlan,transfer:Transferable[]):InitialWall{
  const b=new Bond(spec.width,spec.height,spec.depth,wallSeed(spec.id)),parts:PackedSection[]=[]
  for(const section of buildSections(b)){
    const fine=new Map<number,PackedMesh>()
    for(const [tile,g] of section.fine)fine.set(tile,packMesh(g,transfer))
    parts.push({geometry:packMesh(section.geometry,transfer),ranges:section.surface.ranges,fine})
  }
  return {spec,parts}
}
