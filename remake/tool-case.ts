import {isGPU,textureLimit,type GameRenderer} from './graphics'
import * as T from 'three'
import {keys,tools} from './work'
import {inspectionFinish} from './tool-finish'
import type {World} from './world'
import {toolboxModel} from './toolbox-model'
import './tool-case.css'
import {Inspection} from './inspection'
import {previewLevel} from './tools'

type Actions={
  equip:(id:string,e:Event)=>void
  close:(e:Event)=>void
  clipboard:(e:Event)=>void
  isHome?:()=>boolean
}
type ToolView={small:T.Group,large:T.Group,extent:T.Vector3,angle:T.Quaternion,orbit:T.Quaternion}
type Slot={x:number,y:number,width:number,height:number}

const {clamp,smoothstep,lerp}=T.MathUtils
const views:Record<string,[number,number,number]>={
  spring:[.25,.25,-.6],cutter:[.16,.22,.59],spray:[.24,-.31,-.34],
  hammer:[.22,1.27,-.18],box:[.33,-.48,.06],level:[.22,0,0],
  trowel:[1.07,1.37,.19],hose:[.95,-2.25,1.07],tape:[.27,-.38,-.16],
  drill:[.16,1.24,-.14],driver:[.18,1.17,-.16],shovel:[1.32,1.27,.1],
  grinder:[.31,1.24,-.23],pvc:[.025,1.35,.27]
}
function lightStage(){
  const scene=new T.Scene()
  const key=new T.DirectionalLight(0xffeed9,2.38)
  key.position.set(-3,6,4)
  const rim=new T.DirectionalLight(0xd2edff,2.9)
  rim.position.set(3,3,-4)
  scene.add(key,rim,new T.HemisphereLight(0xfff9ee,0xc0ad9a,1.5))
  scene.environmentIntensity=.48
  return scene
}

// The equipped rig owns the geometry and texture maps. Keep all moving
// pivots, bit settings, visibility flags and preview transforms independent.
function displayCopy(world:World,id:string):ToolView{
  const model=world.rig.prepareTool(id).root.clone()
  model.visible=true
  model.position.set(0,0,0);model.quaternion.identity();model.scale.setScalar(1)
  for(const name of ['Shovel · sand load','Wet mortar']){
    const load=model.getObjectByName(name)
    if(load)load.visible=false
  }
  const tape=model.getObjectByName('Tape slide')
  if(tape)tape.scale.x=.33
  const tube=model.getObjectByName('3 m PVC-U · 20 mm')
  if(tube){tube.scale.y=1;tube.visible=true}
  const point=model.getObjectByName('Point chisel'),blade=model.getObjectByName('Flared cutting edge')
  if(blade&&point&&blade.visible)point.visible=false
  // The hammer's first-person parallax shader belongs to the hand only.
  const unwarped=new Map<T.Material,T.Material>()
  const material=(source:T.Material)=>{
    let copy=unwarped.get(source)
    if(!copy){copy=inspectionFinish(source);unwarped.set(source,copy)}
    return copy
  }
  model.updateMatrixWorld(true)
  const bounds=new T.Box3(),part=new T.Box3()
  model.traverseVisible(o=>{
    if(!(o instanceof T.Mesh))return
    if(id==='hammer')o.material=Array.isArray(o.material)?o.material.map(material):material(o.material)
    o.castShadow=o.receiveShadow=false
    const g=o.geometry as T.BufferGeometry
    if(g.boundingBox)part.copy(g.boundingBox)
    else part.setFromBufferAttribute(g.attributes.position as T.BufferAttribute)
    bounds.union(part.applyMatrix4(o.matrixWorld))
  })
  const angle=new T.Quaternion().setFromEuler(new T.Euler(...views[id],'ZXY'))
  // The tray uses strong foreshortening. Show the full run at a fixed
  // scale during inspection, even before the first drag.
  const orbit=angle.clone()
  if(id==='pvc')orbit.setFromEuler(new T.Euler(.025,-.28,.27,'ZXY'))
  if(id==='hose'){
    orbit.setFromEuler(new T.Euler(.2,-1.2,-.25,'ZXY')).multiply(angle.clone().invert())
    // The slack hose recedes behind the nozzle. Frame the projected
    // vertices once, avoiding the empty corners of its rotated bounds.
    model.quaternion.copy(angle)
    model.updateMatrixWorld(true)
    bounds.setFromObject(model,true)
    angle.identity()
  }
  model.position.copy(bounds.getCenter(new T.Vector3())).negate()
  const small=new T.Group()
  small.name='Case / '+id;small.add(model)
  const extent=bounds.getSize(new T.Vector3())
  return {small,large:small.clone(),extent,angle,orbit}
}

