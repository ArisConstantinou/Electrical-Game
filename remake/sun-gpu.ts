import * as T from 'three'
import {NodeMaterial,QuadMesh,ShadowNode,type WebGPURenderer} from 'three/webgpu'
import {SunCasters} from './sun-depth'
import {CrewShadowPass} from './crew-shadow'
import {Fn,If,Loop,clamp,densityFogFactor,dot,float,floor,fract,max,mix,output,positionView,renderGroup,
  smoothstep,texture,uniform,uv,vec2,vec3,vec4} from 'three/tsl'

type Draw=NonNullable<ReturnType<WebGPURenderer['getRenderObjectFunction']>>

// Keep Three's PCF node, filter, bias, camera and shadow material. The
// renderShadow hook is inside its normal renderer/scene state save/restore.
export class NativeSunDepth extends SunCasters{
  private cache?:T.RenderTarget
  private target?:T.RenderTarget
  private matrix=new T.Matrix4()
  private layers=-1
  private draw?:Draw
  private drawingStatic=false
  private readonly crew=new CrewShadowPass()
  private readonly cachedLeaves:T.Mesh[]=[]
  private readonly submit:Draw=(o,s,c,g,m,group,lights,clip,id)=>{
    if(!o.castShadow)return
    const stamp=this.fixed.get(o as T.Mesh)
    if(this.drawingStatic!==(stamp?.movingUntil===0))return
    if(o instanceof T.SkinnedMesh&&!group){
      const skin=this.crew.select(o)
      if(!skin)return
      if(skin!==o&&!Array.isArray(skin.material)){
        this.draw!(skin,s,c,skin.geometry,skin.material,null,lights,clip,id)
        return
      }
    }
    // PCF uses identical state across both contiguous brick and mortar
    // ranges. Let the depth material consume the complete range just once.
    if(group&&stamp?.combined){
      if(group!==g.groups[0])return
      group=null
    }
    this.draw!(o,s,c,g,m,group,lights,clip,id)
  }
  constructor(private renderer:WebGPURenderer,private scene:T.Scene,private sun:T.DirectionalLight){
    super()
    // r185 consults light.shadow.shadowNode before creating its default
    // ShadowNode. Its extension point isn't exposed in the r185 typings.
    const node=new ShadowNode(sun,sun.shadow)
    Object.assign(node,{renderShadow:({scene}:{scene:T.Scene})=>this.renderShadow(scene)})
    Object.assign(sun.shadow,{shadowNode:node})
  }
  private renderShadow(scene:T.Scene){
    const {renderer,sun}=this,shadow=sun.shadow,camera=shadow.camera
    const map=renderer.getRenderTarget()!
    shadow.updateMatrices(sun)
    map.setSize(shadow.mapSize.width,shadow.mapSize.height,map.depth)
    const draw=renderer.getRenderObjectFunction(),depth=map.depthTexture
    if(scene!==this.scene||!draw||!depth||map.samples||map.depth!==1||
       renderer.shadowMap.type!==T.PCFShadowMap||renderer.shadowMap.transmitted){
      this.invalidate()
      renderer.render(scene,camera)
      return
    }
    this.collect()
    if(!this.cache||this.cache.width!==map.width||this.cache.height!==map.height||
       this.cache.depthTexture?.type!==depth.type||map!==this.target){
      this.cache?.dispose()
      const stored=new T.DepthTexture(map.width,map.height)
      stored.type=depth.type
      stored.name='Sun · building depth'
      this.cache=new T.RenderTarget(map.width,map.height,{format:T.RedFormat,depthTexture:stored})
      renderer.initRenderTarget(this.cache)
      renderer.initRenderTarget(map)
      this.target=map
      this.invalidate()
    }
    const clear=renderer.autoClearDepth
    const auto=scene.matrixWorldAutoUpdate,sort=renderer.sortObjects
    this.draw=draw
    renderer.setRenderObjectFunction(this.submit)
    try{
      // This nested pass is issued after the main camera updated the scene.
      // Depth-only, opaque PCF has no need for a second transform or Z sort.
      scene.matrixWorldAutoUpdate=false
      renderer.sortObjects=false
      if(!this.valid||!this.matrix.equals(shadow.matrix)||this.layers!==camera.layers.mask||shadow.needsUpdate){
        this.drawingStatic=true
        renderer.setRenderTarget(this.cache)
        renderer.autoClearDepth=true
        renderer.render(scene,camera)
        this.matrix.copy(shadow.matrix)
        this.layers=camera.layers.mask
        this.valid=true
      }
      // Copy the entire single-sample depth subresource in GPU queue order,
      // then load it instead of clearing it when rasterizing moving casters.
      this.drawingStatic=false
      renderer.setRenderTarget(map)
      renderer.copyTextureToTexture(this.cache.depthTexture!,depth)
      renderer.autoClearDepth=false
      this.crew.begin(camera)
      // Skip projection and list building for the already copied leaves.
      // Keep parents in place so movable descendants still get their turn.
      for(const [mesh,stamp] of this.fixed){
        if(!stamp.movingUntil&&!mesh.children.length&&mesh.visible){
          this.cachedLeaves.push(mesh)
          mesh.visible=false
        }
      }
      renderer.render(scene,camera)
    }finally{
      for(const mesh of this.cachedLeaves)mesh.visible=true
      this.cachedLeaves.length=0
      renderer.sortObjects=sort
      scene.matrixWorldAutoUpdate=auto
      renderer.autoClearDepth=clear
      renderer.setRenderTarget(map)
      renderer.setRenderObjectFunction(draw)
      this.draw=undefined
    }
  }
  private eye?:T.Camera
  private readonly drawVisible:Draw=(o,s,c,g,m,group,lights,clip,id)=>{
    if(c===this.eye&&this.outsideView(o as T.Mesh))return
    this.renderer.renderObject(o,s,c,g,m,group,lights,clip,id)
  }
  drawView(camera:T.Camera){
    // Cull thin sections only for the player's view. Offscreen geometry
    // still participates in sunlight and the mirrored camera.
    if(camera.coordinateSystem!==T.WebGPUCoordinateSystem||this.renderer.getRenderObjectFunction()){
      this.renderer.render(this.scene,camera)
      return
    }
    this.eye=camera
    this.updateVolume(camera)
    this.renderer.setRenderObjectFunction(this.drawVisible)
    try{this.renderer.render(this.scene,camera)}
    finally{this.renderer.setRenderObjectFunction(null);this.eye=undefined}
  }
  dispose(){
    this.cache?.dispose()
    this.fixed.clear()
    this.sun.shadow.dispose()
  }
}

