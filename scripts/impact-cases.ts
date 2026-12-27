import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {Bond,Surface,type Loss} from '../remake/fracture'
import {forecast} from '../remake/impact.worker'
import {verifiedMesh,type Response} from '../remake/impact'
import {indexDepth} from '../remake/depth-index'
import {fragments} from '../remake/rubble'
import {flake} from '../remake/flake'

import {packWall,buildSections,wallSeed} from '../remake/wall-sections'
import {initialPlan} from '../remake/plan'
import type {BufferGeometry} from 'three'

function compareWall(a:BufferGeometry,b:BufferGeometry){
  for(const key of ['position','uv','normal','color'])
    assert.deepEqual(a.attributes[key].array,b.attributes[key].array)
  assert.deepEqual(a.index!.array,b.index!.array)
  assert.deepEqual(a.groups,b.groups)
  assert.deepEqual(a.boundingSphere,b.boundingSphere)
  b.computeBoundingBox()
  assert.deepEqual(a.boundingBox,b.boundingBox)
}

function initialWalls(){
  let sections=0,probes=0
  for(const spec of initialPlan.walls){
    const transfers:Transferable[]=[]
    const result=packWall(spec,transfers)
    const received=structuredClone(result,{transfer:transfers})
    assert.equal(result.parts[0].geometry.position.length,0)
    const make=()=>new Bond(spec.width,spec.height,spec.depth,wallSeed(spec.id))
    const remote=make(),direct=make()
    const original=buildSections(direct)
    for(const a of buildSections(remote,received)){
      const step=original.next()
      assert.equal(step.done,false)
      const b=step.value
      compareWall(a.geometry,b.geometry)
      assert.deepEqual(a.fine.size,b.fine.size)
      for(const [id,g] of a.fine){
        compareWall(g,b.fine.get(id)!)
        probes++
      }
      assert.deepEqual(a.surface.ranges,b.surface.ranges)
      // Cover two tiles on the same frame and check that all pending
      // index uploads still refer to the correct brick and mortar runs.
      const ids=[...a.surface.ranges.keys()]
      for(const tile of [ids[0],ids.at(-1)!]){
        a.surface.cover(a.geometry,tile)
        b.surface.cover(b.geometry,tile)
      }
      assert.deepEqual(a.geometry.index!.array,b.geometry.index!.array)
      assert.deepEqual(a.geometry.index!.updateRanges,b.geometry.index!.updateRanges)
      sections++
    }
    assert.ok(original.next().done)
    assert.deepEqual(remote.dirty,direct.dirty)
  }
  assert.ok(probes>0)
  console.log(initialPlan.walls.length+' initial walls, '+sections+' sections and '+probes+' weathered tiles identical after transfer and cuts.')
}

