import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import {CrewPath,gap} from '../remake/crew-path'
import {Dressing} from '../remake/dressing'
import {initialPlan} from '../remake/plan'
import {sprayPose} from '../remake/spray-orders'
import {Station} from '../remake/station'
import type {Aim} from '../remake/world'
import {crewCarryCases,watchCrewArms} from './walking-clearance-cases'
import {apprentice} from './crew-slide-cases'

export async function crewWallCases(){
  const assert=await import('node:'+'assert/strict')
  // A boot can graze a mixer corner between two otherwise clear samples.
  const obstacle=new CrewPath({...initialPlan,walls:[]},[{x:0,z:0,w:.2,d:.2,top:1}])
  for(const distance of [.3159,.3161]){
    const x=.1+(distance-.1)*Math.SQRT1_2,z=.1+(distance+.1)*Math.SQRT1_2
    assert.ok(obstacle.open(x,z)&&obstacle.open(z,x))
    assert.equal(obstacle.clear({x,z},{x:z,z:x},[]),distance>.316)
  }

  const source=await apprentice()
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const scene=new T.Scene(),player=new T.Vector3(4,0,3),tip=new T.Vector3()
  const dressing=new Dressing(scene),station=new Station(scene)
  const columns=[-2.5,2.5].flatMap(x=>[-2.9,3.3].map(z=>({x,z,w:.35,d:.35,top:2.8})))
  const solids=[...dressing.solids,...columns,...station.solids]
  const floor=new CrewPath(initialPlan,solids)
  let team:Crew|undefined
  try{
    const noop=()=>{}
    const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    team=new Crew(scene,initialPlan,solids)
    await team.ready
    team.setCount(3)
    const people=[1,2,3].map(i=>scene.getObjectByName('Site apprentice '+i)!.position)
    const checkArms=watchCrewArms(scene,people.length)
    let nearest=Infinity
    const step=(dt:number)=>{
      team!.update(dt,player)
      checkArms()
      for(let i=0;i<people.length;i++){
        const a=people[i]
        assert.ok(floor.open(a.x,a.z),'A'+(i+1)+' entered a wall or equipment')
        for(let j=0;j<i;j++)nearest=Math.min(nearest,gap(a,people[j]))
      }
    }
    const patrol=people.map(()=>new T.Box3())
    for(let i=0;i<940;i++){
      step(.05)
      people.forEach((v,k)=>patrol[k].expandByPoint(v))
    }
    assert.ok(patrol.every(b=>b.max.z-b.min.z>.8),'Patrol stuck')
    // Swap the two end positions with the middle worker still in place.
    // Next cycle between two doorways and opposite faces of the room.
    const routes=[
      [[8,0],[1,0],[11,.7,.52]],
      [[1,-1.62],[1,0],[1,1.63]],
      [[1,1.62],[1,0],[1,-1.62]],
      [[2,.48],[4,0],[3,.52]],
      [[1,1.48],[1,.45],[1,-.82]],
      [[2,.38],[3,.85],[4,-.14]],
      [[4,.15],[2,.45],[3,.73]],
      [[1,.64],[5,-.4],[2,-.24]],
    ]
    for(const hz of [20,60])for(const route of routes){
      const orders=route.map(([id,x,y=1.3])=>{
        const spec=initialPlan.walls[id-1],root=new T.Group()
        root.position.set(spec.x,0,spec.z)
        root.rotation.y=spec.yaw
        const local=new T.Vector3(x,y,0)
        return sprayPose({wall:{root,spec},local,world:root.localToWorld(local.clone()),back:false} as Aim)
      })
      let frames=0
      for(;frames<hz*23;frames++){
        const ready=orders.map((order,id)=>team!.direct(id,order))
        if(ready.every(Boolean))break
        step(1/hz)
      }
      assert.ok(frames<hz*23,'Blocked exchange '+JSON.stringify(route)+' at '+hz+' Hz')
      for(const [id,p] of orders.entries())assert.ok(team.tipWorld(id,tip).distanceTo(p.target)<.0121)
    }
    crewCarryCases(team)
    assert.ok(nearest>.50,'Workers overlapped at '+nearest+' m')
    console.log('Three patrols and',2*routes.length,'wall exchanges passed, closest approach',nearest.toFixed(3),'m.')
  }finally{
    team?.dispose()
    dressing.dispose()
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
}
