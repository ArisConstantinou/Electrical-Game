// Exercise the real order queues with a wall-local ray hit. No renderer or
// output directory is needed and the crew need not walk to the wall.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {installedModules} from './remake-dependencies.mjs'

const root=fileURLToPath(new URL('../',import.meta.url)),deps=installedModules()
const esbuild=createRequire(deps+'/_checks.js')('esbuild')
const {outputFiles}=esbuild.buildSync({
  stdin:{contents:`export {Direct} from './remake/direct'
    export {CrewOrders} from './remake/crew-orders'
    export {route} from './remake/route'`,resolveDir:root},
  nodePaths:[deps],write:false,bundle:true,platform:'node',format:'esm',target:'es2022',
  define:{'import.meta.env.BASE_URL':'"/Electrical-Game/"','import.meta.env.DEV':'true'}
})
const {CrewOrders,Direct,route}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const spec={id:1,width:4,height:2.8,depth:.2,yaw:.52},wall={spec}
const outlets=[{wall:1,x:0,y:1,gang:1,rise:.8,run:.45},{wall:1,x:1,y:.7,gang:2}]
const work={
  world:{walls:[wall],crewSize:0,crew:{setCount(){},direct(){}}},
  outlets,paths:outlets.map(o=>route(o,spec)),jobs:outlets.map(()=>({secured:false})),
  paint:[],markRevision:0,boxes:{items:[]},reserveSprayRun(){}
}
const orders=new CrewOrders(work),direct=new Direct(orders)
const hit=(x,y,back=false)=>({local:{x,y},wall,back,distance:3})
const a=hit(0,1),b=hit(1,.7),chase=hit(.39,1.8)
for(const miss of [null,hit(1.7,1),hit(0,1,true),{...a,distance:9.1},{...a,wall:{spec:{id:2}}}]){
  assert.equal(direct.hint(miss),'')
  direct.toggle(miss)
}
assert.equal(orders.count,0)
assert.match(direct.hint(chase),/Point 1/)
direct.toggle(chase)
assert.equal(orders.count,1)
assert.deepEqual(orders.owners,[0,-1])
orders.resize(2)
direct.toggle(b)
assert.deepEqual(orders.owners,[0,1])
direct.toggle(a)
assert.deepEqual(orders.owners,[-1,1])
work.jobs[0].secured=true
assert.equal(direct.hint(a),'')
work.jobs[0].secured=false

// Pick an older mark, then recall it without disturbing the latest mark (K)
// or the planned order. Front and back can share exactly the same coordinates.
const dab=(run,x,y,back=false)=>({id:1,run,x,y,back,r:.016,z:back?-.203:.003,color:0xf75722})
work.paint.push(dab(1,0,1),dab(1,0,1.01),dab(2,0,1,true),dab(2,0,1.01,true))
work.markRevision++
direct.toggle(a)
assert.equal(orders.pendingSpray,2)
assert.equal(orders.sprayJobs[0].id,1)
assert.equal(orders.sprayJobs[0].owner,0)
assert.deepEqual(orders.owners,[-1,1])
orders.assignSpray()
assert.equal(orders.sprayJobs[1].id,2)
direct.toggle(hit(0,1,true))
assert.deepEqual(orders.sprayJobs.map(j=>j.id),[1])
direct.toggle(a)
assert.equal(orders.sprayJobs.length,0)

// A linked line and box remain a single resumable job after the paint
// disappears, including across a save/restore.
work.paint=[{...dab(3,-1,1),gang:1},dab(4,-1,1.05),dab(4,-1,1.28)]
work.markRevision++
direct.toggle(hit(-1,1))
assert.equal(orders.sprayJobs[0].ends[0].run,3)
assert.equal(orders.sprayJobs[0].id,4)
work.paint=[]
work.markRevision++
direct.toggle(hit(-1,1.28))
assert.equal(orders.sprayJobs[0].paused,true)
orders.reset([...orders.owners],structuredClone(orders.sprayJobs))
assert.match(direct.hint(hit(-1,1)),/Resume/)
direct.toggle(hit(-1,1))
assert.equal(orders.sprayJobs[0].paused,false)
assert.deepEqual(orders.owners,[-1,1])
console.log('Direct orders passed · visibility, planned routes, load balancing, paint, K, recall, linked jobs and resume.')
