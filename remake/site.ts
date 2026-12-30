import {Earth} from './earth'
import {NightSky} from './night-sky'
import {hourGap,hourOfDay,sunPath} from './daylight'
import * as T from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { PMREMGenerator as GPUPMREM } from 'three/webgpu'
import {isGPU,textureLimit,type GameRenderer} from './graphics'
import {NativeSunAir,NativeSunDepth} from './sun-gpu'
import {tileHeight} from './physics'
import { landscape } from './landscape'
import { SiteKit } from './site-kit'
import { buildFrame } from './site-frame'
import { SunAir } from './sun-air'
import { SunDepth } from './sun-depth'

/** One shared solar direction drives shadows, sky scattering and the specular probe. */
export class Site {
  private kit = new SiteKit()
  readonly earth:Earth
  readonly structure:T.Object3D[]
  readonly solids = this.kit.solids
  readonly ready: Promise<void>
  private sky:Sky|SkyMesh
  private night=new NightSky()
  private solar=new T.Vector3()
  private windowLights:{light:T.Light,day:number}[]=[]
  private probeRoom=new T.Scene()
  private probeSky?:Sky|SkyMesh
  private probeSoil?:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>
  private probeNight?:T.Group
  private darkness=0
  private sun = new T.DirectionalLight()
  readonly depth:SunDepth|NativeSunDepth
  readonly air:SunAir|NativeSunAir
  private dust=0
  private ambient = new T.HemisphereLight(0xdbebff,0xffd5a5,1.28)
  private pmrem: T.PMREMGenerator|GPUPMREM
  private probe?: T.RenderTarget
  private probeHour = -1
  private hour = 17
  private refresh = 0
  private haze = new T.FogExp2(0xc8d4de, .0105)
  private skyHaze=this.haze.clone()
  private fillColor=new T.Color()
  private fillIntensity=1
  private canyon=0
  private previous: { env: T.Texture | null, brightness: number, fog: T.Scene['fog'] }
  private scene: T.Scene

  constructor(scene: T.Scene, renderer: GameRenderer) {
    this.scene = scene
    this.previous = { env:scene.environment, brightness:scene.environmentIntensity, fog:scene.fog }
    this.sky = isGPU(renderer)?new SkyMesh():new Sky()
    this.pmrem = isGPU(renderer)?new GPUPMREM(renderer):new T.PMREMGenerator(renderer)
    scene.fog = this.haze
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    const size = Math.min(textureLimit(renderer),4096)
    this.sun.name = 'Site · sun and moon'
    this.sun.castShadow = true
    this.depth=isGPU(renderer)?new NativeSunDepth(renderer,scene,this.sun):new SunDepth(renderer,scene,this.sun)
    this.sun.shadow.mapSize.set(size,size)
    this.sun.shadow.bias = -.000039
    this.sun.shadow.normalBias = .0024
    this.air=isGPU(renderer)?new NativeSunAir(renderer,this.sun,this.haze):new SunAir(renderer,this.sun)
    this.sun.shadow.radius = 2.45
    Object.assign(this.sun.shadow.camera,{left:-8,right:8,bottom:-7,top:7,near:.1,far:65})
    this.sun.shadow.camera.updateProjectionMatrix()
    this.sun.target.position.set(0,1.1,0)
    this.sky.name = 'Mediterranean sky'
    this.sky.scale.setScalar(1100)
    this.sky.raycast = () => {}
    this.sky.frustumCulled = false
    this.sky.renderOrder = 20
    this.configureSky(this.sky)
    this.kit.root.add(this.sky,this.night.root,this.sun,this.sun.target,this.ambient)
    scene.add(this.kit.root)
    this.setSun(6.25)
    buildFrame(this.kit)
    this.structure=this.kit.root.children.filter(o=>o.userData.pieces)
    const plants = landscape(this.kit)
    this.earth=new Earth(this.kit.root,this.solids)
    void plants.then(()=>this.earth.plantsReady(),()=>{})
    this.ready = Promise.all([plants,...this.kit.pending]).then(()=>{})
    this.ready.catch(error => console.error('Site materials or vegetation failed to load',error))
  }

