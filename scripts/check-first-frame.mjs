// Run in memory with the same version of Three as the game. A covered
// staging frame may change renderer caches but must never edit the shift.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {gzipSync} from 'node:zlib'
import {installedModules} from './remake-dependencies.mjs'

const require=createRequire(installedModules()+'/_checks.js')
const {transformSync}=require('esbuild'),T=require('three')
const deps={three:T,'./surface':{finishes:new WeakMap()},'./graphics':{isGPU:r=>r.gpu},
  './work':{tools:[['hammer'],['cutter'],['spring']]},'./tool-clearance':{cells(){}}}
function unit(name,globals={}){
  const source=readFileSync(new URL('../remake/'+name+'.ts',import.meta.url),'utf8')
  const js=transformSync(source,{format:'cjs',target:'es2022',loader:'ts',
    define:{'import.meta.env.DEV':'false','import.meta.env.BASE_URL':'"/game/"'}}).code
  const module={exports:{}}
  runInNewContext(js,{module,...globals,require:id=>{assert.ok(deps[id],id);return deps[id]}})
  return deps['./'+name]=module.exports
}

const {pairedViews}=unit('paired-views')
const {prepareView,prepareCase}=unit('first-frame')
const scene=new T.Scene(),camera=new T.PerspectiveCamera(),sun=new T.DirectionalLight()
const paint=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),1)
const matrix=new T.Matrix4().makeTranslation(3,2,1)
paint.visible=false;paint.count=0;paint.setMatrixAt(0,matrix)
const held=new T.Mesh(),hidden=new T.Mesh(),stock=new T.Mesh(),hammer=new T.Mesh()
const cutter=new T.Group().add(hidden),db=new T.Mesh(),outline=new T.Mesh(),marker=new T.Mesh()
hidden.visible=false
camera.add(held);scene.add(camera,sun,paint)
const work={marks:{children:[paint]},boxes:{prepareOutline:()=>outline},pvc:{prepareMarker:()=>marker}}
const mirror=new T.PerspectiveCamera(),map=new Map(),initial={},reflection={}
let fail='',target=initial,draws=0,kit=0
const compiled=[],prepared=[]
const create=({pipeline},jobs)=>jobs.push(Promise.resolve().then(()=>{
  if(fail==='job')throw Error('GPU lost')
  if(fail!=='missing')map.set(pipeline,{pipeline:{}})
}))
const backend={createRenderPipeline:create,get:p=>map.get(p)??{}}
const renderer={gpu:true,backend,extensions:{has:()=>true},compile:()=>compiled.push(target),
  getRenderTarget:()=>target,setRenderTarget:t=>target=t,render(){
    assert.ok(hidden.visible&&paint.visible&&!held.frustumCulled)
    assert.equal(paint.count,1)
    draws++
    if(this.gpu)backend.createRenderPipeline({pipeline:{}},null)
    if(fail==='draw')throw Error('staging interrupted')
  }}
const world={scene,camera,renderer,waterTargets:{prepareObject:o=>prepared.push(o)},
  water:{reflectionCamera:()=>mirror,reflectionTarget:reflection,withDryEffects:fn=>fn()},
  rig:{prepareHeld:id=>({root:({hammer:held,cutter,spring:stock,db})[id]??id}),poseShadow(){}},
  crew:{firstHammer:hammer}}
await prepareCase(world,{prepare:()=>{kit++},prime:()=>{assert.equal(kit,1);kit++}})
assert.equal(kit,2)
assert.deepEqual(prepared,['box',db,'pvc'])
for(const [failure,message] of [['',null],['draw',/interrupted/],['job',/GPU lost/],['missing',/shaders unavailable/]]){
  fail=failure
  sun.shadow.needsUpdate=false
  const ready=prepareView(world,work)
  assert.equal(backend.createRenderPipeline,create)
  assert.equal(held.parent,camera)
  assert.equal(camera.children.length,1)
  for(const temp of [cutter,stock,hammer,db,outline,marker])assert.equal(temp.parent,null)
  assert.equal(hidden.visible,false)
  assert.ok(held.frustumCulled&&sun.shadow.needsUpdate)
  assert.equal(paint.count,0)
  assert.equal(paint.visible,false)
  const actual=new T.Matrix4()
  paint.getMatrixAt(0,actual)
  assert.deepEqual(actual,matrix)
  if(message)await assert.rejects(ready,message)
  else await ready
}
assert.equal(prepared.at(-1),hammer)
fail='';renderer.gpu=false;draws=0
await prepareView(world,work)
assert.deepEqual(compiled,[initial,reflection])
assert.equal(target,initial)
assert.equal(draws,2)

