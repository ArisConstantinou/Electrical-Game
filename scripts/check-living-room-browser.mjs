// Pass an existing Playwright Chromium instance. No server, second port,
// persistent profile or screenshots are created. The context owns all saves.
import assert from 'node:assert/strict'
const base='http://127.0.0.1:5365/Electrical-Game/'
// Playwright may return arrays from another JavaScript realm.
const same=(actual,expected,why)=>assert.equal(JSON.stringify(actual),JSON.stringify(expected),why)
const id=k=>'#watch [data-id="'+k+'"]'

// Measure actual tyre vertices, including sections copied from the shared
// chassis batch. An axle pivot alone cannot detect a rotating foot bracket.
function inspectWheels(){
  const w=siteTest.world,V=w.camera.position.constructor
  const scene=w.scene,v=new V(),errors=[]
  for(const t of [177.95,178.77,180.10,181.95,183.34,185.95,188.26,189.3,180.10]){
    window.seekSite(t)
    advanceTime(0)
    const axle=scene.getObjectByName('Mixer · axle centre').getWorldPosition(new V())
    const tyres=['left','right'].map(k=>scene.getObjectByName('Mixer · '+k+' tyre'))
    for(const tyre of tyres){
      const o=tyre.getWorldPosition(new V())
      let floor=1,radius=0
      tyre.traverseVisible(m=>{
        if(!m.isMesh)return
        const a=m.geometry.attributes.position
        for(let i=0;i<a.count;i++){
          v.fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld)
          floor=Math.min(floor,v.y)
          radius=Math.max(radius,o.distanceTo(v))
        }
      })
      if(Math.abs(o.y-.128)>.0001||Math.abs(o.distanceTo(axle)-.312)>.0001||
        Math.abs(floor)>.001||radius>.131)errors.push({t,name:tyre.name,floor,radius})
    }
  }
  return errors
}

// Cast down from deformed boot vertices onto the actual indexed tubes.
// Include edge landings, both feet, all three actors and a raised crossing.
function inspectSoles(times){
  const w=siteTest.world,V=w.camera.position.constructor
  const samples=[]
  for(const t of times){
    window.seekSite(t)
    advanceTime(0)
    const s=siteTest.state(),v=new V()
    for(const [k,worker] of s.apprentices.entries())for(const [i,foot] of worker.feet.entries()){
      if(foot.lift>1e-5||foot.grade<.001||foot.grade>.051)continue
      const op=w.crew.operators[k],ankle=op.feet[i].boot.bone.getWorldPosition(new V())
      const a=foot.yaw-(i?1:-1)*.12,c=Math.cos(a),r=Math.sin(a)
      const tread=[]
      let sole=1,gap=1,under=0
      op.model.traverse(m=>{
        if(!m.isSkinnedMesh)return
        for(let j=0;j<m.geometry.attributes.position.count;j++){
          m.getVertexPosition(j,v).applyMatrix4(m.matrixWorld)
          if(v.y>ankle.y-.077)continue
          const x=v.x-ankle.x,z=v.z-ankle.z
          if(Math.abs(x*c-z*r)>.11||Math.abs(x*r+z*c)>.263)continue
          sole=Math.min(sole,v.y)
          tread.push(v.clone())
        }
      })
      const ray=new w.ray.constructor(new V(),new V(0,-1,0),0,.095),segments=[]
      w.scene.traverseVisible(m=>{
        if(m.name!=='20 mm PVC · open bore')return
        const attr=m.geometry.attributes.position
        const vs=[new V(),new V(),new V()],ix=m.geometry.getIndex().array
        for(let j=0;j<ix.length;j+=3){
          for(let k=0;k<3;k++)vs[k].fromBufferAttribute(attr,ix[j+k]).applyMatrix4(m.matrixWorld)
          if(vs.every(v=>v.y>.09)||vs.every(v=>v.x-ankle.x<-.3)||vs.every(v=>v.x-ankle.x>.3)||vs.every(v=>v.z-ankle.z<-.3)||vs.every(v=>v.z-ankle.z>.3))continue
          segments.push(vs.map(p=>p.clone()))
        }
      })
      for(const pt of tread){
        ray.ray.origin.set(pt.x,.105,pt.z)
        for(const [a,b,c] of segments){
          if(!ray.ray.intersectTriangle(a,b,c,false,v))continue
          gap=Math.min(gap,pt.y-v.y)
          under=Math.max(under,v.y)
        }
      }
      samples.push({t,worker:k,foot:i,grade:foot.grade,sole,gap,under})
    }
  }
  return samples
}

// Compare the socket mouth and the plain end of the two rendered lengths.
// Positive means an open gap. Negative means the spigot is inside the bell.
function inspectReturn(){
  const w=siteTest.world,V=w.camera.position.constructor
  function mouth(id,end){
    const mesh=w.scene.getObjectByName('S10 return · '+id).children[0]
    const positions=mesh.geometry.attributes.position
    const n=48,from=end?positions.count-4*n:positions.count-8*n
    const centre=new V(),v=new V()
    let radius=0
    for(let i=0;i<n;i++)centre.add(v.fromBufferAttribute(positions,from+i))
    centre.divideScalar(n)
    for(let i=0;i<4*n;i++)radius=Math.max(radius,v.fromBufferAttribute(positions,from+i).distanceTo(centre))
    return {centre:centre.applyMatrix4(mesh.matrixWorld),radius}
  }
  let axis
  return [307.46,308.97,309.92,307.46].map(t=>{
    window.seekSite(t)
    advanceTime(0)
    const a=mouth('factory bell',true),b=mouth('spigot',false)
    const d=b.centre.clone().sub(a.centre)
    axis??=d.clone().normalize()
    return {gap:1000*d.dot(axis),bell:a.radius,plain:b.radius,y:a.centre.y}
  })
}
function inspectFaces(){
  const w=siteTest.world,V=w.camera.position.constructor
  const scene=w.scene.getObjectByName('Living room · independent first fix')
  return siteTest.state().fixtures.map(f=>{
    const location=new V().fromArray(f.centre)
    const box=scene.children.find(o=>o.visible&&o.position.distanceTo(location)<1e-6&&
      (o.name.startsWith('First fix ·')||o.name.startsWith('DB-01 ·')))
    const wall=w.walls.find(o=>o.spec.id===f.wall)
    const v=new V(),inverse=wall.root.matrixWorld.clone().invert()
    let face=-1
    box.traverseVisible(m=>{
      if(!m.isMesh)return
      const a=m.geometry.attributes.position
      for(let i=0;i<a.count;i++){
        v.fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld).applyMatrix4(inverse)
        face=Math.max(face,f.back?-wall.spec.depth-v.z:v.z)
      }
    })
    return face
  })
}

