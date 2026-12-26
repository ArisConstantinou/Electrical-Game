import * as T from 'three'
import {Masonry} from './masonry'
import {WallRay} from './wall-ray'
import {Interior} from './interior'
import {RenderCoat} from './rendercoat'
import {Water} from './water'
import {existingCut,exposed,utilityRoom} from './house/renovation'
import type {SiteKit} from './site-kit'
import {Crew} from './crew'
import {Dressing} from './dressing'
import {Station} from './station'
import {Site} from './site'
import {WorkerRig} from './rig'
import {structureHit,type Stop} from './contact'
import {Plan,Player,WallPlan,initialPlan,clamp} from './plan'
export type Wall={spec:WallPlan,body:Masonry,root:T.Group,objects:T.Group,boxDepth?:(x:number,y:number,back:boolean)=>number,pipeDepth?:(x:number,y:number,back:boolean)=>number,frontAt?:(x:number,y:number)=>number}
export type Aim={wall:Wall,local:T.Vector3,world:T.Vector3,distance:number,back:boolean,render?:boolean}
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
  private structure:T.Object3D[]=[]
  scene=new T.Scene()
  camera=new T.PerspectiveCamera(65,1,.025,400)
  renderer:T.WebGLRenderer
  ray=new T.Raycaster()
  private wallRay=new WallRay()
  interior!:Interior
  coat!:RenderCoat
  water:Water
  station:Station
  crew!:Crew
  crewSize=1
  dressing?:Dressing
  site:Site
  rig:WorkerRig
  player=new Player()
  plan:Plan=structuredClone(initialPlan)
  room?:SiteKit
  walls:Wall[]=[]
  targets=new T.Group()
  time=0
  ready!:Promise<unknown>
  constructor(canvas:HTMLCanvasElement){
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'})
    this.renderer.outputColorSpace=T.SRGBColorSpace
    this.renderer.toneMapping=T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure=1.04
    this.scene.background=new T.Color(0xcfdcec)
    this.scene.add(this.camera,this.targets)
    this.resize()
    window.addEventListener('resize',()=>this.resize())
    this.site=new Site(this.scene,this.renderer)
    this.rig=new WorkerRig(this.camera)
    this.rig.group.visible=false
    this.station=new Station(this.scene)
    this.site.solids.push(...this.station.solids)
    this.water=new Water(this.scene)
    this.load(this.plan)

  }
  load(plan:Plan,damage?:ReturnType<Masonry['serialize']>[]){
    for(const w of this.walls){w.body.dispose();disposeGroup(w.root)}
    this.plan=structuredClone(plan)
    this.site.indoors=!!plan.finished
    this.site.setSun(plan.sun)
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
    this.coat=new RenderCoat(this.scene,this.plan,plan.finished?exposed:undefined)
    if(plan.finished){
      this.room=utilityRoom(this.scene)
      this.site.solids.push(...this.room.solids)
      this.structure.push(...this.room.root.children.filter(o=>o.userData.pieces))
    }
    this.station.moveTo(plan.finished?-1.85:0)
    this.water.reset(plan.walls)
    this.station.reset()
    this.crew?.dispose()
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
    if(!plan.finished&&same(4)&&same(11)){
      this.dressing=new Dressing(this.scene)
      this.site.solids.push(...this.dressing.solids)
    }
    this.crew=new Crew(this.scene,plan,this.site.solids)
    this.crew.setCount(this.crewSize)
    this.walls=this.plan.walls.map((spec,i)=>{
      const root=new T.Group(),objects=new T.Group()
      const body=new Masonry(spec.width,spec.height,spec.depth,821+spec.id*71,plan.finished&&spec.id===1?existingCut:undefined,damage?.[i])
      root.position.set(spec.x,0,spec.z)
      root.rotation.y=spec.yaw
      root.add(body.group,objects)
      this.targets.add(root);root.updateMatrixWorld(true)
      return {spec,root,body,objects,frontAt:(x:number,y:number)=>this.coat.frontAt(spec.id,x,y)}
    })
    this.rig.clearance.bind(this.walls,this.structure,this.site.solids,(x,z)=>this.site.ground(x,z))
    this.ready=Promise.all([this.rig.ready,this.crew.ready,this.site.ready,this.interior.ready,...this.coat.kit.pending,...(this.room?.pending??[]),...this.walls.map(w=>w.body.ready)])
  }
  resize(){
    const canvas=this.renderer.domElement
    const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight
    // Supersample the geometry separately from the native-resolution HUD.
    // The pixel budget also covers high-DPI screens with multisampled depth.
    const dpr=window.devicePixelRatio||1
    const max=this.renderer.capabilities.maxTextureSize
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
  view(){
    const p=this.player
    this.camera.position.set(p.x,p.eye,p.z)
    this.camera.rotation.set(p.pitch,p.yaw,0,'YXZ')
    this.camera.updateMatrixWorld()
    this.rig.group.visible=true
  }
  aim():Aim|null{
    const ray=this.ray
    ray.setFromCamera(new T.Vector2(),this.camera);ray.far=9
    let best:Aim|null=null
    for(const wall of this.walls){
      const hit=this.wallRay.hit(ray,wall.root)
      if(hit&&(!best||hit.distance<best.distance)){
        const local=wall.root.worldToLocal(hit.point.clone())
        const back=wall.root.worldToLocal(this.camera.position.clone()).z< -wall.spec.depth/2
        best={wall,local,world:hit.point,distance:hit.distance,back}
        ray.far=hit.distance
      }
    }
    // Front render can overhang the chipped clay or bridge a void.
    // Test the actual triangles so the lip shields the underlying block.
    for(const part of this.coat.parts){
      const wall=this.walls.find(w=>w.spec.id===part.wall.id)!
      const origin=wall.root.worldToLocal(this.camera.position.clone())
      if(origin.z<0)continue
      const dir=ray.ray.direction.clone().transformDirection(wall.root.matrixWorld.clone().invert())
      if(dir.z>=-1e-6)continue
      const t=(.046-origin.z)/dir.z
      if(t>ray.far)continue
      const u=-origin.z/dir.z
      if(Math.abs(origin.x+dir.x*u)>wall.spec.width/2+Math.abs(dir.x*(u-t))+.004)continue
      const cover=this.wallRay.hit(ray,part.mesh,false)
      if(!cover||cover.distance>ray.far)continue
      const local=wall.root.worldToLocal(cover.point.clone())
      best={wall,local,world:cover.point,distance:cover.distance,back:false,render:true}
      ray.far=cover.distance
    }
    const cut=best?.distance??9
    const origin=this.camera.position
    this.barrier=structureHit(this.structure,ray.ray,this.camera,cut)
    let stop=this.barrier?.distance??cut
    for(const s of this.site.solids){
      if(Math.hypot(s.x-origin.x,s.z-origin.z)>cut+s.w+s.d)continue
      const box=new T.Box3(new T.Vector3(s.x-s.w/2,0,s.z-s.d/2),new T.Vector3(s.x+s.w/2,s.top,s.z+s.d/2))
      const q=ray.ray.intersectBox(box,new T.Vector3())
      if(q&&q.distanceTo(origin)<stop-.012){
        const normal=new T.Vector3((q.x-s.x)/s.w,(q.y-s.top*.5)/s.top,(q.z-s.z)/s.d)
        const axis=Math.abs(normal.x)>.499?'x':Math.abs(normal.y)>.499?'y':'z'
        const side=Math.sign(normal[axis])
        normal.set(0,0,0)[axis]=side
        normal.transformDirection(this.camera.matrixWorldInverse)
        stop=q.distanceTo(origin)
        this.barrier={distance:stop,normal}
      }
    }
    if(this.barrier){ray.far=stop;return null}
    return best
  }
  render(dt:number){
    this.time+=dt
    this.crew.update(dt,this.camera.position)
    this.site.update(dt,this.time)
    for(const w of this.walls)w.body.update(dt)
    this.renderer.render(this.scene,this.camera)
  }
  look(dx:number,dy:number){
    this.player.yaw-=dx
    this.player.pitch=clamp(this.player.pitch-dy,-1.47,1.47)
  }
}