// The same 4×4 volume as SunAir. The native backend's texture origin is
// top-left, and its orthographic shadow projection already returns 0..1 Z.
export class NativeSunAir{
  private readonly atlas=new T.RenderTarget(512,288,{depthBuffer:false,format:T.RedFormat})
  private readonly shader=new NodeMaterial()
  private readonly quad=new QuadMesh(this.shader)
  private readonly eyeToLight=uniform(new T.Matrix4())
  // These uniforms belong to one camera pass. Share them between surfaces,
  // but let the nested mirror draw use its own fog and scattering strength.
  private readonly extent=uniform(new T.Vector2(1,1)).setGroup(renderGroup)
  private readonly viewSun=uniform(new T.Vector3())
  private readonly density=uniform(0).setGroup(renderGroup).onRenderUpdate(()=>this.haze.density)
  private eye?:T.Camera
  private scatter=0
  // The reflection camera must not inherit the main eye's volume.
  private readonly strength=uniform(0).setGroup(renderGroup).onRenderUpdate(frame=>frame.camera===this.eye?this.scatter:0)
  private lightDepth?:T.DepthTexture
  private scene?:T.Scene
  private readonly fog
  constructor(private renderer:WebGPURenderer,private sun:T.DirectionalLight,private haze:T.FogExp2){
    // Fog is present during initial scene compilation, before the first
    // shadow pass. Allocate the R8 attachment now so those bind groups use
    // the final texture from the outset.
    this.atlas.texture.name='Sun · scattering atlas'
    renderer.initRenderTarget(this.atlas)
    this.shader.depthTest=this.shader.depthWrite=this.shader.toneMapped=false
    this.shader.name='Sun · 16 camera slices'
    const tint=uniform(haze.color).setGroup(renderGroup)
    const light=texture(this.atlas.texture)
    this.fog=Fn(()=>{
      const lit=output.rgb.toVar()
      If(this.strength.greaterThan(0),()=>{
        const distance=positionView.z.negate().max(.001)
        const layer=clamp(distance.div(.6),0,14.999)
        const point=positionView.xy.div(this.extent.mul(distance)).mul(vec2(.5,-.5)).add(.5).clamp(.004,.996)
        const first=layer.floor()
        const fetch=(z:typeof first)=>light.sample(vec2(z.mod(4),z.div(4).floor()).add(point).mul(.25)).r
        const value=mix(fetch(first),fetch(first.add(1)),fract(layer))
        lit.addAssign(vec3(1,.51,.205).mul(value).mul(this.strength))
      })
      return vec4(mix(lit,tint,densityFogFactor(this.density)),output.a)
    })()
  }
  bind(scene:T.Scene){
    this.scene=scene
    scene.fogNode=this.fog
  }
  invalidate(){this.scatter=0}
  private setDepth(depth:T.DepthTexture){
    this.lightDepth=depth
    const map=texture(depth)
    this.shader.fragmentNode=Fn(()=>{
      const cell=uv().mul(4),tile=floor(cell)
      const z=tile.x.add(tile.y.mul(4)).mul(.6)
      const ray=vec3(fract(cell).sub(.5).mul(vec2(2,-2)).mul(this.extent),-1)
      const facing=max(dot(ray.normalize(),this.viewSun),0)
      const phase=facing.pow(4).mul(.41).add(facing.pow(24).mul(1.28)).add(.135)
      const step=this.eyeToLight.mul(vec4(ray.mul(z).div(20),0)).xyz.toVar()
      const q=this.eyeToLight.mul(vec4(0,0,0,1)).xyz.add(step.mul(.5)).toVar()
      const sum=float(0).toVar()
      Loop(20,()=>{
        const lit=map.sample(vec2(q.x,q.y.oneMinus())).compare(q.z)
        const edge=q.xy.sub(.5).abs()
        sum.addAssign(mix(lit,1,smoothstep(.475,.5,max(edge.x,edge.y))))
        q.addAssign(step)
      })
      const scatter=phase.mul(sum.div(20)).add(.018).mul(z).mul(.105)
      return vec4(scatter,0,0,1)
    })()
    this.shader.needsUpdate=true
  }
  update(camera:T.PerspectiveCamera,amount:number){
    const shadow=this.sun.shadow,map=shadow.map?.depthTexture
    this.scatter=0
    this.eye=camera
    if(!map?.compareFunction||!amount||this.renderer.getRenderTarget())return
    if(map!==this.lightDepth)this.setDepth(map)
    const e=camera.projectionMatrix.elements
    this.extent.value.set(1/e[0],1/e[5])
    this.eyeToLight.value.multiplyMatrices(shadow.matrix,camera.matrixWorld)
    this.viewSun.value.subVectors(this.sun.position,this.sun.target.position).transformDirection(camera.matrixWorldInverse)
    this.renderer.setRenderTarget(this.atlas)
    try{
      this.quad.render(this.renderer)
      this.scatter=amount
    }finally{this.renderer.setRenderTarget(null)}
  }
  dispose(){
    if(this.scene?.fogNode===this.fog)this.scene.fogNode=null
    this.shader.dispose()
    this.atlas.dispose()
  }
}
