import assert from 'node:assert/strict'
import './free-chase-cases'
import {villaCases} from './villa-cases'
villaCases()
import {joinedCases} from './joined-cases'
joinedCases()
import {clayCases} from './clay-cases'
clayCases()
import {shiftClockCases} from './shift-clock-cases'
shiftClockCases()
import {runPlanBuilderCases} from './plan-builder-cases'
runPlanBuilderCases()
import {planHeightCases} from './plan-height-cases'
await planHeightCases()
import {powerToolCases,motorCases} from './power-tool-cases'
powerToolCases()
await motorCases()
import {triggerCases} from './trigger-cases'
await triggerCases()
import {physicsCases} from './physics-cases'
import {supplyCases} from './supply-cases'
physicsCases()
await supplyCases()
import {impactCases} from './impact-cases'
impactCases()
import {inspectionCases} from './inspection-cases'
inspectionCases()
import {canyonCases} from './canyon-cases'
canyonCases()
import {wallMoistureCases} from './wall-moisture-cases'
import {slabRunoffCases} from './slab-runoff-cases'
import {runoffSolverCases} from './runoff-solver-cases'
import {waterTargetCases} from './water-target-cases'
import {siteBufferCases} from './site-buffer-cases'
import {crewLadderGripCases} from './crew-ladder-grip-cases'
import {trowelLoadCases} from './trowel-load-cases'
import {armCases} from './arm-cases'
import {pvcStockCases} from './pvc-stock-cases'
import {stepClearanceCases} from './step-clearance-cases'
import {columnPoses} from './column-poses'
import {daySiteCases} from './day-site-cases'
import {crewSlideCases} from './crew-slide-cases'
import {crewFeedCases} from './crew-feed-cases'
import {crewMotionCases} from './crew-motion-cases'
import {crewWallCases} from './crew-wall-cases'
daySiteCases()
columnPoses()
stepClearanceCases()
pvcStockCases()
wallMoistureCases()
slabRunoffCases()
runoffSolverCases()
waterTargetCases()
siteBufferCases()
await crewLadderGripCases()
trowelLoadCases()
await armCases()
await crewSlideCases()
await crewFeedCases()
await crewMotionCases()
await crewWallCases()
import {freeBoxCases} from './free-box-cases'
freeBoxCases()
import {wallRayCases} from './wall-ray-cases'
wallRayCases()
import {crewCases} from './crew-cases'
crewCases()
import {sprayCases} from './spray-cases'
import {sprayPathCases} from './spray-path-cases'
sprayPathCases()
sprayCases()
import {sprayInstallCases} from './spray-install-cases'
sprayInstallCases()
import {clipboardSiteCases} from './clipboard-site-cases'
clipboardSiteCases()
import {dbCases} from './db-cases'
dbCases()
import {crewCommandCases} from './crew-command-cases'
import {orderDraftCases} from './order-draft-cases'
import {workDateCases} from './work-date-cases'
crewCommandCases()
orderDraftCases()
workDateCases()
import {floorPipeCases} from './floor-pipe-cases'
floorPipeCases()
import {crewPipeCases} from './crew-pipe-cases'
crewPipeCases()
import {mixerCases} from './mixer-cases'
mixerCases()
import * as T from 'three'
import {Work} from '../remake/work'
import {bedding} from '../remake/mortar'
import {Film} from '../remake/slurry'
import {initialPlan, finishedPlan, widthOf, checkPlan} from '../remake/plan'
import {exposed,existingCut} from '../remake/house/renovation'
import {survey, pipeZ, pipeRadius, route} from '../remake/route'