function inspectBoard(){
  const w=siteTest.world,V=w.camera.position.constructor
  const mark=siteTest.state().fixtures[0],wall=w.walls.find(a=>a.spec.id===mark.wall)
  const local=wall.root.worldToLocal(new V().fromArray(mark.centre)),lastContact=19.99
  const heights=[1.5615,1.3125,2.8*9/25.5,2.8*6/25.5,2.8*3/25.5,0]
  const at=(t,bay=4)=>{
    siteTest.watch.seek(t);advanceTime(0)
    const tip=wall.root.worldToLocal(w.crew.operators[0].hands.edge.clone())
    const open=(u,y)=>wall.body.contactDepth(local.x+u,y,false)>.037&&wall.frontAt(local.x+u,y)<.001
    const width=y=>Array.from({length:21},(_,j)=>open((.1*j-1)*.215,y)?'1':'0').join('')
    const high=heights[bay],low=heights[bay+1]
    return {x:tip.x-local.x,y:tip.y,z:tip.z,mask:width((high+low)*.5),marks:siteTest.state().marks[0],
      next:low?width(low-.057):null,
      full:t===lastContact?Array.from({length:78},(_,i)=>width(.003+i*.020)).every(row=>!row.includes('0')):undefined}
  }
  // Inspect the actual blade and masonry on all three passes per bay.
  const row=i=>{
    const sample=u=>at(3.06+(i+u)*16.88/14.65,Math.floor(i/3))
    return {start:sample(.001),mid:sample(.325),end:sample(.65001),lift:i<14?sample(.825):null}
  }
  const rows=Array.from({length:15},(_,i)=>row(i))
  return {rows,finish:at(lastContact),rewind:row(4),again:at(lastContact)}
}

function inspectClay(){
  const w=siteTest.world,V=w.camera.position.constructor
  const mesh=w.scene.getObjectByName('Broken bricks · clay faces and webs')
  const pieces=mesh.userData.pieces,db=pieces.filter(p=>p.site===0)
  const big=db.slice().sort((a,b)=>a.at-b.at).find(p=>p.size.x>.14&&p.size.y>.08&&p.size.z>.04)
  const tray=w.scene.getObjectByName('ready-mortar-wheelbarrow'),mat=w.camera.matrix.clone()
  const {start,end}=siteTest.state().brickCleanup
  const span=end-start
  const at=t=>{
    siteTest.watch.seek(t);advanceTime(0)
    const shown=pieces.filter(p=>mesh.getVisibleAt(p.index))
    const pos=p=>{mesh.getMatrixAt(p.index,mat);return new V().setFromMatrixPosition(mat).applyMatrix4(mesh.matrixWorld)}
    const visible=mesh.getVisibleAt(big.index),v=visible?pos(big):new V()
    return {visible,count:shown.length,db:shown.filter(p=>!p.site).length,y:v.y,x:v.x,z:v.z,
      loaded:siteTest.state().brickCleanup.loaded,
      swept:siteTest.state().apprentices.some(a=>a.action==='sweep'),
      cart:shown.filter(p=>{
        const {x,y,z}=tray.worldToLocal(pos(p))
        return y>.40&&y<.71&&Math.abs(z)<.43&&Math.abs(x)<.32
      }).length}
  }
  // Test the steep shaft against oriented chip bounds while the
  // cutter lifts off the last courses and crosses the floor.
  let clearance=Infinity
  for(const time of [...db.map(p=>p.at+.05),17.57,17.713,18.86,19.04,19.08,19.12,19.17,19.56,19.66]){
    siteTest.watch.seek(time);advanceTime(0)
    const h=w.crew.operators[0].hands,shaft=h.active.root.matrixWorld
    for(const piece of db){
      // During the initial impact the blade is in contact with this piece.
      if(time<piece.at+.04||!mesh.getVisibleAt(piece.index))continue
      mesh.getMatrixAt(piece.index,mat)
      mat.premultiply(mesh.matrixWorld).invert()
      const origin=h.edge.clone().applyMatrix4(mat)
      const axis=new V(0,0,1).transformDirection(shaft).transformDirection(mat)
      const {x,y,z}=piece.size
      for(let d=0;d<.30;d+=.005){
        const p=origin.clone().addScaledVector(axis,d)
        clearance=Math.min(clearance,Math.hypot(Math.max(0,Math.abs(p.x)-x*.5),
          Math.max(0,Math.abs(p.y)-y*.5),Math.max(0,Math.abs(p.z)-z*.5)))
      }
    }
  }
  return {clearance,sites:new Set(pieces.map(p=>p.site)).size,frames:[
    2.99,big.at-.001,big.at+.01,big.at+.25,22,start,big.release-.28,big.release+.19,
    end,span+171.24,span+198.91,big.release+.19,big.release-.28,big.at+.25,22,2.99
  ].map(at)}
}

