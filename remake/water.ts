import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import {isGPU,usingWebGPU,type GameRenderer} from './graphics'
import {runoffSurface,jetSurface,rippleCount as rings} from './water-gpu'
import type { WallPlan } from './plan'
import type { Aim } from './world'
import { WallMoisture } from './wall-moisture'
import { SlabRunoff } from './slab-runoff'
import { RunoffSolver } from './runoff-solver'
import { SkinBounds } from './skin-bounds'

export interface WaterImpact {
  wet:(point:T.Vector3,ml:number)=>void
  normal?:T.Vector3
}

// Floor samples are 4 cm apart. One millimetre of water in a cell is 1.6 ml.
const width=250, height=200, cells=width*height, step=1/50
const mlPerCell=1.6,flow=320/mlPerCell, gravity=9.81, drops=224, drips=192
const up=new T.Vector3(0,1,0)

// Smooth, fixed elevations in millimetres. The same floor must drain the
// same way on every visit, without regularly spaced troughs or per-frame noise.
function elevation(x:number,z:number){
  function sample(i:number,j:number){
    let h=Math.imul(i,0x1f1f1f1f)^Math.imul(j,0x732143ab)^0x4ab19
    h=Math.imul(h^(h>>>16),0x7feb352d)
    h=Math.imul(h^(h>>>15),0x846ca68b)
    return ((h^(h>>>16))>>>0)/2147483648-1
  }
  const i=Math.floor(x),j=Math.floor(z)
  const u=x-i,v=z-j
  const a=u*u*(3-2*u),b=v*v*(3-2*v)
  return (1-b)*((1-a)*sample(i,j)+a*sample(i+1,j))
    +b*((1-a)*sample(i,j+1)+a*sample(i+1,j+1))
}

function screed(x:number,z:number){
  const u=.91*x+.41*z+2.7*elevation(x/12,z/12)
  const v=.91*z-.41*x+2.7*elevation(z/11,x/11)
  return .34*elevation(u/23,v/23)+.17*elevation(v/9,-u/9)
    +.072*elevation(u/3.6,v/3.6)+.025*elevation(x,z)
}

// A 96-pixel border on each side keeps the original 768-pixel view at
// full density. Small head turns can reuse the same perspective projection.
const mirrorSize=960,overscan=mirrorSize/768

// Bound ripple offsets without assuming all rings peak at the same point.
// For distance r from the newest hit, |distance to hit i - r| <= separation.
// The upper envelope of each ring is a trapezoid. A sum of these can peak
// at zero or a shoulder of a trapezoid (the outer corners only turn up).
export class RippleBounds {
  private readonly radius=new Float64Array(rings)
  private readonly separation=new Float64Array(rings)
  private readonly height=new Float64Array(rings)
  private at(r:number,n:number){
    let slope=.004
    for(let i=0;i<n;i++){
      const gap=Math.max(0,Math.abs(r-this.radius[i])-this.separation[i])
      slope+=this.height[i]*Math.max(0,1-8*gap)
    }
    return slope
  }
  slope(impacts:readonly T.Vector3[],time:number){
    let centre=impacts[0],n=0
    for(const a of impacts)if(a.z>centre.z)centre=a
    for(const a of impacts){
      const age=Math.fround(Math.fround(time)-Math.fround(a.z))
      if(age>=1)continue
      this.radius[n]=.76*age
      this.height[n]=.045*(1-age)
      this.separation[n++]=Math.hypot(a.x-centre.x,a.y-centre.y)+.0001
    }
    let peak=this.at(0,n)
    for(let i=0;i<n;i++){
      const r=this.radius[i],d=this.separation[i]
      peak=Math.max(peak,this.at(Math.max(0,r-d),n),this.at(r+d,n))
    }
    return peak
  }
}

// Each renderer only ever receives its own saved target. WebGL narrows
// the common render target type to WebGLRenderTarget in its declaration.
function restoreTarget(renderer:GameRenderer,target:T.RenderTarget|null){
  if(isGPU(renderer))renderer.setRenderTarget(target)
  else renderer.setRenderTarget(target as T.WebGLRenderTarget|null)
}

// Native compileAsync builds a culled render list synchronously. An idle
// stream or an unequipped nozzle otherwise gets no pipeline at all.
function warmPart(renderer:GameRenderer,part:T.Object3D,camera:T.Camera,scene:T.Scene){
  if(!isGPU(renderer))return renderer.compileAsync(part,camera,scene)
  const visible=part.visible,culled:T.Object3D[]=[]
  try{
    part.visible=true
    part.traverseVisible(o=>{
      if(o instanceof T.Mesh&&o.frustumCulled){culled.push(o);o.frustumCulled=false}
    })
    return renderer.compileAsync(part,camera,scene)
  }finally{
    part.visible=visible
    for(const o of culled)o.frustumCulled=true
  }
}

// A worker can stand outside the starting view but walk immediately into
// the reflection. Compile its skin variants with the mirror's render state.
function warmScene(renderer:GameRenderer,scene:T.Scene,camera:T.Camera){
  if(!isGPU(renderer))return renderer.compileAsync(scene,camera)
  const culled:T.SkinnedMesh[]=[]
  try{
    scene.traverseVisible(o=>{
      if(o instanceof T.SkinnedMesh&&o.frustumCulled){culled.push(o);o.frustumCulled=false}
    })
    return renderer.compileAsync(scene,camera)
  }finally{for(const o of culled)o.frustumCulled=true}
}