const wall=initialPlan.walls[0]
const points=initialPlan.outlets
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
assert.equal(checkPlan(initialPlan),'')
assert.equal(checkPlan(finishedPlan),'')
assert.ok(!initialPlan.finished&&finishedPlan.finished)
assert.notEqual(initialPlan.walls[0],finishedPlan.walls[0])
assert.ok(initialPlan.outlets.every(o=>o.wall===1))
assert.ok(finishedPlan.outlets.every(o=>o.wall!==1))
for(const x of [-1.77,-1.29,-.77,.99]){
  assert.ok(exposed(x,1.72)<0&&existingCut(x,1.72)>.03)
}
assert.equal(existingCut(0,.35),0)
console.log('Default construction and optional finished house have independent plans.')
assert.deepEqual(points.map(o=>route(o,wall).at(-1)!.y),[2.04,2.04])
for(const run of [-.57,0,.57]){
  const path=route({...points[0],run},wall)
  assert.ok(path.every(pt=>Math.abs(pt.x)<=wall.width/2-.028))
  assert.ok(Math.abs(path.at(-1)!.x-points[0].x-.014-run)<1e-8)
  assert.ok(path.every((p,i)=>!i||path[i-1].distanceTo(p)<.0041))
  assert.ok(path.every(p=>p.z+pipeRadius<0))
  const end=path.at(-1)!
  assert.ok(survey(path,(x,y)=>Math.hypot(x-end.x,y-end.y)<.004?.018:.06,true).fraction<1)
}
const legacy=route({x:0,y:1.32,gang:1,wall:1},wall)
assert.ok(Math.abs(legacy.at(-1)!.y-1.84)<1e-6)
console.log('Vertical, left, right and legacy chases. Terminal obstructions correctly stop installation.')
const depth=(x:number,y:number)=>.056+.008*Math.sin(x*117+y*64)
const compare=(a:number,b:number,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`)
for(const o of points){
  const path=route(o,wall)
  assert.ok(path.every(p=>p.z===pipeZ&&p.z+pipeRadius<0))
  assert.equal(survey(path,depth,true).fraction,1)
  const obstruction=path[42]
  assert.ok(survey(path,(x,y)=>Math.hypot(x-obstruction.x,y-obstruction.y)<.003?.019:.06,true).fraction<1)
  const shape=bedding(o,depth)
  const geo=shape.geometry,p=geo.getAttribute('position'),tri=geo.index!.array
  let longest=0
  for(let i=0;i<tri.length;i+=3)for(let k=0;k<3;k++){
    const a=tri[i+k],b=tri[i+(k+1)%3]
    assert.ok(Math.abs(p.getX(a))>widthOf(o)/2-.004||Math.abs(p.getY(a))>.033,'Casing blocked')
    if(p.getY(a)>.038)assert.ok(Math.abs(p.getX(a)-.014)>.0099,'Blocked pipe entry')
    const length=v().fromBufferAttribute(p,a).distanceTo(v().fromBufferAttribute(p,b))
    longest=Math.max(longest,length)
  }
  assert.ok(longest<.0055,'Stretched connection on the return')
  const film=new Film(shape,depth),start=film.aim(-widthOf(o)/2,0)
  assert.equal(film.litres,0)
  film.deposit(start.x,start.y,.5,1,0)
  film.tick(1/15)
  assert.ok(film.fraction>0&&film.fraction<.5)
  film.tick(.37)
  compare(film.fraction,.5)
  const left=film.save(),litres=film.litres
  film.tick(1.7)
  assert.notDeepEqual(left,film.save(),'Fresh mortar did not redistribute')
  compare(film.litres,litres,1e-8)
  const copy=new Film(bedding(o,depth),depth,film.fraction,film.save())
  compare(copy.litres,film.litres)
  const second=copy.aim(widthOf(o)/2,0)
  copy.deposit(second.x,second.y,.5,.93,.6)
  copy.tick(.8)
  assert.equal(copy.applying,false)
  assert.equal(copy.fraction,1)
  const full=copy.litres
  copy.rinse(.037,-.01,.18);copy.tick(.18)
  assert.ok(copy.litres<full&&copy.litres>0)
  copy.rinse(0,0,6);copy.tick(6)
  compare(copy.litres,0)
  console.log(o.gang+'G',tri.length/3,'triangles, longest edge',Math.round(longest*10000)/10,'mm. Dose, spread, retention, rinse, save and fit OK.')
}

// The production Work state machine, with an already cleared wall and
// deterministic tool poses. No DOM, WebGL or attached user input required.
const scene=new T.Scene(),root=new T.Group(),objects=new T.Group()
scene.add(root);root.add(objects)
const workWall={root,objects,spec:wall,body:{depthAt:depth}}
const world={scene,plan:initialPlan,walls:[workWall],camera:new T.PerspectiveCamera(),
  rig:{tipWorld:(a:T.Vector3)=>a.set(.15,1.10,.36)},ray:new T.Raycaster(),
  station:{servings:8,act:()=>null}}
const work=new Work(world as any,()=>{},()=>{})
work.toggleGuide()
let target=0
function frame(held=false,press=false,release=false){
  const o=points[target],pipe=work.jobs[target].pipe
  const p=v(o.x+(pipe?.014:0),o.y+(pipe?.13:0),0)
  world.camera.position.set(p.x,p.y,.55)
  work.sense({wall:workWall as any,local:p.clone(),world:p,distance:.55,back:false})
  work.update(1/60,held,press,release)
  work.afterPose()
}
function run(n:number){while(n-->0)frame()}
function act(tool:string,n:number){
  work.equip(tool);run(19)
  for(let i=0;i<n;i++)frame(true,i===0)
  frame(false,false,true)
}
for(target=0;target<2;target++){
  assert.equal(work.stage,2)
  act('box',4)
  assert.equal(work.stage,3)
  if(!target){
    act('trowel',33)
    work.equip('tape');run(65)
    assert.equal(work.jobs[0].mortar,0)
    assert.equal(world.station.servings,8)
  }
  for(const qty of [.5,1]){
    act('trowel',33)
    const before=work.jobs[target].mortar
    run(9)
    assert.equal(work.jobs[target].mortar,before,'Mortar applied before impact')
    run(57);compare(work.jobs[target].mortar,qty)
    assert.equal(work.casting,false)
  }
  assert.equal(work.stage,4)
  act('level',50);assert.equal(work.stage,5)
  work.equip('cutter');run(19)
  frame(true,true);assert.ok(work.cutPipe,'First tap must trigger a cut')
  frame(false,false,true);assert.equal(work.cutPipe,false)
  frame(true,true);assert.equal(work.cutPipe,false,'Reusing the same cut must not bring up more PVC')
  frame(false,false,true)
  assert.equal(work.stage,6)
  work.equip('spring');run(19)
  for(let n=0;n<36;n++){
    work.sense(null)
    work.update(1/60,true,n===0,false)
    assert.equal(work.bendPipe,0)
  }
  for(let n=0;n<12;n++)frame(true)
  assert.ok(!work.jobs[target].bent,'Holding away from a fitting must not pre-charge the bend')
  assert.ok(work.bendPipe>.4&&work.bendPipe<.5)
  frame(false,false,true)
  assert.equal(work.bendPipe,0);assert.equal(work.stage,6)
  for(let n=0;n<32;n++)frame(true,n===0)
  assert.equal(work.bendPipe,1)
  frame(false,false,true)
  assert.equal(work.bendPipe,0);assert.equal(work.stage,7)
  assert.ok(work.jobs[target].bent)
  run(3);assert.equal(work.bendPipe,0,'Aiming at a formed bend must not reload the pipe')
  act('spring',5);assert.equal(work.stage,8)
  act('trowel',33);run(90)
  assert.ok(work.jobs[target].secured)
  assert.deepEqual(work.supports.get(target)?.map(b=>b.fraction),[1,1,1])
}
assert.equal(work.done,true)
assert.equal(world.station.servings,2)
console.log('Both first fixes complete. Six loads, three supports per pipe, cancel and retry.')


// Real rendered triangles, both faces and the 52 cm close shot.
import {Masonry} from '../remake/masonry'
import {Bond,Surface} from '../remake/fracture'
import {HammerContact} from '../remake/contact'
const masonry=new Masonry(1.6,1.8,.20,913)
const fixture={root:new T.Group(),body:masonry,objects:new T.Group(),spec:{...wall,width:1.6,height:1.8,x:0,z:0}}
fixture.root.add(masonry.group,fixture.objects);fixture.root.updateMatrixWorld(true)
const camera=new T.PerspectiveCamera(65,1,.025,400),tip=v(.31,1.1,0)
const aimRay=new T.Raycaster()
const sight=()=>{
  aimRay.setFromCamera(new T.Vector2(),camera)
  const h=aimRay.intersectObject(masonry.group,true)[0]
  return h?{world:h.point,local:h.point.clone(),wall:fixture,distance:h.distance,back:camera.position.z<-.1}:null
}
const cam=(dist:number,angle:number,back:boolean)=>{
  tip.z=back?-.20:0
  camera.position.set(tip.x+Math.sin(angle)*dist,tip.y+.22*dist,tip.z+(back?-1:1)*Math.cos(angle)*dist)
  camera.lookAt(tip);camera.updateMatrixWorld()
}
let cases=0
for(const back of [false,true])for(const dist of [.26,.52,.73,1.05])for(const a of [-.65,0,.65]){
  cam(dist,a,back)
  const pose=new HammerContact(),hit=sight()
  assert.ok(hit)
  const rotation=camera.quaternion.clone()
  for(let i=0;i<32;i++)pose.solve(camera,[fixture],hit,1/60,true,.05,false,.785,0)
  assert.ok(pose.visible,'Hammer not visible')
  compare(camera.quaternion.angleTo(rotation),0)
  const atRest=pose.position.clone()
  pose.solve(camera,[fixture],hit,1/60,true,.05,false,.785,0)
  assert.ok(pose.position.distanceTo(atRest)<.0008,'Hammer oscillated on a stationary face')
  for(const sample of (pose as any).probes){
    const p=sample.p.clone().applyQuaternion(pose.rotation).add(pose.position).applyMatrix4(camera.matrixWorld)
    const gap=(back?-.20-p.z:p.z)+masonry.contactDepth(p.x,p.y,back)
    assert.ok(gap>=-.00005,'Probe inside a real brick')
  }
  cases++
}
console.log(cases,'close / angled / back hammer poses passed contact and camera stability tests.')

// In local tool space -Z is the direction from the chuck to the cutting
// edge. A world-space assertion catches the old reversed pitch and yaw even
// when the tip itself is correctly placed under the centre of the screen.
let directions=0
for(const back of [false,true])for(const distance of [.26,.53,.88,1.17]){
  const pose=new HammerContact()
  for(const yaw of [-55,-30,-5,0,5,30,55])for(const pitch of [-60,-30,-5,0,5,30,60]){
    const facing=back?-1:1
    const toRad=T.MathUtils.degToRad
    camera.rotation.set(toRad(pitch),(back?Math.PI:0)-toRad(yaw),0,'YXZ')
    const sightline=camera.getWorldDirection(v())
    if(Math.abs(sightline.z)*distance<.242)continue
    camera.position.copy(tip).setZ(back?-.20:0).addScaledVector(sightline,-distance)
    camera.updateMatrixWorld()
    const hit=sight()
    assert.ok(hit)
    const snapshot=camera.matrixWorld.clone()
    const id=[back,distance,yaw,pitch].join('/')
    // Reuse a single solver through reversals and changes in bit angle.
    const roll=directions%4*Math.PI/4
    for(const held of [false,true]){
      const contact=pose.solve(camera,[fixture],hit,.08,held,.05,false,roll,0)
      const axis=v(0,0,-1).applyQuaternion(pose.rotation).transformDirection(camera.matrixWorld)
      assert.ok(Math.abs(yaw)?axis.x*facing*yaw>0:Math.abs(axis.x)<1e-6,'Reversed yaw '+id)
      assert.ok(Math.abs(pitch)?axis.y*pitch>0:Math.abs(axis.y)<1e-6,'Reversed pitch '+id)
      assert.ok(axis.dot(sightline)>.957,'Excessive deviation '+id)
      assert.ok(camera.matrixWorld.equals(snapshot)&&pose.visible,'Camera or visibility '+id)
      assert.ok(contact&&!pose.blocked,'Lost blade contact '+id)
      assert.ok(Math.hypot(pose.position.x,pose.position.y)<.00001,'Off-centre strike '+id)
      const rear=v(0,0,1).applyQuaternion(pose.rotation)
      const viewX=rear.x/rear.z+pose.eyeOffset.x,viewY=rear.y/rear.z+pose.eyeOffset.y
      assert.ok(Math.hypot(viewX,viewY)>.15,'Chuck covers sight '+id)
      if(!pitch&&Math.abs(yaw)>=25)assert.ok(viewX*yaw<0,'Side lean '+id)
      if(!yaw&&Math.abs(pitch)>=25)assert.ok(viewY*pitch<0,'Vertical lean '+id)
      for(const sample of (pose as any).probes){
        const p=sample.p.clone().applyQuaternion(pose.rotation).add(pose.position).applyMatrix4(camera.matrixWorld)
        if(Math.abs(p.x)>.8||p.y<0||p.y>1.8)continue
        const gap=(back?-.20-p.z:p.z)+masonry.contactDepth(p.x,p.y,back)
        assert.ok(gap>=-.00005,'Angled hammer in brick '+id)
      }
      directions++
    }
  }
}
for(const tilt of [-1,0,1])for(const degrees of [-84,-30,-5,-1,1,5,30,84]){
  camera.rotation.set(T.MathUtils.degToRad(degrees),0,0,'YXZ')
  camera.updateMatrixWorld()
  const pose=new HammerContact()
  pose.solve(camera,[],null,1/60,false,.05,true,0,tilt)
  const axis=v(0,0,-1).applyQuaternion(pose.rotation).transformDirection(camera.matrixWorld)
  assert.ok(axis.y*degrees>0&&axis.z<0,'Manual trim reversed the aim')
}
console.log(directions,'front and rear hammer angles and 24 free-look trim checks passed.')
cam(.52,.12,false)
const manualWorld={...world,camera,plan:{...initialPlan,walls:[fixture.spec],outlets:[{...points[0],x:-.22}]},walls:[fixture],coat:{chip(){}}}
const free=new Work(manualWorld as any,()=>{},()=>{})
// Rotating an idle tool must never transfer an impact. Crossing the
// old 1.38 m threshold must not recenter from a different carry pose.
for(const distance of [1.29,1.30,1.31,1.37,1.381,1.39,1.56,2]){
  cam(distance,.12,false)
  const target=sight()
  for(let i=0;i<8;i++){
    free.roll=i*Math.PI/4
    free.sense(target,1/60,false)
    free.update(1/60,false,false,false)
    assert.equal(free.removed,0)
    assert.equal(free.hammer.position.x,0)
    assert.equal(free.hammer.position.y,0)
  }
}
cam(.52,.12,false)
free.sense(sight(),1/60,true)
camera.rotation.set(0,Math.PI,0,'YXZ');camera.updateMatrixWorld()
for(let i=0;i<60;i++){
  free.sense(null,1/60,true)
  free.update(1/60,true,false,false)
}
assert.equal(free.removed,0)
assert.ok(Math.abs(free.hammer.position.z+1.065)<.001,'Brace stuck after turning away')
free.cancel()
cam(.52,.12,false)
for(const marked of [false,true]){
  if(marked)free.toggleGuide()
  const yaw=camera.quaternion.clone(),removed=free.removed
  for(let i=0;i<66;i++){
    free.sense(sight(),1/60,true)
    assert.equal(free.aimed,-1,'Fixture must be away from any work order')
    free.update(1/60,true,i===0,false)
  }
  free.update(1/60,false,false,true)
  compare(camera.quaternion.angleTo(yaw),0)
  assert.ok(free.removed>removed,'Off-plan impact missed')
  tip.x+=.12;cam(.52,-.10,false)
}
console.log('Real off-plan brick destruction with guides on and off, camera remains still.')
// A separate thin scratch coat receives the first blow. The masonry
// behind it must survive until the next deliberate impact.
tip.set(-.42,.84,0);cam(.64,0,false)
let coated=true,flakes=0
Object.assign(fixture,{frontAt:()=>coated?.031:0})
manualWorld.coat.chip=()=>{coated=false;return true}
const emit=masonry.flake.bind(masonry)
masonry.flake=(...a)=>{flakes++;emit(...a)}
const before=masonry.serialize().blows
for(let i=0;i<32;i++)free.sense(sight(),1/60,false)
assert.equal(free.contact?.render,true)
free.update(1/60,true,true,false)
assert.equal(flakes,1)
assert.equal(masonry.serialize().blows,before)
free.update(1/60,false,false,true)
for(let i=0;i<32;i++){free.sense(sight(),1/60,false);free.update(1/60,false,false,false)}
assert.equal(free.contact?.render,false)
free.update(1/60,true,true,false)
assert.ok(masonry.serialize().blows>before)
console.log('First strike breaks render, second strike hits clay.')
masonry.dispose()

// Repeated cuts straddle two survey cell boundaries. Use a fresh Bond for
// each reference mesh and Three's original raycaster for both signed depths.
{
  const args=[.62,.44,.20,913] as const
  const body=new Masonry(...args),hot=new Bond(...args)
  const ray=new T.Raycaster(),samples=[[.124,.249],[.126,.251],[.114,.258],[.141,.244]]
  function surface(x:number,y:number,back:boolean){
    ray.set(v(x,y,back?-1:1),v(0,0,back?1:-1))
    const hit=ray.intersectObject(body.group,true)[0]
    assert.ok(hit)
    return hit.point
  }
  function depths(damaged=true){
    for(const [x,y] of samples){
      const front=-surface(x,y,false).z,rear=args[2]+surface(x,y,true).z
      compare(body.contactDepth(x,y,false),front,1e-8)
      compare(body.contactDepth(x,y,true),rear,1e-8)
      const survey=body.surveyDepth(x,y)
      if(damaged)compare(survey,front<.003?0:front,1e-8)
    }
  }
  function strike(back:boolean){
    const p=surface(.124,.249,back)
    let lost=0
    for(let n=0;n<4&&!lost;n++){
      lost=body.hit(p,.038,1)
      assert.equal(hot.hit(p,.038,1),lost)
    }
    assert.ok(lost>0)
    const fresh=new Bond(...args)
    fresh.restore(body.serialize())
    const [cached,reference]=[hot,fresh].map(b=>{
      const s=new Surface(b)
      s.patch(b.tileAt(p.x,p.y),true)
      return s.geometry()
    })
    for(const key of ['position','color','uv','normal']){
      assert.deepEqual(cached.attributes[key].array,reference.attributes[key].array,key)
    }
    assert.deepEqual(cached.index!.array,reference.index!.array)
    assert.deepEqual(cached.groups,reference.groups)
    cached.dispose();reference.dispose()
    depths()
  }
  depths(false);strike(false)
  const save=body.serialize(),savedDepth=body.surveyDepth(.124,.249)
  strike(true);strike(false)
  assert.notEqual(body.surveyDepth(.124,.249),savedDepth)
  body.restore(save);depths()
  compare(body.surveyDepth(.124,.249),savedDepth,1e-8)
  body.dispose()
  console.log('Cached fracture surfaces and front/back depth probes match fresh meshes and rays after cuts and reload.')
}

// Exercise the same placement pipeline on a rotated wall without any
// work order there, and reject solids at selection, installation and reload.
const spareSpec={...fixture.spec,id:99,x:1.75,z:1,yaw:-Math.PI/2}
const bareRoot=new T.Group(),bareObjects=new T.Group()
bareRoot.position.set(spareSpec.x,0,spareSpec.z);bareRoot.rotation.y=spareSpec.yaw
bareRoot.add(bareObjects);bareRoot.updateMatrixWorld(true)
let bridge=true
const spare={spec:spareSpec,root:bareRoot,objects:bareObjects,body:{
  contactDepth(x:number,y:number,back:boolean){
    const inCut=Math.abs(y-(back?.76:1.2))<.035&&Math.abs(x)<.42
    return inCut&&!(bridge&&Math.abs(x)<.04)?.055:0
  }
}}
const customWorld={...world,walls:[workWall,spare]}
const notices:string[]=[]
const custom=new Work(customWorld as any,msg=>notices.push(msg),()=>{})
const selectEnd=(x:number,back=false)=>{
  const y=back?.76:1.2,z=back?-.2+.055:-.055,local=v(x,y,z)
  const point=bareRoot.localToWorld(local.clone())
  world.camera.position.copy(bareRoot.localToWorld(v(x,y,back?-.8:.6)))
  const hit={wall:spare as any,local,world:point,distance:point.distanceTo(world.camera.position),back}
  custom.sense(hit)
  assert.equal(custom.aimed,-1)
  custom.update(.09,true,true,false)
  custom.update(.025,false,false,true)
}
custom.equip('pvc')
custom.update(.26,false,false,false)
selectEnd(-.38);selectEnd(.38)
assert.equal(custom.pvc.pipes.length,0)
assert.ok(custom.pvc.start)
bridge=false
selectEnd(.38)
assert.equal(custom.pvc.pipes.length,1)
assert.ok(!custom.pvc.start)
selectEnd(-.38,true);selectEnd(.38,true)
assert.equal(custom.pvc.pipes.length,2)
const savedLines=JSON.parse(JSON.stringify(custom.pvc.save()))
custom.pvc.restore(savedLines)
assert.deepEqual(custom.pvc.save(),savedLines)
for(const laid of custom.pvc.pipes){
  const pos=laid.path[Math.floor(laid.path.length*.5)]
  assert.ok(laid.wall.pipeDepth!(pos.x,pos.y,laid.back)<.0085)
}
for(const laid of custom.pvc.pipes){
  const skin=laid.group.children[0] as T.Mesh
  const p=skin.geometry.getAttribute('position')
  for(let k=0;k<p.count;k++){
    const d=laid.back?p.getZ(k)+.2:-p.getZ(k)
    assert.ok(d>=.00849&&d<=.02851)
    assert.ok(d<spare.body.contactDepth(p.getX(k),p.getY(k),laid.back))
  }
}
assert.match(custom.pvc.adjust(custom.contact),/lifted/)
assert.equal(custom.pvc.pipes.length,1)
bridge=true
custom.pvc.restore(savedLines)
assert.equal(custom.pvc.pipes.length,0)
assert.equal(custom.removed,0)
assert.ok(custom.jobs.every(j=>!j.pipe&&!j.placed))
console.log('Unmarked rotated wall: interrupted chase, retry, both faces, seating, independent saves, lift and obstruction on restore passed.')
