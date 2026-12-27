import { Bond, Surface } from './fracture'
import { indexDepth } from './depth-index'
import type { Patch, Request, Response } from './impact'

// The phase of a chip depends on the wall's strike counter. Prepare the
// possibilities for intervening blows during this apprentice's wind-up.
// Each candidate starts from an isolated snapshot of the same wall.
export function forecast(data:Request,send:(result:Response,transfer:Transferable[])=>void){
  const {id,field,point,radius,variants}=data
  for(let offset=0;offset<variants;offset++){
    const wall:Bond=Object.assign(Object.create(Bond.prototype),
      offset===variants-1?field:structuredClone(field))
    wall.blows+=offset
    if(!wall.hit(point,radius,1))continue
    const patches:Patch[]=[], transfer:Transferable[]=[]
    for(const tile of wall.dirty){
      const surface=new Surface(wall)
      surface.patch(tile,true)
      const g=surface.geometry(), s=g.boundingSphere!
      g.computeBoundingBox()
      const a=g.attributes,box=g.boundingBox!,bins=indexDepth(g,true)
      const patch:Patch={tile,state:wall.patchState(tile)!,bins,
        bounds:[...box.min.toArray(),...box.max.toArray()],
        position:a.position.array as Float32Array,normal:a.normal.array as Float32Array,
        uv:a.uv.array as Float32Array,color:a.color.array as Float32Array,
        index:g.index!.array as Uint16Array|Uint32Array,
        skin:g.groups[0].count,sphere:[...s.center.toArray(),s.radius]}
      patches.push(patch)
      for(const field of [patch.state,patch.position,patch.normal,patch.uv,patch.color,patch.index,bins.heads,bins.links]){
        transfer.push(field.buffer as ArrayBuffer)
      }
    }
    send({id,blows:wall.blows,patches},transfer)
  }
}

if(typeof self!=='undefined')self.onmessage=({data}:MessageEvent<Request>)=>{
  forecast(data,(result,transfer)=>self.postMessage(result,{transfer}))
}