export function impactCases(){
  initialWalls()
  const wall=new Bond(2.4,2.8,.2,892), point=new Vector3(.42,1.59,0)
  assert.equal(wall.hit(point,.038,1),0,'A first hammer blow should load the face, not remove it')
  assert.equal(wall.changes.size,0)
  const saved=wall.serialize()
  assert.ok(saved.fatigue.length>0)
  const restored=new Bond(2.4,2.8,.2,892)
  restored.restore(saved)
  assert.equal(restored.hit(point,.038,1),wall.hit(point,.038,1),'Fatigue must survive saving')
  assert.deepEqual(restored.serialize(),wall.serialize())
  wall.dirty.clear()
  const predictions:Response[]=[]
  const snapshot=structuredClone(wall.forecastArea(point))
  forecast({field:snapshot,point,radius:.038,id:1,variants:2},(r,transfer)=>{
    predictions.push(structuredClone(r,{transfer}))
  })
  assert.equal(wall.blows,2)
  assert.equal(predictions.length,2)
  // One other operator strikes a different brick during the wind-up.
  wall.hit(new Vector3(-.58,.65,0),.038,1)
  wall.dirty.clear()
  const loss:Loss={crushed:[],detached:[]}
  const removed=wall.hit(point,.038,1,loss)
  const patches=predictions.find(p=>p.blows===wall.blows)!.patches
  assert.ok(wall.dirty.size>0)
  for(const id of wall.dirty){
    const baked=verifiedMesh(wall,id,patches)
    assert.ok(baked,'A separate strike must leave local predictions usable')
    const surface=new Surface(wall)
    surface.patch(id,true)
    const live=surface.geometry()
    for(const key of ['position','uv','normal','color'])assert.deepEqual(baked.attributes[key].array,live.attributes[key].array)
    assert.deepEqual(baked.index!.array,live.index!.array)
    assert.deepEqual(baked.groups,live.groups)
    assert.deepEqual(baked.boundingSphere,live.boundingSphere)
    live.computeBoundingBox()
    assert.deepEqual(baked.boundingBox,live.boundingBox)
    const bins=patches.find(p=>p.tile===id)!.bins,local=indexDepth(live)
    assert.deepEqual(Int32Array.from(bins.heads),local.heads)
    assert.deepEqual(Int32Array.from(bins.links),local.links.subarray(0,bins.links.length))
    assert.ok(!local.links.subarray(bins.links.length).some(Boolean))
    baked.dispose();live.dispose()
  }
  const tile=wall.tileAt(point.x,point.y)
  assert.ok(wall.hit(point,.038,1))
  assert.equal(verifiedMesh(wall,tile,patches),undefined,'Stale predictions must never cover a fresh cut')
  const groups=fragments(wall,loss,.038)
  const keys=groups.flatMap(g=>g.cells)
  assert.equal(keys.length,new Set(keys).size)
  assert.ok(Math.abs(keys.length*wall.dx*wall.dy*wall.dz-removed)<1e-12)

  for(const rear of [false,true])for(const degrees of [15,35,55]){
    const b=new Bond(2.4,2.8,.2,892), a=degrees*Math.PI/180
    const direction=new Vector3(0,-Math.sin(a),(rear?1:-1)*Math.cos(a))
    const i=Math.floor((point.x+b.width*.5)/b.dx)+.5,j=Math.floor(point.y/b.dy)+.5
    const hit=new Vector3((i+b.shiftX(i,j))*b.dx-b.width*.5,(j+b.shiftY(i,j))*b.dy,
      b.offset(i,j,rear?b.nz:0)+(rear?-b.depth+.0001:-.0001))
    const chips:Loss={crushed:[],detached:[]}
    for(let i=0;i<5&&!chips.detached.length;i++){
      // The snapshot goes through the same structured-clone boundary as a
      // browser worker. Forecasting oblique cuts must not change live damage.
      const prediction:Response[]=[]
      const request=structuredClone({field:b.forecastArea(hit),point:hit,radius:.038,id:1,variants:1,direction})
      forecast(request,(r,transfer)=>prediction.push(structuredClone(r,{transfer})))
      const n=b.hit(hit,.038,1,chips,direction)
      assert.equal(prediction.length,n?1:0)
      if(n){
        assert.ok(b.dirty.size)
        assert.equal(prediction[0].blows,b.blows)
        for(const id of b.dirty){
          const mesh=verifiedMesh(b,id,prediction[0].patches)
          assert.ok(mesh,'Angled first-person impact must match on both wall faces')
          mesh.dispose()
        }
      }
      if(i<2)assert.equal(n,0,'A fresh plate must resist at least two blows')
      if(n)break
    }
    const plates=fragments(b,chips,.038).filter(g=>g.detached&&!g.mortar)
    assert.ok(plates.length,'An angled flat blade must lift a connected clay face')
    const largest=plates.sort((a,b)=>b.cells.length-a.cells.length)[0]
    assert.ok(largest.cells.every(k=>rear?(k&31)>=b.nz-4:(k&31)<4),'A single strike must not cross a hidden void')
    const {geometry,volume}=flake(b,largest.cells,false)
    const p=geometry.getAttribute('position').array
    let six=0
    for(let i=0;i<p.length;i+=9){
      six+=p[i]*(p[i+4]*p[i+8]-p[i+5]*p[i+7])+p[i+1]*(p[i+5]*p[i+6]-p[i+3]*p[i+8])+p[i+2]*(p[i+3]*p[i+7]-p[i+4]*p[i+6])
    }
    const sides=geometry.boundingBox!.getSize(new Vector3()).toArray().sort((a,b)=>b-a)
    assert.ok(volume>=.000045&&sides[0]>=.055&&sides[1]>=.035)
    assert.ok(Math.abs(six/6-volume)<volume*.0001,'Loose plate must retain the actual removed volume')
    geometry.dispose()
  }
  console.log('Concurrent, stale and transferred meshes, debris volume, flat blade plates at 15/35/55 degrees on both faces passed.')
}
