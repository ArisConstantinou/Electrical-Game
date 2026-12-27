import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {maxBends,type CrewCommand} from '../remake/crew-orders'
import {Station} from '../remake/station'
import {site} from './spray-install-cases'

export function crewCommandCases(){
  const {work,team,line,stamp,tick,workers,body,arrive,reload}=site(3)
  try{
    const station=work.world.station=new Station(work.world.scene)
    function restore(){
      const save=JSON.parse(JSON.stringify({orders:team.saveCommands(),station:station.save()}))
      reload()
      station.restore(save.station)
      team.restoreCommands(save.orders)
    }
    function advance(){station.update(.05);tick()}
    line(-.73,.55,.72)
    arrive()
    const active=team.sprayJobs[0]
    // The animation waits at release if the bit cannot reach the wall.
    // A held frame must not keep the hammer motor running indefinitely.
    const crew=work.world.crew,strike=crew.hammerStrike
    crew.hammerStrike=()=>null
    let heard=false
    for(let n=0;n<20;n++){advance();heard||=!!team.hammerSource(0)}
    assert.ok(heard)
    assert.equal(team.hammering,false)
    assert.equal(team.status()[0].blocked,'Waiting for chisel contact')
    assert.equal(active.cursor,0)
    crew.hammerStrike=strike
    for(let n=0;n<100&&!active.cursor;n++)advance()
    assert.ok(active.cursor>0&&team.canClaimSpray(active))
    assert.equal(team.status()[0].blocked,'')
    const {cursor,id}=active
    const chisel:CrewCommand={worker:1,kind:'chisel',runs:[id]}
    for(const invalid of [chisel,{worker:3,kind:'mix'} as const,...[0,1.5,maxBends+1].map(count=>({worker:1,kind:'bend' as const,count}))]){
      assert.ok(team.applyCommands([chisel,invalid]))
      assert.equal(active.owner,0,'A rejected batch transferred the line')
      assert.equal(team.commands(1).length,0)
      assert.equal(team.count,3)
    }
    workers.clear()
    const batch:CrewCommand[]=[chisel,{worker:1,kind:'mix'},{worker:1,kind:'bend',count:3}]
    assert.equal(team.applyCommands(batch),undefined)
    assert.equal(active.owner,1)
    assert.equal(active.cursor,cursor)
    assert.ok(!team.canClaimSpray(active))
    assert.equal(team.assigned,3)
    restore()
    assert.deepEqual(team.commands(1),batch)
    assert.equal(team.sprayJobs[0].cursor,cursor)
    let mixed=false,saved=false
    const actions=new Set<string>()
    for(let n=0;n<1500&&team.assigned;n++){
      advance()
      const action=team.status()[1].action
      if(action&&action!=='chisel')assert.equal(team.hammerSource(1),undefined)
      if(action)actions.add(action)
      if(!mixed&&station.running){
        assert.equal(team.sprayJobs.length,0)
        assert.equal(team.bentStock,0)
        restore()
        mixed=true
      }
      if(!saved&&team.bentStock===1){
        assert.ok(!station.needsMix)
        restore()
        assert.deepEqual(team.commands(1),[{worker:1,kind:'bend',count:2}])
        saved=true
      }
    }
    assert.ok(mixed&&saved)
    assert.deepEqual([...workers],[1])
    assert.deepEqual([...actions],['chisel','scoop','empty','cement','tipCement','water','mix','collect','refill','bendStock'])
    assert.equal(team.assigned,0)
    assert.equal(team.bentStock,3)
    assert.equal(work.pvc.takeBend([new Vector3(),new Vector3(.1,0),new Vector3(.2,0)]),false)
    assert.equal(work.pvc.takeBend(work.paths[0]),true)
    assert.equal(team.bentStock,2)

    // The second operator must wait through the first charge, even on load.
    team.applyCommands([{worker:2,kind:'mix'}])
    advance()
    team.applyCommands([{worker:0,kind:'mix'}])
    restore()
    advance()
    assert.equal(team.status()[0].label,'Waiting for mixer')
    for(let n=0;n<800&&team.assigned;n++)advance()
    assert.equal(team.assigned,0)
    assert.equal(station.sparePortions,16)
    station.servings=0;station.update(0)
    assert.equal(station.servings,8)
    assert.equal(station.sparePortions,8)

    team.autoSpray=false
    stamp(-.24,.42,1)
    const box=work.paint.at(-1)!.run!
    line(-.24,.48,.61)
    const first=work.paint.at(-1)!.run!
    line(.12,.48,.61)
    const second=work.paint.at(-1)!.run!
    assert.ok(team.applyCommands([{worker:1,kind:'chisel',runs:[box]}]))
    assert.equal(team.applyCommands([{worker:1,kind:'chisel',runs:[first,second]},{worker:2,kind:'mix'}]),undefined)
    assert.ok(team.sprayJobs.every(j=>!j.ends&&j.owner===1))
    team.assign(0,1)
    advance()
    team.cancelCommands(1)
    assert.equal(team.owners[0],1)
    assert.equal(team.commands(2).length,1)
    assert.equal(team.sprayJobs.length,0)
    assert.equal(team.autoSpray,false)
    assert.ok([first,second].every(run=>work.paint.some(dab=>dab.run===run)))
    team.distribute(false)
    assert.equal(team.assigned,0)
    console.log('Crew FIFO, atomic transfers, shared mixer, usable elbows, saves and targeted recall passed.')
  }finally{body.dispose()}
}
