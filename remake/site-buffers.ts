import type {WebGPUBackend} from 'three/webgpu'

// Only apprentice clones keep the same skeleton throughout their lifetime.
// The first-person rig and other node buffers are not eligible for pooling.
const crew=new WeakSet<ArrayBufferView>()
export function registerCrewPalette(matrices:Float32Array){
  crew.add(matrices)
}

type Binding={
  isUniformsGroup?:boolean
  isNodeUniformBuffer?:boolean
  buffer:ArrayBufferView
  updateRanges:unknown[]
  clearUpdateRanges():void
}
type Backend={
  get(b:Binding):{buffer?:object}
  delete(b:Binding):void
  createUniformBuffer(b:Binding):void
  destroyUniformBuffer(b:Binding):void
  updateBinding(b:Binding):void
  renderer:{_nodes:{nodeFrame:{frameId:number}}}
}
type Palette={data:ArrayBufferView,buffer:object,users:number,frame:number}

const lastPose=new WeakMap<object,number>()
// Three r185 advances the WebGPU skeleton cache on animation frames.
// A seek, a restored shift or two draws between those callbacks can
// change both hands and the camera while the old bone palette is cached.
// Give each new scene pose one frame. All its passes still share it.
export function beginPoseFrame(renderer:object){
  const r=renderer as {info:{frame:number},_nodes:{nodeFrame:{frameId:number,update():void}}}
  const frame=r._nodes.nodeFrame
  if(lastPose.get(renderer)===frame.frameId){
    frame.update()
    r.info.frame=frame.frameId
  }
  lastPose.set(renderer,frame.frameId)
}

// r185 resolves the skeleton reference for this draw before creating its
// bindings. Keep the actual GPU resource local to one renderer and one
// bone array, even when two workers share all their meshes and materials.
export function useSiteBuffers<T extends WebGPUBackend>(native:T):T{
  const backend=native as unknown as Backend
  const create=backend.createUniformBuffer.bind(backend)
  const destroy=backend.destroyUniformBuffer.bind(backend)
  const upload=backend.updateBinding.bind(backend)
  const palettes=new WeakMap<ArrayBufferView,Palette>()
  const owners=new WeakMap<Binding,Palette>()
  backend.createUniformBuffer=b=>{
    if(!b.isNodeUniformBuffer||!crew.has(b.buffer))return create(b)
    const target=backend.get(b)
    if(target.buffer)return
    const data=b.buffer
    let entry=palettes.get(data)
    if(entry)target.buffer=entry.buffer
    else{
      create(b)
      entry={data,buffer:target.buffer!,users:0,frame:-1}
      palettes.set(data,entry)
    }
    entry.users++
    owners.set(b,entry)
  }
  backend.destroyUniformBuffer=b=>{
    // At disposal a shared node reference can point to another worker.
    const entry=owners.get(b)
    if(entry){
      owners.delete(b)
      if(--entry.users>0)return backend.delete(b)
      palettes.delete(entry.data)
    }
    destroy(b)
  }
  backend.updateBinding=b=>{
    if(b.isNodeUniformBuffer){
      const entry=owners.get(b)
      if(entry){
        // Same stamp as Skinning.js uses to update the skeleton. All draws
        // of a pose, including its shadow and reflection, see identical bytes.
        const frame=backend.renderer._nodes.nodeFrame.frameId
        if(entry.frame===frame)return
        upload(b)
        entry.frame=frame
        return
      }
    }
    // One small complete group replaces several disjoint queue writes.
    if(b.isUniformsGroup&&b.updateRanges.length>1&&b.buffer.byteLength<=4096)b.clearUpdateRanges()
    upload(b)
  }
  return native
}