const surfaceShader={
  name:'Hose runoff',
  uniforms:{
    color:{value:null}, tDiffuse:{value:null}, textureMatrix:{value:null},
    depthMap:{value:null}, clock:{value:0},
    impacts:{value:Array.from({length:rings},()=>new T.Vector3(0,0,-2))}
  },
  vertexShader:`
    uniform mat4 textureMatrix;
    varying vec4 projected;
    varying vec3 world;
    void main() {
      world=(modelMatrix*vec4(position,1.)).xyz;
      projected=textureMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
  fragmentShader:`
    uniform sampler2D tDiffuse,depthMap;
    uniform float clock;
    uniform vec3 impacts[${rings}];
    varying vec4 projected;
    varying vec3 world;

    float grain(vec2 p) {
      vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
      q+=dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float relief(vec2 p) {
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(grain(i),grain(i+vec2(1.,0.)),f.x),
                 mix(grain(i+vec2(0.,1.)),grain(i+1.),f.x),f.y);
    }
    void main() {
      vec2 p=world.xz;
      float film=texture2D(depthMap,p/vec2(10.,8.)+.5).r;
      if(film<.018) discard;
      // Stationary relief keeps the capillary edge attached to the screed.
      float wet=film-.07*relief(31.*p)-.036*relief(p*88.);
      float coverage=smoothstep(-.012,.03,wet);
      if(coverage<=.001) discard;
      float pool=smoothstep(.03,.31,wet);
      vec2 slope=.004*vec2(sin(dot(p,vec2(18.,7.))+clock*2.7),
                            sin(dot(p,vec2(-9.,27.))-clock*3.1));
      for(int i=0;i<${rings};i++) {
        vec2 delta=p-impacts[i].xy;
        float age=clock-impacts[i].z;
        float d=length(delta);
        float wave=d-.76*age;
        float envelope=max(0.,1.-age)*max(0.,1.-abs(wave)*8.);
        slope+=.045*delta/max(.012,d)*sin(89.*wave)*envelope;
      }
      vec3 n=normalize(vec3(slope.x,1.,slope.y));
      vec3 eye=normalize(cameraPosition-world);
      float grazing=pow(1.-clamp(dot(n,eye),0.,1.),4.);
      float fresnel=.14+.85*grazing;
      vec2 uv=projected.xy/projected.w+slope*(.33/${overscan});
      vec3 reflected=texture2D(tDiffuse,clamp(uv,.001,.999)).rgb;
      float lip=1.-smoothstep(.0,.034,abs(wet-.07));
      vec3 shade=mix(vec3(.012,.017,.021),reflected,pool*fresnel);
      shade+=lip*vec3(.055,.062,.07)*(1.+grazing);
      gl_FragColor=vec4(shade,coverage*mix(.28,.47+.41*grazing,pool));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
}

// Preserve color AND depth for the immobile building. Hands, the stream,
// moving workers, sky and debris still render into the mirror on every frame.
class ReflectedScenery {
  private readonly waves=new RippleBounds()
  private readonly reflectedView=new T.Matrix4()
  private readonly crop=new T.Matrix4()
  private readonly cone=new T.Frustum()
  private readonly skin=new SkinBounds()
  private readonly savedScissor=new T.Vector4()
  private clipped=false
  private nativeClip?:GameRenderer
  private readonly worldBox=new T.Box3()
  private readonly backing=new T.WebGLRenderTarget(mirrorSize,mirrorSize,{depthTexture:new T.DepthTexture(mirrorSize,mirrorSize)})
  private readonly eye=new T.Matrix4()
  private readonly projection=new T.Matrix4()
  private readonly captureCamera=new T.PerspectiveCamera()
  private readonly relative=new T.Matrix4()
  private readonly corner=new T.Vector4()
  private readonly lookup=new T.Matrix4()
  private readonly fixed=new Set<T.Object3D>()
  private readonly hidden=new Map<T.Object3D,number>()
  private roots:readonly T.Object3D[]=[]
  private valid=false
  private lastLight=-1
  private age=0
  private readonly inverse=new T.Matrix4()

  constructor(private plane:Reflector){
    const target=plane.getRenderTarget()
    target.depthTexture=new T.DepthTexture(target.width,target.height)
  }

  prepare(renderer:GameRenderer,roots:readonly T.Object3D[]){
    this.roots=roots
    // Scan static vertex buffers under the loading screen, never when the
    // first drop reaches the slab. Dynamic geometry can use its live sphere.
    for(const root of roots)root.traverse(o=>{
      if(!(o instanceof T.Mesh)||!o.frustumCulled||o instanceof T.SkinnedMesh||o instanceof T.BatchedMesh)return
      if(o instanceof T.InstancedMesh){
        if(o.instanceMatrix.usage===T.StaticDrawUsage&&!o.boundingBox)o.computeBoundingBox()
      }else if(!o.geometry.boundingBox)o.geometry.computeBoundingBox()
    })
    this.backing.texture.type=this.plane.getRenderTarget().texture.type
    renderer.initRenderTarget(this.backing)
    this.valid=false
  }

  reset(){
    this.valid=false
    this.fixed.clear()
    this.roots=[]
  }

  // A turn about the same eye does not move a reflected world point. Check
  // the four view rays in the previous capture, including a ripple margin.
  private covers(camera:T.Camera){
    if(!this.projection.equals(camera.projectionMatrix))return false
    if(this.eye.equals(camera.matrixWorld))return true
    this.relative.copy(this.eye).invert().multiply(camera.matrixWorld)
      .multiply(camera.projectionMatrixInverse).premultiply(this.projection)
    for(let i=0;i<4;i++){
      const p=this.corner.set((i&1)*2-1,(i>>1)*2-1,0,1).applyMatrix4(this.relative)
      if(Math.max(Math.abs(p.x),Math.abs(p.y))>(overscan-.05)*p.w)return false
    }
    return true
  }

  private classify(){
    this.fixed.clear()
    for(const root of this.roots)root.traverseVisible(o=>{
      if(!(o instanceof T.Mesh)||o instanceof T.SkinnedMesh)return
      if(o instanceof T.InstancedMesh&&o.instanceMatrix.usage!==T.StaticDrawUsage)return
      const opaque=(m:T.Material)=>!m.transparent&&m.depthWrite&&!(m instanceof T.ShaderMaterial)
      if(Array.isArray(o.material)?o.material.every(opaque):opaque(o.material))this.fixed.add(o)
    })
  }

  private hide(o:T.Object3D){
    this.hidden.set(o,o.layers.mask)
    o.layers.mask=0
  }

  private restore(){
    if(this.clipped){
      const target=this.plane.getRenderTarget()
      target.scissor.copy(this.savedScissor)
      target.scissorTest=false
      this.nativeClip?.setScissorTest(false)
      this.nativeClip=undefined
      this.clipped=false
    }
    for(const [o,mask] of this.hidden)o.layers.mask=mask
    this.hidden.clear()
  }

  // Clip before dividing by W. The pool may stretch under the player or
  // behind the eye, even when only a slim strip is visible on the screen.
  // A convex quad clipped by four planes has at most eight vertices.
  private readonly polygon=Array.from({length:8},()=>new T.Vector4())
  private readonly scratch=Array.from({length:8},()=>new T.Vector4())
  private readonly region=new T.Vector4()
  private visibleRegion(view:T.Camera,edge:number,time:number){
    const m=this.reflectedView.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse)
    const plane=this.plane
    let input=this.polygon,output=this.scratch,count=4
    for(let i=0;i<4;i++){
      const corner=i^(i>>1)
      input[i].set(plane.position.x+((corner&1)-.5)*plane.scale.x,plane.position.y,
                   plane.position.z+((corner>>1)-.5)*plane.scale.y,1).applyMatrix4(m)
    }
    for(let side=0;side<4;side++){
      const axis=side<2?'x':'y',sign=side%2?-1:1
      let previous=input[count-1],d0=edge*previous.w+sign*previous[axis],n=0
      for(let i=0;i<count;i++){
        const point=input[i],d1=edge*point.w+sign*point[axis]
        if(d0*d1<0)output[n++].lerpVectors(previous,point,d0/(d0-d1))
        if(d1>=0)output[n++].copy(point)
        previous=point;d0=d1
      }
      if(!n)return false
      count=n
      const swap=input;input=output;output=swap
    }
    let x0=1,y0=1,x1=-1,y1=-1
    for(let i=0;i<count;i++){
      const p=input[i]
      if(p.w<1e-8){x0=y0=-edge;x1=y1=edge;break}
      const x=p.x/p.w,y=p.y/p.w
      x0=Math.min(x,x0);x1=Math.max(x,x1)
      y0=Math.min(y,y0);y1=Math.max(y,y1)
    }
    const impacts=(plane.material as T.ShaderMaterial).uniforms.impacts.value as T.Vector3[]
    const slope=this.waves.slope(impacts,time)
    const pad=.66*slope/overscan+6/mirrorSize
    this.region.set(Math.max(-1,x0-pad),Math.max(-1,y0-pad),Math.min(1,x1+pad),Math.min(1,y1+pad))
    return true
  }

  private outsideMirror(o:T.Mesh){
    if(!o.frustumCulled||o instanceof T.BatchedMesh||o===this.plane)return false
    if(o instanceof T.SkinnedMesh){
      const box=this.skin.worldBox(o)
      return !!box&&!this.cone.intersectsBox(box)
    }
    const box=o instanceof T.InstancedMesh?o.boundingBox:o.geometry.boundingBox
    return box?!this.cone.intersectsBox(this.worldBox.copy(box).applyMatrix4(o.matrixWorld)):
        !this.cone.intersectsObject(o)
  }

  // Limit only the moving pass. Static captures remain reusable across
  // changes to the pool footprint or a small turn of the eye.
  private restrict(renderer:GameRenderer,camera:T.Camera,view:T.Camera){
    const m=this.reflectedView,plane=this.plane
    const {x:x0,y:y0,z:x1,w:y1}=this.region
    // Reflector mirrors the view's up vector. Its right vector therefore
    // reverses, so the sampled X interval is [-x1,-x0]. Round outwards,
    // retaining the ripple bound and three extra texels for filtering.
    // Only clip the live pass. Its clear and its draws cover the same area.
    const target=plane.getRenderTarget()
    if(!target.scissorTest&&view.projectionMatrix.elements[8]===0){
      const left=Math.floor((1-x1)*target.width*.5),right=Math.ceil((1-x0)*target.width*.5)
      const bottom=Math.floor((1+y0)*target.height*.5),top=Math.ceil((1+y1)*target.height*.5)
      if(right>left&&top>bottom&&(right-left<target.width||top-bottom<target.height)){
        this.savedScissor.copy(target.scissor)
        // Native render contexts read the rectangle from the target but
        // the enable bit from the renderer, and count rows from the top.
        const native=isGPU(renderer)
        target.scissor.set(left,native?target.height-top:bottom,right-left,top-bottom)
        target.scissorTest=this.clipped=true
        if(native&&!renderer.getScissorTest()){
          this.nativeClip=renderer
          renderer.setScissorTest(true)
        }
      }
    }
    const sx=2/(x1-x0),sy=2/(y1-y0)
    this.crop.set(sx,0,0,-.5*(x0+x1)*sx, 0,sy,0,-.5*(y0+y1)*sy, 0,0,1,0, 0,0,0,1)
    // Reflect objects in the horizontal film. Reversing the handedness
    // flips both the bounds and the samples, so intersection is unchanged.
    const e=m.elements
    for(let i=0;i<4;i++){e[12+i]+=2*plane.position.y*e[4+i];e[4+i]*=-1}
    this.cone.setFromProjectionMatrix(m.premultiply(this.crop),camera.coordinateSystem)
    plane.parent!.traverseVisible(o=>{
      if(o instanceof T.Mesh&&o.layers.test(camera.layers)&&this.outsideMirror(o))this.hide(o)
    })
  }

  render(renderer:GameRenderer,scene:T.Scene,camera:T.Camera,mirror:T.Camera,capture:(view:T.Camera)=>void,time:number){
    const plane=this.plane,target=plane.getRenderTarget(),cache=this.backing
    const matrix=(plane.material as T.ShaderMaterial).uniforms.textureMatrix.value as T.Matrix4
    const a=this.eye.elements,b=camera.matrixWorld.elements
    const walking=a[12]!==b[12]||a[13]!==b[13]||a[14]!==b[14]
    const light=scene.environmentIntensity
    if(walking||!this.valid||!this.covers(camera)||this.lastLight!==light||time-this.age>.2){
      const view=this.captureCamera
      view.matrixWorld.copy(camera.matrixWorld)
      view.matrixWorldInverse.copy(camera.matrixWorldInverse)
      view.near=(camera as T.PerspectiveCamera).near
      view.far=(camera as T.PerspectiveCamera).far
      view.projectionMatrix.copy(camera.projectionMatrix)
      view.projectionMatrix.elements[0]/=overscan
      view.projectionMatrix.elements[5]/=overscan
      this.eye.copy(camera.matrixWorld)
      this.projection.copy(camera.projectionMatrix)
      this.valid=false
      if(!this.visibleRegion(view,1/overscan,time))return
      // While walking, skip the two GPU copies and draw directly.
      if(walking||!this.roots.length){
        try{this.restrict(renderer,camera,view);capture(view)}
        finally{this.restore()}
        return
      }
      // Re-sample shadows on the building periodically, independent of the
      // live pass for animated objects, which is drawn every frame.
      this.classify()
      scene.traverseVisible(o=>{
        if(('material' in o)&&!this.fixed.has(o))this.hide(o)
      })
      try{capture(view)}finally{this.restore()}
      this.lookup.copy(matrix).multiply(this.inverse.copy(plane.matrixWorld).invert())
      renderer.copyTextureToTexture(target.texture,cache.texture)
      renderer.copyTextureToTexture(target.depthTexture!,cache.depthTexture!)
      this.valid=true
      this.lastLight=light
      this.age=time
    }else{
      // The wet bounds grow even with a still eye. Reproject from world
      // coordinates so bricks remain anchored while the puddle expands.
      if(!this.visibleRegion(this.captureCamera,this.eye.equals(camera.matrixWorld)?1/overscan:1,time))return
      matrix.multiplyMatrices(this.lookup,plane.matrixWorld)
      renderer.copyTextureToTexture(cache.texture,target.texture)
      renderer.copyTextureToTexture(cache.depthTexture!,target.depthTexture!)
    }
    const clear=renderer.autoClear,background=scene.background
    const shadow=isGPU(renderer)?undefined:renderer.shadowMap.autoUpdate
    const previous=renderer.getRenderTarget()
    try{
      plane.visible=false
      for(const o of this.fixed)this.hide(o)
      this.restrict(renderer,camera,this.captureCamera)
      scene.background=null
      renderer.autoClear=false
      if(!isGPU(renderer))renderer.shadowMap.autoUpdate=false
      renderer.setRenderTarget(target)
      renderer.render(scene,mirror)
    }finally{
      restoreTarget(renderer,previous)
      renderer.autoClear=clear
      if(!isGPU(renderer)&&shadow!==undefined)renderer.shadowMap.autoUpdate=shadow
      scene.background=background
      plane.visible=true
      this.restore()
    }
  }

  dispose(){this.backing.dispose()}
}