const rotation=new T.Matrix4()
function fit(object:T.Group,size:T.Vector3,w:number,h:number,angle=object.quaternion){
  const m=rotation.makeRotationFromQuaternion(angle).elements
  const span=(i:number)=>Math.abs(m[i])*size.x+Math.abs(m[i+4])*size.y+Math.abs(m[i+8])*size.z
  const scale=Math.min(w/span(0),h/span(1),4500/span(2))
  object.scale.setScalar(scale)
}
function softSpot(){
  const c=document.createElement('canvas')
  c.width=c.height=128
  const g=c.getContext('2d')!,shade=g.createRadialGradient(64,64,0,64,64,64)
  shade.addColorStop(0,'#000c');shade.addColorStop(.52,'#0007');shade.addColorStop(1,'#0000')
  g.fillStyle=shade;g.fillRect(0,0,128,128)
  const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(c),transparent:true,depthWrite:false,toneMapped:false
  }))
  return mesh
}
const symbol=(d:string)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
const close=symbol('m5 5 14 14m0-14L5 19')
const board=symbol('M8 5H5v16h14V5h-3M8 3h8v4H8zM9 11h6m-6 4h6')
const search=symbol('M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6')
const arrow=symbol('M20 12H4m7-7-7 7 7 7')
const icons={inspect:search,back:arrow}

