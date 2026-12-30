import assert from 'node:assert/strict'
import * as T from 'three'
import {CrewPath,type GroundPoint} from '../remake/crew-path'
import {initialPlan,finishedPlan} from '../remake/plan'
import {Station} from '../remake/station'
import {LivePour} from '../remake/live-pour'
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
    const switchRay=(x:number,z:number)=>{
      const position=new T.Vector3((plan.finished?-1.85:0)-1.66+x,.743,2.64+z)
      const eye=position.clone().add(new T.Vector3(0,.84,-1))
      return new T.Ray(eye,position.sub(eye).normalize())
    }
    assert.equal(s.control(switchRay(-.439,-.198)),'start')
    assert.equal(s.control(switchRay(-.506,-.204)),'stop')
    assert.equal(s.control(switchRay(-.439,-.198),.4),undefined)
    s.power('start');s.update(5);reload()
    assert.ok(s.motorOn&&s.save().angle!==0&&!s.save().ready&&s.supplyAction==='scoop')
    s.power('stop')
    const stopped=s.save().angle
    s.update(1)
    assert.equal(s.save().angle,stopped)
    s.power('drum')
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
        s.update(2);s.power('stop');reload()
        const paused=s.save()
        s.update(8)
        assert.deepEqual(s.save(),paused)
        assert.ok(!s.motorOn&&!s.save().ready)
        s.power('start');reload();s.update(1.95)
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
  s.reset()
  let caught=0,spilled=0,under=true
  s.pour=new LivePour({
    cargo:{material:new T.MeshStandardMaterial()},
    catchMortar(p,litres){
      if(!under||p.y>.51)return false
      caught+=litres
      return true
    },
    spillMortar(_,litres){spilled+=litres}
  },new T.Scene())
  const advance=(frames:number)=>{
    for(let i=0;i<frames;i++){s.animateControls(1/60);s.update(1/60)}
  }
  s.operate('start');advance(16);assert.ok(!s.motorOn)
  advance(36);assert.ok(s.motorOn)
  assert.ok(s.operate('wheel')&&!s.handling)
  s.operate('stop');advance(52);assert.ok(!s.motorOn)
  for(const action of ['scoop','empty','cement','tipCement','water'])assert.ok(s.supplyAct(action))
  s.update(4)
  s.operate('wheel');advance(96)
  assert.ok(s.save().stream.length>0&&caught>0&&caught<16)
  reload()
  advance(90)
  assert.equal(s.save().turn,0)
  assert.ok(s.save().litres>0&&Math.abs(caught+s.save().litres-16)<1e-6)
  under=false
  s.operate('wheel');advance(280);s.releaseWheel();advance(80)
  assert.ok(spilled>0&&Math.abs(caught+spilled-16)<1e-6&&!s.handling)
  assert.equal(s.supplyAction,'scoop')
  console.log('Timed hand contact, motor interlock, partial pour, in-flight reload and spill conservation passed.')
  console.log('Mixer ingredients, timed drum, collection, reload, legacy saves and both site paths passed.')
}