// Check the scene itself. A timeline label cannot show whether a
// stationary pan is sliding, or a drum tip has a corresponding crank.
function inspectWork(){
  const w=siteTest.world,V=w.camera.position.constructor
  const get=n=>w.scene.getObjectByName(n),pos=m=>m.getWorldPosition(new V()).toArray()
  const at=t=>{window.seekSite(t);advanceTime(0);return siteTest.state()}
  at(0)
  const guideFaces=[]
  w.scene.traverseVisible(o=>{
    if(!/^Wall \d+ · (key coat|levelling coat|ruled face)$/.test(o.name))return
    const wall=w.walls.find(a=>a.spec.id===Number(o.name.split(' ')[1]))
    const a=o.geometry.attributes.position
    let lo=Infinity,hi=-Infinity
    for(let i=0;i<a.count;i++){lo=Math.min(lo,a.getY(i));hi=Math.max(hi,a.getY(i))}
    guideFaces.push({lo,hi,top:wall.spec.height,full:o.geometry.drawRange.count>=o.geometry.index.count})
  })
  const spill=get('Wet batch · transfer to wheelbarrow'),cart=get('Materials · four caster platform')
  const wheel=get('Mixer · handwheel'),drum=get('Powered drum')
  const loading=[14.5,18.3,26.8,29.3,30.23,31.25,32,33.35,34.2,36,32,29.3,33.85].map(t=>{
    const f=at(t),operator=w.crew.operators[2]
    const onWheel=h=>wheel.worldToLocal(operator.model.localToWorld(h.gripCentre.clone()))
    const grip=f.mixer.engaged?Math.max(
      onWheel(operator.hands.right).distanceTo(new V(.049,-.082,-.167)),
      onWheel(operator.hands.left).distanceTo(new V(0,.082,.167))):null
    const wrists=f.mixer.engaged?[operator.hands.right,operator.hands.left].map(h=>{
      const q=h.hand.quaternion.clone().multiply(h.handNeutral)
      const point=o=>o.getWorldPosition(new V())
      const palm=point(h.hand),finger=point(h.hand.children[1])
      const degrees=180/Math.PI
      return {roll:2*Math.atan2(Math.abs(q.y),Math.abs(q.w))*degrees,
        bend:h.rest.angleTo(h.hand.quaternion)*degrees,
        deviation:palm.clone().sub(point(h.fore)).angleTo(finger.sub(palm))*degrees,
        gap:operator.model.worldToLocal(palm).distanceTo(h.wrist)}
    }):[]
    const crank=wheel.localToWorld(new V(.049,-.082,-.167)).sub(wheel.getWorldPosition(new V()))
    const axis=new V(0,1,0).transformDirection(drum.matrixWorld)
    return {t,wrists,action:f.apprentices[2].action,tilt:drum.rotation.x,turn:wheel.rotation.x,station:pos(cart),grip,
      crankHeight:crank.y,mouth:axis.z,
      pour:spill.visible,litres:f.litres,axle:f.mixer.axle}
  })
  const wall=w.walls.find(a=>a.spec.id===8)
  const bore=[93,95.5,98,93,98].map(t=>{
    const f=at(t)
    return {action:f.apprentices[1].action,bored:f.bored,plaster:wall.frontAt(.126,.012),
      cut:wall.body.contactDepth(.126,.012,false),intact:wall.body.contactDepth(.126,.5,false)}
  })
  const pan=get('Dustpan · 1'),head=get('Broom · 1'),load=get('Pan contents · 1'),bin=get('Discarded rubble · 1')
  const work=[167.08,167.52,168.83,169.5,170.8,171.7,172.64,173.28,168.83].map(t=>{
    const s=at(t)
    return {t,action:s.apprentices[1].action,pan:pos(pan),broom:pos(head),angle:pan.rotation.z,load:load.count,bin:bin.count}
  })
  // Probe the actual cutting edge on the last blow, including the two
  // window bays where the normal shift stores a bundle and a tool bag.
  const bits=[]
  for(const [id,ends] of [[0,[20,27.6,36.08,47.25,55.3,65.8,85.2,102.75]],
    [1,[9.4,18,26.05,34.4,43.4,51.4,61.2,69.5,87.45]]]){
    for(const end of ends){
      const f=at(end-.005),q=w.crew.operators[id]
      bits.push({end,action:f.apprentices[id].action,goal:q.order?.target.y,height:q.hands.edge.y})
    }
  }
  return {loading,work,guideFaces,bore,bits}
}

function inspectBarrowRound(){
  const w=siteTest.world,V=w.camera.position.constructor
  const mesh=w.scene.getObjectByName('Broken bricks · clay faces and webs')
  const pieces=mesh.userData.pieces.slice().sort((a,b)=>a.release-b.release)
  const tray=w.scene.getObjectByName('ready-mortar-wheelbarrow')
  const mat=mesh.matrix.clone(),at=t=>{siteTest.watch.seek(t);advanceTime(0);return siteTest.state()}
  const point=f=>{mesh.getMatrixAt(f.index,mat);return new V().setFromMatrixPosition(mat).applyMatrix4(mesh.matrixWorld)}
  const draw=w.draw,counts=[],stops=new Map()
  w.draw=()=>w.scene.updateMatrixWorld(true)
  let furthest=0,walk=0,moving=0,gap=0
  try{
    for(const f of pieces){
      const a=at(f.lift-.01),p=point(f),cart=tray.getWorldPosition(new V())
      const b=at(f.release),c=at(f.land)
      if(!Number.isFinite(f.land)||f.land<=f.release)throw Error('Missing impact')
      const u=a.apprentices[f.worker],v=b.apprentices[f.worker]
      walk=Math.max(walk,Math.hypot(u.x-v.x,u.z-v.z))
      furthest=Math.max(furthest,Math.hypot(p.x-cart.x,p.z-cart.z))
      for(const row of [a,b,c]){
        const turn=row.brickCleanup.cart
        if(turn.lift||Math.hypot(cart.x-turn.x,cart.z-turn.z)>.001)throw Error('Moved while loading '+f.index)
      }
      if(!stops.has(f.bay))stops.set(f.bay,cart)
      else if(stops.get(f.bay).distanceTo(cart)>.001)throw Error('Moved between throws')
      counts[f.bay]=(counts[f.bay]||0)+1
    }
    const {start,end}=siteTest.state().brickCleanup
    for(let t=start;t<end;t+=.1){
      let state=at(t)
      const r=state.brickCleanup.cart
      if(r.lift>.01){
        const op=w.crew.operators[2]
        if(state.apprentices[2].action!=='barrow')throw Error('No driver')
        for(const h of [op.hands.right,op.hands.left]){
          const target=op.model.localToWorld(h.wrist.clone())
          gap=Math.max(gap,target.distanceTo(h.hand.getWorldPosition(new V())))
        }
        moving++
      }
      for(const f of pieces)if(f.land<t-.64){
        const d=tray.worldToLocal(point(f))
        if(d.y<.4||d.y>.74||Math.abs(d.x)>.33||Math.abs(d.z)>.45)throw Error('Lost piece '+f.index)
      }
    }
    return {counts,walk,furthest,moving,gap,sites:new Set(pieces.map(p=>p.site)).size}
  }finally{w.draw=draw}
}
function inspectHandLoads(){
  const w=siteTest.world,V=w.camera.position.constructor
  const mesh=w.scene.getObjectByName('Broken bricks · clay faces and webs')
  const chips=w.scene.getObjectByName('Hammer · loose clay & joints')
  const mat=mesh.matrix.clone()
  const pieces=mesh.userData.pieces.slice().sort((a,b)=>a.release-b.release)
  // Compute wrist transforms at every transfer. The surrounding
  // fracture, replay and disposal checks render the full scene.
  const draw=w.draw
  w.draw=()=>w.scene.updateMatrixWorld(true)
  try{return pieces.map(f=>{
    const operator=w.crew.operators[f.worker],h=operator.hands.right
    const sample=t=>{
      siteTest.watch.seek(t);advanceTime(0)
      mesh.getMatrixAt(f.index,mat)
      const p=new V().setFromMatrixPosition(mat).applyMatrix4(mesh.matrixWorld)
      const palm=operator.model.localToWorld(h.gripCentre.clone())
      const hand=h.hand.getWorldPosition(new V())
      const target=operator.model.localToWorld(h.wrist.clone())
      const state=siteTest.state()
      return {y:p.y,held:p.distanceTo(palm),gap:hand.distanceTo(target),
        wrist:h.rest.angleTo(h.hand.quaternion)*180/Math.PI,chips:chips.count,
        action:state.apprentices[f.worker].action,sweeping:state.apprentices.some(a=>a.action==='sweep')}
    }
    const floor=sample(f.lift-.014),carry=sample(f.release-.33),air=sample(f.release+.18)
    return {index:f.index,worker:f.worker,floor,carry,air,flight:f.land-f.release}
  })}finally{w.draw=draw}
}

