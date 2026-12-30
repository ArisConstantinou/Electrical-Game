import {Collapse} from './collapse'
import {Barrow,type CartSave} from './barrow'
import {SiteLights} from './site-lights'
import {Digging} from './digging'
import type {EarthSave} from './earth'
import {advanceHour,defaultDay} from './daylight'
import {isGPU,textureLimit,type GameRenderer} from './graphics'
import {beginPoseFrame} from './site-buffers'
import * as T from 'three'
import {LivePour} from './live-pour'
import {Breakout,Masonry} from './masonry'
import {wallSeed,type InitialWall} from './wall-sections'
import {WallRay} from './wall-ray'
import {Interior} from './interior'
import {RenderCoat} from './rendercoat'
import {Water} from './water'
import {WaterTargets} from './water-targets'
import {existingCut,exposed,utilityRoom} from './house/renovation'
import type {SiteKit} from './site-kit'
import {Crew} from './crew'
import {Offcuts} from './offcuts'
import {Physics} from './physics'
import {Supplies,type SupplySave} from './supplies'
import {Dressing} from './dressing'
import {Station} from './station'
import {Site} from './site'
import {CanyonLook} from './canyon'
import {WorkerRig} from './rig'
import {structureHit,type Stop} from './contact'
import {villaPlan,villaLayout,headerPlans} from './villa'
import {Plan,Player,WallPlan,initialPlan,clamp} from './plan'
type HeaderDamage=Record<number,ReturnType<Masonry['serialize']>>
export type Wall={overhead?:boolean,spec:WallPlan,body:Masonry,root:T.Group,objects:T.Group,dbDepth?:(x:number,y:number,back:boolean)=>number,boxDepth?:(x:number,y:number,back:boolean)=>number,pipeDepth?:(x:number,y:number,back:boolean)=>number,frontAt?:(x:number,y:number)=>number}
export type Aim={wall:Wall,local:T.Vector3,world:T.Vector3,distance:number,back:boolean,render?:boolean,wettable?:boolean}
export function disposeGroup(group:T.Object3D){
  group.traverse(m=>{if(m instanceof T.Mesh||m instanceof T.Line||m instanceof T.Points){
    m.geometry.dispose()
    for(const material of Array.isArray(m.material)?m.material:[m.material])material.dispose()
  }})
  group.removeFromParent()
}
export class World{
  ultra=true
  barrier:Stop|null=null
  stationLimit=Infinity
  private structure:T.Object3D[]=[]
  private readonly fixedAim={parts:null as T.Object3D[]|null,view:new T.Matrix4(),ray:new T.Ray(),cut:-1,hit:null as Stop|null}
  private readonly sight={
    cursor:new T.Vector2(),point:new T.Vector3(),direction:new T.Vector3(),inverse:new T.Matrix4(),
    box:new T.Box3(),ray:new T.Ray(),centre:new T.Vector3(),up:new T.Vector3(0,1,0),turn:new T.Quaternion()
  }
  scene=new T.Scene()
  camera=new T.PerspectiveCamera(65,1,.025,400)
  renderer:GameRenderer
  ray=new T.Raycaster()
  private wallRay=new WallRay()
  interior!:Interior
  coat!:RenderCoat
  water:Water
  readonly waterTargets=new WaterTargets(this.scene,this.camera)
  station:Station
  crew!:Crew
  crewSize=1
  offcuts!:Offcuts
  physics!:Physics
  dressing?:Dressing
  private debris?:Breakout
  private collapse?:Collapse
  supplies?:Supplies
  showGrip=false
  private isWorker=(s:import('./plan').Solid)=>this.crew.isWorkerCollider(s)
  digging:Digging
  lights:SiteLights
  cart:Barrow
  site:Site
  readonly canyon=new CanyonLook()
  rig:WorkerRig
  player=new Player()
  plan:Plan=structuredClone(villaPlan)
  room?:SiteKit
  walls:Wall[]=[]
  headers:Wall[]=[]
  // All physical brickwork, including elevated runs that are neither
  // floor obstacles nor destinations on the installation plan.
  masonry:Wall[]=[]
  headerDamage():HeaderDamage{
    return Object.fromEntries(this.headers.map(w=>[w.spec.id,w.body.serialize()]))
  }
  targets=new T.Group()
  time=0
  dayMinutes=defaultDay
  ready!:Promise<unknown>
  static async open(renderer:GameRenderer,walls:()=>Promise<Map<number,InitialWall>>){
    const world=new World(renderer)
    world.beginLoad(world.plan)
    const ready=await walls()
    if(import.meta.env.DEV&&location.search.includes('firstUse='))console.info('firstUse '+JSON.stringify({parallelWalls:ready.size,total:world.plan.walls.length}))
    world.finishLoad(undefined,ready)
    ready.clear()
    return world
  }
  private constructor(renderer:GameRenderer){
    this.renderer=renderer
    this.renderer.outputColorSpace=T.SRGBColorSpace
    this.renderer.toneMapping=T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure=1.04
    this.scene.background=new T.Color(0xcfdcec)
    this.scene.add(this.camera,this.targets)
    this.resize()
    window.addEventListener('resize',()=>this.resize())
    this.site=new Site(this.scene,this.renderer)
    this.digging=new Digging(this)
    this.lights=new SiteLights(this)
    this.rig=new WorkerRig(this.camera)
    this.rig.group.visible=false
    this.rig.pipeMotion.onOffcut=tip=>this.offcuts.detach(tip)
    this.station=new Station(this.scene)
    this.cart=new Barrow(this)
    this.station.pour=new LivePour(this.cart,this.scene)
    this.site.solids.push(...this.station.solids)
    this.water=new Water(this.scene)
    this.water.bindGround((x,z)=>this.site.ground(x,z),this.scene.getObjectByName('Cyprus · vineyard foothills'))
  }
  load(plan:Plan,damage?:ReturnType<Masonry['serialize']>[],supplies?:SupplySave,earth?:EarthSave,cart?:CartSave,headers?:HeaderDamage){
    this.beginLoad(plan,supplies,earth,cart)
    this.finishLoad(damage,undefined,headers)
  }
  private beginLoad(plan:Plan,supplies?:SupplySave,earth?:EarthSave,cart?:CartSave){
    this.lights.reset()
    this.site.earth.restore(earth)
    this.digging.reset(earth)
    this.waterTargets.dispose()
    this.debris?.reset()
    this.collapse?.dispose()
    for(const w of this.masonry){w.body.dispose();disposeGroup(w.root)}
    this.plan=structuredClone(plan)
    this.site.indoors=!!plan.finished
    this.player.reset(this.plan)
    if(this.room){
      for(const b of this.room.solids){
        const index=this.site.solids.indexOf(b)
        if(index!==-1)this.site.solids.splice(index,1)
      }
      this.room.root.traverse(o=>{if(o instanceof T.SpotLight)o.dispose()})
      this.room.dispose()
      this.room=undefined
    }
    if(this.plan.finished)this.player.pitch=-.054
    this.resize()
    if(this.interior)for(const solid of this.interior.solids){
      const i=this.site.solids.indexOf(solid)
      if(i>=0)this.site.solids.splice(i,1)
    }
    this.interior?.dispose()
    this.coat?.dispose()
    this.interior=new Interior(this.scene,this.plan)
    this.site.solids.push(...this.interior.solids)
    this.structure=[...this.site.structure,...this.interior.structure]
    this.fixedAim.parts=null
    this.coat=new RenderCoat(this.scene,this.plan,plan.finished?exposed:undefined)
    if(plan.finished){
      this.room=utilityRoom(this.scene)
      this.site.solids.push(...this.room.solids)
      this.structure.push(...this.room.root.children.filter(o=>o.userData.pieces))
    }
    this.site.bindWindows(this.room?.root)
    this.site.setSun(plan.sun)
    const villa=villaLayout(plan)
    this.station.moveTo(plan.finished?-1.85:villa?.72:0)
    this.water.reset(plan.walls)
    this.station.reset()
    this.crew?.dispose()
    this.supplies?.dispose()
    this.supplies=undefined
    if(this.dressing){
      for(const b of this.dressing.solids){
        const i=this.site.solids.indexOf(b);if(i!==-1)this.site.solids.splice(i,1)
      }
      this.dressing.dispose()
      this.dressing=undefined
    }
    const same=(id:number)=>{
      const w=plan.walls.find(w=>w.id===id),b=initialPlan.walls.find(w=>w.id===id)!
      return w&&w.x===b.x&&w.z===b.z&&w.yaw===b.yaw&&w.width===b.width&&w.height===b.height
    }
    if(!plan.finished&&(villa||same(4)&&same(11))){
      this.dressing=new Dressing(this.scene,villa)
      this.dressing.attachBodies(this.scene)
      this.site.solids.push(...this.dressing.solids)
      this.supplies=new Supplies(this.dressing.supplies,plan,this.site.solids,(x,z)=>this.site.ground(x,z),
        this.scene.getObjectByName('Cyprus · vineyard foothills'),supplies,this.structure,this.site.earth)
    }
    this.cart.reset(cart)
    this.physics=new Physics(this.plan,this.site.solids,(x,z)=>this.site.ground(x,z))
    this.site.earth.changed=tile=>{
      this.supplies?.replaceGround(tile)
      this.physics.revision++
    }
    this.offcuts?.dispose()
    this.offcuts=new Offcuts(this.scene,this.physics.frame(),!!this.dressing)
  }
  private finishLoad(damage?:ReturnType<Masonry['serialize']>[],prepared?:Map<number,InitialWall>,headers?:HeaderDamage){
    const plan=this.plan
    this.crew=new Crew(this.scene,plan,this.site.solids,this.renderer)
    this.crew.setCount(this.crewSize)
    this.walls=this.plan.walls.map((spec,i)=>{
      const root=new T.Group(),objects=new T.Group()
      const body=new Masonry(spec.width,spec.height,spec.depth,wallSeed(spec.id),plan.finished&&spec.id===1?existingCut:undefined,damage?.[i],prepared?.get(spec.id))
      body.contacts=this.physics.frame(spec)
      root.position.set(spec.x,0,spec.z)
      root.rotation.y=spec.yaw
      const wet=this.water.bindWall(spec)
      for(const m of body.materials)wet.attach(m,true)
      // The scratch and finish coats share scanned textures, but each
      // wall has its own uniform. Chipping replaces only their geometry.
      for(const part of this.coat.parts){
        if(part.wall.id!==spec.id||!(part.mesh.material instanceof T.MeshStandardMaterial))continue
        const local=part.mesh.material.clone()
        wet.attach(local)
        part.mesh.material=local
      }
      root.add(body.group,objects)
      this.targets.add(root);root.updateMatrixWorld(true)
      return {spec,root,body,objects,frontAt:(x:number,y:number)=>this.coat.frontAt(spec.id,x,y)}
    })
    this.headers=headerPlans(plan).map(({spec,base})=>{
      const root=new T.Group(),objects=new T.Group()
      const body=new Masonry(spec.width,spec.height,spec.depth,wallSeed(spec.id),undefined,headers?.[spec.id])
      body.contacts=this.physics.frame(spec,base)
      root.name='Breakable infill '+spec.id
      root.position.set(spec.x,base,spec.z)
      root.rotation.y=spec.yaw
      root.add(body.group,objects)
      this.targets.add(root);root.updateMatrixWorld(true)
      return {spec,root,body,objects,overhead:true}
    })
    this.masonry=this.walls.concat(this.headers)
    const collapse=this.collapse=new Collapse(this.scene,this.masonry,this.supplies)
    this.debris??=new Breakout(this.scene)
    for(const w of this.masonry){
      w.body.sharedDebris=this.debris
      const strip=()=>{if(!w.overhead)this.coat.unsupported(w.spec.id,w.body.field)}
      if(w.body.field.changes.size)strip()
      // Recutting a seat must wake even rubble that has already settled.
      const resync=(rows:Set<number>)=>collapse.sync(w,rows)
      if(w.body.field.changes.size)w.body.onCut=resync
      w.body.onFall=(pieces,rear,rows)=>{
        w.body.onCut=resync
        collapse.drop(w,pieces,rear,rows)
        strip()
      }
    }
    this.dressing?.matchMasonry(this.walls[0]?.body.materials)
    this.waterTargets.reset(this.walls,this.coat.kit.root)
    this.rig.clearance.bind(this.masonry,this.structure,this.site.solids,(x,z)=>this.site.ground(x,z))
    this.crew.space.bind(this.masonry,this.structure,this.site.solids.filter(s=>s.top>1.8||s.movable))
    const walls=this.masonry.map(w=>w.body.group)
    const shell=[this.interior.fixedRoot,...(this.dressing?[this.dressing.fixedRoot]:[])]
    // Both caches track the live world matrix. Keep carried loads out of
    // the static reflection capture, which has no per-object motion check.
    const cargo=this.dressing?.supplies.map(s=>s.root)??[]
    this.site.depth.setGeometry(this.site.reflectionRoot,this.coat.kit.root,walls,[...shell,this.station.trackedCasters,this.cart.root,...cargo])
    this.ready=Promise.all([this.rig.ready,this.crew.ready,this.site.ready,this.interior.ready,...this.coat.kit.pending,...(this.room?.pending??[]),...this.masonry.map(w=>w.body.ready)])
    const planReady=this.plan
    this.ready=this.ready.then(assets=>{
      if(planReady===this.plan){
        this.site.air.bind(this.scene)
        this.waterTargets.prepare([this.site.reflectionRoot,...shell,...cargo])
        this.water.prepare(this.renderer,this.scene,this.camera,
          [this.site.reflectionRoot,this.coat.kit.root,...shell,...walls])
      }
      return assets
    })
  }
  resize(){
    const canvas=this.renderer.domElement
    const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight
    // Supersample the geometry separately from the native-resolution HUD.
    // The pixel budget also covers high-DPI screens with multisampled depth.
    const dpr=window.devicePixelRatio||1
    const max=textureLimit(this.renderer)
    const scale=this.ultra?Math.max(2,dpr):Math.min(1.25,dpr)
    const ratio=Math.min(scale,max/w,max/h,Math.sqrt((this.ultra?10368000:4147200)/(w*h)))
    // setPixelRatio also resizes the buffer. Avoid a second allocation
    // when a panel has changed just the width of the camera viewport.
    if(this.renderer.getPixelRatio()!==ratio)this.renderer.setPixelRatio(ratio)
    this.site?.quality(this.ultra,max)
    this.renderer.setSize(w,h,false)
    this.camera.aspect=w/h
    this.camera.fov=this.plan.finished?Math.min(89,Math.max(47,2*Math.atan(.695/this.camera.aspect)*180/Math.PI)):65+Math.max(0,1-this.camera.aspect)*20
    this.camera.updateProjectionMatrix()
  }
  home(t:number){
    this.rig.shadowActive=false
    this.rig.group.visible=false
    if(this.room){
      this.camera.position.set(-1.28,1.58,.51)
      this.camera.lookAt(-.61,1.43,-2.80)
      this.camera.updateMatrixWorld();return
    }
    const a=this.camera.aspect<1
    this.camera.position.set(a?-1.35:-1.85,1.47+Math.cos(t*.17)*.035,a?.42:.81)
    this.camera.lookAt(a?.40:.76,a?1.52:1.32,-2.62+Math.sin(t*.12)*.15)
    this.camera.updateMatrixWorld()
  }
  private controlView=new T.Quaternion()
  view(shovel=false){
    const p=this.player
    this.camera.position.set(p.x,p.eye,p.z)
    this.camera.rotation.set(p.pitch,p.yaw,0,'YXZ')
    if(this.cart.dipping)this.cart.reach(this.camera)
    else if(shovel&&this.station.blade)this.digging.lean(this.camera,this.station.blade.point,this.station.digging)
    else if(shovel&&this.cart.digging)this.digging.lean(this.camera,this.cart.pointOfUse,this.cart.digging)
    else this.digging.lean(this.camera)
    if(this.cart.driving&&this.cart.lift){
      const k=this.cart.lift
      this.camera.position.y+=.087*k
      this.camera.rotation.x=T.MathUtils.lerp(p.pitch,-.405+.52*(p.pitch+.685),k)
    }
    if(this.station.handling){
      const target=this.station.handTarget(this.sight.point)
      const distance=target.distanceTo(this.camera.position)
      // Lean over the low chassis during the reach, then return to the
      // player's stance. Keep the crank and the delivery lip in view.
      const k=this.station.grip
      this.camera.position.lerp(target,k*T.MathUtils.clamp(1-.72/distance,0,.54))
      this.controlView.copy(this.camera.quaternion)
      if(this.station.turning)this.station.pourView(target)
      this.camera.lookAt(target)
      this.camera.quaternion.slerp(this.controlView,1-k)
    }
    // Rays need the inverse immediately. The rig updates once with the scene.
    this.camera.updateWorldMatrix(true,false)
    this.rig.shadowActive=true
    this.rig.group.visible=true
  }
  aim(hose=false):Aim|null{
    const ray=this.ray,sight=this.sight
    ray.setFromCamera(sight.cursor,this.camera);ray.far=9
    let best:Aim|null=null
    for(const wall of this.masonry){
      const hit=this.wallRay.hit(ray,wall.root)
      if(hit&&(!best||hit.distance<best.distance)){
        const local=wall.root.worldToLocal(hit.point.clone())
        const back=wall.root.worldToLocal(sight.point.copy(this.camera.position)).z< -wall.spec.depth/2
        best={wall,local,world:hit.point,distance:hit.distance,back,wettable:!wall.overhead&&hit.object.parent===wall.body.group}
        ray.far=hit.distance
      }
    }
    // Front render can overhang the chipped clay or bridge a void.
    // Test the actual triangles so the lip shields the underlying block.
    for(const part of this.coat.parts){
      const wall=this.walls.find(w=>w.spec.id===part.wall.id)!
      const origin=wall.root.worldToLocal(sight.point.copy(this.camera.position))
      if(origin.z<0)continue
      const dir=sight.direction.copy(ray.ray.direction).transformDirection(sight.inverse.copy(wall.root.matrixWorld).invert())
      if(dir.z>=-1e-6)continue
      const t=(.046-origin.z)/dir.z
      if(t>ray.far)continue
      const u=-origin.z/dir.z
      if(Math.abs(origin.x+dir.x*u)>wall.spec.width/2+Math.abs(dir.x*(u-t))+.004)continue
      const cover=this.wallRay.hit(ray,part.mesh,false)
      if(!cover||cover.distance>ray.far)continue
      const local=wall.root.worldToLocal(cover.point.clone())
      best={wall,local,world:cover.point,distance:cover.distance,back:false,render:true,wettable:true}
      ray.far=cover.distance
    }
    // For the hose, use the actual surface in front of this wall. A
    // movement collider can extend well beyond a ladder or a moving arm.
    if(hose){this.barrier=null;this.stationLimit=best?.distance??Infinity;return best}
    const cut=best?.distance??9
    const origin=this.camera.position
    // Only the immutable structural batches survive a repeated sight line.
    // load() replaces the list. Cuts, fittings and moving solids stay live.
    const fixed=this.fixedAim
    if(fixed.parts!==this.structure||fixed.cut!==cut||!fixed.ray.equals(ray.ray)||
      !fixed.view.equals(this.camera.matrixWorldInverse)){
      fixed.hit=structureHit(this.structure,ray.ray,this.camera,cut)
      fixed.parts=this.structure;fixed.cut=cut
      fixed.ray.copy(ray.ray)
      fixed.view.copy(this.camera.matrixWorldInverse)
    }
    this.barrier=fixed.hit?{distance:fixed.hit.distance,normal:fixed.hit.normal.clone()}:null
    let stop=this.barrier?.distance??cut
    // The station uses an oversized walking collider. Its controls are
    // picked against the real drum and switch geometry inside that box.
    this.stationLimit=stop
    for(const s of this.site.solids){
      if(s.held||Math.hypot(s.x-origin.x,s.z-origin.z)>cut+s.w+s.d)continue
      const box=sight.box
      box.min.set(s.x-s.w/2,s.base??0,s.z-s.d/2)
      box.max.set(s.x+s.w/2,s.top,s.z+s.d/2)
      // Test a turned platform in its own axes. Convert the contact and
      // separating normal back before comparing with the closest wall.
      const turn=s.yaw?sight.turn.setFromAxisAngle(sight.up,-s.yaw):undefined
      const centre=sight.centre.set(s.x,0,s.z)
      const local=turn?sight.ray.copy(ray.ray):ray.ray
      if(turn){
        local.origin.sub(centre).applyQuaternion(turn).add(centre)
        local.direction.applyQuaternion(turn)
      }
      const q=local.intersectBox(box,sight.point)
      if(q&&!this.station.solids.includes(s))this.stationLimit=Math.min(this.stationLimit,q.distanceTo(local.origin))
      if(q&&q.distanceTo(local.origin)<stop-.012){
        const normal=new T.Vector3((q.x-s.x)/s.w,(q.y-box.min.y)/(s.top-box.min.y)-.5,(q.z-s.z)/s.d)
        const axis=Math.abs(normal.x)>.499?'x':Math.abs(normal.y)>.499?'y':'z'
        const side=Math.sign(normal[axis])
        normal.set(0,0,0)[axis]=side
        if(turn){
          normal.applyQuaternion(turn.invert())
          q.sub(centre).applyQuaternion(turn).add(centre)
        }
        normal.transformDirection(this.camera.matrixWorldInverse)
        stop=q.distanceTo(origin)
        this.barrier={distance:stop,normal}
      }
    }
    if(this.barrier){ray.far=stop;return null}
    return best
  }
  advanceDay(dt:number){
    if(!this.dayMinutes)return
    this.plan.sun=advanceHour(this.plan.sun,dt,this.dayMinutes)
    this.site.tickSun(this.plan.sun)
  }
  get brickImpact(){return this.collapse?.impact??0}
  advance(dt:number){
    if(this.collapse)this.collapse.impact=0
    this.time+=dt
    this.digging.update(dt)
    this.cart.idle(dt)
    this.crew.update(dt,this.camera.position)
    if(this.supplies?.update(dt,this.player,this.isWorker))this.crew.refreshProps()
    this.collapse?.update(dt)
    this.physics.sync()
    this.offcuts.update(dt,this.player,this.crew.operators)
    this.debris?.update(Math.min(dt,5))
  }
  render(dt:number,eye=this.camera){
    this.advance(dt)
    const item=this.supplies?.held
    if(this.cart.driving&&this.showGrip)this.rig.holdBarrow(this.cart.root)
    else if(item&&this.showGrip)this.rig.holdProp(this.camera,item.root,item.kind,item.width,item.depth)
    this.site.update(dt,this.time,eye)
    this.draw(eye)
  }
  draw(eye=this.camera){
    if(isGPU(this.renderer))beginPoseFrame(this.renderer)
    this.rig.poseShadow(this.player)
    if(eye===this.camera)this.site.depth.drawView(eye)
    else this.crew.inspectWall(()=>this.site.depth.drawView(eye))
    this.canyon.draw(this.renderer)
  }
  look(dx:number,dy:number){
    this.player.yaw-=dx
    this.player.pitch=clamp(this.player.pitch-dy,-1.47,1.47)
  }
}