// Use the very same mirror target, overscan and static scene cache on both
// backends. Reflector.onBeforeRender uses WebGL state and a -1..1 depth
// projection. WebGPU needs the reflected near plane at zero instead.
class WaterMirror {
  private readonly forward=new T.Vector3()
  private readonly plane=new T.Plane()
  private readonly clip=new T.Vector4()
  private readonly farPoint=new T.Vector4()
  constructor(private camera:T.PerspectiveCamera){}
  draw(renderer:GameRenderer,scene:T.Scene,film:Reflector,view:T.Camera,lookup:T.Matrix4){
    const camera=this.camera,height=film.position.y
    camera.coordinateSystem=T.WebGPUCoordinateSystem
    camera.near=(view as T.PerspectiveCamera).near
    camera.far=(view as T.PerspectiveCamera).far
    camera.position.setFromMatrixPosition(view.matrixWorld)
    camera.position.y=2*height-camera.position.y
    camera.up.setFromMatrixColumn(view.matrixWorld,1).reflect(up)
    camera.lookAt(this.forward.setFromMatrixColumn(view.matrixWorld,2).negate().reflect(up).add(camera.position))
    camera.updateMatrixWorld()
    const projection=camera.projectionMatrix.copy(view.projectionMatrix)
    lookup.set(.5,0,0,.5, 0,.5,0,.5, 0,0,1,0, 0,0,0,1)
      .multiply(projection).multiply(camera.matrixWorldInverse).multiply(film.matrixWorld)
    const p=this.plane.setFromNormalAndCoplanarPoint(up,film.position).applyMatrix4(camera.matrixWorldInverse)
    const c=this.clip.set(p.normal.x,p.normal.y,p.normal.z,p.constant)
    const m=projection.elements
    const q=this.farPoint.set((Math.sign(c.x)+m[8])/m[0],(Math.sign(c.y)+m[9])/m[5],-1,(1+m[10])/m[14])
    c.multiplyScalar(1/c.dot(q))
    m[2]=c.x;m[6]=c.y;m[10]=c.z-.0004;m[14]=c.w
    camera.projectionMatrixInverse.copy(projection).invert()
    const previous=renderer.getRenderTarget(),clear=renderer.autoClear
    try{
      film.visible=false
      renderer.autoClear=true
      renderer.setRenderTarget(film.getRenderTarget())
      renderer.render(scene,camera)
    }finally{
      restoreTarget(renderer,previous)
      renderer.autoClear=clear
      film.visible=true
    }
  }
}

