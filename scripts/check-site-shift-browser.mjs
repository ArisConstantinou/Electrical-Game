// Run against the existing preview in a disposable browser context.
// No downloads, persistent profile, screenshots, ports or build outputs.
import assert from 'node:assert/strict'

export async function verifySiteShift(browser,renderer='webgl'){
  assert.ok(['webgl','webgpu'].includes(renderer))
  const context=await browser.newContext({viewport:{width:1120,height:680}})
  const errors=[]
  try{
    const p=await context.newPage()
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const start=async id=>{
      await p.waitForFunction(key=>window.siteTest&&!document.getElementById(key).disabled,id,{timeout:85000})
      await p.locator('#'+id).click()
      await p.waitForFunction(()=>siteTest.state().mode==='play')
      await p.evaluate(()=>siteTest.world.ready)
    }
    const tick=seconds=>p.evaluate(duration=>{
      const w=siteTest.world,draw=w.draw
      w.draw=()=>{}
      try{for(let i=0;i<Math.round(30*duration);i++)siteTest.step(1/30)}
      finally{w.draw=draw}
      w.draw()
    },seconds)
    const key=async (k,s=.35)=>{await p.keyboard.press(k);await tick(s)}
    const position=async (x,z,yaw,pitch)=>{
      await p.evaluate(([x,z,yaw,pitch])=>{
        const w=siteTest.world
        Object.assign(w.player,{x,z,y:w.site.ground(x,z),yaw,pitch,vy:0,vx:0,vz:0})
        w.view()
      },[x,z,yaw,pitch])
      await tick(.17)
    }
    const hour=async (h,d=0)=>{
      await p.evaluate(([h,d])=>{
        const w=siteTest.world
        w.dayMinutes=d;w.plan.sun=h;w.site.setSun(h);w.site.update(.25,w.time,w.camera)
      },[h,d])
    }
    const state=()=>p.evaluate(()=>{
      const {clock,soil,cart,towers,station,player}=siteTest.state()
      return {clock,soil,cart,towers,player,servings:station.servings}
    })
    await p.goto('http://127.0.0.1:5365/Electrical-Game/?inspect=1&manual=1&renderer='+renderer,{waitUntil:'domcontentloaded'})
    await start('begin')
    await p.mouse.move(560,340)
    await p.evaluate(()=>siteTest.orders.resize(0))
    await hour(6);const dawn=(await state()).clock
    await hour(12);const noon=(await state()).clock
    await hour(18);const sunset=(await state()).clock
    assert.ok(dawn.sun[0]<-.99&&sunset.sun[0]>.99&&noon.shadowLight[1]>.8)
    assert.ok(Math.abs(noon.probeHour-12)<.01&&Math.abs(sunset.probeHour-18)<.01)
    await hour(12)
    const startCart=(await state()).cart
    await position(startCart.x,startCart.z+1.85,0,-.565)
    await key('e',.76)
    assert.equal((await state()).cart.phase,'driving')
    await p.keyboard.down('w');await tick(2.94);await p.keyboard.up('w');await tick(.5)
    await key('e',.9)
    const park=(await state()).cart
    assert.equal(park.phase,'parked')
    assert.ok(park.z<3.12&&park.spin<0&&Math.abs(park.litres-60)<.01)
    // An empty slot in the practice pail, then an actual click and dip.
    await p.evaluate(()=>{siteTest.world.station.servings=7})
    await key('7',.47)
    await position(park.x,park.z+1.285,0,-.66)
    await p.mouse.down();await p.mouse.up()
    await tick(.4)
    assert.equal((await state()).servings,7)
    const contact=await p.evaluate(()=>{
      const w=siteTest.world,hit=w.cart.dipping?.point
      return hit?w.rig.current.root.getWorldPosition(hit.clone()).distanceTo(hit):Infinity
    })
    assert.ok(contact<.15,'Missed the mortar by '+contact)
    // Render several distinct poses in one browser callback. A stale
    // bone palette makes a correctly solved glove disappear in WebGPU.
    const handDelta=await p.evaluate(()=>{
      const rig=siteTest.world.rig
      let worst=0
      for(let j=0;j<4;j++){
        siteTest.step(1/30)
        if(!rig.skin?.visible||!rig.group.visible||!rig.carrySkeletons.size)return Infinity
        for(const arm of rig.carrySkeletons){
          const rendered=arm.boneMatrices.slice()
          arm.update()
          for(let k=0;k<rendered.length;k++)worst=Math.max(worst,Math.abs(rendered[k]-arm.boneMatrices[k]))
        }
      }
      return worst
    })
    assert.ok(handDelta<.0001,'A glove was drawn with stale bones '+handDelta)
    await tick(.57)
    const taken=await state()
    assert.equal(taken.servings,8)
    assert.equal(taken.cart.scars,1)
    assert.ok(Math.abs(taken.cart.litres-58)<.01)
    await p.mouse.down();await p.mouse.up();await tick(.96)
    assert.equal((await state()).cart.mass,taken.cart.mass)
    // Interrupt three real queues as the clock crosses dusk. Only render
    // the endpoints of the long walk, preserving the actual navigation.
    await p.evaluate(()=>{
      siteTest.orders.resize(3)
      siteTest.orders.applyCommands([0,1,2].map(worker=>({worker,kind:'bend',count:3})))
    })
    await position(-.74,7.36,0,-.965)
    await tick(1.05);await hour(17.232,24);await tick(1.75)
    assert.equal((await state()).towers.deploying.length,3)
    assert.deepEqual(await p.evaluate(()=>siteTest.orders.saveCommands().queue.map(a=>a.count)),[3,3,3])
    const placement=await p.evaluate(()=>{
      const {world:w,orders:o}=siteTest
      const step=()=>{w.advanceDay(1/24);o.update(1/24);w.crew.update(1/24,w.camera.position)}
      let i=0
      while(w.lights.count<8&&i++<24*75)step()
      const remaining=o.saveCommands().queue.reduce((sum,c)=>sum+c.count,0)+o.bentStock
      for(let j=0;j<24*64;j++)step()
      return {seconds:i/24,lights:w.lights.state(),remaining,bends:o.bentStock}
    })
    assert.equal(placement.remaining,9)
    assert.equal(placement.lights.placed,8,JSON.stringify(placement))
    assert.equal(placement.lights.locations.filter(l=>l.inside).length,2)
    assert.equal(placement.bends,9)
    await hour(21.75);await key('b',.5);await key('e',1.18)
    const before=await state()
    assert.equal(before.soil.litres,24)
    assert.ok(before.soil.lastDepth>.05&&before.clock.night===1)
    assert.ok(before.towers.locations.every(l=>l.power>20))
    await key('Escape',.75)
    assert.match(await p.evaluate(()=>{
      const save=document.getElementById('save')
      save.click()
      return save.textContent
    }),/Shift saved/)
    await p.reload({waitUntil:'domcontentloaded'});await start('resume');await tick(.38)
    const after=await state()
    assert.equal(after.clock.time,'21:45')
    assert.equal(after.towers.placed,8)
    assert.equal(after.soil.litres,24)
    assert.equal(after.cart.scars,1)
    for(const k of ['x','z','yaw','mass'])assert.equal(after.cart[k],before.cart[k])
    await position(-.74,7.36,1.27,-.52)
    const aim=(await state()).soil.target
    assert.ok(aim&&aim[0]<-2.9)
    await key('e',1.8)
    const thrown=await state()
    assert.equal(thrown.soil.litres,0)
    assert.deepEqual(thrown.soil.landing,aim)
    await hour(6.23,24);await tick(1.7)
    assert.equal((await state()).towers.placed,0)
    // Start partway down a narrow cut. Dig another shovelful and climb
    // out with it, checking that the carried blade stays near the boots.
    await hour(12)
    await p.evaluate(()=>{
      const e=siteTest.world.site.earth
      for(let i=0;i<155;i++)e.move(-4,10,e.move(-1.85,6.835))
    })
    await position(-1.85,6.958,0,-1.47)
    await tick(.45)
    const shaft=await p.evaluate(()=>{
      const w=siteTest.world
      return {depth:w.digging.state().atFeet,tip:w.rig.current.root.position.z}
    })
    assert.ok(shaft.depth>6&&shaft.tip< -1&&shaft.tip> -1.69,JSON.stringify(shaft))
    await key('e',1.14)
    const dug=await state()
    assert.ok(dug.soil.lastDepth>6&&dug.soil.litres===24,JSON.stringify(dug.soil))
    await key('Space',7)
    const rim=await state()
    assert.ok(rim.soil.atFeet<.1&&rim.soil.litres===24&&rim.soil.action==='aim throw',JSON.stringify(rim.soil))
    // Throw the recovered load at the uphill face of a tall pile. Recover
    // the launch point from the first three dots of the visible parabola,
    // independently of the trajectory solver and the moving rig.
    await p.evaluate(()=>{
      const e=siteTest.world.site.earth
      for(let i=0;i<38;i++)e.move(-1.52,8.54,e.move(-6,11))
    })
    await position(-1.85,7.33,Math.PI+.09,-.63)
    const high=await state()
    assert.ok(high.soil.target&&high.soil.target[1]>.6,JSON.stringify(high.soil))
    const preview=await p.evaluate(()=>{
      const a=siteTest.world.digging.marks.instanceMatrix.array
      return [12,13,14].map(k=>3*(a[32*16+k]-a[33*16+k])+a[34*16+k])
    })
    await key('e',1.8)
    const pile=await state()
    assert.equal(pile.soil.litres,0)
    assert.deepEqual(pile.soil.landing,high.soil.target)
    const launchError=Math.hypot(...preview.map((v,i)=>v-pile.soil.release[i]))
    assert.ok(launchError<.0001,'The guide and shovel disagree by '+launchError+' m')
    assert.deepEqual(errors,[])
    return {renderer,shaft,launchError,handDelta,placementSeconds:placement.seconds,resumed:placement.bends,
      litres:Math.round(taken.cart.litres),cut:before.soil.lastDepth,landing:thrown.soil.landing}
  }finally{await context.close()}
}
