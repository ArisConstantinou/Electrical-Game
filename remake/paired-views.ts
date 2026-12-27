import * as T from 'three'
import {finishes} from './surface'
import type {World} from './world'

// r185 includes the render context ID in each generated shader key. Reuse
// only the graph for the exact same draw in the dry reflection pass. Pipeline
// state (MSAA, depth, formats) and per-camera uniform buffers remain separate.
// This is deliberately scoped to staging and the pinned renderer version.
type Binding={
  name:string
  isNodeUniformsGroup?:boolean
  groupNode:{shared:boolean}
  uniforms:unknown[]
  visibility:number
}
type Group={name:string,bindings:Binding[]}
type Program={bindings:Group[],usedTimes:number,hardwareClipping:boolean}
type Item={
  scene:T.Scene
  camera:T.Camera
  object:T.Mesh
  material:T.Material
  initialNodesCacheKey:number
  initialCacheKey:number
  clippingContextCacheKey:string
  context:{textures?:T.Texture[],mrt:unknown}
}
type Nodes={nodeBuilderCache:Map<number,Program>,getForRender(item:Item,async?:boolean):Program}
type Original={program:Program,item:Item,side:number,version:number}

function forMirror(state:Program){
  const bindings:Group[]=[]
  for(const g of state.bindings){
    const b=g.bindings[0]
    // Three clones non-shared groups on every draw already.
    if(!b?.groupNode)return
    if(!b.groupNode.shared){bindings.push(g);continue}
    if(g.name!=='render'||g.bindings.length!==1||!b.isNodeUniformsGroup)return
    // A nested camera must never write the pending main draw's matrices.
    const Uniforms=b.constructor as new(name:string,group:Binding['groupNode'])=>Binding
    const BindGroup=g.constructor as new(name:string,bindings:Binding[])=>Group
    const view=new Uniforms(b.name,b.groupNode)
    view.visibility=b.visibility
    view.uniforms=b.uniforms.slice()
    bindings.push(new BindGroup(g.name,[view]))
  }
  return Object.assign(Object.create(Object.getPrototypeOf(state)),state,{bindings,usedTimes:0}) as Program
}

export function pairedViews(world:World,draw:()=>void){
  const nodes=(world.renderer as unknown as {_nodes?:Nodes})._nodes
  if(T.REVISION!=='185'||!nodes?.nodeBuilderCache||!nodes.getForRender)return draw()
  const main=world.camera,mirror=world.water.reflectionCamera(main)
  const get=nodes.getForRender,cache=nodes.nodeBuilderCache
  const saved=new Map<T.Mesh,Map<T.Material,Original>>()
  nodes.getForRender=function(o,async){
    const {object,material:m,camera,context}=o
    if(async||o.scene!==world.scene||camera!==main&&camera!==mirror||!object.isMesh||
       !(m instanceof T.MeshStandardMaterial)||m instanceof T.MeshPhysicalMaterial||
       finishes.get(m)?.kind==='clay'||m.alphaToCoverage||m.transparent||context.mrt||context.textures?.length!==1||
       o.clippingContextCacheKey)return get.call(this,o,async)
    if(camera===main){
      const program=get.call(this,o)
      if(!program.hardwareClipping){
        let byMaterial=saved.get(object)
        if(!byMaterial)saved.set(object,byMaterial=new Map())
        byMaterial.set(m,{item:o,program,side:m.side,version:m.version})
      }
      return program
    }
    const match=saved.get(object)?.get(m)
    if(match&&match.side===m.side&&match.version===m.version&&
       match.item.initialNodesCacheKey===o.initialNodesCacheKey&&!cache.has(o.initialCacheKey)){
      const a=match.item.context.textures?.[0],b=context.textures[0]
      if(a&&a.format===b.format&&a.type===b.type&&a.colorSpace===T.LinearSRGBColorSpace&&b.colorSpace===T.NoColorSpace){
        const program=forMirror(match.program)
        if(program)cache.set(o.initialCacheKey,program)
      }
    }
    return get.call(this,o)
  }
  try{draw()}finally{nodes.getForRender=get}
}
