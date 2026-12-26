import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three'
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
}
export interface Response {id:number, blows:number, patches:Patch[]}

// A forecast holds only raw buffers. It never advances the job or touches
// the rendered scene. Each individual worker's latest swing supersedes its last.
const plans = new WeakMap<Vector3, Map<number,Patch[]>>()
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
    job.worker.postMessage({id:job.id,field:field.forecastArea(point),point,radius,variants} satisfies Request)
  }catch{
    unavailable=true
    retire(slot)
  }
}

export function takeImpact(field:Bond, point:Vector3){
  const plan=plans.get(point)
  if(!plan)return
  plans.delete(point)
  return plan.get(field.blows)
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
  return mesh
}