// A single reflector covers the wet bounds only. Its oblique clipping plane
// excludes the floor, and the addon disables shadow updates in its mirror pass.
class Runoff {
  readonly solver=new RunoffSolver(width,height)
  private readonly depth=this.solver.depth
  private readonly relief=this.solver.relief
  private readonly occupied=this.solver.occupied
  private readonly image=new Uint8Array(cells)
  private readonly map=new T.DataTexture(this.image,width,height,T.RedFormat)
  readonly plane=new Reflector(new T.PlaneGeometry(1,1),{
    textureWidth:mirrorSize,textureHeight:mirrorSize,clipBias:.0004,multisample:0,shader:surfaceShader
  })
  private readonly scenery=new ReflectedScenery(this.plane)
  private readonly uniforms=(this.plane.material as T.ShaderMaterial).uniforms
  private eye?:T.Camera
  private readonly shadows:{light:T.LightShadow,auto:boolean}[]=[]
  private ring=0
  private lastImpact=-1
  private accumulator=0
  private settling=0
  private left=width
  private right=-1
  private near=height
  private far=-1

  constructor(scene:T.Scene,private edge:SlabRunoff){
    for(let i=0;i<cells;i++){
      const x=i%width,z=Math.floor(i/width)
      this.relief[i]=screed(x,z)
    }
    this.map.minFilter=this.map.magFilter=T.LinearFilter
    this.uniforms.depthMap.value=this.map
    const plane=this.plane
    plane.name='Shallow runoff on screed'
    plane.rotation.x=-Math.PI/2
    plane.visible=false
    plane.renderOrder=-2
    plane.raycast=()=>{}
    if(usingWebGPU()){
      const original=plane.material as T.ShaderMaterial
      plane.material=runoffSurface(this.uniforms,overscan)
      original.dispose()
    }
    Object.assign(plane.material,{transparent:true,depthWrite:false})
    // The main camera carries the first-person rig. Do not copy its children.
    const mirrorCamera=new T.PerspectiveCamera()
    const gpuCapture=new WaterMirror(mirrorCamera)
    plane.getReflectionCamera=()=>mirrorCamera
    const capture=plane.onBeforeRender
    plane.onBeforeRender=(renderer,world,camera,geometry,material,group)=>{
      const engine=renderer as GameRenderer
      if(isGPU(engine)){
        if(camera!==this.eye||world.overrideMaterial||camera.matrixWorld.elements[13]<=plane.position.y)return
        const auto=world.matrixWorldAutoUpdate
        world.matrixWorldAutoUpdate=false
        // Native shadows update per light. Reuse those from the main
        // pass for both the static capture and the moving foreground.
        for(const entry of this.shadows){
          entry.auto=entry.light.autoUpdate
          entry.light.autoUpdate=false
        }
        try{
          this.scenery.render(engine,world,camera,mirrorCamera,view=>{
            gpuCapture.draw(engine,world,plane,view,this.uniforms.textureMatrix.value)
          },this.uniforms.clock.value)
        }finally{
          world.matrixWorldAutoUpdate=auto
          for(const entry of this.shadows)entry.light.autoUpdate=entry.auto
        }
        return
      }
      if(renderer.getRenderTarget()!==null)return
      // The main render already updated all world matrices this frame.
      const auto=world.matrixWorldAutoUpdate,xr=renderer.xr.enabled,shadow=renderer.shadowMap.autoUpdate
      world.matrixWorldAutoUpdate=false
      try{
        this.scenery.render(renderer,world,camera,mirrorCamera,view=>{
          capture.call(plane,renderer,world,view,geometry,material,group)
        },this.uniforms.clock.value)
      }finally{
        world.matrixWorldAutoUpdate=auto
        // Reflector normally restores these itself. A failed nested draw
        // must not leak the mirror's framebuffer or scissor to the screen.
        if(renderer.getRenderTarget()===plane.getRenderTarget()){
          renderer.setRenderTarget(null)
          renderer.xr.enabled=xr
          renderer.shadowMap.autoUpdate=shadow
          plane.visible=true
        }
      }
    }
    scene.add(plane)
  }

