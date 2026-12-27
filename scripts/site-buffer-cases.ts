import assert from 'node:assert/strict'
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,Scene} from 'three'
import {SunCasters} from '../remake/sun-depth'
import type {WebGPUBackend} from 'three/webgpu'
import {registerCrewPalette,useSiteBuffers} from '../remake/site-buffers'

export function siteBufferCases(){
  const scene=new Scene(),frameRoot=new Group(),stock=new Group()
  const rung=new Mesh(new BoxGeometry(),new MeshBasicMaterial()),load=new Mesh(new BoxGeometry(),new MeshBasicMaterial())
  rung.castShadow=load.castShadow=true
  frameRoot.add(rung);stock.add(load);scene.add(frameRoot,stock)
  class Probe extends SunCasters{
    sample(){
      scene.updateMatrixWorld()
      this.collect()
      const state=[this.valid,this.fixed.get(rung)?.movingUntil===0,this.fixed.get(load)?.movingUntil===0]
      this.valid=true
      return state
    }
  }
  const depth=new Probe()
  depth.setGeometry(new Group(),new Group(),[],[stock])
  depth.trackLadder(frameRoot)
  assert.deepEqual(depth.sample(),[false,true,true])
  assert.deepEqual(depth.sample(),[true,true,true])
  frameRoot.rotation.y=.4
  assert.deepEqual(depth.sample(),[false,false,true],'Remove the old ladder shadow on the first turn')
  frameRoot.rotation.y=.6
  assert.deepEqual(depth.sample(),[true,false,true],'Moving ladder stays live without rebuilding the site')
  load.geometry.attributes.position.needsUpdate=true
  assert.deepEqual(depth.sample(),[false,false,false],'Fresh sand or prop vertices invalidate depth')
  frameRoot.removeFromParent()
  depth.setGeometry(new Group(),new Group(),[],[stock])
  assert.deepEqual(depth.sample(),[false,false,true])
  stock.visible=false
  assert.deepEqual(depth.sample(),[false,false,false],'Hidden loads leave no silhouette')
  rung.geometry.dispose();load.geometry.dispose()
  rung.material.dispose();load.material.dispose()

  const pose=new Float32Array(52*16),other=new Float32Array(pose.length)
  registerCrewPalette(pose)
  registerCrewPalette(other)
  const frame={frameId:0},storage=new Map<object,{buffer?:object}>()
  let created=0,deleted=0,written=0
  const backend={
    renderer:{_nodes:{nodeFrame:frame}},
    get(b:object){
      if(!storage.has(b))storage.set(b,{})
      return storage.get(b)!
    },
    delete(b:object){storage.delete(b)},
    createUniformBuffer(b:object){this.get(b).buffer={id:++created}},
    destroyUniformBuffer(b:object){deleted++;this.delete(b)},
    updateBinding(_b:object){written++}
  }
  useSiteBuffers(backend as unknown as WebGPUBackend)
  const shirt={isNodeUniformBuffer:true,buffer:pose},boots={...shirt},second={...shirt,buffer:other}
  for(const b of [shirt,boots,second]){
    backend.createUniformBuffer(b)
    backend.updateBinding(b)
  }
  assert.equal(created,2)
  assert.equal(written,2)
  assert.equal(backend.get(shirt).buffer,backend.get(boots).buffer)
  assert.notEqual(backend.get(shirt).buffer,backend.get(second).buffer)
  // Node references can already point at the next draw during disposal.
  shirt.buffer=other
  backend.destroyUniformBuffer(shirt)
  assert.equal(deleted,0)
  frame.frameId++
  backend.updateBinding(boots)
  assert.equal(written,3)
  backend.destroyUniformBuffer(boots)
  backend.destroyUniformBuffer(second)
  assert.equal(deleted,2)
  assert.equal(storage.size,0)
  const unregistered=new Float32Array(pose.length)
  for(let i=0;i<2;i++){
    const b={...shirt,buffer:unregistered}
    backend.createUniformBuffer(b)
    backend.updateBinding(b)
    backend.destroyUniformBuffer(b)
  }
  assert.equal(created,4)
  assert.equal(written,5)
  for(const bytes of [256,8192]){
    const group={isUniformsGroup:true,buffer:new Uint8Array(bytes),updateRanges:[{},{}],
      clearUpdateRanges(){this.updateRanges.length=0}}
    backend.updateBinding(group)
    assert.equal(group.updateRanges.length,bytes===256?0:2)
  }
}
