import type { Vector3 } from 'three'
import {unpackMesh,type InitialWall,type PackedMesh} from './wall-sections'
import type {WallPlan} from './plan'
import type { DepthIndex } from './depth-index'
import type { Bond, Strike } from './fracture'
import type {BedSite,PackedBed} from './watch/bed'

export interface Request {
  id:number
  field:Bond
  point:Vector3
  radius:number
  variants:number
  direction?:Vector3
  strike?:Strike
}

export interface Patch extends PackedMesh {
  tile:number
  state:Uint32Array
  bins:DepthIndex
}
export interface Response {id:number, blows:number, patches:Patch[]}

const createWorker=()=>new Worker(new URL('./impact.worker.ts', import.meta.url),{type:'module'})

// Only the two endpoint states are cached for a replay. Previewing a
// partially cut wall still validates each tile, including the neighbour
// channels. The cache and worker are owned by the observer session.
export type ChasePreview={id:number,field:Bond,cuts:Map<number,[number,number][]>,beds:BedSite[]}
export type ChaseTile=PackedMesh&{state:Uint32Array,tile:number}
export type ChaseReply={id:number,tiles:ChaseTile[],beds?:PackedBed[]}
export function prepareReplay(){
  let worker:Worker|undefined
  const queues:Map<number,ChaseTile[]>[]=[]
  const ready=new Map<number,PackedBed>(),used=new Set<number>()
  const stop=()=>{worker?.terminate();worker=undefined}
  if(typeof Worker!=='undefined'&&navigator.hardwareConcurrency>=4){
    try{
      worker=createWorker()
      worker.onerror=worker.onmessageerror=stop
      worker.onmessage=({data}:MessageEvent<ChaseReply>)=>{
        if(data.id===-1){stop();return}
        const cache=queues[data.id]
        for(const bed of data.beds??[])if(!used.has(bed.id))ready.set(bed.id,bed)
        for(const patch of data.tiles){
          const candidates=cache.get(patch.tile)
          if(candidates)candidates.push(patch)
          else cache.set(patch.tile,[patch])
        }
      }
    }catch{stop()}
  }
  return {
    take(id:number){
      const bed=ready.get(id)
      used.add(id);ready.delete(id)
      return bed
    },
    add(field:Bond,cuts:ChasePreview['cuts'],beds:BedSite[]){
      const cache=new Map<number,ChaseTile[]>()
      const id=queues.push(cache)-1
      try{worker?.postMessage({replay:{id,field,cuts,beds}})}catch{stop()}
      return (tile:number)=>{
        const patch=cache.get(tile)?.find(p=>field.patchState(tile,p.state))
        if(patch)return unpackMesh(patch)
      }
    },
    complete(){worker?.postMessage({replay:null})},
    dispose(){stop();ready.clear();for(const cache of queues)cache.clear()}
  }
}

// Start the stock walls alongside graphics, the frame and the mixing station.
// Reuse the impact module. No wall, save or editor action waits for a new job.
export function prepareWalls(specs:WallPlan[]){
  const ready=new Map<number,InitialWall>(),workers:Worker[]=[]
  const cores=typeof navigator==='undefined'?0:navigator.hardwareConcurrency
  if(typeof Worker==='undefined'||!cores||cores<4||!specs.length)return {started:Promise.resolve(),collect:async()=>ready}
  const queues:WallPlan[][]=cores>=6?[[],[]]:[[]]
  const area=queues.map(()=>0)
  for(const spec of [...specs].sort((a,b)=>b.width*b.height-a.width*a.height)){
    const index=area.indexOf(Math.min(...area))
    area[index]+=spec.width*spec.height
    queues[index].push(spec)
  }
  // Give the browser a chance to start the module fetches before the
  // synchronous site build occupies its event loop. Never wait for a
  // missing worker, a slow network or a background tab indefinitely.
  let running=0,signal!:()=>void
  const started=new Promise<void>(resolve=>{
    const timeout=setTimeout(resolve,220)
    signal=()=>{clearTimeout(timeout);resolve()}
  })
  const jobs=queues.filter(q=>q.length)
  const done=Promise.all(jobs.map(initial=>new Promise<void>(resolve=>{
    let signalled=false
    const began=()=>{if(!signalled){signalled=true;if(++running===jobs.length)signal()}}
    const finish=()=>{began();resolve()}
    try{
      const worker=createWorker()
      workers.push(worker)
      const pending=new Set(initial.map(w=>w.id))
      worker.onmessage=({data}:MessageEvent<InitialWall|'started'>)=>{
        if(data==='started'){began();return}
        if(!pending.delete(data?.spec?.id)||!Array.isArray(data.parts)){finish();return}
        ready.set(data.spec.id,data)
        if(!pending.size)finish()
      }
      worker.onerror=worker.onmessageerror=finish
      worker.postMessage({initial})
    }catch{finish()}
  })))
  const stop=()=>{for(const worker of workers.splice(0))worker.terminate()}
  const deadline=setTimeout(stop,15000)
  void done.then(()=>{clearTimeout(deadline);stop()})
  const collect=async()=>{
    // Only collect results already in flight. Any late, unsupported or
    // failed section uses the same synchronous generator immediately.
    let timeout:ReturnType<typeof setTimeout>|undefined
    try{await Promise.race([done,new Promise<void>(resolve=>{timeout=setTimeout(resolve,80)})])}
    finally{clearTimeout(timeout);clearTimeout(deadline);stop()}
    return ready
  }
  return {started,collect}
}

