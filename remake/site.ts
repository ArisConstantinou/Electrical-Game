import * as T from 'three'
import { Sky } from 'three/addons/objects/Sky.js'
import { ground, landscape } from './landscape'
import { SiteKit } from './site-kit'
import { buildFrame } from './site-frame'

/** One shared solar direction drives shadows, sky scattering and the specular probe. */
export class Site {
  private kit = new SiteKit()
  readonly structure:T.Object3D[]
  readonly solids = this.kit.solids
  readonly ready: Promise<void>
  private sky = new Sky()
  private sun = new T.DirectionalLight()
  private ambient = new T.HemisphereLight(0xdbebff,0xffd5a5,1.28)
  private pmrem: T.PMREMGenerator
  private probe?: T.WebGLRenderTarget
  private probeHour = -1
  private hour = 17
  private refresh = 0
  private haze = new T.FogExp2(0xc8d4de, .0105)
  private previous: { env: T.Texture | null, brightness: number, fog: T.Scene['fog'] }
  private scene: T.Scene

  constructor(scene: T.Scene, renderer: T.WebGLRenderer) {
    this.scene = scene
    this.previous = { env:scene.environment, brightness:scene.environmentIntensity, fog:scene.fog }
    this.pmrem = new T.PMREMGenerator(renderer)
    scene.fog = this.haze
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFShadowMap
    const size = Math.min(renderer.capabilities.maxTextureSize,4096)
    this.sun.name = 'Late afternoon · sun'
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(size,size)
    this.sun.shadow.bias = -.000039
    this.sun.shadow.normalBias = .0024
    this.sun.shadow.radius = 1.65
    Object.assign(this.sun.shadow.camera,{left:-8,right:8,bottom:-7,top:7,near:.1,far:65})
    this.sun.shadow.camera.updateProjectionMatrix()
    this.sun.target.position.set(0,1.1,0)
    this.sky.name = 'Mediterranean sky'
    this.sky.scale.setScalar(1100)
    this.sky.raycast = () => {}
    this.sky.frustumCulled = false
    this.sky.renderOrder = 20
    const u = this.sky.material.uniforms
    u.turbidity.value = 3.8
    u.rayleigh.value = 1.65
    u.mieCoefficient.value = .004
    u.mieDirectionalG.value = .83
    u.cloudCoverage.value = .247
    u.cloudDensity.value = .43
    u.cloudScale.value = .00135
    u.cloudSpeed.value = .000008
    u.cloudElevation.value = .51
    this.kit.root.add(this.sky,this.sun,this.sun.target,this.ambient)
    scene.add(this.kit.root)
    this.setSun(17)
    buildFrame(this.kit)
    this.structure=this.kit.root.children.filter(o=>o.userData.pieces)
    const plants = landscape(this.kit)
    this.ready = Promise.all([plants,...this.kit.pending]).then(()=>{})
    this.ready.catch(error => console.error('Site materials or vegetation failed to load',error))
  }

  quality(ultra:boolean,maxSize:number){
    const shadow=this.sun.shadow
    const resolution=Math.min(maxSize,ultra?4096:2048)
    if(shadow.mapSize.x===resolution)return
    shadow.mapSize.set(resolution,resolution)
    shadow.map?.dispose();shadow.map=null
    shadow.needsUpdate=true
  }
  get shadowSize(){return this.sun.shadow.mapSize.x}
  indoors=false
  setSun(hour: number) {
    if (!Number.isFinite(hour)) return
    this.hour = T.MathUtils.clamp(hour,6,18)
    const phase = (this.hour-6)*Math.PI/12
    const elevation = Math.sin(phase)*.594 + .012
    const azimuth = (this.hour-12)*.194
    const direction = new T.Vector3().setFromSphericalCoords(1,Math.PI*.5-elevation,azimuth)
    this.sun.position.copy(this.sun.target.position).addScaledVector(direction,31)
    this.sky.material.uniforms.sunPosition.value.copy(direction)
    const day = T.MathUtils.smoothstep(elevation,.035,.43)
    this.sun.color.set(0xffc385).lerp(new T.Color(0xfff1d7), Math.min(1,.31+day))
    this.sun.intensity = (3.4+day*.92)*T.MathUtils.smoothstep(elevation,0,.135)
    this.ambient.intensity = (1.24+day*.23)*(this.indoors?.55:1)
    this.haze.color.set(0xf6d8bc).lerp(new T.Color(0xbbd8ed),.4+.55*day)
    this.scene.environmentIntensity = (.36 + .14*day)*(this.indoors?.72:1)
    if (!this.probe) this.bakeProbe()
    else if (Math.abs(this.probeHour - this.hour) > .12 && !this.refresh) this.refresh = .24
  }

  private bakeProbe() {
    // Capture only the sky and reflected earth. Never sample this frame's working render target.
    const environment = new T.Scene(), sky = new Sky()
    sky.scale.copy(this.sky.scale)
    sky.material.uniforms = T.UniformsUtils.clone(this.sky.material.uniforms)
    sky.material.uniforms.showSunDisc.value = 0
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

  ground(x: number, z: number) { return ground(x,z) }

  update(dt: number, time: number) {
    this.sky.material.uniforms.time.value = time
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
    this.sun.shadow.dispose()
    this.probe?.dispose()
    this.pmrem.dispose()
  }
}
