import assert from 'node:assert/strict'
import * as T from 'three'
import {Masonry} from '../remake/masonry'
import {initialPlan} from '../remake/plan'
import {Work} from '../remake/work'
import type {World} from '../remake/world'

// The trigger can remain held while the user moves from open air to a wall.
// The motor is independent of Work.working, which describes physical load.
export function triggerCases(){
  const spec={...initialPlan.walls[0],x:0,z:0,width:2.4,height:1.9}
  const plan={...initialPlan,walls:[spec],outlets:[{...initialPlan.outlets[0],x:.69,y:.76,rise:.4,run:.19}]}
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),root=new T.Group(),objects=new T.Group()
  const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71)
  root.add(body.group,objects);scene.add(root);root.updateMatrixWorld(true)
  const wall={root,objects,body,spec}
  const world={scene,camera,plan,walls:[wall],station:{servings:8},ray:new T.Raycaster(),coat:{chip:()=>false}}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const act=work.fixings.act.bind(work.fixings)
  let calls=0,held=false
  work.fixings.act=(...args)=>{calls++;return act(...args)}
  const dt=.01
  function hold(frames:number,x:number|null,distance=.65,canTouch=true){
    const local=new T.Vector3(x??0,.93,0)
    camera.position.set(local.x,local.y,distance);camera.updateMatrixWorld(true)
    const aim=x===null?null:{wall,local,world:local.clone(),distance,back:false}
    for(let i=0;i<frames;i++){
      work.sense(aim,dt,true)
      work.update(dt,true,!held,false,canTouch)
      held=true
    }
  }
  function release(){
    work.update(dt,false,false,true)
    held=false
  }
  try{
    for(const id of ['drill','driver','hammer','grinder']){
      work.equip(id)
      const before=body.serialize().blows,start=calls,volume=work.removed
      const x=id==='hammer'?-.03:id==='grinder'?.22:-.53
      for(const [target,distance,allowed] of [[null,.65,true],[x,2,true],[x,.65,false]] as const){
        hold(100,target,distance,allowed)
        assert.equal(work.working,false,id+' reported contact without a physical hit')
        assert.equal(work.pulse,0,id+' sent a phantom impact')
        assert.equal(body.serialize().blows,before,id+' damaged the wall without contact')
        assert.equal(work.removed,volume)
        assert.equal(calls,start,id+' attempted a fixing without contact')
      }
      if(id==='drill'||id==='driver'){
        hold(22,x)
        assert.equal(calls,start,'Free running must not count towards a fixing')
        hold(1,x,.65,false)
        hold(22,x)
        assert.equal(calls,start,'Obstruction must interrupt a fixing')
        hold(22,-.29)
        assert.equal(calls,start,'Progress moved with the sight')
        hold(1,null)
        hold(37,x)
        assert.equal(calls,start,'Fixing before 380 ms of steady contact')
        hold(1,x)
        assert.equal(calls,start+1)
        hold(80,-.29)
        assert.equal(calls,start+1,'One fixing per trigger press')
        release()
        hold(100,null)
        hold(37,-.29)
        assert.equal(calls,start+1,'Air time must not preload the next fixing')
        hold(1,-.29)
        assert.equal(calls,start+2,'Releasing must arm the next fixing')
        assert.deepEqual(work.fixings.serialize().map(f=>f.driven),[id==='driver',id==='driver'])
      }else{
        hold(28,x)
        assert.ok(body.serialize().blows>before,id+' did not engage at the wall')
      }
      release()
    }
  }finally{work.fixings.reset();body.dispose()}
  console.log('Free running, blocked tools, steady fixing contact, one fixing per press and physical cutting passed.')
}
