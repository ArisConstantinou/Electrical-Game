import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import type {CrewLadder} from '../remake/crew-ladder'
import {initialPlan} from '../remake/plan'
import {sprayPose} from '../remake/spray-orders'
import type {Aim} from '../remake/world'
import {apprentice} from './crew-slide-cases'

// Verify the rendered skeleton against the actual hinges and tread heights.
// Simulating just the ladder state machine would miss floating gloves and feet.
export async function crewLadderGripCases(){
  const source=await apprentice()
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const scene=new T.Scene(),player=new T.Vector3(4,0,3)
  let team:Crew|undefined
  try{
    const noop=()=>{}
    const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    const spec={...initialPlan.walls[0],x:-2.2,z:-1.26,yaw:0,width:4}
    const root=new T.Group()
    root.position.set(spec.x,0,spec.z)
    const local=new T.Vector3(-.33,2.65,0)
    const hit={wall:{root,spec,body:{contactDepth:()=>0}},local,world:root.localToWorld(local.clone()),back:false} as unknown as Aim
    const pose=sprayPose(hit)
    pose.chisel=hit
    team=new Crew(scene,{...initialPlan,walls:[spec]})
    await team.ready
    const model=scene.getObjectByName('Site apprentice 1')!
    const {ladder}=(team as unknown as {workers:{ladder:CrewLadder}[]}).workers[0]
    const limbs=['L','R'].map(s=>({
      foot:model.getObjectByName('foot'+s)!,upper:model.getObjectByName('upper_arm'+s)!,
      elbow:model.getObjectByName('forearm'+s)!,wrist:model.getObjectByName('hand'+s)!,
      knuckle:model.getObjectByName('middle02'+s)!,previous:new T.Vector3(),
      neutral:model.getObjectByName('hand'+s)!.quaternion.clone()
    }))
    const a=new T.Vector3(),b=new T.Vector3(),wrist=new T.Vector3()
    const rises=[0,.19,.38,.57,.78],dt=1/60
    // A player's platform fills the opening. The crew must not spawn
    // through it or start an overhead strike, and must retry when clear.
    team.setPlatform({x:hit.world.x,z:spec.z+.65,w:1,d:.79,top:.78})
    for(let i=0;i<42;i++){
      if(team.direct(0,pose))throw Error('Overhead work started with blocked access')
      team.update(dt,player)
    }
    if(team.ladderStatus(0)!=='No room for ladder'||scene.getObjectByName('Crew ladder · '+model.name)||ladder.elevation)
      throw Error('Ignored obstruction on ladder approach')
    team.setPlatform()
    // The player overlaps the preferred deck, but the left side is clear.
    // Retrying the same centre here would leave the worker carrying forever.
    player.set(hit.world.x+.45,0,spec.z+.7045225)
    let recalled=false,held=0,up=0,down=0,carry=0,peakSpeed=0
    for(let i=0;i<1800;i++){
      if(team.direct(0,recalled?null:pose))recalled=true
      team.update(dt,player)
      if(recalled&&!ladder.active)break
      const frame=ladder.root
      const rail=frame?.children.find(n=>n.name==='Flanged rails and three nonslip steps'&&n.position.z>0)
      for(const [k,limb] of limbs.entries()){
        const {foot,upper,elbow,previous}=limb
        limb.wrist.getWorldPosition(wrist)
        if(ladder.grip>0){
          peakSpeed=Math.max(peakSpeed,previous.distanceTo(wrist)/dt)
          elbow.getWorldPosition(a)
          if(!(Math.abs(a.distanceTo(wrist)-limb.wrist.position.length())<.00001&&
              Math.abs(a.distanceTo(upper.getWorldPosition(b))-elbow.position.length())<.00001))
            throw Error('Arm stretched while handling a ladder')
        }
        previous.copy(wrist)
        if(ladder.grip===1){
          if(!rail)throw Error('Missing upright during ladder grip')
          const knuckle=rail.worldToLocal(limb.knuckle.getWorldPosition(a))
          const radius=Math.hypot(knuckle.x-(k===1?.235:-.235),knuckle.z)
          if(!(radius>.036&&radius<.045&&Math.abs(knuckle.y+.064)<.004))
            throw Error('Glove lost the moving ladder rail '+knuckle.toArray())
          if(!(limb.wrist.quaternion.angleTo(limb.neutral)<.7))throw Error('Excessive wrist bend at the rail')
          held++
          if(ladder.walking)carry++
        }
        // While one foot swings, the other remains planted. On the deck
        // both boots must be in contact before the hammer can strike.
        if(!frame||ladder.step<1)continue
        const tread=Math.min(4,Math.floor(ladder.step))
        if(ladder.step<5&&tread%2===k)continue
        const ankle=frame.worldToLocal(foot.getWorldPosition(a)),height=rises[tread]
        const z=tread===4?0:.36-Math.tan(.254)*height
        if(!(Math.abs(ankle.y-.0836-height)<.001&&Math.abs(ankle.z-z)<.002&&Math.abs(ankle.x)<.20))
          throw Error('Unplanted boot on tread '+tread+' '+ankle.toArray())
        if(recalled)down|=1<<tread
        else up|=1<<tread
      }
    }
    const allTreads=0b11110
    if(!recalled||ladder.active||up!==allTreads||down!==allTreads||held<120||carry<10||!(peakSpeed<3.6))
      throw Error('Ladder motion failed '+JSON.stringify({recalled,up,down,held,carry,peakSpeed}))
    console.log('Crew rail grips passed',held,'samples, all four ascents and descents, peak wrist speed',peakSpeed.toFixed(2),'m/s.')
  }finally{
    team?.dispose()
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
}