  // Render targets use linear, untone-mapped programs. Compile those variants
  // with the actual scene lights before play, then restore the screen target
  // synchronously, before yielding to the loading screen.
  async prepare(renderer:GameRenderer,scene:T.Scene,camera:T.Camera,hose:T.Object3D,roots:readonly T.Object3D[],hammer?:T.Object3D,wet:T.Object3D[]=[]){
    this.eye=undefined
    this.shadows.length=0
    if(isGPU(renderer))scene.traverse(o=>{
      if(o instanceof T.DirectionalLight||o instanceof T.SpotLight||o instanceof T.PointLight){
        this.shadows.push({light:o.shadow,auto:false})
      }
    })
    const target=this.plane.getRenderTarget()
    if(!isGPU(renderer)&&!renderer.extensions.has('EXT_color_buffer_float')&&!renderer.extensions.has('EXT_color_buffer_half_float')){
      target.texture.type=T.UnsignedByteType
    }
    renderer.initRenderTarget(target)
    this.scenery.prepare(renderer,roots)
    const previous=renderer.getRenderTarget()
    let ready:Promise<unknown>
    try{
      renderer.setRenderTarget(target)
      const tasks=[warmScene(renderer,scene,camera),warmPart(renderer,hose,camera,scene)]
      if(isGPU(renderer))for(const mesh of wet)tasks.push(warmPart(renderer,mesh,camera,scene))
      // Crew tools are detached until an order starts. Include the battery
      // and the batched head in the linear-output pass before any wet work.
      if(hammer&&!hammer.parent)tasks.push(warmPart(renderer,hammer,camera,scene))
      ready=Promise.all(tasks)
    }finally{
      restoreTarget(renderer,previous)
    }
    await ready
    // Drivers may defer uniform bindings and buffer uploads until a real draw.
    // Prime the same target once, offscreen, without creating any water or
    // changing the player's view. Never draw the target into itself.
    const preview=new T.PerspectiveCamera(80,1.8,.025,400)
    preview.position.set(0,-1.6,1.2)
    preview.rotation.x=.8
    const prop=hammer&&!hammer.parent?hammer:undefined
    try{
      if(prop)scene.add(prop)
      renderer.setRenderTarget(target)
      renderer.render(scene,preview)
    }finally{
      prop?.removeFromParent()
      restoreTarget(renderer,previous)
    }
    await warmPart(renderer,this.plane,camera,scene)
    this.eye=camera
  }