// Only matching opaque draws may share shader code. The reflection must
// have its own render group to avoid leaking transforms to the main view.
class Uniforms{
  isNodeUniformsGroup=true
  constructor(name,group){this.name=name;this.groupNode=group}
}
class Group{constructor(name,bindings){this.name=name;this.bindings=bindings}}
const uniforms=Object.assign(new Uniforms('view',{shared:true}),{uniforms:[{}],visibility:3})
const program={bindings:[new Group('render',[uniforms])],usedTimes:1}
const cache=new Map(),get=o=>cache.get(o.initialCacheKey)??program
const nodes=renderer._nodes={getForRender:get,nodeBuilderCache:cache}
const item={object:held,camera,scene,material:new T.MeshStandardMaterial(),initialNodesCacheKey:7,
  initialCacheKey:1,context:{textures:[{colorSpace:T.LinearSRGBColorSpace}]}}
const second={...item,camera:mirror,initialCacheKey:2,context:{textures:[{colorSpace:T.NoColorSpace}]}}
assert.throws(()=>pairedViews(world,()=>{
  nodes.getForRender(item)
  nodes.getForRender({...second,initialNodesCacheKey:9})
  nodes.getForRender({...second,material:new T.MeshStandardMaterial()})
  assert.equal(cache.size,0)
  const copy=nodes.getForRender(second)
  assert.notEqual(copy,program)
  const view=copy.bindings[0].bindings[0]
  assert.notEqual(view,uniforms)
  assert.notEqual(view.uniforms,uniforms.uniforms)
  assert.equal(view.uniforms[0],uniforms.uniforms[0])
  assert.equal(view.visibility,3)
  throw Error('abort mirror')
}),/abort mirror/)
assert.equal(nodes.getForRender,get)

let pack,payload,started=0,ended=0,raw=0
deps['three/addons/loaders/GLTFLoader.js']={GLTFLoader:class{
  manager={itemStart(){started++},itemEnd(){ended++}}
  parseAsync(b,url){assert.equal(url,'https://example.test/game/assets/worker/');return Buffer.from(b)}
  loadAsync(url){raw++;assert.equal(url,'/game/assets/worker/worker.glb');return 'fallback'}
}}
const {workerModel}=unit('worker-model',{URL,DecompressionStream,Response,
  fetch:async()=>new Response(payload),document:{baseURI:'https://example.test/game/',querySelector:()=>pack}})
const original=Buffer.from('compressed without loss')
assert.equal(await workerModel('worker.glb'),'fallback')
pack={href:'/game/assets/worker.bin',dataset:{bytes:String(original.length)}}
payload=gzipSync(original)
assert.deepEqual(await workerModel('worker.glb'),original)
for(payload of [gzipSync('short'),Buffer.from('invalid')])assert.equal(await workerModel('worker.glb'),'fallback')
assert.deepEqual([started,ended,raw],[3,3,3])
// A denied, failed or delayed module worker must not block Start or lose
// sections that a second worker has already delivered. No real timers or files.
deps['./wall-sections']={}
const wallSpecs=[{id:1,width:3,height:2},{id:2,width:2,height:2},{id:3,width:1,height:2}]
const timers=new Set(),machines=[]
let denied=false
class Machine{
  constructor(){if(denied)throw Error('disabled');machines.push(this)}
  postMessage({initial}){this.specs=initial}
  run(data){this.onmessage({data})}
  terminate(){this.stopped=true}
}
const scheduler={Worker:Machine,URL:class{},navigator:{hardwareConcurrency:8},
  setTimeout(fn,ms){const id={fn,ms};timers.add(id);return id},clearTimeout:id=>timers.delete(id)}
const {prepareWalls}=unit('impact',scheduler)
for(const mode of ['ok','denied','failed','timeout','low']){
  denied=mode==='denied'
  scheduler.navigator.hardwareConcurrency=mode==='low'?2:8
  machines.length=0
  const job=prepareWalls(wallSpecs)
  assert.equal(machines.length,denied||mode==='low'?0:2)
  for(const [i,w] of machines.entries()){
    if(i===1&&mode==='failed'){w.onerror();continue}
    if(i===1&&mode==='timeout')continue
    w.run('started')
    for(const spec of w.specs)w.run({spec,parts:[]})
  }
  function fire(){
    const next=[...timers].sort((a,b)=>a.ms-b.ms)[0]
    assert.ok(next)
    timers.delete(next)
    next.fn()
  }
  if(mode==='timeout')fire()
  await job.started
  const pending=job.collect()
  if(mode==='timeout')fire()
  const result=await pending
  assert.equal(result.size,mode==='ok'?3:machines.length?1:0)
  assert.ok(machines.every(w=>w.stopped))
  assert.equal(timers.size,0)
}
console.log('First frame recovery, both camera variants, isolated uniform groups, model fallback and wall worker lifecycle passed.')
