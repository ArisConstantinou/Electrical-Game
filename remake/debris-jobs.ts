import type {Bond} from './fracture'
import type {LooseUnit} from './bearing'
import type {PackedMesh} from './wall-sections'
import type {Vector3} from 'three'

export type PieceMesh={unit:LooseUnit,mesh:PackedMesh}
export type FractureJob={debris:number,field:object,unit:LooseUnit,point:number[],count:number}
export type Result={debris:number,parts:PieceMesh[]}

// Reuse the bundled wall worker. Send only the detached masks and fixed
// dimensions. A whole wall can have hundreds of thousands of edited cells.
export class DebrisJobs{
  private workers:Worker[]=[]
  private serial=0
  private waiting=new Map<number,(parts?:PieceMesh[])=>void>()
  constructor(){
    if(typeof Worker==='undefined'||navigator.hardwareConcurrency<4)return
    try{
      const n=navigator.hardwareConcurrency>=8?2:1
      for(let i=0;i<n;i++){
        const worker=new Worker(new URL('./impact.worker.ts',import.meta.url),{type:'module'})
        worker.onmessage=({data}:MessageEvent<Result>)=>{
          const done=this.waiting.get(data.debris)
          this.waiting.delete(data.debris)
          done?.(data.parts)
        }
        worker.onerror=worker.onmessageerror=()=>this.stop(true)
        this.workers.push(worker)
      }
    }catch{this.stop(true)}
  }
  get active(){return this.workers.length>0}
  prepare(b:Bond,unit:LooseUnit,point:Vector3,count:number,done:(parts?:PieceMesh[])=>void){
    if(!this.active)return done()
    const field=Object.fromEntries(Object.entries(b).filter(([,v])=>typeof v==='number'||typeof v==='boolean'))
    const debris=++this.serial
    this.waiting.set(debris,done)
    const job:FractureJob={debris,field,unit,point:point.toArray(),count}
    try{this.workers[debris%this.workers.length].postMessage(job)}
    catch{this.stop(true)}
  }
  stop(retry=false){
    for(const worker of this.workers)worker.terminate()
    this.workers=[]
    if(retry)for(const done of this.waiting.values())done()
    this.waiting.clear()
  }
}
