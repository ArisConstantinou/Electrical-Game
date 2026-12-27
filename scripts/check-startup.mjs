// Exercise the real startup budgets and graphics fallback with deterministic
// clocks. No downloaded assets, display context, profile or output directory.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {installedModules} from './remake-dependencies.mjs'

const esbuild=createRequire(installedModules()+'/_checks.js')('esbuild')
const files=new Map()
const timers=new Map()
let seq=0,now=0
function next(ms){
  now+=ms
  for(const [id,t] of timers)if(t.at<=now){timers.delete(id);t.fn()}
}
const env={
  console:{warn(){}},
  URL,URLSearchParams,
  location:{href:'https://megarz0r.com/game/?demo=yes#work',search:'?demo=yes'},
  navigator:{gpu:{}},
  setTimeout(fn,ms){timers.set(++seq,{at:now+ms,fn});return seq},
  clearTimeout(id){timers.delete(id)},
  requestAnimationFrame(){return 5},
  cancelAnimationFrame(id){assert.equal(id,5)},
}
function unit(name){
  const source=readFileSync(new URL('../remake/'+name+'.ts',import.meta.url),'utf8')
  const js=esbuild.transformSync(source,{format:'cjs',target:'es2022',loader:'ts'}).code
  const module={exports:{}}
  runInNewContext(js,{...env,module,require:key=>{assert.ok(files.has(key),key);return files.get(key)}})
  files.set('./'+name,module.exports)
  return module.exports
}
const {fileProgress,duringStartup,StartupTimeout,showStage}=unit('startup')
let pct=10
for(const [loaded,total] of [[0,0],[1,1],[1,47],[42,47],[47,47],[48,52],[52,52]]){
  const progress=fileProgress(pct,loaded,total)
  assert.ok(progress>=pct&&progress<=75)
  pct=progress
}
assert.equal(pct,75)
const hidden=showStage()
next(100);await hidden
const never=new Promise(()=>{})
assert.equal(await duringStartup(Promise.resolve(42),'site',1000),42)
assert.equal(timers.size,0)
const broken=new Error('USB graphics adapter disconnected')
await assert.rejects(duringStartup(Promise.reject(broken),'graphics',10),e=>e===broken)
assert.equal(timers.size,0)
const missing=duringStartup(never,'site',90000)
next(90000)
await assert.rejects(missing,e=>e instanceof StartupTimeout&&e.stage==='site')

let release,disposed=0,initCalls=0
class GPU {
  init(){initCalls++;return new Promise(resolve=>{release=resolve})}
  dispose(){disposed++}
}
class WebGL {
  constructor({canvas}){this.domElement=canvas}
}
files.set('three',{WebGLRenderer:WebGL})
files.set('three/webgpu',{Renderer:GPU,StandardNodeLibrary:class {fromMaterial(){}},WebGPUBackend:class {}})
files.set('./site-buffers',{useSiteBuffers:b=>b})
files.set('./surface-gpu',{})
files.set('./water-gpu',{})
const {firstFrame,createRenderer,usingWebGPU,webglURL}=unit('graphics')
assert.equal(webglURL(),'https://megarz0r.com/game/?demo=yes&renderer=webgl#work')
const fresh={dataset:{}}
const original={cloneNode:()=>fresh,replaceWith:c=>assert.equal(c,fresh)}
const starting=createRenderer(original)
next(10000)
const gl=await starting
assert.equal(gl.domElement,fresh)
assert.equal(fresh.dataset.renderer,'webgl2')
assert.equal(usingWebGPU(),false)
release();await Promise.resolve()
assert.equal(disposed,1)
env.location.search='?renderer=webgl'
await createRenderer(fresh);assert.equal(initCalls,1)
await firstFrame(gl)
const frame=firstFrame({isWebGPURenderer:true,backend:{device:{queue:{onSubmittedWorkDone:()=>never}}}})
next(20000)
await assert.rejects(frame,e=>e instanceof StartupTimeout&&e.stage==='frame')
assert.equal(timers.size,0)
console.log('Startup passed: multi-batch progress, hidden frame, file timeout, late GPU, WebGL recovery, stalled queue and timer cleanup.')
