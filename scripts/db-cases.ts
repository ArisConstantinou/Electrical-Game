import assert from 'node:assert/strict'
import * as T from 'three'
import {dbModel} from '../remake/db-model'
import {dbBottom,dbHalf,dbOpening,dbPipe,dbPorts,dbRequired,dbRoom,inletDepth} from '../remake/db-spec'
import {sampleHit} from '../remake/spray-install'
import {site} from './spray-install-cases'

function cabinetGeometry(){
  const m=dbModel()
  m.updateMatrixWorld(true)
  const bounds=new T.Box3().setFromObject(m)
  assert.ok(Math.abs(bounds.max.z)<1e-6&&Math.abs(bounds.min.z+.100)<1e-6)
  assert.ok(Math.abs(bounds.max.x-.215)<1e-6&&Math.abs(bounds.min.x+.215)<1e-6)
  assert.ok(Math.abs(bounds.max.y-.1275)<1e-6&&Math.abs(bounds.min.y+.1655)<1e-6)
  assert.ok(m.getObjectByName('Terminal bars')&&m.getObjectByName('Slotted rail and fittings'))
  assert.equal(dbPorts.length,6)
  for(const [i,x] of dbPorts.entries()){
    const rays=(dx:number)=>new T.Raycaster(new T.Vector3(x+dx,-dbBottom-.042,-inletDepth),
      new T.Vector3(0,1,0),0,.052).intersectObject(m,true).length
    assert.ok(!rays(0)&&!rays(.0078)&&rays(.009)&&rays(.013),'Clear through bore and metal gland')
    const pipe=dbPipe({x:0,y:1.55,back:false},i)
    assert.ok(pipe[0].distanceTo(new T.Vector3(x,-dbBottom-.030,-.076))<1e-6)
    assert.ok(Math.abs(pipe.at(-1)!.y+1.55-.012)<1e-6&&pipe.at(-1)!.z>.1)
    for(const p of pipe)assert.ok(dbRequired(-dbBottom-p.y)+p.z>=.012-1e-6)
  }
}

export function dbCases(){
  cabinetGeometry()
  const s=site(1,2.8,4.8)
  const {body,work,team,tools,station,tick,reload,arrive}=s,wall=work.world.walls[0]
  try{
    team.autoSpray=false
    const aim=(y=1.42,back=false)=>{
      work.world.camera.position.copy(wall.root.localToWorld(new T.Vector3(0,y,back?-wall.spec.depth-.6:.6)))
      work.sense(sampleHit(wall,back,0,y))
    }
    const mark=(back=false)=>{
      aim(1.42,back)
      work.sprayMode=3;tick(true,true);tick(false,false,true)
      assert.equal(work.sprayMode,0)
      assert.equal(work.db.items.length,1)
      assert.ok(work.paint.length>100&&work.paint.some(p=>p.y<.1))
      assert.ok(work.paint.every(p=>!!p.back===back))
      return work.db.items[0].run
    }
    assert.ok(dbRoom(wall,2.3,1.42)&&dbRoom(wall,0,.4))
    const rear=mark(true)
    assert.ok(work.db.occupies(wall,.210,.4,true)&&!work.db.occupies(wall,.210,.4,false))
    team.assignSpray(rear)
    assert.match(team.eraseDBMark(rear),/Recall/)
    team.cancelSpray(rear)
    assert.match(team.eraseDBMark(rear),/removed/)
    assert.equal(work.db.items.length+work.paint.length+team.sprayJobs.length,0)
    const run=mark()
    assert.ok(work.db.issue(sampleHit(wall,false,.1,1.42)))
    assert.equal(team.pendingSpray,run)
    assert.match(team.assignSpray(),/DB-01/)
    for(let i=0;i<60;i++)tick()
    assert.equal(body.serialize().blows,0,'No impacts before walking to the panel')
    arrive()
    let mid=false,bed=false,pipes=false
    for(let n=0;n<25000&&team.assigned;n++){
      tick()
      const d=work.db.items[0]
      if(!mid&&n>1300&&!work.settling){
        mid=true
        team.cancelSpray(run)
        const blows=body.serialize().blows
        reload()
        for(let i=0;i<60;i++)tick()
        assert.ok(blows>0&&body.serialize().blows===blows)
        assert.equal(team.assigned,0)
        assert.match(team.resumeSpray(run),/queued/)
      }else if(!bed&&d.placed&&d.bed===2&&!work.settling){
        bed=true
        reload()
        assert.equal(work.db.items[0].bed,2)
      }else if(!pipes&&d.pipes===6&&d.ties===1&&!work.settling){
        pipes=true
        reload()
        assert.equal(work.db.items[0].ties,1)
      }
    }
    assert.ok(mid&&bed&&pipes&&team.assigned===0,JSON.stringify(team.status()))
    for(const name of ['hammer','db','trowel','level','cutter','spring','pvc'])assert.ok(tools.has(name))
    assert.equal(station.servings,2,'Four sides and two bedding throws')
    assert.equal(work.paint.length,0)
    for(let j=0;j<=16;j++)for(let i=0;i<=24;i++){
      const x=dbHalf*(2*i/24-1),y=1.42+dbBottom*(2*j/16-1)
      assert.ok(body.contactDepth(x,y,false)>=dbOpening-.0005,'11 cm across the case')
      const lower=.035+j*.06
      assert.ok(body.contactDepth(x,lower,false)>=dbRequired(1.42-dbBottom-lower)-.0005,'Entire lower width cleared')
    }
    reload()
    const cabinet=work.db.items[0]
    assert.ok(work.db.complete(cabinet)&&cabinet.level===1&&cabinet.root.rotation.z===0)
    assert.equal(cabinet.root.children.filter(c=>c.name.includes('lower entry')).length,6)
    assert.equal(cabinet.root.children.filter(c=>c.name.includes('PVC bedding')).length,2)
    assert.ok(work.db.protectedAt(wall,dbPorts[0],.46,false))
    assert.ok(!work.db.eraseMark(run)&&!team.pendingSpray)
    // Take over the same prepared opening in a new player-only shift.
    work.db.restore()
    station.servings=8
    const playerRun=mark()
    team.assignSpray(playerRun);team.cancelSpray(playerRun)
    Object.assign(work.world,{rig:{tipWorld:(v:T.Vector3)=>wall.root.localToWorld(v.set(0,1.42,.51))}})
    const use=(tool:string,y=1.42,duration=1)=>{
      work.equip(tool);aim(y)
      for(let n=0;n<4;n++)tick()
      for(let n=0;n<duration;n++){tick(true,n===0);work.afterPose()}
      tick(false,false,true)
      for(let n=0;n<35;n++){tick();work.afterPose()}
    }
    use('box')
    for(let i=0;i<4;i++)use('trowel',1.42,11)
    use('level',1.42,18)
    for(let i=0;i<6;i++){
      use('cutter')
      use('spring',1.42,10)
      use('pvc')
    }
    use('trowel',.88,11)
    use('trowel',.39,11)
    assert.ok(work.db.complete(work.db.items[0]))
    assert.equal(team.sprayJobs.length,0,'No stale recalled order after a player finishes')
  }finally{body.dispose()}
  console.log('DB-01 geometry, 11 cm clearance, crew, manual takeover and save recovery passed.')
}
