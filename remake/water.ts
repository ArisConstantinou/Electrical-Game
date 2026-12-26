import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import type { WallPlan } from './plan'

// Floor samples are 4 cm apart. One millimetre of water in a cell is 1.6 ml.
const width=250, height=200, cells=width*height, step=1/50
const flow=320/1.6, gravity=9.81, drops=224, rings=8
const up=new T.Vector3(0,1,0)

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
      vec2 uv=projected.xy/projected.w+slope*.33;
      vec3 reflected=texture2D(tDiffuse,clamp(uv,.001,.999)).rgb;
      float lip=1.-smoothstep(.0,.034,abs(wet-.07));
      vec3 shade=mix(vec3(.012,.017,.021),reflected,pool*fresnel);
      shade+=lip*vec3(.055,.062,.07)*(1.+grazing);
      gl_FragColor=vec4(shade,coverage*mix(.28,.47+.41*grazing,pool));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
}

// A single reflector covers the wet bounds only. Its oblique clipping plane
// excludes the floor, and the addon disables shadow updates in its mirror pass.
class Runoff {
  private readonly depth=new Float32Array(cells)
  private readonly change=new Float32Array(cells)
  private readonly relief=new Float32Array(cells)
  private readonly occupied=new Uint8Array(cells)
  private readonly image=new Uint8Array(cells)
  private readonly map=new T.DataTexture(this.image,width,height,T.RedFormat)
  private readonly plane=new Reflector(new T.PlaneGeometry(1,1),{
    textureWidth:768,textureHeight:768,clipBias:.0004,multisample:0,shader:surfaceShader
  })
  private readonly uniforms=(this.plane.material as T.ShaderMaterial).uniforms
  private ring=0
  private lastImpact=-1
  private accumulator=0
  private settling=0

  constructor(scene:T.Scene){
    for(let i=0;i<cells;i++){
      const x=i%width,z=Math.floor(i/width)
      this.relief[i]=.21*Math.sin(.54*x+.31*z)+.16*Math.sin(.83*z-.21*x)+.07*Math.cos(2.4*x+z)
    }
    this.map.minFilter=this.map.magFilter=T.LinearFilter
    this.uniforms.depthMap.value=this.map
    const plane=this.plane
    plane.name='Shallow runoff on screed'
    plane.rotation.x=-Math.PI/2
    plane.visible=false
    plane.renderOrder=-2
    plane.raycast=()=>{}
    Object.assign(plane.material,{transparent:true,depthWrite:false})
    // The main camera carries the first-person rig. Do not copy its children.
    const mirrorCamera=new T.PerspectiveCamera()
    plane.getReflectionCamera=()=>mirrorCamera
    const capture=plane.onBeforeRender
    plane.onBeforeRender=(renderer,world,camera,geometry,material,group)=>{
      if(renderer.getRenderTarget()!==null)return
      if(!renderer.extensions.has('EXT_color_buffer_float')&&!renderer.extensions.has('EXT_color_buffer_half_float')){
        plane.getRenderTarget().texture.type=T.UnsignedByteType
      }
      capture.call(plane,renderer,world,camera,geometry,material,group)
    }
    scene.add(plane)
  }

  reset(walls?:readonly WallPlan[]){
    this.plane.visible=false
    this.depth.fill(0)
    this.image.fill(0)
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
    if(Math.abs(p.x)>=5||Math.abs(p.z)>=4||amount<=0)return
    const x=Math.floor((p.x+5)*25),z=Math.floor((p.z+4)*25)
    const i=x+z*width
    if(this.occupied[i])return
    this.depth[i]+=amount
    this.settling=6
    if(time-this.lastImpact>.115){
      this.uniforms.impacts.value[this.ring].set(p.x,p.z,time)
      this.ring=(this.ring+1)%rings
      this.lastImpact=time
    }
  }

  // Transfer only the available water from high to low head. Each interface
  // is visited once, so two streams merge without duplicating their volume.
  private exchange(a:number,b:number){
    if(this.occupied[b])return
    const h=this.depth,r=this.relief
    const diff=h[a]+r[a]-h[b]-r[b]
    const transfer=.21*Math.max(-h[b],Math.min(h[a],diff))
    this.change[a]-=transfer
    this.change[b]+=transfer
  }

