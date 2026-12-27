import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {usingWebGPU} from './graphics'

// PCF replaces the surface shader. Fabric relief, trim, wet colour and
// roughness never participate in its depth, but masks and cutouts can.
function opaque(o:T.Object3D):o is T.SkinnedMesh{
  if(!(o instanceof T.SkinnedMesh)||!o.castShadow||!o.visible||o.customDepthMaterial||
    o.morphTargetInfluences||o.onBeforeShadow!==T.Object3D.prototype.onBeforeShadow||
    o.onAfterShadow!==T.Object3D.prototype.onAfterShadow||
    o.onBeforeRender!==T.Object3D.prototype.onBeforeRender||o.onAfterRender!==T.Object3D.prototype.onAfterRender)return false
  const m=o.material,g=o.geometry
  return m instanceof T.MeshStandardMaterial&&m.type==='MeshStandardMaterial'&&
    m.visible&&m.allowOverride&&m.side===T.DoubleSide&&m.shadowSide===null&&
    !m.transparent&&m.opacity===1&&!m.map&&!m.alphaMap&&!m.alphaTest&&!m.alphaToCoverage&&
    !m.displacementMap&&!m.clipShadows&&!m.wireframe&&!!g.index&&
    g.drawRange.start===0&&g.drawRange.count===Infinity
}

const streams=['position','normal','skinIndex','skinWeight'] as const
const version=(a:T.BufferAttribute|T.InterleavedBufferAttribute)=>'version' in a?a.version:a.data.version

// Keep the exact topology and skinning inputs, including packed streams.
// One immutable set of buffers serves every clone of this uniform.
function section(o:T.SkinnedMesh){
  const g=o.geometry,index=g.index!,generation=index.version
  const part=new T.BufferGeometry().setIndex(index)
  const versions=streams.map(key=>{
    part.setAttribute(key,g.attributes[key])
    return version(g.attributes[key])
  })
  return {part,valid(current:T.BufferGeometry){
    if(current!==g||g.index!==index||index.version!==generation)return false
    for(let i=0;i<streams.length;i++){
      const key=streams[i],a=g.attributes[key]
      if(a!==part.attributes[key]||version(a)!==versions[i])return false
    }
    return true
  }}
}
type Shared={geometry:T.BufferGeometry,sections:ReturnType<typeof section>[],users:number}
type Batch={
  parts:T.SkinnedMesh[],shared:Shared,key:T.BufferGeometry,pass:number,active:boolean,
  mesh:T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial>
}
const buffers=new WeakMap<T.BufferGeometry,Shared>()
const batches=new WeakMap<T.Object3D,Batch>()

export function registerCrewShadow(model:T.Object3D){
  if(!usingWebGPU()||batches.has(model))return
  const parts=model.getObjectByName('WorkerBodyMesh')?.children.filter(opaque)
  if(!parts||parts.length<2||parts.some(o=>streams.some(k=>!o.geometry.attributes[k])))return
  const first=parts[0],key=first.geometry
  let shared=buffers.get(key)
  if(!shared){
    const sections=parts.map(section)
    // Portrait rendering can already have uploaded just some of these
    // meshes. WebGPU widens their joint indices from bytes to uint32.
    // Match that format in the temporary merge inputs only. The original
    // attributes must stay intact for skinning and section.valid().
    const joints=sections.map(s=>s.part.attributes.skinIndex)
    const mixed=joints.some(a=>a.array.constructor!==joints[0].array.constructor)
    if(mixed&&joints.some(a=>a.normalized||a.itemSize!==4||
        !(a.array instanceof Uint8Array||a.array instanceof Uint16Array||a.array instanceof Uint32Array)))return
    const geometry=mergeGeometries(sections.map(({part},i)=>{
      const a=joints[i]
      if(!mixed||a.array instanceof Uint32Array)return part
      const temporary=new T.BufferGeometry().setIndex(part.index)
      for(const key of streams)temporary.setAttribute(key,part.attributes[key])
      const widened=new T.BufferAttribute(new Uint32Array(a.count*4),4)
      for(let j=0;j<a.count;j++)widened.setXYZW(j,a.getX(j),a.getY(j),a.getZ(j),a.getW(j))
      temporary.setAttribute('skinIndex',widened)
      return temporary
    }))
    if(!geometry)return
    shared={geometry,sections,users:0}
    buffers.set(key,shared)
  }
  if(shared.sections.length!==parts.length||parts.some((o,i)=>!shared.sections[i].valid(o.geometry)))return
  shared.users++
  // A separate source material gives the renderer a per-actor disposal
  // signal even when the remaining workers still use this geometry.
  const mesh=new T.SkinnedMesh(shared.geometry,new T.MeshStandardMaterial({side:T.DoubleSide}))
  mesh.name='Apprentice · uniform depth'
  mesh.castShadow=true
  mesh.skeleton=first.skeleton
  const batch={parts,shared,key,mesh,pass:-1,active:false}
  batches.set(model,batch)
  for(const part of parts)batches.set(part,batch)
}

export function releaseCrewShadow(model:T.Object3D){
  const batch=batches.get(model)
  if(!batch)return
  batches.delete(model)
  for(const part of batch.parts)batches.delete(part)
  batch.mesh.material.dispose()
  if(--batch.shared.users===0){
    buffers.delete(batch.key)
    batch.shared.geometry.dispose()
  }
}

let passNumber=0
export class CrewShadowPass{
  private readonly frustum=new T.Frustum()
  private readonly clip=new T.Matrix4()
  private pass=0
  begin(camera:T.Camera){
    this.pass=++passNumber
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),
      camera.coordinateSystem,camera.reversedDepth)
  }
  // Entered only from the native live depth pass, after Three's culling.
  // Submit all siblings together only if Three would draw every one.
  select(o:T.SkinnedMesh):T.SkinnedMesh|null{
    const batch=batches.get(o)
    if(!batch)return o
    if(batch.pass===this.pass)return batch.active?null:o
    batch.pass=this.pass
    batch.active=false
    const {mesh,parts,shared}=batch
    for(let i=0;i<parts.length;i++){
      const p=parts[i]
      if(!opaque(p)||p.parent!==o.parent||p.layers.mask!==o.layers.mask||
        p.skeleton!==mesh.skeleton||p.bindMode!==o.bindMode||!p.bindMatrix.equals(o.bindMatrix)||
        !p.bindMatrixInverse.equals(o.bindMatrixInverse)||!p.matrixWorld.equals(o.matrixWorld)||
        !shared.sections[i].valid(p.geometry)||p.frustumCulled&&!this.frustum.intersectsObject(p))return o
    }
    mesh.matrixWorld.copy(o.matrixWorld)
    mesh.bindMode=o.bindMode
    mesh.bindMatrix.copy(o.bindMatrix)
    mesh.bindMatrixInverse.copy(o.bindMatrixInverse)
    batch.active=true
    return mesh
  }
}
