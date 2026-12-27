import assert from 'node:assert/strict'
import {OrderDraft} from '../remake/order-draft'
import {site} from './spray-install-cases'

export function orderDraftCases(){
  const {team,work,tick,line}=site(3)
  const draft=new OrderDraft(team)
  team.autoSpray=false
  line(-.3,.52,.76)
  const front=work.contact!
  work.world.aim=()=>front
  const prior=structuredClone(work.paint)
  const live=prior[0].run!
  assert.deepEqual(draft.wallLines().runs,[live])
  work.world.aim=()=>({...front,back:true})
  assert.equal(draft.wallLines().error,'No sprays there')
  work.world.aim=()=>front
  draft.tasks.push({kind:'chisel',worker:1,runs:[live]})
  assert.ok(draft.wallLines().error,'Do not book the same wall twice')
  team.autoSpray=true
  draft.beginLine()
  line(.25,.68,.85)
  tick()
  assert.equal(team.sprayJobs.length,0)
  assert.ok(draft.marked)
  draft.finishLine(0)
  assert.deepEqual(work.paint,prior,'Draft strokes leaked into a save')
  draft.remove(0)
  assert.deepEqual(work.paint,prior,'Removing an existing line erased it')
  draft.tasks.push({kind:'bend',worker:2,count:0})
  assert.ok(draft.apply())
  assert.equal(team.sprayJobs.length,0)
  assert.deepEqual(work.paint,prior,'Failed batch did not roll back its new paint')
  draft.clear()
  assert.deepEqual(work.paint,prior)
  draft.beginLine()
  line(-.1,.71,.97)
  draft.finishLine(0)
  draft.tasks.push({kind:'chisel',worker:1,runs:[live]})
  assert.equal(draft.apply(),undefined)
  assert.deepEqual(team.sprayJobs.map(j=>j.owner),[0,1])
  assert.equal(team.sprayJobs[1].id,live)
  assert.notEqual(team.sprayJobs[0].id,live)
  assert.equal(draft.tasks.length,0)
  console.log('Order drafts · face selection, auto isolation, removal, rollback and mixed wall orders passed')
}
