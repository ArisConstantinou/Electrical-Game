import { Bond, Surface } from './fracture'
import { indexDepth } from './depth-index'
import type {WallPlan} from './plan'
import {packMesh,packWall} from './wall-sections'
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
    if(!wall.hit(point,radius,1,undefined,data.direction))continue
    const patches:Patch[]=[], transfer:Transferable[]=[]
    for(const tile of wall.dirty){
      const surface=new Surface(wall)
      surface.patch(tile,true)
      const g=surface.geometry(),packed=packMesh(g,transfer)
      const bins=indexDepth(g,true)
      const patch:Patch={...packed,tile,state:wall.patchState(tile)!,bins}
      patches.push(patch)
      for(const field of [patch.state,bins.heads,bins.links]){
        transfer.push(field.buffer as ArrayBuffer)
      }
    }
    send({id,blows:wall.blows,patches},transfer)
  }
}

if(typeof self!=='undefined')self.onmessage=({data}:MessageEvent<Request|{initial:WallPlan[]}>)=>{
  if('initial' in data){
    self.postMessage('started')
    for(const spec of data.initial){
      const transfer:Transferable[]=[]
      const wall=packWall(spec,transfer)
      self.postMessage(wall,{transfer})
    }
    return
  }
  forecast(data,(result,transfer)=>self.postMessage(result,{transfer}))
}