  update(dt:number,time:number){
    this.uniforms.clock.value=time
    if(this.settling<=0)return
    this.settling-=dt
    this.accumulator+=dt
    if(this.accumulator<step)return
    const h=this.depth
    while(this.accumulator>=step){
      this.accumulator-=step
      this.change.fill(0)
      for(let i=0;i<cells;i++){
        if(this.occupied[i])continue
        if(i%width<width-1&&(h[i]||h[i+1]))this.exchange(i,i+1)
        if(i<cells-width&&(h[i]||h[i+width]))this.exchange(i,i+width)
      }
      for(let i=0;i<cells;i++)h[i]=Math.min(12,h[i]+this.change[i])
    }
    let left=width,right=0,near=height,far=0
    for(let i=0;i<cells;i++){
      this.image[i]=Math.min(255,Math.sqrt(h[i])*150)
      if(this.image[i]<4)continue
      const x=i%width,z=Math.floor(i/width)
      left=Math.min(left,x);right=Math.max(right,x+1)
      near=Math.min(near,z);far=Math.max(far,z+1)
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
    this.plane.dispose()
  }
}

function makeJet(){
  const material=new T.ShaderMaterial({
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
  private readonly jet=makeJet()
  private readonly splashes=new T.InstancedMesh(
    new T.SphereGeometry(1,8,6),
    new T.MeshStandardMaterial({color:0xb8deef,roughness:.08,transparent:true,opacity:.65,depthWrite:false}),
    drops)
  private readonly particles=Array.from({length:drops},()=>({
    position:new T.Vector3(),velocity:new T.Vector3(),size:0,amount:0
  }))
  private readonly dummy=new T.Object3D()
  private readonly direction=new T.Vector3()
  private cursor=0
  private clock=0
  private head=0
  private tail=0
  private pending=0
  private spraying=false

  constructor(scene:T.Scene){
    this.runoff=new Runoff(scene)
    this.splashes.name='Impact spray and falling drops'
    this.splashes.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.splashes.frustumCulled=false
    this.splashes.raycast=()=>{}
    scene.add(this.jet,this.splashes)
    this.reset()
  }

  reset(walls?:readonly WallPlan[]){
    this.runoff.reset(walls)
    this.head=this.tail=this.pending=this.clock=this.cursor=0
    this.spraying=this.jet.visible=this.splashes.visible=false
    for(const part of this.particles)part.size=0
  }

  private impact(dt:number,tip:T.Vector3,hit:T.Vector3){
    const floor=hit.y<.025
    if(floor)this.runoff.add(hit,flow*dt*.8,this.clock)
    this.pending+=dt*180
    const normal=this.direction.subVectors(tip,hit)
    normal.y=0
    normal.normalize()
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
        part.position.y=.008
        part.velocity.addScaledVector(normal,-.35)
      }else{
        part.position.addScaledVector(normal,.022)
        part.velocity.y-=1.24
        part.velocity.addScaledVector(normal,.13+Math.random()*.5-Math.min(0,part.velocity.dot(normal)))
      }
      part.amount=flow/180*(floor?.2:.8)
    }
  }

  update(dt:number,origin:T.Vector3,endpoint:T.Vector3|null){
    dt=T.MathUtils.clamp(dt,0,.1)
    this.clock+=dt
    const u=this.jet.material.uniforms
    if(endpoint&&origin.distanceToSquared(endpoint)>.0001){
      if(!this.spraying)this.head=this.tail=0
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
      if(position.y<=.003){
        this.runoff.add(position,part.amount,this.clock)
        part.size=0
        continue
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
    this.runoff.update(dt,this.clock)
  }

  dispose(){
    this.runoff.dispose()
    this.splashes.removeFromParent()
    this.splashes.dispose()
    this.jet.removeFromParent()
    for(const obj of [this.jet,this.splashes]){
      obj.geometry.dispose()
      obj.material.dispose()
    }
  }
}
