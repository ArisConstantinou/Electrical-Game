// In-memory checks against the same player controller as the preview.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {installedModules} from './remake-dependencies.mjs'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const deps=installedModules(),esbuild=createRequire(deps+'/_checks.js')('esbuild')
const js=esbuild.buildSync({
  stdin:{contents:`export {Player,initialPlan} from './remake/plan'
    export {Ladder} from './remake/ladder'
    export {CrewPath} from './remake/crew-path'
    export {Scene,PerspectiveCamera} from 'three'`,resolveDir:root},
  nodePaths:[deps],write:false,bundle:true,format:'esm',target:'es2022'
}).outputFiles[0].contents
const {Player,initialPlan,Ladder,CrewPath,Scene,PerspectiveCamera}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
const flat=()=>0
const wall={x:0,z:-1.5,width:4,height:2.8,depth:.2,yaw:0}
const sill={...wall,height:.81}
const curb={x:0,z:-1.2,w:.6,d:.75,top:.235}
const failures=[]
function check(value,message){if(!value)failures.push(message)}
for(const hz of [30,60,90,120,165,240]){
  const n=Math.ceil(120/hz)
  let p
  function reset(){p=new Player()}
  function step({f=0,r=0,sprint=false,low=false,jump=false,walls=[],solids=[],ground=flat}={}){
    for(let i=0;i<n;i++)p.step(1/(n*hz),f,r,sprint,low,jump&&i===0,{walls},solids,ground)
  }
  reset()
  let start=0,stop=0
  for(let i=0;i<hz;i++){step({f:1});if(!start&&-p.vz>=3.15*.9)start=(i+1)/hz}
  const top=-p.vz,z=p.z
  for(let i=0;i<hz;i++){step();if(!stop&&Math.abs(p.vz)<.05)stop=(i+1)/hz}
  const drift=z-p.z
  console.log(hz+' Hz',(start?Math.round(start*1000)+' ms':'not reached')+' to 90%,',Math.round(stop*1000)+' ms stop,',(100*drift).toFixed(1)+' cm drift')
  check(Math.abs(top-3.15)<.01&&start>0&&start<=.075,'slow takeoff')
  check(stop>0&&stop<=.105&&drift<.065,'sliding after release')
  reset()
  for(let i=0;i<hz;i++)step({f:1,r:1,sprint:true})
  check(Math.abs(Math.hypot(p.vx,p.vz)-5.6)<.01,'diagonal boost')
  reset()
  for(let i=0;i<hz;i++)step({f:1,low:true})
  check(-p.vz>1&&-p.vz<1.6&&p.eye<1.04,'crouch control')
  reset()
  for(let i=0;i<hz;i++)step({f:1})
  for(let i=0;i<Math.ceil(.1*hz);i++)step({f:-1,jump:i===0})
  check(p.vz>0&&p.y>0,'air reversal')
  reset()
  let apex=0,landed=false,second=false
  for(let i=0;i<hz*1.25;i++){
    const prev=p.vy
    step({jump:i===0||i===Math.round(.22*hz)||i===Math.round(.79*hz)})
    if(p.grounded)landed=true
    if(!landed)apex=Math.max(apex,p.y)
    if(i>0&&prev<=0&&p.vy>0&&i/hz>.8)second=true
  }
  check(apex>.86&&apex<.91&&second,'jump buffer or double jump')
  reset()
  for(let i=0;i<hz;i++)step({jump:i===0||i===Math.round(.55*hz)})
  check(p.grounded&&p.y===0,'stale buffered press')
  reset()
  const edge=x=>x<.01?0:-.6
  step({r:1,ground:edge})
  for(let i=0;i<hz&&p.grounded;i++)step({r:1,ground:edge})
  step({r:1,jump:true,ground:edge})
  check(p.vy>3,'step-off grace')
  const after=p.vy
  step({r:1,jump:true,ground:edge})
  check(p.vy<after,'repeated launch')
  reset()
  for(let i=0;i<hz;i++)step({f:1,sprint:true,walls:[wall],jump:i===0})
  check(p.z>=wall.z+.229&&p.grounded,'went through a full wall')
  const oldX=p.x
  for(let i=0;i<hz*.3;i++)step({f:1,r:1,walls:[wall]})
  check(p.x>oldX+.42&&p.z>=wall.z+.229,'wall sliding')
  reset()
  for(let i=0;i<hz;i++)step({r:1,sprint:true,walls:[{...wall,x:1.55,z:0,yaw:-Math.PI/2}]})
  check(p.x<1.33&&p.x>1.3,'rotated wall clearance')
  reset()
  let high=0
  for(let i=0;i<hz;i++){step({f:1,solids:[curb]});high=Math.max(high,p.y)}
  check(p.z<-2.85&&high===curb.top&&p.grounded,'small step')
  reset()
  for(let i=0;i<1.1*hz;i++)step({f:1,walls:[sill],jump:i===0})
  check(p.z<-2.8&&p.grounded,'jump through low opening')
  reset()
  p.z=-1.60;p.y=.88;p.grounded=false
  for(let i=0;i<hz;i++)step({walls:[sill]})
  check(Math.abs(p.y-.81)<.001&&p.grounded,'land on low wall')
  // Tap, rather than holding W for the entire crossing. A normal launch
  // from rest this close to the sill would fall back on the near side.
  reset()
  p.z=-1.24
  for(let i=0;i<hz*1.1;i++)step({f:+!i,jump:!i,walls:[sill]})
  check(p.z<-1.92&&p.grounded&&p.y===0,'vault from close to sill')
  reset()
  const rail={...sill,z:0,x:1,yaw:-Math.PI/2}
  p.yaw=-Math.PI/2;p.x=.73
  for(let i=0;i<hz*1.1;i++)step({f:+!i,jump:!i,walls:[rail]})
  check(p.x>1.42&&p.grounded,'rotated vault')
  reset()
  const platform={x:0,z:-.91,w:.54,d:.7,top:.78,platform:true}
  for(let i=0;i<hz;i++)step({f:+!i,jump:!i,solids:[platform]})
  check(p.grounded&&Math.abs(p.y-.78)<.001&&Math.abs(p.z+.91)<.02,'mount ladder')
  for(let i=0;i<hz;i++)step({r:1,solids:[platform]})
  check(p.x>2.9&&p.grounded&&p.y===0,'walk off ladder')
  reset()
  for(let i=0;i<hz;i++)step({f:1,jump:!i,walls:[{...sill,z:-.57,height:1.04}]})
  check(p.z>=-.341&&p.grounded,'headroom limit')
}
assert.deepEqual([...new Set(failures)],[])
console.log('Start, stop, air control, jump timing, sliding, curb, vault, headroom and climb passed.')