  reset(walls?:readonly WallPlan[]){
    this.plane.visible=false
    this.scenery.reset()
    this.depth.fill(0)
    this.image.fill(0)
    this.left=width;this.near=height;this.right=this.far=-1
    this.lastImpact=-1
    this.accumulator=this.settling=this.ring=0
    for(const v of this.uniforms.impacts.value)v.z=-2
    if(!walls)return
    this.occupied.fill(0)
    for(const wall of walls){
      const c=Math.cos(wall.yaw),s=Math.sin(wall.yaw)
      for(let i=0;i<cells;i++){
        const x=(i%width+.5)*.04-5-wall.x,z=(Math.floor(i/width)+.5)*.04-4-wall.z
        const localZ=s*x+c*z
        if(Math.abs(c*x-s*z)<wall.width*.5 && localZ<=0 && localZ>=-wall.depth)this.occupied[i]=1
      }
    }
  }

  add(p:T.Vector3,amount:number,time:number){
    if(Math.abs(p.x)>5||Math.abs(p.z)>4||amount<=0)return
    const x=Math.min(width-1,Math.floor((p.x+5)*25)),z=Math.min(height-1,Math.floor((p.z+4)*25))
    const i=x+z*width
    if(this.occupied[i])return
    this.depth[i]+=amount
    this.left=Math.min(this.left,x);this.right=Math.max(this.right,x)
    this.near=Math.min(this.near,z);this.far=Math.max(this.far,z)
    this.settling=6
    if(time-this.lastImpact>.115){
      this.uniforms.impacts.value[this.ring].set(p.x,p.z,time)
      this.ring=(this.ring+1)%rings
      this.lastImpact=time
    }
  }

  // Bound the solver independently of the visible film. Even water below
  // the shader threshold can pool again. One halo cell catches every outgoing
  // flux, since the four neighbours are updated simultaneously.
  private spread(){
    const h=this.depth
    const x0=Math.max(0,this.left-1),x1=Math.min(width-1,this.right+1)
    const z0=Math.max(0,this.near-1),z1=Math.min(height-1,this.far+1)
    this.solver.spread(x0,x1,z0,z1)
    // Only the perimeter can expand the wet bounds or spill off the slab.
    for(let z=z0;z<=z1;z++){
      const stride=z===z0||z===z1?1:Math.max(1,x1-x0)
      for(let x=x0,i=z*width+x0;x<=x1;x+=stride,i+=stride){
        if(!h[i])continue
        if(x===0||x===width-1||z===0||z===height-1)h[i]-=this.edge.spill(x,z,h[i],mlPerCell)
        if(x<this.left)this.left=x
        if(x>this.right)this.right=x
        if(z<this.near)this.near=z
        if(z>this.far)this.far=z
      }
    }
  }

  update(dt:number,time:number){
    this.uniforms.clock.value=time
    if(this.settling<=0)return
    this.settling-=dt
    this.accumulator+=dt
    if(this.accumulator<step)return
    while(this.accumulator>=step){
      this.accumulator-=step
      this.spread()
    }
    let left=width,right=0,near=height,far=0
    for(let z=this.near;z<=this.far;z++){
      for(let x=this.left,i=z*width+x;x<=this.right;x++,i++){
        this.image[i]=Math.min(255,Math.sqrt(this.depth[i])*150)
        if(this.image[i]<4)continue
        left=Math.min(left,x);right=Math.max(right,x+1)
        near=Math.min(near,z);far=Math.max(far,z+1)
      }
    }
    this.map.needsUpdate=true
    this.plane.visible=right>left
    if(!this.plane.visible)return
    left=Math.max(0,left-1);right=Math.min(width,right+1)
    near=Math.max(0,near-1);far=Math.min(height,far+1)
    this.plane.position.set((left+right)*.02-5,.002,(near+far)*.02-4)
    this.plane.scale.set((right-left)*.04,(far-near)*.04,1)
  }

  dispose(){
    this.plane.removeFromParent()
    this.map.dispose()
    this.plane.geometry.dispose()
    this.scenery.dispose()
    this.plane.dispose()
  }
}

