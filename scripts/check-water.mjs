// Run from the authoring checkout with node scripts/check-water.mjs.
// Bundle in memory. All fixtures operate on the real solver, without WebGL.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {installedModules} from './remake-dependencies.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const deps=installedModules()
const require=createRequire(path.join(deps,'_wire.js'))
const js=require('esbuild').buildSync({
  stdin:{contents:"export {Water} from './remake/water'; export {Scene} from 'three'",resolveDir:root},
  nodePaths:[deps],write:false,bundle:true,platform:'node',format:'esm',target:'es2022'
}).outputFiles[0].contents
const {Water,Scene}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
const world=new Scene(),water=new Water(world)
const r=water.runoff
const point=(x,z)=>({x:(x+.5)*.04-5,z:(z+.5)*.04-4})
const volume=()=>r.depth.reduce((sum,d)=>sum+d,0)
const close=(a,b)=>assert.ok(Math.abs(a-b)<.00001*Math.max(1,b),a+' differs from '+b)
function correlation(dx,dz){
  let s=0,t=0,st=0,ss=0,tt=0,n=0
  for(let z=40;z<160;z++)for(let x=40;x<210;x++){
    const i=x+250*z,a=r.depth[i],b=r.depth[i+dx+dz*250]
    s+=a;t+=b;st+=a*b;ss+=a*a;tt+=b*b;n++
  }
  return (st-s*t/n)/Math.sqrt((ss-s*s/n)*(tt-t*t/n))
}
function run(count){
  for(let i=0;i<count;i++)r.update(.02,i*.02)
  assert.ok(r.depth.every(d=>Number.isFinite(d)&&d>=0))
}
try{
  // Uniform rain isolates the floor from any repetitive mouse path.
  for(let z=0;z<200;z++)for(let x=0;x<250;x++)r.add(point(x,z),.11,0)
  run(200)
  close(volume(),5500)
  const repeats=[correlation(10,3),correlation(-4,7)]
  console.log('Depth correlation at the former diagonal repeats',repeats)
  assert.ok(repeats.every(v=>Math.abs(v)<.65),'Regular diagonal pools returned')
  const baseline=r.relief.slice()
  water.reset([{x:0,z:0,yaw:0,width:10,depth:.12}])
  assert.equal(volume(),0)
  assert.equal(r.plane.visible,false)
  assert.ok(r.image.every(v=>v===0))
  assert.deepEqual(r.relief,baseline)
  r.add(point(125,99),3,0)
  assert.equal(volume(),0,'Wall cells must reject drops')
  r.add(point(125,100),4,0)
  run(65)
  assert.ok(r.plane.visible)
  close(volume(),4)
  assert.ok(r.depth.subarray(0,250*100).every(d=>d===0),'Flow crossed a wall')
  water.reset([])
  for(const [x,z] of [[0,0],[0,199],[249,0],[249,199]])r.add(point(x,z),3,0)
  run(12)
  close(volume(),12)
  assert.equal(r.depth[125+100*250],0)
  water.reset([])
  r.add(point(80,90),5,0)
  run(35)
  const local=r.depth.slice()
  // A full scan with the same input must agree with the bounded solver.
  water.reset([])
  r.add(point(80,90),5,0)
  r.left=r.near=0;r.right=249;r.far=199
  run(35)
  assert.deepEqual(r.depth,local)
  console.log('Runoff passed: irregular pooling, mass, walls, edges, reset, local vs full solve.')
}finally{
  water.dispose()
  assert.equal(world.children.length,0)
}