async function verifyBreakage(p){
  const {rows,finish,rewind,again}=await p.evaluate(inspectBoard)
  for(const [i,row] of rows.entries()){
    const {start:a,mid:b,end:c,lift}=row
    const lane=i%3,x=(lane-1)*.43/3
    for(const f of [a,b,c])assert.ok(Math.abs(f.x-x)<.002&&!f.next?.includes('1'),JSON.stringify(row))
    assert.ok(a.y>b.y&&b.y>c.y&&a.y-c.y>.23,JSON.stringify(row))
    assert.ok(a.mask[3+7*lane]==='0'&&c.mask[3+7*lane]==='1'&&a.marks>c.marks,JSON.stringify(row))
    if(lane===2)assert.ok(!c.mask.includes('0'),JSON.stringify(row))
    else assert.equal(c.mask[10+7*lane],'0')
    if(lift)assert.ok(lift.z>.055&&lift.marks===c.marks,'Chisel still cutting during return')
  }
  assert.ok(rows[0].start.y>1.55&&rows.at(-1).end.y<.007&&finish.full&&finish.marks===0)
  same(rows[4],rewind);same(finish,again)
  const {clearance,sites,frames}=await p.evaluate(inspectClay)
  assert.ok(clearance>.012,'Shaft passed through fallen clay')
  const [none,attached,free,falling,pile,all,lifted,flying,loaded,rolling,swept,air,carry,back,settled,reset]=frames
  assert.ok(sites===17&&!none.count&&!attached.visible&&free.visible)
  assert.ok(free.y>1.35&&free.y-falling.y>.23&&falling.x-free.x>.07)
  assert.ok(pile.y>0&&pile.y<.18&&pile.db>=14&&pile.y===all.y)
  assert.ok(all.count===47&&all.cart===0&&lifted.count===all.count&&lifted.y>.72)
  assert.ok(flying.y>1&&!lifted.swept&&!flying.swept&&!all.swept)
  assert.ok(swept.swept)
  for(const f of [loaded,rolling,swept])assert.ok(f.loaded===all.count&&f.cart===all.count&&f.count===all.count,JSON.stringify(f))
  same(flying,air);same(lifted,carry)
  same(falling,back);same(pile,settled);same(none,reset)
  const loads=await p.evaluate(inspectHandLoads)
  assert.equal(new Set(loads.map(r=>r.index)).size,all.count)
  same([0,1,2].map(i=>loads.filter(r=>r.worker===i).length),[23,24,0])
  const tour=await p.evaluate(inspectBarrowRound)
  same(tour.counts,[19,4,2,6,4,6,6])
  assert.ok(tour.furthest<1.6&&tour.walk<.001&&tour.moving>240&&tour.gap<.01&&tour.sites===17,JSON.stringify(tour))
  for(const a of loads){
    const {floor,carry,air,flight}=a
    assert.ok(floor.action==='pickBrick'&&floor.y<.14&&carry.y>.80&&air.y>1&&air.action==='throwBrick',JSON.stringify(a))
    for(const f of [floor,carry])assert.ok(f.held<=.070&&f.gap<.001&&f.wrist<38,JSON.stringify(a))
    assert.ok(air.held>.10&&flight>.32&&flight<.70,JSON.stringify(a))
    for(const f of [floor,carry,air])assert.ok(!f.sweeping&&f.chips>0&&f.chips===loads[0].floor.chips)
  }
}