export class ToolCase {
  private scene=lightStage()
  private strip=lightStage()
  private scissor=new T.Vector4()
  private camera=new T.OrthographicCamera(-1,1,1,-1,1,12000)
  private kit?:ReturnType<typeof toolboxModel>
  private preview=new Map<number,ToolView>()
  private shade=softSpot()
  private plate=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({transparent:true,depthWrite:false,depthTest:false}))
  private atlas?:T.WebGLRenderTarget
  private cached=false
  private idle=false
  private warmed=false
  private current=0
  private inspecting=false
  private elapsed=0
  private enlarged=0
  private view=new Inspection()
  private viewTop=0
  private w=0
  private h=0
  private railTop=0
  private shelf=0
  private slots:Slot[]=[]
  private measure=true
  private picks:HTMLButtonElement[]
  private look:HTMLButtonElement
  private handle:HTMLElement
  private rail:HTMLElement
  private eligible=()=>!this.root.hidden
  constructor(private root:HTMLElement,private world:World,private actions:Actions){
    this.camera.position.z=6000
    this.scene.add(this.shade,this.plate)
    this.plate.renderOrder=10
    this.plate.visible=false
    root.hidden=true
    root.setAttribute('aria-label','Tool case')
    root.setAttribute('role','dialog')
    root.innerHTML=`
      <div class="tc-object" role="img"></div>
      <div class="tc-bottom">
        <div class="tc-actions">
          <div class="tc-name" aria-live="polite"><strong></strong><small></small></div>
          <button data-case="look"></button>
          <button data-case="equip">Equip</button>
          <button data-case="clipboard" aria-label="Clipboard" title="Work schedule · Tab">${board}</button>
          <button data-case="close" aria-label="Close tool case" title="Close · Q">${close}</button>
        </div>
        <div class="tc-rail" role="group" aria-label="Tools">
          ${tools.map(([id,name],i)=>'<button data-tool="'+id+'" aria-label="'+name+', '+keys[i]+'"><kbd>'+keys[i]+'</kbd><span>'+name+'</span></button>').join('')}
        </div>
      </div>
      <div class="tc-inspect">
        <span class="tc-mouse">Drag to rotate · Right drag to pan · Wheel to zoom</span>
        <span class="tc-touch">Drag to rotate · Two fingers to pan or zoom</span>
        <button data-case="out" aria-label="Zoom out">−</button>
        <button data-case="reset">Reset</button>
        <button data-case="in" aria-label="Zoom in">+</button>
      </div>`
    this.picks=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tool]'))
    this.look=root.querySelector('[data-case=look]')!
    this.handle=root.querySelector('.tc-object')!
    this.rail=root.querySelector('.tc-rail')!
    this.picks.forEach((b,i)=>{
      b.onfocus=()=>this.select(i)
      b.onpointerenter=e=>{if(e.pointerType==='mouse'&&!this.inspecting)this.select(i)}
      b.onclick=()=>{this.select(i);this.inspect(true)}
    })
    for(const b of root.querySelectorAll<HTMLButtonElement>('[data-case]')){
      b.onclick=e=>{
        switch(b.dataset.case){
          case 'close':actions.close(e);break
          case 'look':this.inspect(!this.inspecting);break
          case 'equip':this.equip(e);break
          case 'clipboard':actions.clipboard(e);break
          case 'reset':this.view.reset();break
          case 'in':this.view.magnify(1.25);break
          case 'out':this.view.magnify(.8);break
        }
      }
    }
    this.view.bind(this.handle,()=>{},()=>{
      if(!this.inspecting){this.inspect(true);this.layout()}
    })
    window.addEventListener('blur',()=>this.view.cancel())
    const observer=new ResizeObserver(()=>{this.measure=true})
    observer.observe(root);observer.observe(this.rail);observer.observe(root.querySelector('.tc-actions')!)
    world.renderer.domElement.addEventListener('webglcontextrestored',()=>{this.cached=this.warmed=false})
  }
  // Yield between models while the site loads. Once the title screen is
  // interactive only idle turns are allowed to finish the remaining tools.
  // Never run these constructors in the player's movement loop.
  prepare(loading=false){
    if(this.idle||!this.actions.isHome?.()||this.warmed)return
    this.idle=true
    const step=()=>{
      this.idle=false
      if(!this.actions.isHome?.())return
      if(this.preview.size===tools.length){
        // All the preview materials share this light rig. Warm their programs
        // on a separate title-screen idle turn, without drawing a frame.
        this.warmed=true
        this.scene.environment=this.world.scene.environment
        void this.world.renderer.compileAsync(this.scene,this.camera).catch(()=>{this.warmed=false})
        return
      }
      this.next()
      this.prepare(loading&&!this.primed)
    }
    if(loading)window.setTimeout(step,0)
    else if(typeof requestIdleCallback==='function')requestIdleCallback(step,{timeout:1000})
    else window.setTimeout(step,100)
  }
  private primed=false
  // A shader compile alone leaves the first upload of the textures and
  // vertex buffers to Q. Bind them before the initial full screen draw.
  prime(){
    this.primed=true
    if(!this.kit)return
    const {renderer}=this.world,viewport=renderer.getViewport(new T.Vector4())
    const clear=renderer.autoClear
    this.scene.environment=this.strip.environment=this.world.scene.environment
    try{
      renderer.autoClear=false
      // Prepare both the linear tray pass and the final screen material.
      // The first real layout will replace this tiny atlas at display scale.
      this.bake(renderer,1,1)
      this.plate.visible=true
      renderer.setViewport(0,0,1,1)
      renderer.render(this.scene,this.camera)
      renderer.render(this.strip,this.camera)
    }finally{
      this.plate.visible=this.cached=false
      renderer.setViewport(viewport)
      renderer.autoClear=clear
    }
  }
  private load(i:number){
    const view=displayCopy(this.world,tools[i][0])
    this.preview.set(i,view)
    this.strip.add(view.small);this.scene.add(view.large)
    view.large.visible=i===this.current
    this.cached=false
    return view
  }
  private next(){
    if(!this.kit){
      this.kit=toolboxModel();this.scene.add(this.kit.root)
    }else{
      const i=tools.findIndex((_,i)=>!this.preview.has(i))
      if(i>=0)this.load(i)
    }
  }
  open(current:string){
    this.root.hidden=false
    this.elapsed=this.enlarged=0
    this.measure=true
    if(!this.kit)this.next()
    this.select(Math.max(0,tools.findIndex(([id])=>id===current)),true)
    this.inspect(false)
    this.picks[this.current].focus({preventScroll:true})
  }
  hide(){
    this.root.hidden=true
    this.view.cancel()
  }
  private inspect(value:boolean){
    this.inspecting=value
    this.root.classList.toggle('tc-open',value)
    const label=value?'Back':'Inspect'
    this.look.innerHTML=icons[value?'back':'inspect']+'<span>'+label+'</span>'
    this.look.setAttribute('aria-label',label)
    this.look.setAttribute('aria-pressed',String(value))
    this.measure=true
    if(!value)this.view.reset()
  }
  private select(index:number,force=false){
    index=(index+tools.length)%tools.length
    if(!force&&index===this.current)return
    this.current=index
    this.view.reset()
    if(!this.preview.has(index))this.load(index)
    this.picks.forEach((b,i)=>{
      b.setAttribute('aria-pressed',String(i===index))
      b.tabIndex=i===index?0:-1
    })
    for(const [i,view] of this.preview)view.large.visible=i===index
    const [,name,usage]=tools[index]
    this.root.querySelector('.tc-name strong')!.textContent=name
    this.root.querySelector('.tc-name small')!.textContent=usage
    this.handle.setAttribute('aria-label',name+' · drag to inspect')
  }
  private equip(e:Event){this.actions.equip(tools[this.current][0],e)}
  key(e:KeyboardEvent){
    if(!this.eligible()||e.altKey||e.ctrlKey||e.metaKey)return false
    const code=e.code
    if(code==='Tab')return false
    const focused=(e.target as HTMLElement|null)?.closest?.('button[data-case]')
    if(focused&&(code==='Enter'||code==='Space')&&!e.repeat)return false
    if(this.inspecting&&this.view.key(e))return true
    const letter=code.replace(/^(Key|Digit|Numpad)/,'')
    const tool=keys.indexOf(letter)
    e.preventDefault()
    if(e.repeat&&!['KeyA','KeyD','ArrowLeft','ArrowRight','Equal','Minus','NumpadAdd','NumpadSubtract'].includes(code))return true
    if(tool>=0){this.actions.equip(tools[tool][0],e);return true}
    switch(code){
      case 'KeyQ':this.actions.close(e);break
      case 'Escape':if(this.inspecting)this.inspect(false);else this.actions.close(e);break
      case 'KeyW':case 'ArrowUp':this.inspect(true);break
      case 'KeyS':case 'ArrowDown':this.inspect(false);break
      case 'KeyI':this.inspect(!this.inspecting);break
      case 'KeyA':case 'ArrowLeft':case 'KeyD':case 'ArrowRight':
        this.select(this.current+(code==='KeyA'||code==='ArrowLeft'?-1:1))
        this.picks[this.current].focus({preventScroll:true})
        break
      case 'Enter':case 'NumpadEnter':case 'Space':if(this.inspecting)this.equip(e);else this.inspect(true);break
      case 'Equal':case 'NumpadAdd':this.inspect(true);this.view.magnify(1.2);break
      case 'Minus':case 'NumpadSubtract':this.inspect(true);this.view.magnify(1/1.2);break
      case 'KeyR':this.view.reset();break
    }
    return true
  }
  private layout(){
    const view=this.world.renderer.domElement.getBoundingClientRect()
    const rail=this.rail.getBoundingClientRect()
    const bar=this.root.querySelector('.tc-actions')!.getBoundingClientRect()
    if(!view.width||!view.height||!rail.height)return
    const top=rail.top-view.top
    if(view.width!==this.w||view.height!==this.h||top!==this.railTop)this.cached=false
    this.w=view.width;this.h=view.height;this.railTop=top;this.shelf=bar.top-view.top
    this.handle.style.bottom=Math.round(this.h-this.shelf)+'px'
    if(this.inspecting){
      this.viewTop=this.root.querySelector('.tc-inspect')!.getBoundingClientRect().bottom-view.top
      this.handle.style.top=this.viewTop+'px'
      this.view.resize(this.w,this.shelf-this.viewTop)
    }else this.handle.style.top=''
    this.slots=this.picks.map(p=>{
      const r=p.getBoundingClientRect(),width=r.width*.88,height=r.height-27
      return {x:r.left-view.left+(r.width-view.width)*.5,y:this.h*.5+view.top-r.top-height*.5-5,width,height}
    })
    Object.assign(this.camera,{left:-this.w*.5,right:this.w*.5,top:this.h*.5,bottom:-this.h*.5})
    this.camera.updateProjectionMatrix()
    this.measure=false
  }

  // Each object actually flies out of the case. Once they are at rest, keep
  // their shaded image at high resolution. The selected model stays live.
  private arrange(width:number,base:number){
    for(const [i,view] of this.preview){
      const u=smoothstep(this.elapsed,.24+i*.012,.57+i*.012),slot=this.slots[i]
      const obj=view.small
      obj.visible=u>0
      if(!obj.visible)continue
      obj.position.set(lerp(slot.x*.075,slot.x,u),lerp(base+width*.08,slot.y,u)+Math.sin(Math.PI*u)*width*.15,0)
      obj.quaternion.copy(view.angle)
      obj.rotateZ((1-u)*(i%2?.54:-.54))
      fit(obj,view.extent,slot.width*u,slot.height*u)
    }
  }
  private bake(renderer:GameRenderer,width=this.w,height=this.h-this.railTop+3){
    const density=Math.min(2.25,Math.min(4096,textureLimit(renderer))/width)
    const w=Math.ceil(width*density),h=Math.ceil(height*density)
    if(!this.atlas){
      this.atlas=new T.WebGLRenderTarget(w,h,{
        type:isGPU(renderer)||renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType
      })
      this.atlas.texture.name='Tool case · open tray'
      this.plate.material.map=this.atlas.texture
      this.plate.material.needsUpdate=true
    }else this.atlas.setSize(w,h)
    const previous=renderer.getRenderTarget(),color=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha()
    const camera=this.camera,top=camera.top
    try{
      camera.top=camera.bottom+height
      camera.updateProjectionMatrix()
      renderer.setRenderTarget(this.atlas)
      renderer.setClearColor(0,0)
      renderer.clear()
      renderer.render(this.strip,camera)
    }finally{
      renderer.setRenderTarget(previous as T.WebGLRenderTarget|null)
      renderer.setClearColor(color,alpha)
      camera.top=top;camera.updateProjectionMatrix()
    }
    this.plate.scale.set(width,height,1)
    this.plate.position.set(0,camera.bottom+height*.5,3200)
    this.cached=true
  }
  render(dt:number){
    if(!this.eligible()||!this.kit)return
    if(this.measure)this.layout()
    if(!this.slots.length)return
    const {w,h,scene,strip,kit,shelf}=this,{renderer}=this.world
    this.elapsed+=Math.min(.045,dt)
    this.enlarged=clamp(this.enlarged+(this.inspecting?1:-1)*dt*4.6,0,1)
    const open=smoothstep(this.elapsed,.04,.57)
    const enter=smoothstep(this.elapsed,0,.36)
    const inspect=smoothstep(this.enlarged,0,1)
    const width=Math.min(438,w*.72,Math.max(136,(shelf-h*.42)/.73),shelf*1.21)
    const base=h*.5-shelf+width*.177+2
    const rise=base-(1-enter)*width*.8
    kit.root.visible=inspect<1
    kit.root.scale.setScalar(width)
    kit.root.position.set(0,rise-inspect*width*.99,-width*.04)
    kit.root.rotation.set(.43,-.105,.023*(1-enter),'XYZ')
    kit.lid.rotation.x=-1.76*open
    const hero=this.preview.get(this.current)!
    const show=smoothstep(this.elapsed,.23,.55)
    hero.large.visible=show>0
    const y=lerp(rise+width*.29,(h-shelf-this.viewTop)*.5,inspect)
    hero.large.quaternion.copy(hero.angle).slerp(hero.orbit,inspect).premultiply(this.view.rotation)
    hero.large.rotateZ(.18*(1-show))
    if(tools[this.current][0]==='level')previewLevel(hero.large,hero.large.quaternion)
    const {offset}=this.view
    if(this.inspecting)this.view.constrain(hero.extent,hero.large.quaternion)
    hero.large.position.set(offset.x*inspect,y-offset.y*inspect,2450)
    // Fit only the case pose. Using the live rotated bounds here made the
    // model expand end-on and shrink sideways, fighting the zoom control.
    fit(hero.large,hero.extent,width*.66,width*.295,hero.angle)
    hero.large.scale.setScalar(show*lerp(hero.large.scale.x,this.view.diameter/hero.extent.length(),inspect))
    this.shade.position.set(0,lerp(rise-width*.115,h*.5-shelf*.88,inspect),-2800)
    this.shade.scale.set(width*1.35,width*.21,1)
    this.shade.material.opacity=.88-inspect*.44
    if(!this.inspecting&&this.handle.style.width!==Math.round(width*1.1)+'px'){
      this.handle.style.width=Math.round(width*1.1)+'px'
      this.handle.style.height=Math.round(width*.80)+'px'
    }
    scene.environment=strip.environment=this.world.scene.environment
    const clear=renderer.autoClear
    try{
      renderer.autoClear=false
      const settled=this.elapsed>=.74&&this.preview.size===tools.length
      if(!this.cached||!settled){
        this.arrange(width,rise)
        if(settled)this.bake(renderer)
      }
      const baked=this.cached&&settled
      this.plate.visible=baked&&!inspect
      renderer.clearDepth()
      if(inspect){
        // Keep a magnified model out of the tray. Its cached image and the
        // live thumbnails both use the full canvas after the orbit pass.
        renderer.getScissor(this.scissor)
        const wasClipped=renderer.getScissorTest()
        renderer.setScissor(0,h-shelf,w,shelf)
        renderer.setScissorTest(true)
        try{renderer.render(scene,this.camera)}
        finally{renderer.setScissor(this.scissor);renderer.setScissorTest(wasClipped)}
        if(baked){this.plate.visible=true;renderer.render(this.plate,this.camera)}
      }else renderer.render(scene,this.camera)
      if(!baked){renderer.clearDepth();renderer.render(strip,this.camera)}
    }finally{renderer.autoClear=clear}
    if(this.elapsed>.025&&this.preview.size<tools.length)this.next()
  }
}
