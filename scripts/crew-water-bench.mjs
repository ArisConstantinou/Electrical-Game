// Pass an existing Playwright Browser. The isolated context has no player
// saves and no pointer lock. No server, profile, screenshots or files created
// by this test. Only use the verified Electrical-Game preview.
export async function measureCrewWater(browser,mode='webgpu',minimumMs=0){
  if(!['webgpu','webgl','fallback'].includes(mode))throw Error('Unknown graphics mode')
  if(!Number.isFinite(minimumMs)||minimumMs<0)throw Error('Invalid sample duration')
  const context=await browser.newContext({viewport:{width:2560,height:1440}})
  try{
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    // This is a fixed-view workload. A real desktop pointer crossing the
    // test window must not turn the player toward an empty part of the site.
    await page.addInitScript(()=>window.addEventListener('pointermove',e=>{
      if(e.pointerType==='mouse')e.stopImmediatePropagation()
    },true))
    if(mode==='fallback')await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}))
    const extra=mode==='webgl'?'&renderer=webgl':''
    await page.goto('http://127.0.0.1:5365/Electrical-Game/?inspect=1&fps=bench'+extra)
    await page.waitForFunction(()=>window.siteTest?.state().mode==='home',null,{timeout:150000})
    await page.evaluate(()=>{
      window.siteTest.input.autoLock=false
      document.getElementById('begin').click()
    })
    await page.waitForTimeout(600)
    await page.evaluate(()=>{
      const {world,work,orders}=window.siteTest
      orders.resize(3)
      const wall=world.walls.find(w=>w.spec.id===1)
      Object.assign(world.player,{x:0,z:1.55,yaw:0,pitch:-.42})
      world.view()
      work.equip('hose')
      const hits=[0,0,0],lanes=[-1.13,-.1,.94]
      for(const x of lanes){
        for(let i=0;i<17;i++){
          const local=world.camera.position.clone().set(x,1.015+i*.047,0)
          work.mark({wall,local,world:wall.root.localToWorld(local.clone()),distance:.8,back:false})
        }
        work.cancel()
        orders.assignSpray(work.paint.at(-1).run)
      }
      const cut=work.cut.bind(work)
      work.cut=(a,...rest)=>{
        const removed=cut(a,...rest)
        const lane=lanes.findIndex(x=>Math.abs(a.local.x-x)<.125)
        if(removed&&lane>=0)hits[lane]++
        return removed
      }
      // Advance the approach only. Every timed frame uses the normal game loop.
      for(let i=0;i<570&&!hits.every(n=>n>=2);i++){
        work.update(.04,false,false,false)
        orders.update(.04)
        world.crew.update(.04,world.camera.position)
        world.scene.updateMatrixWorld(true)
      }
      if(!hits.every(n=>n>=2))throw Error('Failed to start three separate chases')
      window.crewWaterSample=()=>[...hits,world.water.waterSteps]
    })
    await page.waitForTimeout(550)
    await page.evaluate(()=>{
      // Include the interval spanning the press, even if it is the slowest.
      const t=window.firstSpray=[]
      function frame(time){
        t.push(time)
        if(t.length<31)requestAnimationFrame(frame)
      }
      document.addEventListener('keydown',()=>{
        t.push(document.timeline.currentTime)
        requestAnimationFrame(frame)
      },{once:true,capture:true})
    })
    // The ordinary use key keeps the hose running when the desktop
    // pointer leaves the test window. No simulated clock or work ticks.
    await page.keyboard.down('e')
    await page.waitForTimeout(5250)
    // Slow first-use frames still belong to the cold sample. Let the
    // original timer finish instead of truncating or restarting it.
    await page.waitForFunction(()=>window.firstSpray.length===31,null,{timeout:30000})
    const sample=await page.evaluate(async minimumMs=>{
      const first=window.firstSpray
      if(first.length!==31||first[0]===null)throw Error('Missing first spray frame samples')
      const times=[],windows=[]
      let prev=window.crewWaterSample(),start=0,missedSpray=0
      // Retain the original 3 x 99 frames as a minimum. Fast displays
      // otherwise finish before the puddle and the debris field grow.
      for(let i=0;windows.length<3;i++){
        times.push(await new Promise(resolve=>requestAnimationFrame(resolve)))
        const {player,water}=window.siteTest.world
        if(Math.abs(player.yaw)>1e-5||Math.abs(player.pitch+.42)>1e-5||
           Math.abs(player.x)>1e-5||Math.abs(player.z-1.55)>1e-5)throw Error('Benchmark view moved')
        if(!water.spraying||!water.jet.visible)missedSpray++
        if(i-start>=99&&times[i]-times[start]>=minimumMs/3){
          const next=window.crewWaterSample()
          windows.push({fps:1000*(i-start)/(times[i]-times[start]),increments:next.map((n,j)=>n-prev[j])})
          prev=next
          start=i
        }
      }
      const stats=t=>{
        const d=t.slice(1).map((v,i)=>v-t[i]).sort((a,b)=>a-b)
        const percentile=p=>d[Math.ceil(p*d.length)-1]
        return {frames:d.length,fps:d.length*1000/(t.at(-1)-t[0]),p50:percentile(.5),p95:percentile(.95),
          p99:percentile(.99),worst:d.at(-1),over50:d.filter(x=>x>50).length,
          within120:d.filter(x=>x>0&&x<=1000/120).length}
      }
      const {backend,quality,drawingBuffer,shadowSize,antialias,waterBackend}=window.siteTest.state().graphics
      return {backend,quality,drawingBuffer,shadowSize,antialias,waterBackend,
        firstSpray:stats(first),continuous:stats(times),windows,missedSpray,visibility:document.visibilityState}
    },minimumMs)
    await page.keyboard.up('e')
    if(errors.length)throw Error(errors.join('\n'))
    if(sample.backend!==(mode==='webgpu'?'WebGPU':'WebGL2')||sample.waterBackend!=='wasm'||
       sample.quality!=='Ultra'||!sample.antialias||sample.shadowSize!==4096||
       sample.visibility!=='visible'||sample.missedSpray||sample.windows.some(w=>w.increments.some(n=>n<=0))){
      throw Error('Invalid load or inactive work '+JSON.stringify(sample))
    }
    return sample
  }finally{await context.close()}
}
