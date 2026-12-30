import {fractureImpact} from './impact-fracture'
import {Vector3} from 'three'
import type {FractureJob,Result} from './debris-jobs'
import { Bond, Surface } from './fracture'
import { depthProbe, indexDepth } from './depth-index'
import {packBed} from './watch/bed'
import type {WallPlan} from './plan'
import {packMesh,packWall} from './wall-sections'
import type { ChasePreview, ChaseReply, ChaseTile, Patch, Request, Response } from './impact'

// The phase of a chip depends on the wall's strike counter. Prepare the
// possibilities for intervening blows during this apprentice's wind-up.
// Each candidate starts from an isolated snapshot of the same wall.
export function forecast(data:Request,send:(result:Response,transfer:Transferable[])=>void){
  const {id,field,point,radius,variants}=data
  for(let offset=0;offset<variants;offset++){
    const wall:Bond=Object.assign(Object.create(Bond.prototype),
      offset===variants-1?field:structuredClone(field))
    wall.blows+=offset
    if(!wall.hit(point,radius,1,undefined,data.direction,data.strike))continue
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

// Warm complete and untouched tiles while the room shows the spray
// marks. Intermediate masks are always built from the live lattice.
export function previewReplay(data:ChasePreview,send:(result:ChaseReply,transfer:Transferable[])=>void){
  const wall:Bond=Object.assign(Object.create(Bond.prototype),data.field)
  const original=wall.serialize()
  wall.dirty.clear()
  for(const cells of data.cuts.values())wall.applyCuts(cells)
  const ids=[...wall.dirty]
  for(let pass=0;pass<2;pass++){
    if(pass)wall.restore(original)
    const transfer:Transferable[]=[],tiles:ChaseTile[]=[]
    const probes=new Map<number,ReturnType<typeof depthProbe>>()
    for(const tile of ids){
      const shape=new Surface(wall)
      shape.patch(tile,true)
      const state=wall.patchState(tile)!
      transfer.push(state.buffer as ArrayBuffer)
      const geometry=shape.geometry()
      if(!pass)probes.set(tile,depthProbe(geometry,wall.depth))
      tiles.push({...packMesh(geometry,transfer),tile,state})
    }
    // Survey the same triangles that will receive the boxes. The one-tile
    // halo includes undamaged edges along the outside of the mortar bed.
    const read=(x:number,y:number)=>{
      let depth=wall.depth
      const tile=wall.tileAt(x,y),ix=tile%wall.across,iy=Math.floor(tile/wall.across)
      for(let j=Math.max(0,iy-1);j<=Math.min(wall.rows-1,iy+1);j++){
        for(let i=Math.max(0,ix-1);i<=Math.min(wall.across-1,ix+1);i++){
          const id=i+j*wall.across
          let probe=probes.get(id)
          if(!probe){
            const b=wall.boundsOf(id)
            if(x<b.x0||x>b.x1||y<b.y0||y>b.y1)continue
            const s=new Surface(wall)
            s.patch(id,true)
            probe=depthProbe(s.geometry(),wall.depth)
            probes.set(id,probe)
          }
          depth=Math.min(depth,probe(x,y))
        }
      }
      return depth
    }
    const beds=pass?undefined:data.beds.map(b=>packBed(b,read,transfer))
    send({id:data.id,tiles,beds},transfer)
  }
}

export function buildDebris(job:FractureJob,transfer:Transferable[]):Result{
  const b:Bond=Object.assign(Object.create(Bond.prototype),job.field)
  const units=fractureImpact(b,job.unit,new Vector3().fromArray(job.point),job.count)
  const parts=units.map(unit=>{
    const mesh=packMesh(new Surface(b).loose(unit),transfer)
    transfer.push(unit.bits.buffer as ArrayBuffer)
    return {unit,mesh}
  })
  return {debris:job.debris,parts}
}

if(typeof self!=='undefined')self.onmessage=({data}:MessageEvent<FractureJob|Request|{initial:WallPlan[]}|{replay:ChasePreview|null}>)=>{
  if('debris' in data){
    const transfer:Transferable[]=[]
    self.postMessage(buildDebris(data,transfer),{transfer})
    return
  }
  if('replay' in data){
    if(data.replay)previewReplay(data.replay,(result,transfer)=>self.postMessage(result,{transfer}))
    else self.postMessage({id:-1,tiles:[]})
    return
  }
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
