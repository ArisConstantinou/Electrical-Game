import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import assert from 'node:assert/strict'
import {Station} from '../remake/station'
import {initialPlan,finishedPlan} from '../remake/plan'
import {apprentice} from './crew-slide-cases'

// Inspect the rendered hose on the real worker. The two ports, the arc on the
// floor and the rigid nozzle must stay aligned even when the station moves.
async function mixerHoseCases(station:Station){
  const scene=new T.Scene(),player=new T.Vector3(4.5,0,3.8)
  const point=new T.Vector3(),center=new T.Vector3(),start=new T.Vector3()
  for(const plan of [initialPlan,finishedPlan]){
    station.moveTo(plan.finished?-1.85:0)
    station.reset()
    for(const action of ['scoop','empty','cement','tipCement'])assert(station.supplyAct(action))
    const team=new Crew(scene,plan,station.solids)
    try{
      await team.ready
      const pose=station.supplyPose(),feed=pose.inlet
      assert(feed&&pose.tool==='hose')
      assert(Math.abs(feed.x-(plan.finished?-4.041:-2.191))<1e-5)
      let count=0,maxTravel=0
      for(let f=0;f<600&&count<34;f++){
        const ready=team.direct(0,pose)
        team.update(1/30,player)
        if(!ready)continue
        scene.updateMatrixWorld(true)
        const nozzle=scene.getObjectByName('Apprentice / hose')
        const line=nozzle?.getObjectByName('Hose · supply line')
        assert(nozzle?.visible&&line instanceof T.Mesh&&line.visible)
        assert(!nozzle.getObjectByName('Hose · free coupling')?.visible)
        const pos=line.geometry.attributes.position
        const sides=14
        let min=Infinity
        for(let i=0;i<pos.count;i+=sides){
          center.set(0,0,0)
          for(let j=0;j<sides;j++){
            point.fromBufferAttribute(pos,i+j).applyMatrix4(line.matrixWorld)
            min=Math.min(min,point.y)
            center.add(point)
          }
          center.divideScalar(sides)
          if(!i){
            assert(center.distanceTo(nozzle.localToWorld(point.set(0,-.211,.135)))<1e-5)
            if(!count)start.copy(center)
            maxTravel=Math.max(maxTravel,start.distanceTo(center))
          }
        }
        assert(center.distanceTo(feed)<1e-5,'Hose came out of the mixer coupling')
        assert(min>=0&&min<.002,'Hose missed the floor or went through it')
        const shade=line.getObjectByName('Ambient contact · slab')
        assert(shade?.visible&&Math.abs(shade.getWorldPosition(point).y)<1e-5)
        pose.phase=Math.min(1,++count/30)
      }
      assert(count===34&&maxTravel>.045,'The worker never lifted the nozzle')
      team.direct(0,null)
      team.update(1/30,player)
      assert(!scene.getObjectByName('Hose · supply line'),'A detached line remained in the scene')
    }finally{team.dispose()}
  }
  console.log('Mixer hose passed · both plans, glove end, floor contact, coupling and release')
}

// Read the actual articulated ankles and head in world space, independently
// of the gait solver's planned foot positions or its internal step clock.
export async function crewMotionCases(){
  const source=await apprentice(),scene=new T.Scene(),player=new T.Vector3(4.5,0,3.8)
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const noop=()=>{},ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
  const station=new Station(new T.Scene())
  let team:Crew|undefined
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    await mixerHoseCases(station)
    team=new Crew(scene,initialPlan)
    team.setCount(3)
    await team.ready
    const actors=[1,2,3].map(id=>{
      const model=scene.getObjectByName('Site apprentice '+id)!
      const feet=['L','R'].map(side=>({
        bone:model.getObjectByName('foot'+side)!,shadow:model.getObjectByName('contact'+side)!,
        planted:false,last:new T.Vector3()
      }))
      return {model,feet,head:model.getObjectByName('head')!,yaw:0,height:0,turn:0,apex:0,
        lastSpeed:0,steps:[] as number[]}
    })
    const p=new T.Vector3(),q=new T.Quaternion(),rate=60
    let drift=0,peak=0,acceleration=0
    for(let i=0;i<rate*12;i++){
      team.update(1/rate,player)
      scene.updateMatrixWorld()
      for(const actor of actors){
        const {feet,model,head}=actor
        let support=0
        for(const f of feet){
          p.setFromMatrixPosition(f.bone.matrixWorld)
          const planted=f.shadow.scale.x>1-1e-10
          if(planted){
            support++
            if(f.planted)drift=Math.max(drift,p.distanceTo(f.last))
          }else if(f.planted)actor.steps.push(i)
          f.planted=planted
          f.last.copy(p)
        }
        if(!support)throw Error('Both boots left the ground during a walk')
        actor.apex=Math.max(actor.apex,Math.abs(feet[0].last.y-feet[1].last.y))
        const height=p.setFromMatrixPosition(head.matrixWorld).y
        const speed=(height-actor.height)*rate
        if(i>0)peak=Math.max(peak,Math.abs(speed))
        if(i>1)acceleration=Math.max(acceleration,Math.abs(speed-actor.lastSpeed)*rate)
        actor.height=height
        actor.lastSpeed=speed
        const yaw=model.rotation.y
        if(i>0&&Math.abs(Math.sin(yaw-actor.yaw))>.001){
          p.set(0,0,1).applyQuaternion(head.getWorldQuaternion(q))
          const lead=Math.atan2(-p.x,-p.z)-yaw
          actor.turn=Math.max(actor.turn,Math.abs(Math.sin(lead)))
        }
        actor.yaw=yaw
      }
    }
    if(drift>.0005)throw Error('Planted ankle drifted by '+drift+' m')
    if(peak>.53||acceleration>19)throw Error('Abrupt head motion at foot plant: '+peak+' m/s, '+acceleration+' m/s²')
    if(actors.some(a=>a.steps.length<5||a.apex<.055||a.apex>.10||a.turn<.22))
      throw Error('Missing stride, excessive lift or no gaze into turn')
    const starts=actors.map(a=>a.steps[1])
    if(new Set(starts).size<2)throw Error('Patrol cadences locked together')
    console.log('Crew motion passed · second steps at frames '+starts.join('/')+
      ' · peak vertical head speed '+peak.toFixed(3)+' m/s · planted ankle drift '+(drift*1000).toFixed(4)+' mm')
  }finally{
    team?.dispose()
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
}