  private configureSky(sky:Sky|SkyMesh){
    if(sky instanceof SkyMesh)sky.material.fog=false
    const u=sky instanceof SkyMesh?sky:sky.material.uniforms
    u.turbidity.value=3.8
    u.rayleigh.value=1.65
    u.mieCoefficient.value=.004
    u.mieDirectionalG.value=.83
    u.cloudCoverage.value=.247
    u.cloudDensity.value=.43
    u.cloudScale.value=.00135
    u.cloudSpeed.value=.000008
    u.cloudElevation.value=.51
    return u
  }

  quality(ultra:boolean,maxSize:number){
    const shadow=this.sun.shadow
    const resolution=Math.min(maxSize,ultra?4096:2048)
    if(shadow.mapSize.x===resolution)return
    shadow.mapSize.set(resolution,resolution)
    // The WebGPU light node owns its map and resizes it on the next pass.
    if(!(this.sky instanceof SkyMesh)){shadow.map?.dispose();shadow.map=null}
    shadow.needsUpdate=true
  }
  get reflectionRoot(){return this.kit.root}
  get shadowSize(){return this.sun.shadow.mapSize.x}
  indoors=false
  bindWindows(room?:T.Group){
    this.windowLights=[]
    room?.traverse(o=>{
      if(o instanceof T.HemisphereLight||o instanceof T.SpotLight&&o.name==='Diffuse window key')
        this.windowLights.push({light:o,day:o.intensity})
    })
  }
  get lighting(){
    const to=this.sun.position.clone().sub(this.sun.target.position).normalize()
    return {hour:this.hour,probeHour:this.probeHour,sun:this.solar.toArray(),shadowLight:to.toArray(),
      intensity:this.sun.intensity,sky:this.scene.environmentIntensity,night:this.darkness,air:this.dust}
  }
  tickSun(hour:number){
    // Nine simulated seconds per shadow refresh at normal speed. Between
    // those steps retain the static depth cache and all moving shadows.
    if(hourGap(this.hour,hour)>=.0025)this.setSun(hour)
  }
  setSun(hour:number){
    if(!Number.isFinite(hour))return
    this.air.invalidate()
    this.hour=hourOfDay(hour)
    const {x,y,z}=sunPath(this.hour),direction=this.solar.set(x,y,z)
    const sky=this.sky instanceof SkyMesh?this.sky:this.sky.material.uniforms
    sky.sunPosition.value.copy(direction)
    const smooth=T.MathUtils.smoothstep
    const light=smooth(y,-.16,.14),day=smooth(y,.05,.54),night=1-smooth(y,-.20,.04)
    const low=(1-day)*light
    this.darkness=night
    this.night.set(this.hour,direction,night)
    // Share a single PCF atlas. Both sources are at zero at the handoff,
    // so the sun never shines through the underside of the slab.
    const moon=y<0
    this.sun.position.copy(this.sun.target.position).addScaledVector(direction,moon?-31:31)
    if(moon){
      this.sun.color.set(0xa6c9ff)
      this.sun.intensity=.36*smooth(-y,.025,.32)
    }else{
      this.sun.color.set(0xff9f61).lerp(new T.Color(0xffd697),smooth(y,.01,.23))
        .lerp(new T.Color(0xfff3e3),day)
      this.sun.intensity=(3.42+day*.92)*smooth(y,0,.138)*(1+(this.indoors?0:1.28)*low)
    }
    this.ambient.color.set(0x91b6ff).lerp(new T.Color(0xffe6d3),light).lerp(new T.Color(0xdcecff),day)
    this.ambient.groundColor.set(0x7f91bc).lerp(new T.Color(0xffb278),light).lerp(new T.Color(0xffd5a5),day)
    this.ambient.intensity=(.32+light*(.46+.47*day))*(this.indoors?.58:1)
    this.scene.environmentIntensity=(.095+light*(.047+.135*day))*(this.indoors?.72:1)
    this.haze.color.set(0x233555).lerp(new T.Color(0x675779),smooth(y,-.16,-.015))
      .lerp(new T.Color(0xd9ac8b),smooth(y,-.025,.105)).lerp(new T.Color(0xabc6db),day)
    this.haze.density=.0105+.005*low+.004*night
    this.dust=(this.indoors?.44:1.24)*low*smooth(y,.02,.14)
    for(const {light:key,day:strength} of this.windowLights){
      key.intensity=strength*light*(.51+.49*day)
      key.color.copy(this.ambient.color)
    }
    this.skyHaze.color.copy(this.haze.color)
    this.skyHaze.density=this.haze.density
    this.fillColor.copy(this.ambient.color)
    this.fillIntensity=this.ambient.intensity
    this.setCanyon(this.canyon)
    if(!this.probe)this.bakeProbe()
    else if(this.probeDue()&&!this.refresh)this.refresh=.16
  }
  private probeDue(){
    const step=Math.abs(this.solar.y)<.22?.05:.14
    return hourGap(this.probeHour,this.hour)>step
  }

