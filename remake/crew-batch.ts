import {finishes} from './surface'
import {toolTexture,standardToolFinish,wearShader} from './tool-finish'
import {cells,movingProfile} from './tool-clearance'
import * as T from 'three'
import {interleaveAttributes,mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {usingWebGPU} from './graphics'

type Part=T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>

// Each attribute otherwise needs its own setVertexBuffer in all three
// views. Pack immutable Float32 channels only, keeping joint indices and
// normalized integer attributes in their original hardware formats.
function packStreams(root:T.Object3D){
  if(!usingWebGPU())return
  root.traverse(o=>{
    if(!(o instanceof T.Mesh)||o instanceof T.InstancedMesh||!o.visible)return
    const g:T.BufferGeometry=o.geometry,attributes:T.BufferAttribute[]=[],names:string[]=[]
    for(const [name,a] of Object.entries(g.attributes)){
      if(!(a instanceof T.BufferAttribute)||!(a.array instanceof Float32Array)||a.normalized||
          a.usage!==T.StaticDrawUsage||a.itemSize>4||a.count!==g.attributes.position.count)continue
      names.push(name);attributes.push(a)
    }
    if(attributes.length<2)return
    // The r185 utility returns an array despite its singular declaration.
    const packed=interleaveAttributes(attributes)
    if(Array.isArray(packed))names.forEach((name,i)=>g.setAttribute(name,packed[i]))
  })
}

// Cloth, steel, rubber and enamel retain their measured linear values.
// Every triangle belongs to exactly one finish, including at the seams.
function finish(base:T.MeshStandardMaterial){
  const m=base.clone()
  m.color.set(0xffffff)
  m.vertexColors=true
  const worn=!!toolTexture(m)
  m.customProgramCacheKey=()=>worn?'crew-tool-v1':'crew-finish-v1'
  finishes.set(m,{kind:'crew'})
  m.onBeforeCompile=s=>{
    s.vertexShader='attribute vec2 crewFinish; flat varying vec2 vCrewFinish;\n'+
      s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vCrewFinish=crewFinish;')
    s.fragmentShader='flat varying vec2 vCrewFinish;\n'+s.fragmentShader
      .replace('#include <metalnessmap_fragment>','float metalnessFactor=vCrewFinish.y;')
    if(worn)wearShader(s,true)
    else s.fragmentShader=s.fragmentShader.replace('#include <roughnessmap_fragment>','float roughnessFactor=vCrewFinish.x;')
  }
  return m
}

function eligible(o:T.Object3D,skin:boolean):o is Part{
  if(!(o instanceof T.Mesh)||o instanceof T.InstancedMesh||o.children.length||!o.visible||
     (o instanceof T.SkinnedMesh)!==skin||o.customDepthMaterial||o.morphTargetInfluences)return false
  const m=o.material,g=o.geometry
  const worn=!skin&&m instanceof T.MeshStandardMaterial&&standardToolFinish(m)
  return m instanceof T.MeshStandardMaterial&&m.type==='MeshStandardMaterial'&&
    m.visible&&!m.transparent&&m.opacity===1&&!m.alphaTest&&!m.flatShading&&!m.polygonOffset&&
    m.emissive.getHex()===0&&(worn||m.onBeforeCompile===T.Material.prototype.onBeforeCompile)&&
    (!m.normalMap||skin&&m.normalMap.channel===0&&g.attributes.uv?.itemSize===2&&!g.attributes.tangent)&&
    !Object.entries(m).some(([key,v])=>key!=='normalMap'&&!(worn&&key==='roughnessMap')&&v instanceof T.Texture)&&g.drawRange.start===0&&
    g.drawRange.count===Infinity&&!!g.attributes.normal&&(!m.vertexColors||g.attributes.color?.itemSize===3)
}

// GLTFLoader clones a texture for each KHR_texture_transform. The work
// twill and Cordura share the image and transform, but the boots use a
// different relief strength even though they sample that same image.
function sameRelief(x:T.MeshStandardMaterial,y:T.MeshStandardMaterial){
  const a=x.normalMap,b=y.normalMap
  if(!a||!b)return a===b
  if(x.normalMapType!==y.normalMapType||!x.normalScale.equals(y.normalScale))return false
  return a===b||a.source===b.source&&a.mapping===b.mapping&&a.channel===b.channel&&
    a.wrapS===b.wrapS&&a.wrapT===b.wrapT&&a.minFilter===b.minFilter&&a.magFilter===b.magFilter&&
    a.anisotropy===b.anisotropy&&a.flipY===b.flipY&&a.colorSpace===b.colorSpace&&
    a.matrixAutoUpdate===b.matrixAutoUpdate&&(a.matrixAutoUpdate?
      a.offset.equals(b.offset)&&a.repeat.equals(b.repeat)&&a.center.equals(b.center)&&a.rotation===b.rotation:
      a.matrix.equals(b.matrix))
}

function compatible(a:Part,b:Part){
  const x=a.material,y=b.material
  if(a.castShadow!==b.castShadow||a.receiveShadow!==b.receiveShadow||a.renderOrder!==b.renderOrder||
     a.frustumCulled!==b.frustumCulled||a.layers.mask!==b.layers.mask||x.side!==y.side||
     x.shadowSide!==y.shadowSide||x.depthWrite!==y.depthWrite||x.depthTest!==y.depthTest||
     x.toneMapped!==y.toneMapped||x.fog!==y.fog)return false
  if(a instanceof T.SkinnedMesh&&b instanceof T.SkinnedMesh){
    return sameRelief(x,y)&&a.skeleton===b.skeleton&&a.bindMode===b.bindMode&&a.matrix.equals(b.matrix)&&
      a.bindMatrix.equals(b.bindMatrix)&&a.bindMatrixInverse.equals(b.bindMatrixInverse)
  }
  return toolTexture(x)===toolTexture(y)
}

function section(o:Part,indexed:boolean){
  const g=o.geometry,m=o.material,c=m.color,src=m.vertexColors?g.attributes.color:null
  const n=g.attributes.position.count,color=new Float32Array(3*n),pbr=new Float32Array(2*n)
  for(let i=0;i<n;i++){
    color[3*i]=c.r*(src?src.getX(i):1)
    color[3*i+1]=c.g*(src?src.getY(i):1)
    color[3*i+2]=c.b*(src?src.getZ(i):1)
    pbr[2*i]=m.roughness;pbr[2*i+1]=m.metalness
  }
  const part=new T.BufferGeometry()
  part.setAttribute('color',new T.BufferAttribute(color,3))
  part.setAttribute('crewFinish',new T.BufferAttribute(pbr,2))
  if(o instanceof T.SkinnedMesh){
    for(const key of ['position','normal','skinIndex','skinWeight'])part.setAttribute(key,g.attributes[key])
    if(m.normalMap)part.setAttribute('uv',g.attributes.uv)
  }else{
    part.setAttribute('position',g.attributes.position.clone())
    part.setAttribute('normal',g.attributes.normal.clone())
    part.applyMatrix4(o.matrix)
  }
  if(g.index)part.setIndex(g.index)
  else if(indexed)part.setIndex(new T.BufferAttribute(Uint32Array.from({length:n},(_,i)=>i),1))
  return part
}

// Called only on the unrendered apprentice templates. A part never crosses
// a parent boundary, so actuators, printed decals and visibility pivots stay
// independent. Keep the skinned mesh in its original bind space.
export function batchCrew(root:T.Object3D,skin:boolean){
  const batches:Part[][]=[]
  root.traverse(parent=>{
    const groups:Part[][]=[]
    for(const o of parent.children){
      if(!eligible(o,skin))continue
      if(o.matrixAutoUpdate)o.updateMatrix()
      if(o.matrix.determinant()<=0)continue
      const peers=groups.find(parts=>compatible(parts[0],o))
      if(peers)peers.push(o)
      else groups.push([o])
    }
    for(const group of groups)if(group.length>1)batches.push(group)
  })
  const finishes:Part[]=[]
  for(const parts of batches){
    const [first,...rest]=parts,indexed=parts.some(o=>o.geometry.index)
    const geometry=mergeGeometries(parts.map(o=>section(o,indexed)),false)
    if(!geometry)continue
    if(!skin){
      first.position.setScalar(0);first.quaternion.identity();first.scale.setScalar(1)
      first.updateMatrix()
    }
    first.geometry=geometry
    const shared=finishes.find(o=>compatible(first,o))
    first.material=shared?.material??finish(first.material)
    if(!shared)finishes.push(first)
    first.parent!.remove(...rest)
  }
  if(skin)packStreams(root)
}

// Only the apprentice template keeps the pack latched for every stroke.
// The player and tool viewer have separate, detachable builds. Keep the
// original contact boxes instead of binning across the assembly seams.
export function batchCrewHammer(root:T.Group){
  batchCrew(root,false)
  root.updateMatrixWorld(true)
  const shell:Part[]=[],labels:Part[]=[],capacity:Part[]=[]
  const shoe=root.getObjectByName('FERRUM 18V · shoe')
  const pack=shoe?.getObjectByName('18V · removable battery')
  const frames=[root,root.getObjectByName('Isolated D frame'),shoe]
  if(shoe?.visible&&pack?.visible)frames.push(pack,pack.getObjectByName('Release catch'))
  for(const frame of frames){
    if(!frame?.visible||frame.quaternion.w!==1||frame.scale.x!==1||frame.scale.y!==1||frame.scale.z!==1)continue
    for(const o of frame.children){
      if(!(o instanceof T.Mesh)||!o.visible||o.children.length)continue
      if(o.geometry.hasAttribute('crewFinish'))shell.push(o)
      else if(o.name==='HX 18 side plate'&&o.material.map)labels.push(o)
      else if(frame===pack&&o.material.map&&o.geometry instanceof T.PlaneGeometry&&
        o.geometry.parameters.width===.075&&Math.abs(o.rotation.y)===Math.PI/2)capacity.push(o)
    }
  }
  // Each pair of side plates carries identical artwork. The service
  // barcode, charge LEDs and moving actuators remain separate.
  for(const parts of [shell,labels,capacity]){
    const [first,...rest]=parts
    if(!rest.length||first.parent!==(parts===capacity?pack:root)||
      (parts!==shell&&parts.length!==2)||!rest.every(o=>compatible(first,o)&&
      (parts!==shell||o.material===first.material)))continue
    const transform=(o:Part)=>parts===capacity?o.matrix:o.matrixWorld
    const indexed=parts.some(o=>o.geometry.index)
    const sections=parts.map(o=>{
      const g=o.geometry.clone().applyMatrix4(transform(o))
      if(indexed&&!g.index)g.setIndex(new T.BufferAttribute(Uint32Array.from({length:g.attributes.position.count},(_,i)=>i),1))
      return g
    })
    const geometry=mergeGeometries(sections,false)
    if(!geometry)continue
    movingProfile(geometry,parts.flatMap(o=>cells(o.geometry).map(box=>box.clone().applyMatrix4(transform(o)))))
    first.geometry=geometry
    first.position.setScalar(0);first.quaternion.identity();first.scale.setScalar(1)
    first.updateMatrix()
    for(const o of rest)o.removeFromParent()
  }
  packStreams(root)
}

// SkeletonUtils.clone duplicates a skeleton per primitive. Share identical
// bone palettes within this actor only, never between two apprentices.
export function shareCrewSkin(model:T.Object3D){
  const palettes:T.Skeleton[]=[]
  model.traverse(o=>{
    if(!(o instanceof T.SkinnedMesh))return
    const s=o.skeleton
    const match=palettes.find(p=>p.bones.length===s.bones.length&&p.bones.every((b,i)=>
      b===s.bones[i]&&p.boneInverses[i].equals(s.boneInverses[i])))
    if(match)o.skeleton=match
    else palettes.push(s)
  })
}
