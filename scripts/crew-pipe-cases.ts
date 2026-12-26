import assert from 'node:assert/strict'
import * as T from 'three'
import {crewLead} from '../remake/crew-pipe'
import {initialPlan} from '../remake/plan'
import {ports} from '../remake/ports'
import type {World,Wall,Aim} from '../remake/world'
import {Work} from '../remake/work'

// Intentionally leave a shorter path between the boxes open too. A crew
// installation must follow the spray bend, not the shortest excavated route.
function bent(back:boolean){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),root=new T.Group(),objects=new T.Group()
  const spec={...initialPlan.walls[0],x:.5,z:-1,yaw:.7}
  root.rotation.y=spec.yaw;root.position.set(spec.x,0,spec.z)
  scene.add(root);root.add(objects);root.updateMatrixWorld(true)
  let blocked=true
  const contactDepth=(x:number,y:number,face:boolean)=>{
    if(back!==face)return 0
    return blocked&&Math.hypot(x+.42,y-1.11)<.009?.008:.053
  }
  const body={contactDepth,depthAt:(x:number,y:number)=>contactDepth(x,y,false)}
  const wall={root,objects,spec,body} as unknown as Wall
  const station={servings:1}
  const world={scene,camera,station,walls:[wall],plan:{...initialPlan,walls:[spec]},ray:new T.Raycaster()}
  const work=new Work(world as unknown as World,()=>{},()=>{})
  const aim=(x:number,y:number):Aim=>{
    const local=new T.Vector3(x,y,back?-spec.depth:0)
    return {wall,local,world:root.localToWorld(local.clone()),distance:.65,back}
  }
  const path=[-.42,.67,-.42,1.11,.32,1.11]
  for(const [x,y,gang] of [[-.42,.67,1],[.32,1.11,2]] as const){
    const lead=crewLead(wall,back,path,{x,y,gang},gang===2)
    assert.ok(lead.length>4)
    work.boxes.gang=gang
    assert.match(work.boxes.place(aim(x,y)),/seated/)
  }
  work.pvc.place(aim(-.72,.87))
  const marker=work.pvc.start
  assert.ok(marker)
  const attempt=()=>work.pvc.seatCrew(wall,back,path,1,2)
  const issue=attempt()
  assert.ok(issue.problem&&Math.hypot(issue.problem.x+.42,issue.problem.y-1.11)<.009)
  assert.equal(work.pvc.pipes.length,0)
  blocked=false
  const {pipe,error}=attempt()
  assert.ok(pipe,error)
  assert.equal(work.pvc.start,marker,'Crew moved the player’s pipe marker')
  assert.ok(pipe.path.some(p=>Math.hypot(p.x+.42,p.y-1.11)<.012),'Sprayed bend skipped')
  for(const [i,box] of work.boxes.items.entries()){
    const link=pipe.links[i]
    assert.equal(link?.box,box.id)
    const port=ports(box).find(p=>p.link.port===link?.port)
    assert.ok(port&&port.tip.distanceTo(pipe.path[i?pipe.path.length-1:0])<1e-6)
  }
  const from=root.localToWorld(new T.Vector3(-.2,.9,back?-.55:.4))
  const beds=()=>pipe.group.children.filter(c=>c.name.includes('bedding'))
  for(let i=1;i<=8;i++){
    work.pvc.tick(.05,true)
    assert.equal(beds().length,Math.min(i,3))
    assert.ok(beds().every(c=>!c.visible))
  }
  assert.ok(work.pvc.secureCrew(pipe.id,from))
  assert.equal(beds().length,3)
  assert.ok(work.pvc.crewApplying(pipe.id)&&!pipe.secured)
  assert.equal(work.pvc.secureCrew(pipe.id,from),false)
  assert.equal(station.servings,0)
  for(let i=0;i<60;i++){work.throws.tick(.05);work.pvc.tick(.05,true)}
  assert.ok(pipe.secured&&!work.pvc.settling)
  const saved=JSON.parse(JSON.stringify(work.pvc.save()))
  work.pvc.restore(saved)
  assert.deepEqual(work.pvc.save(),saved)
  assert.ok(work.pvc.pipes[0].group.children.some(c=>c.visible&&c.name.includes('bedding')))
  work.pvc.restore();work.boxes.restore()
}

export function crewPipeCases(){
  bent(false);bent(true)
  console.log('Crew PVC follows the sprayed bend, checks obstructions and preserves box ports, player markers and mortar on both faces.')
}