async function verifyTakeover(p,sample,check){
  const choose=async i=>{await p.locator(id('role')).selectOption(String(i));return sample(null)}
  const press=async(key,ms,release=true)=>{
    await p.keyboard.down(key)
    const result=await sample(null,ms)
    if(release)await p.keyboard.up(key)
    return result
  }
  // Start paused and change workers at the same instant, leaving the
  // other two at their actual tasks. No idle or incorrect key may work.
  let a=await sample(3.12)
  if(a.playing)await check('Space')
  for(const [i,name] of ['Mike','Alex','Leo'].entries()){
    const s=await choose(i)
    assert.equal(s.role,name);assert.equal(s.camera,'First person')
    assert.equal(s.input.key,i===2?'Q':'E')
    same(await p.evaluate(()=>siteTest.world.crew.operators.map(w=>w.model.getObjectByName('WorkerHeadMesh').visible)),
      [0,1,2].map(n=>n!==i))
    assert.equal((await press('s',530)).time,s.time)
    const held=await press(s.input.key.toLowerCase(),410)
    assert.ok(held.time>s.time+.37&&held.time<s.time+.45)
    assert.equal((await sample(null,320)).time,held.time)
    await sample(3.12)
  }
  const mover=await sample(30.47)
  assert.equal(mover.input.key,'D')
  assert.ok((await press('d',600)).mixer.turn<mover.mixer.turn)
  await p.keyboard.press('Shift+Digit1')
  const brick=await p.evaluate(()=>{
    siteTest.watch.seek(173.21);advanceTime(0)
    return siteTest.state()
  })
  assert.equal(brick.role,'Mike')
  assert.equal(brick.input.key,'Q')
  const lift=await press('q',1900)
  assert.ok(lift.time>brick.time&&lift.input.key==='D')
  const release=await press('d',1600)
  assert.equal(release.input.key,'E')
  assert.ok((await press('e',900)).time>release.time)
  const start=await sample(372.22)
  assert.equal(start.cable.label,'A2 → L2')
  assert.ok(start.cable.length>9&&start.cable.end-start.cable.start>28&&start.cable.end-start.cable.start<31)
  assert.equal(start.input.key,'F');assert.equal(start.cable.signal,'Pull')
  assert.equal((await sample(null,4800)).time,start.time)
  const partial=await press('f',360)
  assert.ok(partial.time>start.time&&partial.cable.metres===0)
  const first=await press('f',9000,false)
  assert.ok(first.cable.stroke===2&&first.input.release&&first.cable.metres>0&&first.cable.metres<.71)
  assert.equal((await sample(null,2000)).time,first.time)
  await p.keyboard.up('f')
  const off=await press('d',520)
  assert.ok(off.cable.skew>.8&&off.time===first.time)
  const caught=await press('f',4600)
  assert.equal(caught.cable.signal,'Give straight')
  assert.ok(caught.cable.effort>.9&&!caught.cable.lubricated&&caught.input.key==='A')
  assert.equal((await sample(null,1400)).time,caught.time)
  const expression=()=>p.evaluate(()=>siteTest.world.crew.operators.map(({model})=>{
    let red=0
    model.getObjectByName('WorkerHeadMesh').traverse(m=>{
      const c=m.geometry?.getAttribute('color')
      if(c)for(let i=0;i<c.count;i++)red+=c.getX(i)
    })
    return red
  }))
  const flushed=await expression()
  const swapped=await choose(1)
  assert.ok(swapped.input.key==='E'&&swapped.cable.skew===caught.cable.skew&&swapped.cable.effort===caught.cable.effort)
  assert.equal((await press('e',160)).time<swapped.time+.08,true,'Crooked feed did not slow the puller')
  await choose(0)
  const corrected=await press('a',720)
  assert.ok(Math.abs(corrected.cable.skew)<.05&&corrected.cable.effort===0)
  const normal=await expression()
  assert.ok(flushed[1]>normal[1]+15&&flushed[0]===normal[0]&&flushed[2]===normal[2])
  await choose(1)
  await sample(372.22)
  const other=await sample(null,2700)
  assert.ok(other.role==='Alex'&&other.input.key==='E'&&other.cable.signal==='Give')
  const pulling=await press('e',570)
  assert.ok(pulling.cable.metres>0&&pulling.cable.metres<.7)
  const blocked=await press('e',31000)
  assert.ok(blocked.cable.stroke===2&&blocked.input.release)
  // Exit control in place. The complete unfitted circuit must remain
  // reproducible when seeking forwards and backwards.
  const observed=await check('Shift+Digit0')
  assert.ok(!observed.role&&observed.camera==='Auto camera'&&observed.time===blocked.time)
  same(await p.evaluate(()=>siteTest.world.crew.operators.map(w=>w.model.getObjectByName('WorkerHeadMesh').visible)),
    [true,true,true])
  if(observed.playing)await check('Space')
  const tape=await sample(374.02)
  assert.ok(tape.cable.metres>0&&tape.tails===2)
  assert.ok((await sample(401.23)).tails===4)
  same((await sample(374.02)).cable,tape.cable)
  return [first.cable.metres,caught.cable.effort,pulling.cable.metres]
}

function inspectCableHands(){
  const world=siteTest.world,draw=world.draw
  let samples=0,worst=0,bend=0
  // Expose the scene graph and skinned grip targets without repainting
  // hundreds of full-resolution frames between assertions.
  world.draw=()=>{}
  try{
    const options=[...document.querySelector('[data-id=chapter]').options].filter(o=>o.text.startsWith('Cable · '))
    for(const option of options){
      const start=Number(option.value)
      for(const dt of [.06,.56,1,1.43,1.76,2.01]){
        siteTest.watch.seek(start+dt);advanceTime(0)
        const s=siteTest.state(),c=s.cable
        for(const [i,f] of s.apprentices.entries()){
          if(f.name!==c.giver&&f.name!==c.puller)continue
          if(f.action!=='draw')throw Error('Missing cable partner '+f.name)
          const op=world.crew.operators[i]
          for(const h of [op.hands.right,op.hands.left]){
            const wrist=op.model.localToWorld(h.wrist.clone())
            worst=Math.max(worst,h.hand.getWorldPosition(h.wrist.clone()).distanceTo(wrist))
            bend=Math.max(bend,h.rest.angleTo(h.hand.quaternion)*180/Math.PI)
            samples++
          }
        }
      }
    }
  }finally{world.draw=draw}
  return {samples,worst,bend}
}