  // Rebuild from the current sun's neutral values on each adjustment.
  // Never feed graded colours back into the next preview or change the hour.
  setCanyon(amount:number){
    this.canyon=amount
    this.haze.color.copy(this.skyHaze.color).lerp(new T.Color(0xffc48a),.84*amount*(1-this.darkness))
    this.haze.density=this.skyHaze.density+amount*(this.indoors?.006:.012)
    this.ambient.color.copy(this.fillColor).lerp(new T.Color(0x9dc9ff),.84*amount)
    this.ambient.intensity=this.fillIntensity*(1+.46*amount)
  }

  private bakeProbe() {
    // Capture only the sky and reflected earth. Never sample this frame's working render target.
    const environment=this.probeRoom
    if(!this.probeSky){
      const sky=this.probeSky=this.sky instanceof SkyMesh?new SkyMesh():new Sky()
      sky.scale.copy(this.sky.scale)
      const u=this.configureSky(sky)
      u.showSunDisc.value=0
      const soil=this.probeSoil=new T.Mesh(new T.PlaneGeometry(90,90),new T.MeshBasicMaterial())
      soil.rotation.x=-Math.PI/2
      soil.position.y=-1.3
      this.probeNight=this.night.reflected()
      environment.add(sky,soil,this.probeNight)
    }
    const sky=this.probeSky instanceof SkyMesh?this.probeSky:this.probeSky.material.uniforms
    sky.sunPosition.value.copy(this.solar)
    if(this.probeSky instanceof Sky&&this.sky instanceof Sky)
      this.probeSky.material.uniforms.time.value=this.sky.material.uniforms.time.value
    this.night.syncProbe(this.probeNight!)
    this.probeSoil!.material.color.set(0x917456).lerp(new T.Color(0x1e2334),this.darkness)
    // A replacement environment invalidates the WebGPU material graphs
    // for the entire site on every change of sunlight. Refresh the same
    // cube-UV attachment. WebGL's fromScene allocates a fresh target.
    const options={size:256,renderTarget:this.probe}
    const probe=this.pmrem.fromScene(environment,0,.05,1100,options)
    this.scene.environment=probe.texture
    if(this.probe!==probe)this.probe?.dispose()
    this.probe=probe
    this.probeHour=this.hour
  }

  ground(x: number, z: number) {
    if(this.indoors&&Math.abs(x)<=2.4&&z>=-2.8&&z<=3.2)return tileHeight
    return this.earth.height(x,z)
  }

  update(dt: number, time: number,camera?:T.PerspectiveCamera) {
    if(camera)this.night.root.position.copy(camera.position)
    if(camera)this.air.update(camera,this.dust*(1+.48*this.canyon))
    // SkyMesh reads the native TSL time node.
    if(!(this.sky instanceof SkyMesh))this.sky.material.uniforms.time.value=time
    if (this.refresh) {
      this.refresh = Math.max(0,this.refresh-dt)
      if (!this.refresh && this.probeDue()) this.bakeProbe()
    }
  }

  dispose() {
    if (this.scene.environment === this.probe?.texture) {
      this.scene.environment = this.previous.env
      this.scene.environmentIntensity = this.previous.brightness
    }
    if (this.scene.fog === this.haze) this.scene.fog = this.previous.fog
    this.kit.dispose()
    this.air.dispose()
    this.depth.dispose()
    if(!(this.depth instanceof NativeSunDepth))this.sun.shadow.dispose()
    this.probe?.dispose()
    this.probeSky?.geometry.dispose()
    this.probeSky?.material.dispose()
    this.probeSoil?.geometry.dispose()
    this.probeSoil?.material.dispose()
    this.pmrem.dispose()
  }
}
