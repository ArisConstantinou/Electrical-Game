import assert from 'node:assert/strict'
import * as T from 'three'
import {Dressing} from '../remake/dressing'
import {Physics} from '../remake/physics'
import {initialPlan,Player,type Solid} from '../remake/plan'
import {blockedStep} from '../remake/step-clearance'
import {Offcuts} from '../remake/offcuts'
import {Masonry} from '../remake/masonry'
import {Throws} from '../remake/slurry'

function close(x:number,y:number,tolerance=1e-5){
  assert.ok(Math.abs(x-y)<tolerance,`${x} differs from ${y}`)
}

export function physicsCases(){
  const scene=new T.Scene()
  const dressing=new Dressing(scene)
  const {solids}=dressing
  try{
    // Test the actual batched geometry, including the stock's hollow ends.
    const plastic=dressing.fixedRoot.getObjectByName('Cut PVC, tape and rubber') as T.Mesh
    const pieces:T.Box3[]=plastic.userData.pieces.map((p:{box:T.Box3})=>p.box)
    const sticks=pieces.filter(b=>b.max.z-b.min.z>2.99)
    assert.equal(sticks.length,8,'Eight full-length horizontal pipes')
    const stock=solids.filter(b=>b.d>=2.99)
    assert.equal(stock.length,1)
    const b=stock[0]
    assert.ok(b.top<.04&&b.bearing)
    const wraps=pieces.filter(g=>g.min.x>b.x-.11&&g.max.x-g.min.x>.2&&Math.abs(g.min.y)<1e-5)
    assert.equal(wraps.length,3,'Three bands physically touch the floor')
    for(const g of sticks){
      close(g.min.z,b.z-b.d/2);close(g.max.z,b.z+b.d/2)
      assert.ok(g.min.y>=0&&g.min.y<.002&&g.max.y<=b.top+.0001)
      assert.ok(g.min.x>=b.x-b.w/2&&g.max.x<=b.x+b.w/2)
    }
    assert.ok(solids.every(b=>b.top<.4),'No tall obstacle remains in window')
    for(const child of dressing.fixedRoot.children){
      if(!(child instanceof T.Mesh)||!child.userData.pieces)continue
      child.geometry.computeBoundingBox()
      assert.ok(child.geometry.boundingBox!.min.y>-.0002,child.name+' sinks through floor')
    }
    for(const o of initialPlan.outlets){
      const step={x:o.x,z:-2.06,top:.78,w:.54,d:.70}
      assert.equal(blockedStep(step,initialPlan,solids),undefined,'Platform access at '+o.x)
    }
    const p=new Player()
    p.x=1.81;p.z=-2.2
    let peak=0
    for(let i=0;i<38;i++){
      p.step(1/120,0,1,false,false,false,initialPlan,solids,()=>0)
      peak=Math.max(peak,p.y)
    }
    close(peak,b.top);assert.ok(p.x<=2.17+.00001)
    // Walking among the real props must not lift the player over every
    // scrap before a foot can reach it.
    const scraps=new Offcuts(scene,new Physics(initialPlan,solids,()=>0).frame(),true)
    const start=scraps.state()
    p.reset(initialPlan)
    p.x=start[1].x-.38;p.z=start[1].z
    scraps.update(1/60,p)
    for(let i=0;i<14;i++){
      for(let j=0;j<2;j++)p.step(1/120,0,1,false,false,false,initialPlan,solids,()=>0)
      scraps.update(1/60,p)
    }
    const moved=scraps.state()
    assert.ok(moved.every((b,i)=>Math.hypot(b.x-start[i].x,b.z-start[i].z)>.025))
    for(let i=0;i<150;i++)scraps.update(1/60,p)
    assert.ok(scraps.state().every(b=>b.rest))
    scraps.dispose()
  }finally{dressing.dispose()}

  const plan={...initialPlan,walls:[]}
  const deck:Solid={x:1,z:2,yaw:Math.PI/2,w:.54,d:.7,top:.78,platform:true}
  const supports=[deck]
  const space=new Physics(plan,supports,(x,z)=>x<0?-.2:z>3?.014:0)
  const contact=space.frame()
  const pos=new T.Vector3(1,.77,2.2),vel=new T.Vector3(0,-2,0)
  close(contact.hit(pos,vel,.01,.01,.79),.78)
  pos.set(1,.3,2)
  close(contact.hit(pos,vel,.01,.01,.3),0)
  pos.set(1.20,.77,2)
  close(contact.hit(pos,vel,.01,.01,.79),0)
  const local=space.frame({...initialPlan.walls[0],x:1,z:2,yaw:Math.PI/2})
  pos.set(0,.77,0)
  close(local.hit(pos,vel,.01,.01,.79),.78)
  pos.set(0,0,-1.2)
  close(local.hit(pos,vel,.01,.01,.001),-.2)
  const wall=new Physics(initialPlan,[],()=>0).frame()
  pos.set(2.396,1,-2.36);vel.set(2,-1,.3)
  wall.hit(pos,vel,.01,.01,1)
  close(pos.x,2.39);assert.ok(vel.x<0)
  pos.set(2.396,1,-1.3);vel.set(2,-1,.3)
  wall.hit(pos,vel,.01,.01,1)
  assert.ok(vel.x>0,'An open window remains open')

  const diagonal={...initialPlan.walls[0],x:0,z:0,yaw:Math.PI/4}
  const rear=new Physics({...plan,walls:[diagonal]},[],()=>0).frame()
  const u=Math.SQRT1_2
  pos.set(-.205*u,1,-.205*u);vel.set(u,0,u)
  rear.hit(pos,vel,.01,.01,1)
  close(pos.x,-.21*u);close(pos.z,-.21*u);close(vel.x,-.2*u)
  const ledge=new Physics(plan,[{x:-.106,z:0,w:.2,d:.2,base:-.2,top:.2,bearing:true}],x=>x<0?-.2:0).frame()
  pos.set(-.004,.005,0);vel.set(-.1,0,0)
  close(ledge.hit(pos,vel,.01,.01,-.005),0)
  close(pos.x,.004)
  const coil=new Physics(plan,[{x:0,z:0,w:.60,d:.60,hole:.196,top:.081,bearing:true}],()=>0).frame()
  pos.set(0,.071,0);vel.set(0,-1,0)
  close(coil.hit(pos,vel,.01,.01,.09),0)
  pos.x=.246
  close(coil.hit(pos,vel,.01,.01,.09),.081)

  const actor=new Player()
  actor.x=3;actor.z=3
  const tip=new T.Mesh()
  tip.position.set(1,1.52,2)
  const run=(rate:number)=>{
    const pieces=new Offcuts(scene,contact,false)
    pieces.detach(tip)
    for(let i=0;i<rate*2;i++)pieces.update(1/rate,actor)
    const [state]=pieces.state()
    pieces.dispose()
    return state
  }
  const a=run(30),b=run(60),c=run(120)
  assert.ok(a.rest&&b.rest&&c.rest)
  close(a.y,.79,.0001);close(a.y,b.y);close(a.x,c.x)
  const pieces=new Offcuts(scene,contact,false)
  pieces.detach(tip)
  for(let i=0;i<240;i++)pieces.update(1/120,actor)
  deck.x=1.8;space.sync()
  pieces.update(1/30,actor)
  assert.ok(pieces.state()[0].y<.79,'An in-place platform move wakes a sleeping offcut')
  pos.set(1.8,.74,2)
  close(contact.hit(pos,vel,.01,.01,.79),.78)
  supports.length=0;space.sync()
  close(contact.hit(pos,vel,.01,.01,.79),0)
  for(let i=0;i<240;i++)pieces.update(1/120,actor)
  close(pieces.state()[0].y,.01,.0001)
  const start=pieces.state()[0]
  actor.x=start.x-.35;actor.z=start.z
  for(let i=0;i<24;i++){actor.x+=.025;pieces.update(1/120,actor)}
  assert.ok(pieces.state()[0].x>start.x+.09,'A walking boot moves loose PVC')
  for(let i=0;i<50;i++)pieces.detach(tip)
  assert.equal(pieces.state().length,32)
  pieces.dispose()
  assert.equal(scene.children.length,0)
  const tubes=new Offcuts(scene,contact,true)
  const model=new T.Group()
  const initial=tubes.state()
  model.position.set(initial[0].x+.312,0,initial[0].z)
  tubes.update(1/60,actor,[{model}])
  for(let i=0;i<24;i++){
    model.position.x-=.024
    tubes.update(1/120,actor,[{model}])
  }
  const touched=tubes.state()
  assert.ok(touched[0].x<initial[0].x-.038&&touched[1].x<initial[1].x,'A boot can set both pipes rolling')
  for(let i=0;i<240;i++)tubes.update(1/120,actor)
  assert.ok(tubes.state().every(b=>b.rest))
  tubes.dispose()
  const twin=new Offcuts(scene,contact,false)
  tip.rotation.x=Math.PI/2
  twin.detach(tip);twin.detach(tip)
  for(let i=0;i<270;i++){
    twin.update(1/120,actor)
    if(i<240)continue
    const [u,v]=twin.state()
    assert.ok(u.rest&&v.rest)
    assert.ok(Math.hypot(u.x-v.x,u.z-v.z)>.0199,'Two coincident cut ends must separate')
  }
  twin.dispose()
  tip.geometry.dispose();(tip.material as T.Material).dispose()

  const mortar=new Throws()
  mortar.contacts=contact
  mortar.splash(new T.Vector3(-3,.74,0),new T.Vector3(0,1,0),8,.5)
  for(let i=0;i<120;i++)mortar.tick(1/60)
  const spots=mortar.root.children[0] as T.InstancedMesh,m=new T.Matrix4()
  assert.equal(spots.count,8)
  for(let i=0;i<spots.count;i++){
    spots.getMatrixAt(i,m)
    close(m.elements[13],-.2,.001)
  }
  mortar.clear()
  const body=new Masonry(.62,.44,.2,913)
  try{
    const w={...initialPlan.walls[0],x:-3,z:0,yaw:Math.PI/2}
    body.contacts=space.frame(w)
    const p=new T.Vector3(.12,.12,-body.contactDepth(.12,.12,false))
    const d=new T.Vector3(.574,0,-.819).normalize()
    for(let i=0;i<3;i++)body.hit(p,.038,1,d)
    body.flake(new T.Vector3(0,.35,0),.032,.00004)
    for(let i=0;i<180;i++)body.update(1/60)
    const shards=body.group.getObjectByName('Fired clay and joint fragments') as T.InstancedMesh
    assert.ok(shards.count>0)
    for(let i=0;i<shards.count;i++){
      shards.getMatrixAt(i,m)
      const g=shards.geometry.attributes.position
      let min=Infinity
      for(let j=0;j<g.count;j++)min=Math.min(min,new T.Vector3().fromBufferAttribute(g,j).applyMatrix4(m).y)
      close(min,-.2,.0001)
    }
    const shadows=body.group.getObjectByName('Ambient contact · broken faces') as T.InstancedMesh
    assert.ok(shadows.count>0)
    shadows.getMatrixAt(0,m)
    close(m.elements[13],-.199)
  }finally{body.dispose()}
  console.log('Physics passed: stock mesh, walkover, walls, deck removal, PVC cuts, impacts and terrain.')
}