export async function verifyLivingRoom(browser,renderer='webgl'){
  assert.ok(['webgl','webgpu'].includes(renderer))
  const context=await browser.newContext({viewport:{width:1280,height:720},hasTouch:true})
  const errors=[]
  try{
    const p=await context.newPage()
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const state=()=>p.evaluate(()=>JSON.parse(window.render_game_to_text()))
    const sample=(t,ms=0)=>p.evaluate(([time,delay])=>{
      if(time!==undefined&&time!==null)window.siteTest.watch.seek(time)
      window.advanceTime(delay)
      return window.siteTest.state()
    },[t==null||t===before.duration?t:toTime(t),ms])
    const check=async k=>{await p.keyboard.press(k);return sample(null)}
    const start=()=>p.waitForFunction(()=>window.siteTest?.watch&&window.siteTest.state().mode==='watch',null,{timeout:65000})
    const url=base+'?watch=living-room&inspect=1&manual=1&renderer='+renderer
    await p.goto(url,{waitUntil:'domcontentloaded'})
    await start()
    const before=await state()
    const {start:collectAt,end:collectEnd}=before.brickCleanup
    const toTime=t=>t>collectAt?t+(collectEnd-collectAt):t
    // Keep probes of the other trades in their original work clock.
    // The brick hand-off checks use the observer's full timeline.
    await p.evaluate(({start,end})=>{
      window.seekSite=t=>siteTest.watch.seek(t>start?t+(end-start):t)
    },before.brickCleanup)
    assert.equal(await p.evaluate(()=>document.querySelector('#view').dataset.renderer),renderer==='webgl'?'webgl2':'webgpu')
    assert.equal(await p.evaluate(()=>siteTest.world.site.lighting.hour),16.75)
    assert.equal(before.fixtures.length,17)
    assert.equal(before.links.length,18)
    assert.equal(before.countdown,3)
    assert.ok(!before.powered&&!before.plates&&!before.lampBoxes&&!before.tails&&!before.pipes)
    for(const f of before.fixtures.filter(a=>a.kind==='double'))same(f.entries,[-.014,.014])
    same(before.links.slice(-3).map(r=>[r.from,r.to]),[['A2','L2'],['L2','L1'],['EXT','P1']])
    assert.ok(before.marks.every(n=>n>0)&&before.apprentices.length===0)
    assert.equal((await sample(2.99)).apprentices.length,0)
    same((await sample(3)).apprentices.map(a=>a.action),['chisel','chisel','scoop'])
    assert.ok(before.guides.length===16&&before.guides.every(g=>g.coats===3&&g.base===0))
    await verifyBreakage(p)
    const {loading,work,guideFaces,bore,bits}=await p.evaluate(inspectWork)
    assert.equal(bits.length,before.fixtures.length)
    for(const b of bits)assert.ok(b.action==='chisel'&&b.goal<.007&&Math.abs(b.goal-b.height)<.002,JSON.stringify(b))
    assert.equal(guideFaces.length,48)
    assert.ok(guideFaces.every(g=>g.full&&Math.abs(g.lo)<1e-6&&Math.abs(g.hi-g.top)<1e-5))
    assert.ok(loading[1].station[2]>loading[0].station[2]&&loading[2].station[2]>4)
    // Crank and mouth descend together. Return only after the load lands.
    for(const a of loading){
      assert.ok(Math.abs(a.tilt+.94-.624*a.turn)<.00001&&a.turn<=0)
      if(a.pour||a.turn)assert.ok(a.action==='pour'&&a.station[2]>4&&a.grip!==null)
      if(a.grip!==null){
        assert.ok(a.grip<.001&&a.wrists.length===2,JSON.stringify(a))
        for(const [i,h] of a.wrists.entries()){
          assert.ok(h.roll<(i?30:4)&&h.bend<(i?42:35)&&h.gap<.001,JSON.stringify(a))
          if(!i)assert.ok(h.deviation<25,JSON.stringify(a))
        }
      }
    }
    assert.ok(loading[4].turn===0&&!loading[4].pour&&loading[4].litres===0)
    for(let i=5;i<=7;i++){
      const a=loading[i-1],b=loading[i]
      assert.ok(b.crankHeight<a.crankHeight&&b.mouth<a.mouth&&b.turn<a.turn)
    }
    assert.ok(loading[5].turn<-.7&&loading[5].pour&&loading[6].litres>0&&loading[6].litres<loading[7].litres)
    const tipped=loading[7],returning=loading[12]
    assert.ok(!tipped.pour&&tipped.litres===returning.litres&&!returning.pour)
    assert.ok(returning.crankHeight>tipped.crankHeight&&returning.mouth>tipped.mouth&&returning.turn<0)
    assert.ok(!loading[8].turn&&!loading[8].pour&&loading[8].litres>0)
    same(loading[6],loading[10]);same(loading[3],loading[11])
    assert.ok(!bore[0].bored&&bore[0].cut<.01&&bore[1].action==='drill'&&bore[1].cut>.05&&bore[1].cut<.2)
    assert.ok(bore[2].bored&&bore[2].cut>=.2&&bore[2].plaster<=0&&bore[2].intact<.01)
    same(bore[0],bore[3]);same(bore[2],bore[4])
    same(work[0].pan,work[1].pan);same(work[0].pan,work[2].pan)
    assert.ok(work[0].pan[1]===0&&Math.abs(work[0].broom[0]-work[1].broom[0])>.2)
    assert.ok(work[2].load>work[0].load&&work[3].action==='pickup'&&work[3].pan[1]>.10)
    assert.ok(work[4].action==='carryPan'&&work[4].load>0&&work[5].pan[1]>.33)
    assert.ok(work[6].angle< -1.3&&work[7].load===0&&work[7].bin>0)
    same(work[2],work[8],'Reverse seeking restores the planted dustpan and its contents')
    const grips=[]
    for(const t of [25.8,26.55,27.7,28.46,29.19,35.42,36.69,37.5,38.84,39.76]){
      await sample(t)
      const readings=await p.evaluate(()=>{
        const world=window.siteTest.world,worker=world.crew.operators[2]
        const V=world.camera.position.constructor
        const local=b=>worker.model.worldToLocal(b.getWorldPosition(new V()))
        return [worker.hands.right,worker.hands.left].map((h,i)=>{
          const a=local(h.upper),b=local(h.fore),c=local(h.hand)
          return {side:h.gripCentre.x*(i?-1:1),error:c.distanceTo(h.wrist),elbow:b.z-c.z,upper:a.distanceTo(b),fore:b.distanceTo(c)}
        })
      })
      for(const r of readings){
        assert.ok(r.side>.24&&r.error<.01&&r.elbow>0,JSON.stringify({t,...r}))
        assert.ok(Math.abs(r.upper-.274)<.004&&Math.abs(r.fore-.243)<.004)
        grips.push(r.error)
      }
    }
    const tools=await p.evaluate(()=>{
      const w=window.siteTest.world,V=w.camera.position.constructor
      const samples=[]
      for(const t of [14.5,16.9,20.78,26.91,28.7,29.12,30.26,30.72,31.38,32.87,33.82,34.06,36,40.86,41.72,42.7,43.58,50.69,
        82.4,93.31,94.58,95.8,97.27,98.33,110.35,127.6,150.96,162,166.04,166.52,167.3,168.8,169.44,170.9,171.25,172.7,
        173.98,177.96,178.45,180.7,182.74,183.73,187.33,189.2,192.65,198.99,204.18,205.56,210.7,214.42,215.28,222.44,
        224.66,225.38,226.41,306.4,306.8,307.41,308.49,309.62,309.85,311,311.85,319.2,322,324.26,329.4,330.88,352,358,366.7]){
        window.seekSite(t)
        window.advanceTime(0)
        const s=window.siteTest.state()
        for(const [i,{action}] of s.apprentices.entries()){
          if(!['laser','tripod','barrow','stock','drum','setPan','sweep','pickup','carryPan','tipPan','pour','drill','level','tie','join','draw'].includes(action))continue
          const worker=w.crew.operators[i],{right,left}=worker.hands
          for(const h of action==='draw'?[right]:[right,left]){
            const actual=h.hand.getWorldPosition(new V())
            const target=worker.model.localToWorld(h.wrist.clone())
            samples.push({action,t,error:actual.distanceTo(target)})
          }
        }
        if(s.laserHeight){
          const y=w.scene.getObjectByName('Horizontal laser lens').getWorldPosition(new V()).y
          if(Math.abs(y-s.laserHeight)>.001)throw new Error('Laser datum at '+t+' = '+y)
        }
      }
      return samples
    })
    for(const action of ['laser','tripod','barrow','stock','drum','setPan','sweep','pickup','carryPan','tipPan','pour','drill','level','tie','join','draw'])
      assert.ok(tools.some(r=>r.action===action),'Missing grip sample for '+action)
    for(const r of tools)assert.ok(r.error<.01,JSON.stringify(r))
    assert.equal((await sample(42.69)).laserHeight,null)
    assert.equal((await sample(42.7)).laserHeight,.5)
    same((await sample(43)).apprentices.map(a=>a.action),['chisel','chisel','laser'])
    const wall=await sample(103.2)
    assert.ok(wall.marks.every(n=>n===0))
    assert.ok(wall.fixtures.every(f=>f.chased))
    const voids=await p.evaluate(()=>{
      const world=window.siteTest.world,errors=[]
      for(const site of window.siteTest.state().fixtures){
        const w=world.walls.find(v=>v.spec.id===site.wall)
        const v=w.root.worldToLocal(world.camera.position.clone().fromArray(site.centre))
        const check=(u,y,min)=>{
          const x=v.x+(site.back?-u:u),cover=site.back?0:w.frontAt(x,y),depth=w.body.contactDepth(x,y,site.back)
          if(cover>1e-6||depth<min)errors.push([site.id,x,y,cover,depth])
        }
        for(const entry of site.entries)for(let y=.002;y<v.y-(site.id==='DB-01'?.14:.05);y+=.006)
          for(const d of [-.01,0,.01])check(entry+d,y,.029)
        if(site.kind==='double')for(let y=.002;y<.5;y+=.006)check(0,y,.029)
        if(site.id==='DB-01')for(let u=-.215;u<.216;u+=.009)for(let y=.002;y<1.30;y+=.017)check(u,y,.038)
      }
      return errors.slice(0,4)
    })
    same(voids,[])
    const debris=await p.evaluate(()=>{
      const scene=siteTest.world.scene
      const spill=scene.getObjectByName('Mixer · spilled sand and dry mortar')
      const chips=scene.getObjectByName('Hammer · loose clay & joints')
      const pan=[]
      for(const t of [177.5,189.39,210.7,216.9,198.91,214.4,229.4,210.7]){
        window.seekSite(t)
        advanceTime(0)
        const loc=spill.getWorldPosition(spill.position.clone())
        pan.push({t,x:loc.x,z:loc.z,spill:spill.geometry.drawRange.count,rubble:chips.count,
          sweeping:siteTest.state().apprentices.filter(a=>a.action==='sweep').length})
      }
      return pan
    })
    const [initial,removed,during,done,piles,swept,empty,backward]=debris
    assert.ok(debris.every(a=>Math.abs(a.x-initial.x)+Math.abs(a.z-initial.z)<1e-5),'Spill moved with the machine')
    assert.ok(initial.spill===removed.spill&&during.spill>0&&during.spill<initial.spill&&done.spill===0)
    assert.ok(during.sweeping===3&&swept.sweeping>=2&&piles.rubble>0&&empty.rubble===0)
    same(during,backward,'Restoring the mixing floor')
    const beforePipes=await sample(232.9)
    assert.equal(beforePipes.boxes,10)
    assert.equal(beforePipes.switches,3)
    assert.ok(beforePipes.clean&&beforePipes.equipmentClear&&beforePipes.board)
    assert.equal(beforePipes.pipes,0)
    assert.equal(beforePipes.lampBoxes,3)
    assert.ok(beforePipes.guides.length===16&&beforePipes.guides.every(g=>g.coats===3))
    assert.ok(!beforePipes.powered&&!beforePipes.plates&&!beforePipes.tails)
    same(await p.evaluate(()=>{
      const z=siteTest.world.scene
      return ['Powered drum','Cement · folded ends','Sand · shovel furrow','ready-mortar-wheelbarrow','Survey tripod · 50 cm'].map(n=>{
        const m=z.getObjectByName(n)
        const pos=m.getWorldPosition(m.position.clone())
        return Math.abs(pos.x)>2.6||pos.z>3.4
      })
    }),[true,true,true,true,true])
    same(await p.evaluate(inspectWheels),[],'Mixer tyres must stay on the slab')
    const joints=await p.evaluate(inspectReturn)
    same(joints[0],joints[3],'Seeking must reopen the factory end')
    assert.ok(joints[0].gap>30&&joints[0].gap<34&&joints[0].y>.15)
    assert.ok(joints[1].gap< -22&&joints[1].gap> -25&&joints[2].y<.013)
    assert.ok(joints.every(j=>j.bell>.0115&&j.plain<.0102))
    const soles=await p.evaluate(inspectSoles,[257.25,266,283,317,319,323,335,355,358.75])
    assert.ok(new Set(soles.map(s=>s.worker)).size===3&&soles.some(s=>s.under>.044))
    for(const s of soles)assert.ok(Math.abs(s.sole-s.grade)<.0006&&Math.abs(s.gap)<.001,JSON.stringify(s))
    const cableHands=await p.evaluate(inspectCableHands)
    assert.ok(cableHands.samples===432&&cableHands.worst<.001&&cableHands.bend<45,JSON.stringify(cableHands))
    const cableStages=await verifyTakeover(p,sample,check)
    const end=await sample(before.duration)
    const faces=await p.evaluate(inspectFaces)
    assert.ok(faces.length===17&&faces.every(x=>Math.abs(x-end.finishPlane)<.0001),JSON.stringify(faces))
    assert.ok(!end.playing&&end.closed&&!end.powered&&!end.plates&&end.pipes===18&&end.tied===18&&end.tails===36)
    assert.ok(end.links.every(r=>r.placed&&r.secured))
    const paused=await check('ArrowLeft')
    assert.equal(paused.time,before.duration-5)
    assert.equal((await check('Shift+ArrowLeft')).time,before.duration-5.25)
    assert.ok(end.links.some(r=>r.reused>0)&&end.offcuts.length>0)
    same(end.fixtures.slice(-3).map(f=>f.cableSets),[1,2,1])
    await p.locator(id('chapter')).selectOption({label:'Inspect first fix'})
    assert.equal((await sample(null)).time,toTime(345))
    for(const t of [0,76,108,151,188,225,279,311,345,359,375]){
      const a=await sample(t)
      assert.ok(!a.powered&&!a.plates&&!a.lights.indoor&&!a.lights.outdoor)
      if(t<350)assert.equal(a.tails,0)
      if(t>=345)assert.ok(a.fixtures.every(f=>f.ties>0)&&a.links.every(r=>r.secured))
      if(t===359)assert.equal(a.fixtures[15].cableSets,0)
    }
    await p.mouse.move(766,286)
    await p.mouse.wheel(0,-100)
    await p.waitForFunction(()=>siteTest.state().siteTime<375)
    const rail=p.locator(id('timeline')),r=await rail.boundingBox()
    await p.mouse.move(r.x+r.width*.76,r.y+r.height/2)
    await p.mouse.down()
    await p.mouse.move(r.x+r.width*.22,r.y+r.height/2,{steps:5})
    await p.mouse.up()
    const back=await sample(null)
    assert.ok(back.time>before.duration*.19&&back.time<before.duration*.25&&back.pipes===0&&!back.playing)
    same((await sample(103.2)).fixtures,wall.fixtures)
    await p.locator(id('speed')).selectOption('2')
    const restarted=await check('r')
    assert.equal(restarted.time,0)
    same(restarted.marks,before.marks)
    assert.equal((await sample(null,1000)).time,2)
    assert.equal((await check('Space')).playing,false)
    assert.equal((await sample(null,1000)).time,2)
    await p.locator(id('next')).click()
    assert.equal((await sample(null)).time,7)
    await p.locator(id('back')).click()
    assert.equal((await sample(null)).time,2)
    await p.locator(id('worker2')).click()
    assert.equal((await sample(27)).camera,'Leo')
    await p.locator(id('plan')).click()
    assert.equal((await sample(61)).overhead,true)
    await p.locator(id('pin0')).click()
    assert.equal((await sample(null)).camera,'DB-01')
    await check('0')
    await p.mouse.move(520,312);await p.mouse.down();await p.mouse.move(650,228,{steps:4});await p.mouse.up()
    assert.equal((await sample(null)).camera,'Free camera')
    await p.locator(id('camera')).selectOption({label:'DB-01'})
    const frozen=await sample(null)
    const fly=async(k,steps)=>{
      await p.keyboard.down(k)
      try{return await p.evaluate(n=>{
        for(let i=0;i<n;i++)advanceTime(100)
        return siteTest.state()
      },steps)}finally{await p.keyboard.up(k)}
    }
    const west=await fly('w',17),above=await fly('e',13),east=await fly('s',36)
    assert.ok(west.eye[0]< -3.1&&above.eye[1]>2.9&&east.eye[0]>3.1)
    assert.ok(!east.playing&&east.time===frozen.time)
    await p.locator(id('camera')).selectOption({label:'Garden'})
    assert.ok((await sample(null)).eye[2]>4&&(await fly('s',2)).eye[2]>4)
    for(const [width,height] of [[430,932],[932,430],[390,844],[568,320],[320,568],[1280,720]]){
      await p.setViewportSize({width,height})
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await p.locator(id('camera')).selectOption({label:'Room view'})
      await sample(before.duration)
      const overflow=await p.evaluate(()=>{
        const controls=[...document.querySelectorAll('#watch button,#watch input,#watch select,#watch .watch-desk')]
        return controls.filter(el=>{
          const r=el.getBoundingClientRect()
          return r.width&&r.height&&(r.x<-.5||r.y<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+.5)
        }).map(el=>el.dataset.id||el.className)
      })
      same(overflow,[],width+'px bounds')
      // Check touch targets against the whole HUD, including both adjacent
      // switch boxes and the active draw meter in the smaller viewports.
      for(const at of [before.duration,382.58]){
        const shown=await sample(at)
        if(at!==before.duration)assert.equal(shown.cable.signal,'Give straight')
        const conflicts=await p.evaluate(()=>{
          const boxes=selector=>Array.from(document.querySelectorAll(selector),e=>
            [e.dataset.id||e.className,e.getBoundingClientRect()]).filter(([,r])=>r.width&&r.height)
          const pins=boxes('.watch-pins button')
          const panels=boxes('#watch header,#watch aside,.watch-desk,.watch-draw')
          const errors=[]
          for(const [i,[id,a]] of pins.entries())for(const [other,b] of [...pins.slice(i+1),...panels]){
            if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)errors.push([id,other])
          }
          return errors
        })
        same(conflicts,[],width+'px overlapping room pins at '+at)
      }
      await p.locator(id('pin13')).tap()
      assert.equal((await sample(null)).camera,'EXT · Porch')
      await p.locator(id('replay')).tap()
      same((await sample(null)).marks,before.marks)
    }
    await sample(207.2)
    await p.locator(id('exit')).click()
    await p.waitForFunction(()=>siteTest.state().mode==='home')
    const restored=await p.evaluate(()=>{
      const w=siteTest.world
      return {layers:w.coat.chips.length,crew:w.crew.operators.length,near:w.camera.near,
        propsRestored:w.crew.space.props.length===w.site.solids.filter(s=>s.movable).length&&w.crew.space.props.length>0,
        siteTimeRestored:Math.abs(w.site.lighting.hour-w.plan.sun)<.0026,
        plumbing:w.walls.reduce((n,a)=>n+a.body.serialize().columns.length,0),machine:!!w.scene.getObjectByName('Mixer · axle centre'),scene:!!w.scene.getObjectByName('Living room · independent first fix'),
        watch:!!document.querySelector('#watch'),left:location.search.includes('watch=')}
    })
    assert.ok(restored.propsRestored&&!restored.layers&&!restored.plumbing&&!restored.scene&&!restored.machine&&!restored.watch&&!restored.left&&restored.near===.025&&restored.siteTimeRestored,JSON.stringify(restored))
    await p.locator('#watchRoom').click()
    await start()
    same((await sample(0)).marks,before.marks)
    await p.keyboard.press('Escape')
    await p.waitForFunction(()=>siteTest.state().mode==='home')
    await p.locator('#begin').click()
    await p.waitForFunction(()=>siteTest.state().mode==='play')
    assert.equal((await state()).apprentices.length,restored.crew)
    same(errors,[])
    return {renderer,cableHands,cableStages,hands:tools.length,soles:soles.length,soleErrorMM:+(1000*Math.max(...soles.map(s=>Math.abs(s.gap)))).toFixed(2),fixtures:before.fixtures.length,links:end.links.length,seconds:end.time,gripErrorMM:Math.round(1000*Math.max(...grips)),restored}
  }finally{await context.close()}
}
