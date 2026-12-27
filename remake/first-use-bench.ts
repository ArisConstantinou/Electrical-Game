// Local preview only. ?inspect=1&firstUse=tools&full=1&pipelines=1
// exercises each hotkey twice from the earliest enabled Start. Also accepts
// water, case, break, surfaces or crew (&live=1 for the entire walk).
// Fixed-camera image tests use manual=1 with film, pool, walls or parity.
// Sample rAF intervals including the frame that handles each press.
import type {World} from './world'
import type {Work} from './work'
import {keys,tools} from './work'
import type {Input} from './input'
import type {CrewOrders} from './crew-orders'
import {graphicsInfo,isGPU,type GameRenderer} from './graphics'

const log=(data:unknown)=>console.info('firstUse '+JSON.stringify(data))
const now=()=>performance.now()
const round=(v:number)=>Math.round(v*10)/10
const frame=()=>new Promise<number>(r=>requestAnimationFrame(r))
const query=new URLSearchParams(location.search)
if(query.has('manual')){
  let seed=4881
  Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
let pipelines=0,asyncPipelines=0,cost=0
let maxFrame=0
let stage='start'
const times:Record<string,number>={}
const profile=query.get('pipelines')==='1'
export function inspectRenderer(renderer:GameRenderer){
  if(!profile)return
  if(!isGPU(renderer)){
    const gl=renderer.getContext()
    const original=gl.createProgram.bind(gl)
    gl.createProgram=()=>{pipelines++;return original()}
    return
  }
  type Backend={createRenderPipeline:(obj:unknown,list:Promise<unknown>[]|null)=>void}
  const b=renderer.backend as unknown as Backend,create=b.createRenderPipeline.bind(b)
  const info=(b as unknown as {device?:{adapterInfo?:{vendor:string,architecture:string}}}).device?.adapterInfo
  if(info)log({adapter:info.vendor,architecture:info.architecture})
  b.createRenderPipeline=(obj,list)=>{
    const start=now()
    create(obj,list)
    if(!list&&query.has('details')){
      const o=obj as {object:import('three').Object3D,geometry?:{type:string},material:{name:string,type:string,transparent:boolean,map?:unknown},context:{sampleCount:number}}
      log({miss:[o.object.name,o.object.parent?.name,o.material.name,o.material.type,o.context.sampleCount,o.object.parent?.parent?.name,o.object.parent?.parent?.parent?.name,o.geometry?.type,!!o.material.transparent,!!o.material.map]})
    }
    if(list)asyncPipelines++
    else pipelines++
    cost+=now()-start
  }
}
function drawStats(){
  const data=profile?{sync:pipelines,async:asyncPipelines,createMs:round(cost)}:{}
  pipelines=asyncPipelines=cost=0
  return data
}
export function record(label:string){
  if(label===stage)return
  stage=label;times[label]=round(now())
  if(profile)log({stage:label,at:times[label],...drawStats()})
}
function stats(d:number[]){
  const sorted=[...d].sort((a,b)=>a-b),n=d.length
  const p=(q:number)=>round(sorted[Math.ceil(q*n)-1])
  const fps=(v:number[])=>round(1000*v.length/v.reduce((a,b)=>a+b,0))
  return {n,fps:fps(d),low:fps(sorted.slice(-Math.ceil(n/100))),median:p(.5),p95:p(.95),p99:p(.99),max:p(1),
    over50:d.filter(v=>v>50).length,over100:d.filter(v=>v>100).length}
}
function key(code:string,down:boolean){
  document.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,bubbles:true,cancelable:true}))
}
export async function sample(world:World,work:Work,input:Input,orders:CrewOrders){
  const route=query.get('firstUse')!
  const {renderer,player,water}=world
  const graphics=()=>({quality:world.ultra?'Ultra':'Standard',buffer:[renderer.domElement.width,renderer.domElement.height],
    shadows:world.site.shadowSize,...graphicsInfo(renderer)})
  const startup=performance.getEntriesByName('site-ready')[0].startTime
  const heap=()=>Math.round(((performance as Performance&{memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize??0)/1048576)
  log({route,ready:round(startup),...graphics(),visible:document.visibilityState,times,heapMiB:heap(),...drawStats()})
  input.autoLock=false
  if(profile&&query.has('details')){
    // Separate long JS tasks from the display interval. A delayed rAF
    // alone doesn't establish that simulation, rendering or GC was slow.
    if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')){
      const observer=new PerformanceObserver(entries=>{
        for(const entry of entries.getEntries()){
          const p=entry as PerformanceEntry&{renderStart:number,scripts:Array<{duration:number,sourceFunctionName:string}>}
          if(p.startTime<startup||p.duration<60)continue
          log({late:round(p.startTime),duration:round(p.duration),
            render:p.renderStart?round(p.startTime+p.duration-p.renderStart):0,
            scripts:p.scripts?.filter(s=>s.duration>=6).map(s=>[s.sourceFunctionName,round(s.duration)]).slice(0,6)})
        }
      })
      observer.observe({type:'long-animation-frame'})
    }
    const start=document.getElementById('begin')!
    let down=0
    start.addEventListener('click',()=>{down=now()},{capture:true,once:true})
    start.addEventListener('click',()=>{log({startClickMs:round(now()-down)})},{once:true})
  }
  const click=()=>document.getElementById('begin')!.click()
  if(query.has('gesture'))await new Promise<void>(r=>document.getElementById('begin')!.addEventListener('click',()=>r(),{once:true}))
  else click()
  const atWall=()=>Object.assign(player,{x:-.64,z:-2.06,yaw:0,pitch:-.23})
  if(route==='crew')Object.assign(player,{x:0,z:1.55,yaw:0,pitch:-.42})
  else atWall()
  world.view()
  let prev=await frame()
  const all:number[]=[]
  const costs:Record<string,number>={}
  if(profile&&query.has('details')){
    function probe(o:object,k:string){
      const hooks=o as Record<string,(...p:unknown[])=>unknown>,f=hooks[k]
      const name=o.constructor.name+'.'+k
      hooks[k]=function(...p:unknown[]){
        const begin=now()
        try{return f.apply(this,p)}
        finally{costs[name]=Math.max(costs[name]??0,now()-begin)}
      }
    }
    probe(world,'draw');probe(world,'advance');probe(world,'aim')
    probe(work,'update');probe(world.rig,'update');probe(world.rig.pipeMotion,'mount')
    if(route==='crew'||route==='water'){
      probe(orders,'update');probe(world.water,'update');probe(world.waterTargets,'update')
      probe(world.water['runoff']['scenery'],'render')
      probe(world.crew,'update');probe(world.station,'update');probe(world.site.depth,'drawView')
      for(const wall of world.walls)probe(wall.body,'rebuild')
    }
    if(route==='break'){
      const wall=world.walls[0].body
      const tile=wall as unknown as {rebuild:(candidate?:unknown[])=>void}
      const rebuild=tile.rebuild
      tile.rebuild=function(p){
        const t=now()
        rebuild.call(this,p)
        log({rebuildMs:round(now()-t),forecast:p?.length??0})
      }
      for(const [obj,k] of [[wall,'hit'],[wall,'rebuild'],[wall.prepareDebris(),'emit'],[world.coat,'chip'],[work,'inspect'],[work,'cut'],[work,'drawGuide'],[world.site.depth,'drawView']] as const)probe(obj,k)
    }
  }
  const hits=[0,0,0]
  async function measure(label:string,n:number,action?:(i:number)=>void){
    const d:number[]=[],cpu:number[]=[]
    let steps=water.waterSteps,jet=0,removed=work.removed,active=0
    const model=(world.rig as unknown as {active:string})
    let shown=-1
    const since=prev
    const ms=query.get('full')!=='0'?(label.endsWith('-equip')?130:label.endsWith('-use')?label.startsWith('hammer')?700:320:0):0
    for(let i=0;i<n||prev-since<ms||i<45&&shown<0&&label.endsWith('-equip');i++){
      const before=now()
      action?.(i)
      const t=await frame()
      if(t<=prev||document.hidden)throw Error('Noncontiguous sample '+label)
      d.push(t-prev);cpu.push(now()-before);maxFrame=Math.max(maxFrame,t-prev);prev=t
      if(water['spraying'])jet++
      if(work.working)active++
      if(shown<0&&model.active===work.tool)shown=i
    }
    all.push(...d)
    if(Object.keys(costs).length){
      const heavy=Object.entries(costs).filter(([,v])=>v>=(route==='break'?2:10)).map(([k,v])=>[k,round(v)])
      if(heavy.length)log({during:label,heavy})
      for(const k in costs)costs[k]=0
    }
    const result={label,until:round(now()),...stats(d),longAt:d.indexOf(Math.max(...d)),wallMax:round(Math.max(...cpu)),shown,active,jet,
      waterSteps:water.waterSteps-steps,removed:work.removed-removed,...drawStats()}
    if(!isGPU(renderer)&&profile&&result.sync&&query.has('details')){
      const programs=renderer.info.programs
      log({newGL:programs?.slice(-Math.min(result.sync,5)).map(p=>[p.name,(p as unknown as {cacheKey:string}).cacheKey?.slice(0,115)])})
    }
    if(label.endsWith('-equip')&&shown<0)throw Error('Missing equipped model '+label)
    if((label.startsWith('hose-')&&label.endsWith('-use')||label.endsWith('-floor'))&&!jet)
      throw Error('Hose did not run during '+label)
    if(route==='break'&&label.endsWith('-first-use')&&result.removed<=0)throw Error('Hammer did not fracture clay')
    log(route==='crew'?{...result,hits:[...hits]}:result)
  }
  async function select(id:string){
    const digit=keys[tools.findIndex(t=>t[0]===id)]
    const code=(/^\d$/.test(digit)?'Digit':'Key')+digit
    key(code,true);key(code,false)
    if(work.tool!==id)throw Error('Wrong selection '+id+' / '+work.tool)
  }
  if(route==='film'){
    if(!query.has('manual'))throw Error('Use manual=1 for fixed time')
    const source=renderer.domElement,canvas=document.createElement('canvas')
    canvas.width=source.width;canvas.height=source.height
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    const sample=()=>{
      world.draw()
      ctx.drawImage(source,0,0)
      const block=(dx:number,dy:number)=>{
        const bytes=ctx.getImageData(source.width/2+dx-12,source.height/2+dy-12,24,24).data
        let v=0
        for(let i=0;i<bytes.length;i+=4)v+=.21*bytes[i]+.72*bytes[i+1]+.07*bytes[i+2]
        return round(v/(bytes.length/4))
      }
      return [block(0,0),block(-450,-95),block(200,-150)]
    }
    const worker=world.crew.operators[0].model
    Object.assign(player,{x:-1.45,z:.38})
    for(const [x,y,z] of [[-1.66,.872,2.64],[-.711,.255,2.877],[worker.position.x,worker.position.y+1.23,worker.position.z]]){
      player.yaw=Math.atan2(player.x-x,player.z-z)
      player.pitch=Math.atan2(y-player.eye,Math.hypot(x-player.x,z-player.z))
      world.view()
      world.rig.group.visible=false
      world.scene.updateMatrixWorld(true)
      world.aim(true)
      const ray=world.ray.ray,to=ray.at(4.2,world.camera.position.clone())
      const impact=world.waterTargets.hit(ray,to)
      if(!impact)throw Error('No target')
      world.render(0)
      const dry=sample()
      impact.wet(to,8)
      const hit=Array.from(world.waterTargets['finishes'].keys()).at(-1)?.name
      world.waterTargets.update(.016,()=>{})
      const wet=sample()
      const second=sample()
      for(let i=0;i<18;i++)world.waterTargets.update(75,()=>{})
      const restored=sample()
      if(wet[0]>=dry[0]||wet.slice(1).some((v,i)=>v!==dry[i+1])||restored.some((v,i)=>v!==dry[i]))
        throw Error('Wet, adjacent or restored sample failed on '+hit)
      log({hit,dry,wet,second,restored,left:world.waterTargets['finishes'].size,...drawStats()})
    }
    return
  }
  if(route==='surfaces'){
    const worker=world.crew.operators[0].model
    Object.assign(player,{x:-1.45,z:.38})
    function look(x:number,y:number,z:number){
      player.yaw=Math.atan2(player.x-x,player.z-z)
      player.pitch=Math.atan2(y-player.eye,Math.hypot(x-player.x,z-player.z))
      world.view()
    }
    await measure('enter',18)
    await select('hose')
    await measure('hose-equip',16)
    const surfaces:Record<string,()=>void>={
      apprentice:()=>look(worker.position.x,worker.position.y+1.23,worker.position.z),
      helmet:()=>look(worker.position.x,worker.position.y+1.74,worker.position.z),
      mixer:()=>look(-1.66,.872,2.64),
      bucket:()=>look(-1.56,.155,2.33),
      bags:()=>look(-.711,.255,2.877)
    }
    for(let pass=0;pass<2;pass++)for(const [target,aim] of Object.entries(surfaces)){
      aim()
      key('KeyE',true)
      await measure(target+'-'+pass,46,aim)
      const wet=Array.from(world.waterTargets['finishes'].keys(),mesh=>mesh.name||mesh.parent?.name)
      log({target,wet:wet.slice(-6)})
      key('KeyE',false)
      await measure(target+'-rest-'+pass,10)
    }
    return
  }
  if(route==='parity'||route==='pool'||route==='walls'){
    if(!query.has('manual'))throw Error('Use manual=1 for fixed time')
    const tick=(window as unknown as {advanceTime:(ms:number)=>void}).advanceTime
    const canvas=document.createElement('canvas'),source=renderer.domElement
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    async function compare(label:string,n:number){
      for(let i=0;i<n;i++){
        // Rendering allocates different numbers of internal UUIDs. Use an
        // independent identical stream per step for the spray particles.
        let seed=4881+100*n+i
        Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
        tick(16)
      }
      if(!n)world.draw()
      canvas.width=source.width;canvas.height=source.height
      ctx.drawImage(source,0,0)
      const buffer=ctx.getImageData(0,0,canvas.width,canvas.height).data
      const hash=await crypto.subtle.digest('SHA-256',buffer.buffer)
      const small=document.createElement('canvas'),g=small.getContext('2d')!
      small.width=48;small.height=27;g.imageSmoothingQuality='high'
      g.drawImage(canvas,0,0,48,27)
      const thumb=btoa(String.fromCharCode(...g.getImageData(0,0,48,27).data))
      log({parity:label,thumb:query.has('pixels')?thumb:undefined,hash:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join(''),
        waterSteps:water.waterSteps,...graphics()})
      await frame()
    }
    if(route==='walls'){
      const selection=world.walls.filter(w=>w.spec.width>2&&w.spec.height>1.8).slice(0,3)
      if(selection.length<2)throw Error('Missing test walls')
      world.rig.group.visible=false
      const observe=async(id:string)=>{
        for(const wall of selection){
          world.camera.position.set(0,1.21,.68).applyMatrix4(wall.root.matrixWorld)
          world.camera.lookAt(wall.root.localToWorld(world.camera.position.clone().set(0,1.21,0)))
          world.camera.updateMatrixWorld(true)
          await compare(id+wall.spec.id,0)
        }
      }
      await observe('dry')
      for(const wall of selection.slice(0,2)){
        const film=water['walls'].get(wall.spec.id)!
        for(let i=0;i<24;i++){
          film.spray(0,1.21,false,26,.68,true)
          film.update(1/60,()=>{})
        }
        await observe('wet'+wall.spec.id+'-')
      }
      return
    }
    if(route==='pool'){
      Object.assign(player,{x:.18,z:1.75,yaw:0,pitch:-.78})
      world.view()
      await compare('before',0)
      const point=world.camera.position.clone()
      for(let x=-15;x<=15;x++)for(let z=-20;z<=9;z++){
        water['deposit'](point.set(x*.08,0,z*.08),3)
      }
      for(let i=0;i<50;i++)water.update(1/60,point,null)
      await compare('capture',0)
      await compare('still',0)
      player.yaw=.4;world.view();await compare('rotated',0)
      player.x=-.14;world.view();await compare('moved',0)
      return
    }
    await compare('dry',3)
    key('Digit8',true);key('Digit8',false)
    key('KeyE',true)
    await compare('wall',20)
    player.pitch=-1.24
    await compare('floor',31)
    key('KeyE',false)
    player.pitch=-.92
    await compare('reflection',4)
    return
  }
  if(route==='case'){
    await measure('enter',4)
    for(let i=0;i<2;i++){
      await measure('inventory-'+i,32,n=>{if(!n){key('KeyQ',true);key('KeyQ',false)}})
      await measure('inspect-'+i,20,n=>{if(!n){key('KeyI',true);key('KeyI',false)}})
      await measure('close-'+i,15,n=>{if(!n){key('KeyQ',true);key('KeyQ',false)}})
    }
    return
  }
  await measure('enter',18)
  await measure('idle',35)
  if(route==='crew'){
    orders.resize(3)
    const wall=world.walls.find(w=>w.spec.id===1)!
    const lanes=[-1.13,-.1,.94]
    for(const x of lanes){
      for(let i=0;i<17;i++){
        const local=world.camera.position.clone().set(x,1.015+i*.047,0)
        work.mark({wall,local,world:wall.root.localToWorld(local.clone()),distance:.8,back:false})
      }
      work.cancel()
      orders.assignSpray(work.paint.at(-1)!.run)
    }
    const cut=work.cut.bind(work)
    work.cut=(a,...rest)=>{
      const removed=cut(a,...rest)
      const lane=lanes.findIndex(x=>Math.abs(a.local.x-x)<.125)
      if(removed&&lane>=0)hits[lane]++
      return removed
    }
    const live=query.has('live')
    const launch=now()
    const workload:number[]=[]
    for(let i=0;(live?now()-launch<45000:i<570)&&!hits.every(n=>n>=2);i++){
      if(live){
        const t=await frame()
        workload.push(t-prev)
        prev=t
        continue
      }
      work.update(.04,false,false,false);orders.update(.04);world.crew.update(.04,world.camera.position)
      world.scene.updateMatrixWorld(true)
    }
    if(!hits.every(n=>n>=2))throw Error('Three chases failed')
    // The setup intentionally fast-forwards into three ongoing jobs.
    // Log its cost separately from the interactive sequence.
    const setup=await frame()
    log({setupMs:round(setup-prev),hits:[...hits],...(live?{launch:stats(workload),...drawStats()}: {})})
    prev=setup
    await measure('approach',25)
  }
  const list=route==='break'?['hammer']:route==='tools'?['spray','hammer','drill','grinder','driver','box','level','trowel','shovel','pvc','cutter','spring','tape','hose']:['hose']
  for(let pass=0;pass<2;pass++){
    for(const id of list){
      if(route!=='crew')atWall()
      const name=id+(pass?'-repeat':'-first')
      await select(id)
      await measure(name+'-equip',14)
      key('KeyE',true)
      await measure(name+'-use',id==='hose'?36:18)
      if(id==='hose'&&route!=='crew'){
        player.pitch=-1.24
        await measure(name+'-floor',48)
      }
      if(route==='crew')await measure(name+'-continuous',99)
      key('KeyE',false)
      await measure(name+'-release',6)
    }
  }
  const view=(window as unknown as {render_game_to_text:()=>string})
  const data=JSON.parse(view.render_game_to_text())
  log({done:route,mode:data.mode,tool:data.tool,player:data.player,heapMiB:heap(),...stats(all),maxFrame:round(maxFrame),...graphics()})
}