// A forecast holds only raw buffers. It never advances the job or touches
// the rendered scene. Each individual worker's latest swing supersedes its last.
const plans = new WeakMap<Vector3, Map<number,Patch[]>>()
// A flat chisel often rests on a raised lip a few millimetres off the
// target. Use that sample for forecasting only. The live impact may move
// again, and every candidate must still match the resulting tile exactly.
const edges=new WeakMap<Vector3,Vector3>()
export function forecastEdge(mark:Vector3,edge:Vector3){
  const sample=edges.get(mark)
  if(sample)sample.copy(edge)
  else edges.set(mark,edge.clone())
}
export function redirectImpact(mark:Vector3,actual:Vector3){
  if(mark===actual)return
  const plan=plans.get(mark)
  if(plan){
    plans.set(actual,plan)
    plans.delete(mark)
  }
}
let serial=0
const slots: {worker:Worker, id:number, timer:number}[]=[]
let unavailable=false
function retire(slot:number){
  const current=slots[slot]
  if(!current)return
  clearTimeout(current.timer)
  current.worker.terminate()
  delete slots[slot]
}
export function prepareImpact(slot:number, field:Bond, point:Vector3, radius:number, variants:number, direction?:Vector3,strike?:Strike){
  // Late or unavailable worker results use the same generator on the main thread.
  if(unavailable||typeof Worker==='undefined')return
  if(navigator.hardwareConcurrency && navigator.hardwareConcurrency<4)return
  try{
    if(!slots[slot]){
      const worker=createWorker()
      slots[slot]={worker,id:0,timer:0}
      worker.onerror=()=>{unavailable=true;retire(slot)}
    }
    const job=slots[slot]
    const plan=new Map<number,Patch[]>()
    plans.set(point,plan)
    job.id=++serial
    job.worker.onmessage=({data}:MessageEvent<Response>)=>{
      if(data.id===job.id)plan.set(data.blows,data.patches)
    }
    clearTimeout(job.timer)
    job.timer=window.setTimeout(()=>retire(slot),5000)
    const target=edges.get(point)??point
    job.worker.postMessage({id:job.id,field:field.forecastArea(target),point:target,radius,variants,direction,strike} satisfies Request)
  }catch{
    unavailable=true
    retire(slot)
  }
}

export function takeImpact(field:Bond, point:Vector3){
  const plan=plans.get(point)
  if(!plan)return
  plans.delete(point)
  const exact=plan.get(field.blows)
  if(exact||!plan.size)return exact
  // With concurrent blows the needed variant can still be in flight.
  // A neighbouring tile can already be identical in an earlier variant.
  const ready:Patch[]=[]
  for(const tile of field.dirty){
    for(const patches of plan.values()){
      const p=patches.find(p=>p.tile===tile)
      if(p&&field.patchState(tile,p.state)){ready.push(p);break}
    }
  }
  return ready.length?ready:undefined
}

export function verifiedMesh(field:Bond,tile:number,patches:Patch[]){
  const p=patches.find(p=>p.tile===tile)
  if(!p||!field.patchState(tile,p.state))return
  return unpackMesh(p)
}
