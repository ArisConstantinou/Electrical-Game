import assert from 'node:assert/strict'

// Run with the existing Chrome Playwright instance. No mouse or keyboard
// input. Set player positions to isolate the tool interactions from travel.
export async function verifyTouchTools(browser,renderer='webgl'){
  const ctx=await browser.newContext({viewport:{width:844,height:390},isMobile:true,hasTouch:true,deviceScaleFactor:1})
  try{
    const p=await ctx.newPage(),errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    const tap=selector=>p.locator(selector).tap({timeout:6000})
    const frames=n=>p.evaluate(n=>{
      const w=siteTest.world,draw=w.draw
      w.draw=()=>{}
      try{for(let i=0;i<n;i++)siteTest.step(1/60)}finally{w.draw=draw}
      w.draw()
    },n)
    const equip=async id=>{
      await tap('#case');await tap('[data-tool="'+id+'"]');await tap('[data-case="equip"]');await frames(25)
      assert.equal(await p.evaluate(()=>siteTest.work.tool),id)
    }
    const session=await ctx.newCDPSession(p)
    const hold=async(drag=false)=>{
      const b=await p.locator('#use').boundingBox()
      const touch=(type,y=0)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:
        [{x:b.x+b.width/2,y:b.y+b.height/2+y,id:2}]})
      await touch('touchStart');await frames(drag?21:66)
      if(drag)for(let i=1;i<=12;i++){await touch('touchMove',-10*i);await frames(1)}
      await touch('touchEnd');await frames(36)
    }
    await p.goto('http://127.0.0.1:5365/Electrical-Game/?inspect=1&renderer='+renderer,{waitUntil:'domcontentloaded'})
    await p.waitForFunction(()=>window.siteTest&&!document.getElementById('begin').disabled,null,{timeout:85000})
    await tap('#begin');await p.evaluate(()=>siteTest.world.ready)
    const wall=async()=>{
      await p.evaluate(()=>Object.assign(siteTest.world.player,{x:2.83,z:2.85,yaw:Math.PI,pitch:0}))
      await frames(26)
    }
    await wall()
    for(const [width,height] of [[320,568],[390,844],[568,320],[844,390]]){
      await p.setViewportSize({width,height});await frames(4)
      const good=await p.evaluate(()=>{
        const boxes=[...document.querySelectorAll('#case,#crewOrders,#openSettings,#walk,#touch button,#bitControls button')].map(b=>b.getBoundingClientRect())
        return boxes.length===13&&boxes.every((b,i)=>b.x>=0&&b.y>=0&&b.width>=44&&b.height>=44&&b.right<=innerWidth&&b.bottom<=innerHeight&&
          !boxes.slice(i+1).some(q=>Math.min(b.right,q.right)>Math.max(b.x,q.x)&&Math.min(b.bottom,q.bottom)>Math.max(b.y,q.y)))
      })
      assert.ok(good,'Touch target overlap or size at '+width+'x'+height)
    }
    await tap('[data-icon="slim"]');await tap('[data-icon="leanUp"]');await tap('#adjust')
    assert.ok(await p.evaluate(()=>{const a=siteTest.work;return Math.abs(a.blade-.045)<1e-6&&a.tilt>0&&a.roll>0}))
    await tap('#bitControls button:first-child');await frames(16)
    assert.equal(await p.locator('#impactGuide').getAttribute('data-head'),'point')
    const removed=()=>p.evaluate(()=>siteTest.work.removed)
    await hold()
    const cut=await removed()
    assert.ok(cut>0)
    await tap('#bitControls button:first-child');await frames(4)
    await tap('[data-icon="wide"]');await tap('[data-icon="leanDown"]')
    await equip('mason');await tap('#adjust');await frames(8)
    assert.equal(await p.locator('#impactGuide').getAttribute('data-head'),'poll')
    await p.evaluate(()=>{siteTest.world.player.pitch=.18});await frames(12)
    await hold()
    assert.ok(await removed()>cut,JSON.stringify(await p.evaluate(()=>{
      const {work:w,world}=siteTest
      return [w.tool,w.reach,w.impactTarget?.local.toArray(),w.strikeTime,w.removed,world.rig.atSurface]
    })))
    await equip('trowel')
    const tray=async()=>{
      await p.evaluate(()=>Object.assign(siteTest.world.player,{x:1.28,z:3.035,yaw:0,pitch:-.75}))
      await frames(20)
    }
    await p.evaluate(()=>{
      const {cart,station}=siteTest.world
      station.servings=8;cart.reset({...cart.save(),x:1.28,z:1.75,yaw:0,mass:6})
    })
    await tray();await tap('#use');await frames(65)
    const state=()=>p.evaluate(()=>{const {cart,skim,station}=siteTest.state();return [cart.mass,skim.kg,skim.walls,station.servings,cart.spills]})
    assert.deepEqual(await state(),[5.62,.38,0,8,0])
    // Work on a fresh strip beside the two broken patches.
    await wall();await p.evaluate(()=>{siteTest.world.player.x=3.12});await frames(12);await hold(true)
    const after=await state()
    assert.ok(after[1]===0&&Math.abs(after[2]-.38)<.00001&&after[4]===0)
    await tray();await p.evaluate(()=>{siteTest.world.station.servings=7})
    await tap('#adjust');await frames(65)
    const pail=await state()
    assert.ok(Math.abs(pail[0]-1.82)<.00001&&pail[3]===8)
    assert.deepEqual(errors,[])
    return {renderer,cut,pail}
  }finally{await ctx.close()}
}
