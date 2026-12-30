import assert from 'node:assert/strict'
import {site} from './spray-install-cases'
import {transferPlan} from '../remake/plan-transfer'
import {fixingError,type PlanFixing} from '../remake/plan-layout'
import {cases} from '../remake/box-row'
import {ports} from '../remake/ports'
import {faceFrame,pickFixing} from '../remake/plan-ink'

export function joinedCases(){
  for(const [depth,back,via] of [[.4,false,'wall'],[.1,true,'wall'],[.1,false,'floor'],[.4,false,'over']] as const){
    const s=site(1,2.4,2.4,depth),{team,work}=s
    try{
      const p:PlanFixing={id:1,wall:1,back,x:back?.4:-.4,y:.75,gang:2,attached:[1,1],circuit:1,via}
      const {plan}=work.world,parts=cases(p,back)
      const frame=faceFrame(plan.walls[0],back,504,288)
      assert.equal(pickFixing(frame,frame.x(parts[2].x),frame.y(p.y),false,[p],[]),p)
      assert.ok(fixingError(plan,[{...p,x:back?-1:1}]))
      assert.ok(fixingError(plan,[p,{...p,id:2,x:parts[2].x,attached:undefined}]))
      const result=transferPlan(team,[p])
      assert.equal(result.error,'')
      assert.equal(work.paint.filter(m=>m.gang).length,3)
      s.arrive()
      let resumed=false
      for(let i=0;i<5000&&team.sprayJobs.length;i++){
        s.tick()
        if(!resumed&&work.boxes.items.length===3&&work.boxes.items[0].levelled&&!work.settling){
          s.reload()
          resumed=true
        }
      }
      assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
      assert.ok(resumed)
      assert.deepEqual(work.boxes.items.map(b=>[b.gang,b.coupled,b.levelled]),[[2,2,true],[1,3,true],[1,1,true]])
      assert.ok(ports(work.boxes.items[1]).every(p=>!['L','R'].includes(p.link.port[0])))
      assert.equal(work.pvc.pipes.length,via==='wall'?1:2)
      s.reload()
      assert.ok(result.runs.every(run=>team.planComplete(run)))
      s.work.boxes.items.pop()
      assert.ok(result.runs.every(run=>!team.planComplete(run)))
    }finally{s.body.dispose()}
  }
  const paired=site(1,2.4,2.4,.4)
  try{
    const first:PlanFixing={id:1,wall:1,back:false,x:-.4,y:.75,gang:1,attached:[2],circuit:1,via:'over'}
    const result=transferPlan(paired.team,[first,{...first,id:2,x:.42,gang:2,attached:undefined}])
    assert.equal(result.error,'')
    paired.station.servings=16
    paired.arrive()
    for(let i=0;i<5000&&paired.team.sprayJobs.length;i++)paired.tick()
    assert.equal(result.runs.length,3)
    assert.ok(result.runs.every(run=>paired.team.planComplete(run)))
  }finally{paired.body.dispose()}
  console.log('Joined Plan: 2+1+1, 100/400 mm, both faces, wall/floor/over, partial save and restored completion passed.')
}