const player=new Player(),plan=structuredClone(initialPlan),solids=[]
player.reset(plan)
const path=new CrewPath(plan,solids)
let reserved=false
const crew={setPlatform:b=>path.setPlatform(b),canPlacePlatform:()=>!reserved}
const ladder=new Ladder({scene:new Scene(),camera:new PerspectiveCamera(),player,plan,site:{solids},crew})
const tick=(duration,f=0,jump=false,hz=120)=>{
  const frames=[]
  for(let i=0;i<Math.round(duration*hz);i++){
    ladder.advance(1/hz,f,0,jump&&i===0,false)
    ladder.update(1/hz)
    frames.push({phase:ladder.phase,y:player.y,open:ladder.spread,lift:ladder.lift,grip:ladder.grasp})
  }
  return frames
}
const start=ladder.save()
assert.equal(ladder.hint,'Carry ladder')
assert.equal(path.open(start.x,start.z),false)
ladder.toggle()
assert.equal(ladder.phase,'fold')
assert.equal(solids.length,1)
assert.equal(ladder.toggle(),'Ladder in motion')
const fold=tick(2.5)
assert.ok(fold.some(x=>x.open>.2&&x.open<.8&&x.grip===1&&!x.lift))
assert.ok(fold.some(x=>!x.open&&x.lift>.2&&x.lift<.8))
assert.equal(solids.length,0)
assert.equal(path.open(start.x,start.z),true)
const carrying=ladder.save()
assert.equal(carrying.carrying,true)
reserved=true
ladder.toggle()
assert.equal(ladder.carrying,true)
assert.equal(ladder.phase,'rotate')
assert.equal(ladder.blocked,true)
assert.match(ladder.hint,/Not enough room to open/)
assert.equal(ladder.toggle(),'Not enough room to open')
assert.equal(solids.length,0)
ladder.cancelPreview()
assert.equal(ladder.phase,'carry')
reserved=false
player.pitch=-1
ladder.toggle()
assert.equal(ladder.phase,'rotate')
const initialAngle=ladder.degrees
ladder.rotate(15)
ladder.rotate(-5)
assert.equal(ladder.degrees,(initialAngle+10)%360)
assert.equal(ladder.blocked,false)
ladder.toggle()
assert.equal(ladder.phase,'set')
assert.equal(path.open(ladder.save().x,ladder.save().z),false)
const setup=tick(2.5)
assert.ok(setup.some(x=>x.lift>.2&&x.lift<.8&&!x.open))
assert.ok(setup.some(x=>x.open>.2&&x.open<.8&&x.grip===1&&!x.lift))
assert.equal(ladder.phase,'open')
const placed=ladder.save()
assert.ok(Math.abs(Math.cos(placed.yaw-player.yaw-10*Math.PI/180)-1)<1e-8)
assert.equal(solids.length,1)
assert.equal(placed.carrying,false)
assert.equal(path.open(placed.x,placed.z),false)
ladder.reset(carrying)
assert.equal(solids.length,0)
ladder.reset(placed)
for(const hz of [30,60,120,165]){
  const original=ladder.savePose()
  const mount=tick(1.35,1,true,hz)
  assert.deepEqual(ladder.savePose(),original)
  assert.equal(ladder.phase,'up')
  mount.push(...tick(1.6,1,false,hz))
  assert.ok(mount.every(({y},i)=>!i||y>=mount[i-1].y&&y-mount[i-1].y<.026))
  assert.ok(mount.some(x=>x.grip>.95))
  assert.equal(player.y,.78)
  assert.ok(player.grounded)
  assert.equal(ladder.hint,'Climb down')
  ladder.toggle()
  const down=tick(3,0,false,hz)
  assert.ok(down.every(({y},i)=>!i||y<=down[i-1].y&&down[i-1].y-y<.026))
  assert.equal(player.y,0)
  assert.ok(player.grounded)
}
tick(3,1,true)
assert.equal(player.y,.78)
assert.ok(player.grounded)
ladder.reset(placed)
assert.deepEqual(ladder.save(),placed)
assert.equal(ladder.hint,'Climb down')
assert.equal(solids.length,1)
player.reset(plan)
ladder.reset(carrying)
ladder.toggle(true)
assert.equal(ladder.phase,'set')
assert.equal(ladder.save().yaw,player.yaw)
tick(2.6)
assert.equal(ladder.phase,'open')
ladder.reset(carrying)
reserved=true
assert.equal(ladder.toggle(true),'Not enough room to open')
assert.equal(ladder.phase,'carry')
assert.equal(ladder.preview,false)
assert.equal(ladder.showingFrame,true)
assert.equal(ladder.hint,'Not enough room to open')
tick(1.6)
assert.equal(ladder.showingFrame,false)
assert.equal(ladder.phase,'carry')
assert.equal(solids.length,0)
reserved=false
player.reset(plan)
ladder.reset(start)
plan.walls.push({...wall,x:-1.6,z:-.46,width:1.75})
ladder.toggle()
assert.equal(ladder.carrying,false)
console.log('Ladder pickup, crew clearance, placement, saved carry and climb, reach through partitions passed.')
