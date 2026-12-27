import * as T from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { PMREMGenerator as GPUPMREM } from 'three/webgpu'
import {isGPU,textureLimit,type GameRenderer} from './graphics'
import {NativeSunAir,NativeSunDepth} from './sun-gpu'
import {tileHeight} from './physics'
import { ground, landscape } from './landscape'
import { SiteKit } from './site-kit'
import { buildFrame } from './site-frame'
import { SunAir } from './sun-air'
import { SunDepth } from './sun-depth'

/** One shared solar direction drives shadows, sky scattering and the specular probe. */
export class Site {
  private kit = new SiteKit()
  readonly structure:T.Object3D[]
  readonly solids = this.kit.solids
  readonly ready: Promise<void>
  private sky:Sky|SkyMesh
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
    this.sun.name = 'Late afternoon · sun'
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
    this.kit.root.add(this.sky,this.sun,this.sun.target,this.ambient)
    scene.add(this.kit.root)
    this.setSun(17)
    buildFrame(this.kit)
    this.structure=this.kit.root.children.filter(o=>o.userData.pieces)
    const plants = landscape(this.kit)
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
  setSun(hour: number) {
    if (!Number.isFinite(hour)) return
    // A paused preview may render just one frame after a slider change.
    // The last atlas still describes the old direction until PCF is drawn.
    this.air.invalidate()
    this.hour = T.MathUtils.clamp(hour,6,18)
    const phase = (this.hour-6)*Math.PI/12
    const elevation = Math.sin(phase)*.594 + .012
    const azimuth = (this.hour-12)*.194
    const direction = new T.Vector3().setFromSphericalCoords(1,Math.PI*.5-elevation,azimuth)
    this.sun.position.copy(this.sun.target.position).addScaledVector(direction,31)
    const sky=this.sky instanceof SkyMesh?this.sky:this.sky.material.uniforms
    sky.sunPosition.value.copy(direction)
    const day = T.MathUtils.smoothstep(elevation,.035,.43)
    const low=this.indoors?0:1-T.MathUtils.smoothstep(elevation,.16,.50)
    this.sun.color.set(0xffc385).lerp(new T.Color(0xfff1d7), Math.min(1,.31+day)).lerp(new T.Color(0xffd099),low)
    this.ambient.color.set(0xdbebff).lerp(new T.Color(0xffead5),low)
    this.ambient.groundColor.set(0xffd5a5).lerp(new T.Color(0xfab080),low)
    this.sun.intensity = (3.4+day*.92)*T.MathUtils.smoothstep(elevation,0,.135)
    this.ambient.intensity = (1.24+day*.23)*(this.indoors?.55:1)
    this.haze.color.set(0xf6d8bc).lerp(new T.Color(0xbbd8ed),.4+.55*day)
    this.scene.environmentIntensity = (.36 + .14*day)*(this.indoors?.72:1)
    this.sun.intensity*=1+1.39*low
    this.ambient.intensity*=1-.6*low
    this.scene.environmentIntensity*=1-.69*low
    this.haze.color.lerp(new T.Color(0xffdab0),low)
    this.haze.density=.0105+.028*low
    this.dust=low*T.MathUtils.smoothstep(elevation,.025,.14)*1.5
    this.skyHaze.color.copy(this.haze.color)
    this.skyHaze.density=this.haze.density
    this.fillColor.copy(this.ambient.color)
    this.fillIntensity=this.ambient.intensity
    this.setCanyon(this.canyon)
    if (!this.probe) this.bakeProbe()
    else if (Math.abs(this.probeHour - this.hour) > .12 && !this.refresh) this.refresh = .24
  }

  // Rebuild from the current sun's neutral values on each adjustment.
  // Never feed graded colours back into the next preview or change the hour.
  setCanyon(amount:number){
    this.canyon=amount
    this.haze.color.copy(this.skyHaze.color).lerp(new T.Color(0xffc48a),.84*amount)
    this.haze.density=this.skyHaze.density+amount*(this.indoors?.006:.012)
    this.ambient.color.copy(this.fillColor).lerp(new T.Color(0x9dc9ff),.84*amount)
    this.ambient.intensity=this.fillIntensity*(1+.46*amount)
  }

  private bakeProbe() {
    // Capture only the sky and reflected earth. Never sample this frame's working render target.
    const environment = new T.Scene(), sky = this.sky instanceof SkyMesh?new SkyMesh():new Sky()
    sky.scale.copy(this.sky.scale)
    if(sky instanceof SkyMesh&&this.sky instanceof SkyMesh){
      this.configureSky(sky)
      sky.sunPosition.value.copy(this.sky.sunPosition.value)
      sky.showSunDisc.value=0
    }else if(sky instanceof Sky&&this.sky instanceof Sky){
      sky.material.uniforms=T.UniformsUtils.clone(this.sky.material.uniforms)
      sky.material.uniforms.showSunDisc.value=0
    }
    const soil = new T.Mesh(new T.PlaneGeometry(90,90),new T.MeshBasicMaterial({ color:0x917456 }))
    soil.rotation.x = -Math.PI/2
    soil.position.y = -1.3
    environment.add(sky,soil)
    const probe = this.pmrem.fromScene(environment,0,.05,1100,{size:256})
    this.scene.environment = probe.texture
    this.probe?.dispose()
    this.probe = probe
    this.probeHour = this.hour
    soil.geometry.dispose()
    soil.material.dispose()
    sky.geometry.dispose()
    sky.material.dispose()
  }

  ground(x: number, z: number) {
    if(this.indoors&&Math.abs(x)<=2.4&&z>=-2.8&&z<=3.2)return tileHeight
    return ground(x,z)
  }

  update(dt: number, time: number,camera?:T.PerspectiveCamera) {
    if(camera)this.air.update(camera,this.dust*(1+.48*this.canyon))
    // SkyMesh reads the native TSL time node.
    if(!(this.sky instanceof SkyMesh))this.sky.material.uniforms.time.value=time
    if (this.refresh) {
      this.refresh = Math.max(0,this.refresh-dt)
      if (!this.refresh && Math.abs(this.probeHour - this.hour) > .12) this.bakeProbe()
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
    this.pmrem.dispose()
  }
}
