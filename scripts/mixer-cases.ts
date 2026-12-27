import assert from 'node:assert/strict'
import * as T from 'three'
import {CrewPath,type GroundPoint} from '../remake/crew-path'
import {initialPlan,finishedPlan} from '../remake/plan'
import {Station} from '../remake/station'
import {checkStationFinish} from './site-finish-cases'

export function mixerCases(){
  const s=new Station(new T.Scene())
  checkStationFinish(s)
  const aim=()=>{
    const p=s.supplyPose(),eye=new T.Vector3(p.x,1.56,p.z)
    return new T.Ray(eye,p.target.clone().sub(eye).normalize())
  }
  const reload=()=>{
    const snap=JSON.parse(JSON.stringify(s.save()))
    s.reset();s.restore(snap)
    assert.deepEqual(s.save(),snap)
  }
  for(const plan of [initialPlan,finishedPlan]){
    s.moveTo(plan.finished?-1.85:0);s.reset()
    const floor=new CrewPath(plan,s.solids)
    let feet:GroundPoint=plan.spawn
    assert.equal(s.servings,8)
    for(const action of ['scoop','empty','cement','tipCement','water','mix','collect','refill']){
      const p=s.supplyPose()
      assert.ok(s.needsMix)
      assert.equal(p.action,action)
      assert.ok(floor.open(p.x,p.z)&&floor.waypoint(feet,p,[]),'Unreachable '+action)
      feet=p
      if(action==='mix'){
        s.update(2);reload();s.update(1.95)
        assert.ok(s.running&&!s.supplyAct('collect'))
        s.update(.06)
      }else{
        assert.ok(!s.supplyAct(action==='refill'?'collect':'refill'))
        assert.ok(s.supplyAct(action),action)
        assert.ok(!s.loaded,'The player should not mirror a crew member’s shovel')
        assert.ok(!s.supplyAct(action),'Duplicate '+action)
      }
      reload()
    }
    assert.ok(!s.needsMix&&!s.supplyAct('scoop'))
    assert.equal(s.servings,8)

    // Start another batch with the player's shovel and let a worker finish.
    s.servings=0;reload()
    assert.ok(s.needsMix)
    s.act('shovel',aim())
    assert.ok(s.loaded)
    const mouth=aim()
    assert.ok(s.supplyAct('empty'))
    s.act('hose',mouth)
    assert.ok(!s.running&&!s.supplyAct('water'))
    for(const step of ['cement','tipCement','water'])assert.ok(s.supplyAct(step))
    s.update(4)
    assert.ok(s.supplyAct('collect')&&s.servings===0)
    assert.ok(s.supplyAct('refill')&&!s.needsMix)
  }

  s.reset()
  for(const tool of ['shovel','shovel','shovel','shovel','hose'])s.act(tool,aim())
  assert.ok(s.running)
  s.update(4);s.act('trowel',aim())
  assert.ok(!s.needsMix)
  s.reset()
  s.restore({running:false,loaded:false,dry:true,ready:false,remaining:0} as ReturnType<Station['save']>)
  assert.ok(s.supplyAct('water'),'A legacy dry charge already contained cement')
  console.log('Mixer ingredients, timed drum, collection, reload, legacy saves and both site paths passed.')
}
