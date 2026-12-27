import { Box3, BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three'
import type { DepthIndex } from './depth-index'
import type { Bond } from './fracture'

export interface Request {
  id:number
  field:Bond
  point:Vector3
  radius:number
  variants:number
}

export interface Patch {
  tile:number
  state:Uint32Array
  position:Float32Array
  normal:Float32Array
  color:Float32Array
  uv:Float32Array
  index:Uint16Array|Uint32Array
  skin:number
  sphere:number[]
  bounds:number[]
  bins:DepthIndex
}
export interface Response {id:number, blows:number, patches:Patch[]}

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
export function prepareImpact(slot:number, field:Bond, point:Vector3, radius:number, variants:number){
  // Late or unavailable worker results use the same generator on the main thread.
  if(unavailable||typeof Worker==='undefined')return
  if(navigator.hardwareConcurrency && navigator.hardwareConcurrency<4)return
  try{
    if(!slots[slot]){
      const worker=new Worker(new URL('./impact.worker.ts', import.meta.url),{type:'module'})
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
    job.worker.postMessage({id:job.id,field:field.forecastArea(target),point:target,radius,variants} satisfies Request)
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
