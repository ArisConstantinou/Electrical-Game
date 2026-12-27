import {WebGLRenderer,type Material} from 'three'
import {Renderer,WebGPUBackend,StandardNodeLibrary,type WebGPURenderer,type NodeMaterial} from 'three/webgpu'
import {decorateWetMaterial} from './water-gpu'
import {decorateSurface} from './surface-gpu'
import {useSiteBuffers} from './site-buffers'
import {duringStartup,StartupTimeout} from './startup'

export type GameRenderer=WebGLRenderer|WebGPURenderer
export const isGPU=(r:GameRenderer):r is WebGPURenderer=>'isWebGPURenderer' in r
let native=false
export const usingWebGPU=()=>native
export function webglURL(){
  const url=new URL(location.href)
  url.searchParams.set('renderer','webgl')
  return url.href
}
export async function firstFrame(r:GameRenderer){
  if(isGPU(r)){
    const backend=r.backend as WebGPUBackend & {device:{queue:{onSubmittedWorkDone():Promise<void>}}}
    await duringStartup(backend.device.queue.onSubmittedWorkDone(),'frame',20000)
  }
}
export function textureLimit(r:GameRenderer){
  if(!isGPU(r))return r.capabilities.maxTextureSize
  return (r.backend as WebGPUBackend & {device:{limits:{maxTextureDimension2D:number}}}).device.limits.maxTextureDimension2D
}
export function graphicsInfo(r:GameRenderer){
  const stats=r.info.render
  return {backend:isGPU(r)?'WebGPU':'WebGL2',antialias:isGPU(r)?r.samples>0:r.getContext().getContextAttributes()?.antialias,
    draws:'drawCalls' in stats?stats.drawCalls:stats.calls,triangles:stats.triangles,textures:r.info.memory.textures}
}

// Use the native backend explicitly. The automatic Three fallback would
// select a WebGL backend for node materials, bypassing our existing GLSL.
class SiteRenderer extends Renderer {
  readonly isWebGPURenderer=true
  constructor(canvas:HTMLCanvasElement){
    const options={canvas,antialias:true,alpha:false,powerPreference:'high-performance' as const}
    super(useSiteBuffers(new WebGPUBackend(options)),options)
    this.library=new StandardNodeLibrary()
    const library=this.library as StandardNodeLibrary & {fromMaterial:(m:Material)=>NodeMaterial|null}
    const convert=library.fromMaterial.bind(library)
    library.fromMaterial=source=>{
      const mat=convert(source)
      if(mat&&mat!==source){
        decorateSurface(source,mat)
        decorateWetMaterial(source,mat)
      }
      return mat
    }
  }
}

export async function createRenderer(canvas:HTMLCanvasElement):Promise<GameRenderer>{
  const preference=new URLSearchParams(location.search).get('renderer')
  if(preference!=='webgl'&&'gpu' in navigator&&navigator.gpu){
    try{
      const renderer=new SiteRenderer(canvas)
      const init=renderer.init()
      try{await duringStartup(init,'graphics',10000)}
      catch(error){
        // A timed-out adapter can still arrive after WebGL took over.
        if(error instanceof StartupTimeout)void init.then(()=>renderer.dispose(),()=>{})
        throw error
      }
      native=true
      canvas.dataset.renderer='webgpu'
      return renderer
    }catch(error){
      console.warn('WebGPU unavailable. Starting WebGL2.',error)
      // A canvas cannot switch context types after a partial initialisation.
      const fresh=canvas.cloneNode(false) as HTMLCanvasElement
      canvas.replaceWith(fresh)
      canvas=fresh
    }
  }
  native=false
  canvas.dataset.renderer='webgl2'
  return new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'})
}
