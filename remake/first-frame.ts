import * as T from 'three'
import type {ToolCase} from './tool-case'
import type {World} from './world'
import {isGPU} from './graphics'
import {tools,type Work} from './work'
import {cells} from './tool-clearance'
import {pairedViews} from './paired-views'

interface Pending { pipeline:object }
interface Backend {
  createRenderPipeline(object:Pending,list:Promise<void>[]|null):void
  get(key:object):{pipeline?:object,error?:boolean}
}

// Three r185's compileAsync serializes every draw, and the standalone
// compile misses nested shadow and mirror passes. Collect native pipeline
// promises from a covered frame instead. The renderer skips pending draws
// via Pipelines.isReady. Never expose a partial frame or keep its shadows.
async function submit(world:World,draw:()=>void){
  const {renderer}=world
  if(!isGPU(renderer)||T.REVISION!=='185')return draw()
  const backend=renderer.backend as unknown as Backend
  const create=backend.createRenderPipeline
  const jobs:Promise<void>[]=[],pending:object[]=[]
  backend.createRenderPipeline=function(object,list){
    if(list)return create.call(this,object,list)
    pending.push(object.pipeline)
    create.call(this,object,jobs)
  }
  try{
    draw()
  }catch(error){
    // Native jobs already submitted may finish after a synchronous failure.
    void Promise.allSettled(jobs)
    throw error
  }finally{
    backend.createRenderPipeline=create
  }
  await Promise.all(jobs)
  if(pending.some(p=>!backend.get(p).pipeline||backend.get(p).error))throw Error('Site shaders unavailable')
}

// The toolbox uses its own lights and camera. Its meshes and material maps
// are complete before the site scans arrive, so overlap these jobs with I/O.
export function prepareCase(world:World,toolCase:ToolCase){
  toolCase.prepare()
  for(const id of ['box','db','pvc'])world.waterTargets.prepareObject(world.rig.prepareHeld(id).root)
  return submit(world,()=>toolCase.prime())
}

export function prepareView(world:World,work:Work){
  return prepareScene(world,()=>{
    if(!isGPU(world.renderer)||import.meta.env.DEV&&location.search.includes('compare=1'))stageTools(world,work)
    else pairedViews(world,()=>stageTools(world,work))
  })
}

export function prepareScene(world:World,draw:()=>void){
  return submit(world,()=>{
    try{draw()}finally{
      world.scene.traverse(o=>{
        if(o instanceof T.DirectionalLight||o instanceof T.SpotLight||o instanceof T.PointLight)o.shadow.needsUpdate=true
      })
    }
  })
}

// Use the same meshes that will be held, including the stock and moving jaws.
// All staging ends synchronously while the menu still covers the canvas.
function stageTools(world:World,work:Work){
  const {scene,camera,renderer,rig,water,crew}=world
  const group=new T.Group()
  group.position.z=-1
  const uncull:T.Object3D[]=[],hidden:T.Mesh[]=[]
  const paint=work.marks.children[0]
  const dab=paint instanceof T.InstancedMesh&&!paint.visible&&paint.count===0

  const hammer=crew.firstHammer
  const blank=new T.Matrix4()
  const draw=()=>renderer.render(scene,camera)
  try{
    camera.add(group)
    for(const [id] of [...tools,['db']]){
      const root=rig.prepareHeld(id).root
      if(!root.parent)group.add(root)
      root.traverse(o=>{
        if(!(o instanceof T.Mesh))return
        if(o.geometry.hasAttribute('position'))cells(o.geometry)
        if((id==='spring'||id==='cutter')&&!o.visible){
          hidden.push(o)
          o.visible=true
        }
      })
    }
    if(hammer){
      // The apprentice's prop isn't attached to the site until work starts.
      world.waterTargets.prepareObject(hammer)
      if(!hammer.parent)group.add(hammer)
    }
    for(const preview of [work.boxes.prepareOutline(),work.pvc.prepareMarker()]){
      if(!preview.parent)group.add(preview)
    }
    if(dab){
      paint.getMatrixAt(0,blank)
      paint.setMatrixAt(0,new T.Matrix4().makeScale(0,0,0))
      paint.instanceMatrix.needsUpdate=true
      paint.count=1
      paint.visible=true
    }
    rig.poseShadow(world.player)
    water.withDryEffects(()=>{
      scene.traverseVisible(o=>{
        if(o instanceof T.Mesh&&o.frustumCulled){uncull.push(o);o.frustumCulled=false}
      })
      if(!isGPU(renderer)&&renderer.extensions.has('KHR_parallel_shader_compile')){
        // Queue the whole set of link jobs before any first draw blocks
        // on its attributes. The mirror also needs a linear output variant.
        renderer.compile(scene,camera)
        const target=renderer.getRenderTarget()
        try{
          renderer.setRenderTarget(water.reflectionTarget)
          renderer.compile(scene,camera)
        }finally{renderer.setRenderTarget(target)}
      }
      draw()
      if(!isGPU(renderer))draw()
    })
  }finally{
    for(const mesh of hidden)mesh.visible=false
    for(const mesh of uncull)mesh.frustumCulled=true
    if(dab){
      paint.count=0
      paint.visible=false
      paint.setMatrixAt(0,blank)
      paint.instanceMatrix.needsUpdate=true
    }
    group.clear()
    group.removeFromParent()
  }
}