function makeJet(){
  const material=usingWebGPU()?jetSurface():new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{
      tip:{value:new T.Vector3()},hit:{value:new T.Vector3()},
      clock:{value:0},flight:{value:0},span:{value:new T.Vector2()}
    },
    vertexShader:`
      uniform vec3 tip,hit;
      uniform vec2 span;
      uniform float clock,flight;
      varying vec3 n,eye;
      varying float phase,t;
      void main(){
        t=mix(span.x,span.y,uv.y);
        float theta=uv.x*6.2831853;
        phase=(flight*t-clock)*81.;
        float lift=4.905*flight*flight;
        vec3 axis=normalize(hit-tip+vec3(0.,lift*(1.-2.*t),0.));
        vec3 right=normalize(cross(axis,abs(axis.y)>.99?vec3(0.,0.,1.):vec3(0.,1.,0.)));
        vec3 top=cross(axis,right);
        vec3 center=mix(tip,hit,t)+vec3(0.,lift*t*(1.-t),0.);
        center+=t*t*.006*(sin(phase)*right+cos(phase*1.41)*top);
        float radius=(.0065+.006*t*t)*(1.+.12*sin(phase*2.+3.*theta)+.12*sin(phase*3.7));
        vec3 radial=right*cos(theta)+top*sin(theta);
        n=radial+.19*cos(2.*theta+phase)*axis;
        vec3 pos=center+radius*radial;
        eye=cameraPosition-pos;
        gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
      }`,
    fragmentShader:`
      varying vec3 n,eye;
      varying float phase,t;
      void main(){
        vec3 v=normalize(eye),normalDir=normalize(n);
        vec3 reflected=reflect(-v,normalDir);
        float rim=pow(1.-abs(dot(v,normalDir)),2.);
        float light=smoothstep(-.32,.52,reflected.y);
        float glint=pow(max(0.,sin(phase*2.4+reflected.x*8.)),6.);
        vec3 rgb=mix(vec3(.047,.094,.106),vec3(.56,.82,1.),light)+glint*.65+rim*.36;
        gl_FragColor=vec4(rgb,(.43+rim*.4+glint*.25)*(1.-.29*t));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const jet=new T.Mesh(new T.PlaneGeometry(1,1,14,92),material)
  jet.name='Pressurised hose stream'
  jet.frustumCulled=false
  jet.raycast=()=>{}
  return jet
}

export class Water {
  private readonly runoff:Runoff
  private nativeEye?:T.Camera
  get waterBackend(){return this.runoff.solver.backend}
  get waterSteps(){return this.runoff.solver.steps}
  private readonly edge:SlabRunoff
  private readonly jet=makeJet()
  private readonly splashes=new T.InstancedMesh(
    new T.SphereGeometry(1,8,6),
    new T.MeshStandardMaterial({color:0xb8deef,roughness:.08,transparent:true,opacity:.65,depthWrite:false}),
    drops+drips)
  private readonly particles=Array.from({length:drops+drips},()=>({
    position:new T.Vector3(),velocity:new T.Vector3(),size:0,amount:0
  }))
  private readonly dummy=new T.Object3D()
  private readonly direction=new T.Vector3()
  private cursor=0
  private dripCursor=0
  private clock=0
  private head=0
  private tail=0
  private pending=0
  private spraying=false
  private readonly walls=new Map<number,WallMoisture>()
  private target:Aim|null=null
  private other:WaterImpact|null=null
  private last:Aim|null=null
  private readonly drain=(p:T.Vector3,ml:number)=>{
    if(Math.abs(p.x)>5||Math.abs(p.z)>4)this.drip(p,ml)
    else this.runoff.add(p,ml/mlPerCell,this.clock)
  }

  bindGround(ground:(x:number,z:number)=>number,terrain?:T.Object3D){this.edge.bind(ground,terrain)}
  floorDistance(ray:T.Ray,limit:number){return this.edge.floorDistance(ray,limit)}

  // Keep the delayed drips separate from the jet's spray pool so a broad
  // sheet falling over the lip cannot displace fresh impact particles.
  readonly drip=(p:T.Vector3,ml:number,nx=0,nz=0)=>{
    if(ml<=0)return
    const part=this.particles[drops+this.dripCursor]
    this.dripCursor=(this.dripCursor+1)%drips
    const speed=.024+Math.random()*.09
    part.position.copy(p)
    part.velocity.set(nx*speed,-.08,nz*speed)
    part.size=Math.min(.008,.002+.0036*Math.cbrt(ml))
    part.amount=ml/mlPerCell
  }

  bindWall(wall:WallPlan){
    const wet=new WallMoisture(wall)
    this.walls.set(wall.id,wet)
    return wet
  }
  private clearWalls(){
    for(const wall of this.walls.values())wall.dispose()
    this.walls.clear()
    this.last=this.target=null
  }

  constructor(scene:T.Scene){
    this.edge=new SlabRunoff(scene)
    this.runoff=new Runoff(scene,this.edge)
    this.splashes.name='Impact spray and falling drops'
    this.splashes.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.splashes.frustumCulled=false
    this.splashes.raycast=()=>{}
    scene.add(this.jet,this.splashes)
    this.reset()
  }

  reset(walls?:readonly WallPlan[]){
    this.clearWalls()
    this.edge.reset()
    this.runoff.reset(walls)
    this.other=null
    this.dripCursor=0
    this.head=this.tail=this.pending=this.clock=this.cursor=0
    this.spraying=this.jet.visible=this.splashes.visible=false
    for(const part of this.particles)part.size=0
  }

  async prepare(renderer:GameRenderer,scene:T.Scene,camera:T.Camera,hose:T.Object3D,roots:readonly T.Object3D[],hammer?:T.Object3D){
    const wet=[this.jet,this.splashes,this.edge.mesh]
    this.nativeEye=isGPU(renderer)?camera:undefined
    await this.runoff.prepare(renderer,scene,camera,hose,roots,hammer,wet)
    await Promise.all([...wet,hose].map(mesh=>warmPart(renderer,mesh,camera,scene)))
  }

  // Run the first real screen + reflection bindings while still loading.
  // The dry map discards every fragment. No flow, ripples or particles
  // enter the simulation and the original draw state is restored on error.
  prime(draw:()=>void){
    const plane=this.runoff.plane,jet=this.jet,splash=this.splashes
    if(plane.visible||jet.visible||splash.visible)return draw()
    const count=splash.count,u=jet.material.uniforms
    const hit=u.hit.value.clone(),position=plane.position.clone(),scale=plane.scale.clone()
    try{
      plane.position.set(0,.002,0);plane.scale.set(10,8,1)
      u.hit.value.set(0,0,-1)
      splash.count=1
      this.dummy.matrix.makeTranslation(0,-100,0)
      splash.setMatrixAt(0,this.dummy.matrix)
      splash.instanceMatrix.needsUpdate=true
      jet.visible=splash.visible=plane.visible=true
      draw()
      // The first pass has a translated eye and bypasses the static cache.
      // Turn in place to exercise its colour/depth copies, moving layer and
      // reflected ceiling before the first actual puddle reaches the floor.
      const eye=this.nativeEye
      if(eye){
        const rotation=eye.quaternion.clone()
        try{eye.rotation.x=-.85;draw()}
        finally{eye.quaternion.copy(rotation);eye.updateMatrixWorld()}
      }
    }finally{
      jet.visible=splash.visible=plane.visible=false
      splash.count=count
      plane.position.copy(position);plane.scale.copy(scale)
      u.hit.value.copy(hit)
    }
  }

  private impact(dt:number,tip:T.Vector3,hit:T.Vector3){
    const target=this.target
    const wall=target&&this.walls.get(target.wall.spec.id)
    const floor=!wall&&!this.other&&Math.abs(hit.y-this.edge.elevation(hit.x,hit.z))<.01
    this.other?.wet(hit,flow*mlPerCell*dt*.2)
    if(target&&wall){
      const connected=this.last?.wall===target.wall&&this.last.back===target.back
      wall.spray(target.local.x,target.local.y,target.back,flow*mlPerCell*dt*.65,tip.distanceTo(hit),connected)
    }
    this.last=target
    if(floor)this.deposit(hit,flow*dt*.8)
    this.pending+=dt*180
    const normal=this.direction.subVectors(tip,hit)
    normal.y=0
    normal.normalize()
    if(this.other?.normal)normal.copy(this.other.normal).normalize()
    while(this.pending>=1){
      this.pending--
      const part=this.particles[this.cursor]
      this.cursor=(this.cursor+1)%drops
      const a=Math.random()*2*Math.PI
      const speed=(.12+Math.random()*.95)*(floor?1:.48)
      part.size=.0012+Math.random()**2*.0042
      part.position.copy(hit)
      part.velocity.set(Math.cos(a)*speed,.25+Math.random()*1.35,Math.sin(a)*speed)
      if(floor){
        part.position.y+=.008
        part.velocity.addScaledVector(normal,-.35)
      }else{
        part.position.addScaledVector(normal,.022)
        part.velocity.y-=1.24
        part.velocity.addScaledVector(normal,.13+Math.random()*.5-Math.min(0,part.velocity.dot(normal)))
      }
      part.amount=flow/180*(floor?.2:wall?.35:.8)
    }
  }

  private deposit(p:T.Vector3,amount:number){
    if(Math.abs(p.x)>5||Math.abs(p.z)>4)this.edge.soak(p.x,p.z,amount*mlPerCell)
    else this.runoff.add(p,amount,this.clock)
  }

  update(dt:number,origin:T.Vector3,endpoint:T.Vector3|null,aim:Aim|null=null,other:WaterImpact|null=null){
    dt=T.MathUtils.clamp(dt,0,.1)
    this.clock+=dt
    const u=this.jet.material.uniforms
    if(endpoint&&origin.distanceToSquared(endpoint)>.0001){
      if(!this.spraying){this.head=this.tail=0;this.last=null}
      // Keep the final destination until the tail arrives after release.
      // A closer floor, a fitting or the range limit must not wet a wall.
      this.other=other
      this.target=!other&&aim?.wettable&&aim.world.distanceToSquared(endpoint)<1e-8?aim:null
      this.spraying=true
      u.tip.value.copy(origin)
      u.hit.value.copy(endpoint)
      u.flight.value=Math.max(.018,origin.distanceTo(endpoint)/11)
    }else this.spraying=false
    if(this.spraying||this.jet.visible){
      // On release the last packet travels to the hit, detached from the tool.
      const travel=dt/u.flight.value
      const arriving=Math.max(0,this.head+travel-1)-(this.spraying?0:Math.max(0,this.tail+travel-1))
      this.head=Math.min(1,this.head+travel)
      if(!this.spraying)this.tail=Math.min(1,this.tail+travel)
      u.span.value.set(this.tail,this.head)
      u.clock.value=this.clock
      this.jet.visible=this.tail<this.head
      if(arriving>0)this.impact(arriving*u.flight.value,u.tip.value,u.hit.value)
    }
    let count=0
    for(const part of this.particles){
      if(!part.size)continue
      const {position,velocity,size}=part
      position.addScaledVector(velocity,dt)
      position.y-=.5*gravity*dt*dt
      velocity.y-=gravity*dt
      const terrain=this.edge.elevation(position.x,position.z)
      if(position.y<=terrain+.003){
        if(part.amount>0)this.deposit(position,part.amount)
        if(!part.amount||size<.003||velocity.y>-.8||terrain===0){
          part.size=0
          continue
        }
        // Brief, much smaller splash on the lower ground. Its water
        // already soaked the gravel, so do not debit a second impact.
        part.amount=0
        part.size*=.54
        position.y=terrain+.004
        velocity.set(Math.random()-.5,.19+Math.random()*.45,Math.random()-.5)
      }
      this.dummy.position.copy(position)
      const speed=velocity.length()
      this.dummy.quaternion.setFromUnitVectors(up,this.direction.copy(velocity).normalize())
      this.dummy.scale.set(size,size*(1+speed*.43),size)
      this.dummy.updateMatrix()
      this.splashes.setMatrixAt(count++,this.dummy.matrix)
    }
    this.splashes.visible=count>0
    this.splashes.count=count
    if(count)this.splashes.instanceMatrix.needsUpdate=true
    for(const surface of this.walls.values())surface.update(dt,this.drain)
    this.runoff.update(dt,this.clock)
    this.edge.update(dt,this.clock,this.drip)
  }

  dispose(){
    this.clearWalls()
    this.runoff.dispose()
    this.edge.dispose()
    this.splashes.removeFromParent()
    this.splashes.dispose()
    this.jet.removeFromParent()
    for(const obj of [this.jet,this.splashes]){
      obj.geometry.dispose()
      obj.material.dispose()
    }
  }
}
