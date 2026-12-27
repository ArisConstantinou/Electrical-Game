import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import {transferPlan} from '../remake/plan-transfer'
import {site} from './spray-install-cases'
import {apprentice} from './crew-slide-cases'

// Exercise the real path, ladder, skeleton, bit contact and installation
// on a rotated wall. The test site supplies a mixed pail and no graphics.
export async function planHeightCases(){
  const source=await apprentice()
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const {work,team,body,tick}=site(1,2.8)
  const world=work.world,player=new Vector3(4,0,3)
  let crew:Crew|undefined
  try{
    const noop=()=>{}
    const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    crew=new Crew(world.scene,world.plan)
    Object.assign(world,{crew})
    await crew.ready
    crew.setCount(1)
    const points=[2.20,2.60].map((y,i)=>({wall:1,id:i+1,x:-.22,y,circuit:1,gang:2 as const}))
    const {runs,error}=transferPlan(team,points)
    assert.equal(error,'')
    const stages=new Set<string>()
    for(let i=0;i<6000&&team.sprayJobs.length;i++){
      tick()
      crew.update(.05,player)
      const a=team.status()[0]
      if(a.phase&&a.action){
        assert.equal(crew.ladderStatus(0),'On ladder',a.action+' started off the ladder')
        stages.add(a.action)
      }
    }
    assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
    assert.deepEqual(stages,new Set(['chisel','fit','bed','level','cut','bend','seat','secure']))
    assert.ok(team.planComplete(runs[0]))
    assert.equal(work.boxes.items.length,2)
    assert.ok(work.boxes.items.every(b=>b.levelled&&b.mortar===1))
    assert.equal(work.pvc.pipes.length,1)
    assert.ok(work.pvc.pipes[0].secured)
    console.log('Clipboard 220 and 260 cm boxes passed all eight installation stages on the crew ladder.')
  }finally{
    crew?.dispose();body.dispose()
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
}
