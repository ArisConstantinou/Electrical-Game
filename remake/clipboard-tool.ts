import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {PencilDock} from './clipboard-pencil'
import {leafIndex,type PageName} from './clipboard-leaves'
import {ClipboardPaper} from './clipboard-paper'
import type {ClipboardLook} from './clipboard-look'
import {finishTool} from './tool-finish'
import {wear,boxUV} from './stock-wear'
import {aimControl} from './clipboard-target'
import {ClipboardTurn} from './clipboard-turn'
import type {World} from './world'
import {pencilRotation,writingTilt} from './clipboard-grip'

const V=T.Vector3
const smooth=(a:number,b:number,x:number)=>T.MathUtils.smoothstep(x,a,b)
const depth=.435
const idleDelay=650
const penPose=()=>({tip:new V(),tilt:new T.Quaternion()})
const pitch=-.096,yaw=-.049,roll=-.025
const readingPose=new T.Quaternion().setFromEuler(new T.Euler(pitch,yaw,roll))
const material=(color:number,roughness=.65,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness})
function part(parent:T.Group,shape:T.BufferGeometry,mat:T.Material,x:number,y:number,z:number){
  const mesh=new T.Mesh(shape,mat)
  mesh.position.set(x,y,z)
  mesh.castShadow=mesh.receiveShadow=true
  parent.add(mesh)
  return mesh
}

// Local drawing units run down from the top of the backing. Its steel jaw
// overlaps the paper, with both rubber feet resting on the writing plane.
function springClip(){
  const g=new T.Group()
  g.name='Clipboard · spring clamp'
  const steel=material(0xc3c5bf,.34,.54),rim=material(0x858d91,.32,.55)
  const rubber=material(0x273333,.84),pin=material(0x596062,.30,.67)
  const bar=(x:number,y:number,z:number,w:number,h:number,t:number,r:number,m:T.Material)=>
    part(g,new RoundedBoxGeometry(w,h,t,3,r),m,x,-y,z)
  bar(0,13,1,152,17,7,3,rim)
  for(const s of [-1,1]){
    part(g,new T.CylinderGeometry(4,4.6,2.4,24),steel,65*s,-13,5).rotation.x=Math.PI/2
    bar(s*65,13,6.35,5,1.3,.7,.25,pin)
    bar(s*55,17,6,6,11,14,2,rim)
  }
  part(g,new T.CylinderGeometry(3,3,118,20),pin,0,-18,11).rotation.z=Math.PI/2
  // The lever slopes from its pivot to the pressure strip at the fold.
  bar(0,35,6.9,153,33,5,2.4,steel).rotation.x=.235
  bar(0,33,10.4,86,9,2,1,rim).rotation.x=.235
  for(const i of [-1,1])bar(0,33+i*1.9,11.3-i*.45,74,1.5,1.5,.7,steel)
  bar(0,50,3,165,7,5,2,rim)
  bar(0,53,1.7,167,4,3.4,1.6,rubber)
  for(const s of [-1,1]){
    bar(s*80,50,4,16,12,8,2,rubber)
    const turns=Array.from({length:145},(_,i)=>{
      const a=i/12*Math.PI*2
      return new T.Vector3(s*(18+i/5),-18+4.4*Math.cos(a),11+4.4*Math.sin(a))
    })
    part(g,new T.TubeGeometry(new T.CatmullRomCurve3(turns),168,1.08,8,false),steel,0,0,0)
  }
  const brushing=wear('alloy')
  for(const m of [steel,rim,pin]){
    m.map=m.roughnessMap=brushing
    m.roughness*=1.33
  }
  // The spring clamp uses millimetres. Keep its scuffs the same size as
  // those on the ladder irrespective of the selected clipboard page.
  g.children.forEach((part,i)=>{
    if(!(part instanceof T.Mesh)||!(part.geometry instanceof RoundedBoxGeometry))return
    const {width,height,depth}=part.geometry.parameters
    boxUV(part.geometry,width,height,depth,108,i)
  })
  return g
}

// A sharpened, hexagonal carpenter's pencil. Its local origin is the tip
// and all grip and stroke offsets are measured from that contact point.
function pencil(){
  const p=new T.Group()
  p.name='HB · marking pencil'
  const body=material(0xf09a19,.34),brass=material(0xb08746,.28,.7),lead=material(0x28272a)
  const band=(a:number,b:number,start:number,end:number,m:T.Material,n=6)=>
    part(p,new T.CylinderGeometry(b,a,end-start,n),m,0,(start+end)/2,0)
  band(.00028,.0017,0,.005,lead,12)
  band(.0017,.006,.005,.021,material(0xf5c584))
  band(.006,.006,.021,.153,body)
  band(.0061,.0061,.143,.148,lead)
  band(.0061,.0061,.148,.150,brass)
  band(.0061,.0061,.153,.167,brass,18)
  for(const y of [.154,.156,.164,.166])band(.00645,.00645,y,y+.0008,brass,18)
  band(.0056,.0056,.167,.176,material(0xb45344),18)
  finishTool(p,'pencil')
  return p
}

// Use the same WebGL context, supersampling, skinned hands and bone lengths
// as the site. A separate depth pass keeps a nearby brick wall from slicing
// through the sheet. No second renderer or background animation loop.
export class ClipboardTool {
  private scene=new T.Scene()
  private eye=new T.PerspectiveCamera(45,1,.022,2)
  private board=new T.Group()
  private pen=pencil()
  private dock=new PencilDock()
  private paper:ClipboardPaper
  private backing: T.Mesh
  private wood:T.Mesh
  private stack:T.Mesh
  private clamp=springClip()
  private page:T.Mesh
  private turn:ClipboardTurn
  private edge=new V()
  private tip=new V()
  private start=new V()
  private aim=new V()
  private rest=new V()
  private tilt=new T.Quaternion()
  private strokeTilt=new T.Quaternion()
  private turnStart=penPose()
  private turnEnd=penPose()
  private tracked?:HTMLElement
  private layoutVersion=-1
  private aligned=false
  private from=new V()
  private mark=new T.Group()
  private lines:T.Mesh[]=[]
  private press=1
  private duration=.2
  private tick=false
  private raised=0
  private peek=0
  private drop=0
  private readonly reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)')
  private selected?:HTMLElement
  private hovering=false
  private keyboard=false
  private awakeUntil=0
  private follow=new V()
  private width=0
  private height=0
  private scale=0
  private foldMargin=0
  private lowerCorner=new V()
  private clearance=0
  private open=false
  constructor(private root:HTMLElement,private look:ClipboardLook){
    this.paper=new ClipboardPaper(root)
    this.scene.add(this.board,this.pen,new T.HemisphereLight(0xfffaf0,0xffdac0,1.98))
    const sun=new T.DirectionalLight(0xfff8eb,1.56)
    sun.position.set(-.42,.65,.59)
    sun.target.position.z=-depth
    sun.castShadow=true
    sun.shadow.mapSize.set(1024,1024)
    Object.assign(sun.shadow.camera,{left:-.32,right:.32,top:.32,bottom:-.32,near:.21,far:2})
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias=.001
    sun.shadow.bias=-.0002
    this.scene.add(sun,sun.target)
    this.board.name='Work orders · clipboard'
    this.backing=part(this.board,new RoundedBoxGeometry(.26,.34,.008,3,.0035),material(0x67371c),0,0,-.0062)
    const wood=new T.MeshStandardMaterial({map:this.paper.backing,roughness:.8,toneMapped:false,alphaTest:.5})
    this.wood=part(this.board,new T.PlaneGeometry(1,1),wood,0,0,-.00165)
    this.wood.castShadow=false
    this.stack=part(this.board,new T.BoxGeometry(1,1,.0015),material(0xdbcda5),0,0,-.00085)
    this.board.add(this.clamp,this.dock.mount)
    const sheet=new T.MeshStandardMaterial({map:this.paper.texture,roughness:1,toneMapped:false,alphaTest:.5})
    this.page=part(this.board,new T.PlaneGeometry(1,1),sheet,0,0,0)
    this.page.castShadow=false
    this.turn=new ClipboardTurn(this.board,sheet,this.paper.texture)
    this.board.add(this.mark)
    const graphite=material(0x1e363d)
    for(let i=0;i<2;i++)this.lines.push(part(this.mark,new T.PlaneGeometry(1,.00145),graphite,0,0,.00035))
    // A stationary pointer must not leave the glove over the writing.
    const point=(e:PointerEvent|WheelEvent)=>{
      if(e.type==='pointerover'&&this.keyboard)return
      this.keyboard=false
      this.selected=this.control(e.target)
      if(this.selected?.matches("[data-flip],[data-mute]"))this.selected=undefined
      this.hovering=!!this.selected&&(!(e instanceof PointerEvent)||e.pointerType!=='touch')
      this.awakeUntil=this.selected?performance.now()+idleDelay:0
    }
    root.addEventListener('pointerover',point)
    root.addEventListener('pointermove',point)
    root.addEventListener('pointerdown',point)
    root.addEventListener('wheel',point,{passive:true})
    root.addEventListener('scroll',()=>{this.layoutVersion=-1},true)
    const leave=()=>{
      this.hovering=false
      this.selected=undefined
      if(!this.keyboard)this.awakeUntil=0
    }
    root.addEventListener('pointerleave',leave)
    root.addEventListener('pointercancel',leave)
    root.addEventListener('click',e=>{
      // Labels already forward a click to their input. A slider follows
      // the moving thumb continuously instead of dabbing on release.
      if(e.target instanceof Element&&e.target.closest('label')&&!(e.target instanceof HTMLInputElement))return
      this.tap(this.control(e.target))
    },true)
    root.addEventListener('change',e=>{
      if(e.target instanceof HTMLSelectElement)this.tap(this.control(e.target))
    },true)
    window.addEventListener('keydown',e=>{
      if(!this.open||e.repeat||e.altKey||e.ctrlKey||e.metaKey)return
      const settings=root.classList.contains('cp-settings')
      if(/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)||settings&&e.code==='Tab'){
        this.keyboard=true
        this.hovering=false
        this.awakeUntil=performance.now()+idleDelay
      }
      if(settings)return
      const work=root.classList.contains('cp-work')
      if(e.code==='Enter'||e.code==='NumpadEnter'||(e.code==='Space'&&work)){
        this.tap(this.control(document.activeElement))
        return
      }
      if(work){
        const action=e.code==='KeyT'?'find':e.code==='KeyH'?'guides':''
        if(action)this.tap(root.querySelector<HTMLElement>('[data-work="'+action+'"]:enabled')??undefined)
        return
      }
      const number=/^(Digit|Numpad)[123]$/.test(e.code)?+e.code.slice(-1):0
      const action=number?'worker:'+(number-1):({
        KeyC:'task:chisel',KeyB:'task:bend',KeyM:'task:mix',KeyJ:'manage',KeyQ:e.shiftKey?'review':'',
        KeyF:'assign',KeyR:'spray',KeyA:'quantity:-1',KeyD:'quantity:1',
        ArrowRight:'quantity:1',ArrowLeft:'quantity:-1'
      } as Record<string,string>)[e.code]
      if(action)this.tap(root.querySelector<HTMLElement>('[data-order="'+action+'"]:enabled')??undefined)
    },true)
  }
  private control(t:EventTarget|null){
    if(!(t instanceof Element)||!this.root.contains(t))return
    const option=t.closest<HTMLElement>('button:enabled,input:enabled,select:enabled')??t.closest('label')?.control
    if(option&&this.root.contains(option)&&option.matches(':enabled'))return option
  }
  private lower(out:T.Vector3,breath=0){
    // Even the graphite clears the bottom edge while the player reads.
    out.set(-this.width*.35,-this.height/2-.014+.001*breath,.019+.001*breath)
  }
  sound(enabled:boolean){
    this.root.toggleAttribute('data-muted',!enabled)
    // The Settings pencil can still be writing when the sound switches.
    // Refresh the printed icon immediately rather than waiting for its stroke.
    if(this.open&&!this.root.hidden)this.paper.update(this.look.showHint)
  }
  flip(to:PageName){
    if(!this.open||this.root.hidden)return
    this.press=1
    this.awakeUntil=0
    this.hovering=false
    this.selected=undefined
    if(this.turn.active){
      // Reverse the same reach along with the sheet. New hover and
      // focus positions must not move either endpoint during a turn.
      const start=this.turnStart
      this.turnStart=this.turnEnd
      this.turnEnd=start
      // When returning to a button, settle there for the usual pause
      // before lowering. Otherwise the wrist bounces straight back down.
      if(this.turnEnd.tip.y>-this.height/2){
        this.aim.copy(this.turnEnd.tip)
        this.keyboard=false
        this.awakeUntil=performance.now()+idleDelay
      }
    }else{
      this.turnStart.tip.copy(this.tip)
      this.turnStart.tilt.copy(this.tilt)
      this.lower(this.turnEnd.tip)
      writingTilt(this.turnEnd.tilt,this.turnEnd.tip.x,this.width)
    }
    this.paper.update(this.look.showHint)
    this.turn.start(leafIndex(to),this.root)
  }
  private tap(target?:HTMLElement){
    if(this.root.classList.contains('cp-plan'))return
    if(!this.open||!target||target.matches('[data-flip],[data-mute],input[type=range]')||!this.root.contains(target))return
    if(this.turn.active)this.turn.finish()
    if(!aimControl(this.root,target,this.scale,this.aim))return
    // Pin the contact to what was pressed. Menus can replace their
    // entire contents and focus another button in this same event.
    this.keyboard=false
    if(!this.hovering||target!==this.selected){
      this.hovering=false
      this.selected=undefined
    }
    this.awakeUntil=performance.now()+idleDelay
    this.start.copy(this.tip)
    this.strokeTilt.copy(this.tilt)
    this.tick=target.matches('.cp-person-row[aria-pressed=false],input[type=checkbox]:checked')
    this.duration=(this.tick?.25:.16)+Math.min(.15,this.start.distanceTo(this.aim)*.66)
    this.press=0
  }
  private fit(world:World){
    const canvas=world.renderer.domElement
    const {offsetWidth:width,offsetHeight:height}=this.root
    if(!width||!height)return
    const scale=.26/Math.max(width,height*.72,360)
    this.scale=scale
    const w=width*scale,h=height*scale
    this.clearance=1-smooth(24,118,(canvas.clientWidth-width)/2)
    this.eye.aspect=canvas.clientWidth/canvas.clientHeight
    this.eye.fov=360/Math.PI*Math.atan(canvas.clientHeight*scale/(2*depth))
    this.eye.updateProjectionMatrix()
    this.width=w;this.height=h
    // Room for all three folds, limited by the lowest corner after perspective.
    // project() follows this same board offset to keep the controls aligned.
    const corner=this.lowerCorner.set(w/2,-h/2,0).applyQuaternion(readingPose)
    const limit=corner.y+(canvas.clientHeight/2-5)*scale*(1-corner.z/depth)
    this.foldMargin=Math.max(0,Math.min(limit,.020-(canvas.clientHeight-height)*scale/2))
    // Leave the clip and upper part of the sheet in view, even on a short screen.
    this.drop=Math.min(.26,h*.44+canvas.clientHeight*scale*.31)
    this.page.scale.set(w,h,1)
    this.backing.scale.set(w/.26,h/.34,1)
    this.wood.scale.set(w,h,1)
    const b=this.paper.bounds
    this.stack.scale.set(b.width*scale,b.height*scale,1)
    this.stack.position.x=(b.x+b.width/2)*scale-w/2
    this.stack.position.y=h/2-(b.y+b.height/2)*scale
    this.clamp.position.y=h/2
    this.clamp.scale.setScalar((b.header-2)*scale/56)
    const active=this.root.querySelector<HTMLElement>('[aria-current="page"][data-page]')
    this.turn.index(leafIndex(active?.dataset.page),w,h,b.x*scale,b.header*scale)
    this.dock.fit(w,h)
    this.edge.set(w/2,-h*.23,0)
  }
  private project(){
    // Project the transparent controls from the same pose as the paper.
    // This also keeps clicks aligned on the way back from looking around.
    const give=this.clearance*this.turn.weight,scale=this.scale
    const {position:p,rotation:r}=this.board
    p.x+=.014*give
    p.z-=.077*give
    const plane=this.root.parentElement!
    const move=p.x||p.y||p.z!==-depth?`translate3d(${p.x/scale}px,${-p.y/scale}px,${(p.z+depth)/scale}px) `:''
    plane.style.transform=`perspective(${depth/scale}px) ${move}rotateX(${-r.x}rad) rotateY(${r.y}rad) rotateZ(${-r.z}rad)`
  }
  private ink(i:number,x:number,y:number,dx:number,dy:number,f:number){
    const stroke=this.lines[i]
    stroke.visible=f>0
    stroke.rotation.z=Math.atan2(dy,dx)
    stroke.position.set(x+dx*f/2,y+dy*f/2,.00035)
    stroke.scale.x=Math.hypot(dx,dy)*f
    this.from.set(x+dx*f,y+dy*f,.0006)
  }
  private animate(dt:number,reading:boolean){
    const {board,pen,tip,width:w}=this
    // Finish the pencil stroke before lowering the board. The actual order
    // has already been accepted and fresh tool input can interrupt the exit.
    if(!reading&&this.press>=.76)this.raised=Math.max(0,this.raised-dt*7)
    const lift=smooth(0,1,this.raised)
    const looking=reading&&this.look.active
    this.peek=this.reduceMotion.matches?Number(looking):T.MathUtils.clamp(this.peek+dt*(looking?7.5:-7.5),0,1)
    const dip=lift*smooth(0,1,this.peek)
    board.position.set(.043*(1-lift)+.034*dip,-.39*(1-lift)-this.drop*dip-this.foldMargin*lift,-depth+.048*(1-lift))
    board.rotation.set(pitch-.54*(1-lift)-.27*dip,yaw-.19*(1-lift)-.055*dip,roll-.16*(1-lift)-.042*dip)
    if(reading)this.project()
    // Keep the glove below the drawing throughout selection and editing.
    // The usual reach is still used for physically turning the sheet.
    const planning=this.root.classList.contains('cp-plan')
    if(planning||looking){this.press=1;this.hovering=false;this.awakeUntil=0;this.selected=undefined}
    const now=performance.now(),awake=now<this.awakeUntil
    const target=awake?(this.keyboard?this.control(document.activeElement):this.selected):undefined
    // Re-measure only when the printed layout or active control changed.
    // The projected screen rectangle is not in the flat paper's frame.
    if(target!==this.tracked||this.layoutVersion!==this.paper.texture.version){
      this.tracked=target
      this.layoutVersion=this.paper.texture.version
      this.aligned=!!target&&target.isConnected&&aimControl(this.root,target,this.scale,this.rest)
    }
    const breath=Math.sin(now*.00185)
    if(awake&&(this.aligned||!this.keyboard&&!this.selected)){
      if(!this.aligned)this.rest.copy(this.aim)
      this.rest.z=.0022+.00035*breath
    }else this.lower(this.rest,breath)
    if(!this.raised)tip.copy(this.rest)
    if(this.press>0||this.dock.ready)this.press=Math.min(1,this.press+dt/this.duration)
    const p=this.press
    this.mark.visible=this.tick&&p>=.46&&p<.87
    const turn=this.turn
    if(turn.active){
      const blend=turn.weight
      const pose=turn.approaching?this.turnStart:this.turnEnd
      tip.lerpVectors(pose.tip,turn.anchor,blend)
      tip.z+=.032*Math.sin(Math.PI*blend)
      this.tilt.copy(pose.tilt).slerp(turn.tilt,blend)
      this.follow.copy(tip)
    }else if(p<1){
      // A button gets one short dab. Only a positive selection gets a
      // pencil tick. Release in place, without a second airborne stroke.
      const reach=smooth(0,.46,p),release=smooth(.77,1,p)
      writingTilt(this.tilt,this.aim.x,w).slerp(this.strokeTilt,1-reach)
      this.from.set(0,0,.0006)
      if(this.tick){
        this.mark.position.copy(this.aim)
        const a=smooth(.46,.59,p),b=smooth(.59,.77,p)
        this.ink(0,-.0025,0,.0022,-.0022,a)
        this.ink(1,-.0003,-.0022,.005,.0052,b)
        if(!b)this.from.set(-.0025+.0022*a,-.0022*a,.0006)
        this.from.x*=1-release
        this.from.y*=1-release
      }
      this.from.add(this.aim)
      tip.lerpVectors(this.start,this.from,reach)
      tip.z+=.0016*release
      this.follow.copy(tip)
    }else{
      // Two damped stages ease in and out, even when a new hover
      // interrupts the trip down or the previous target disappears.
      if(!this.raised)this.follow.copy(tip)
      const step=dt*(awake?43:21),decay=Math.exp(-step)
      tip.multiplyScalar(decay).addScaledVector(this.follow,step*decay)
        .addScaledVector(this.rest,1-(1+step)*decay)
      this.follow.lerp(this.rest,1-decay)
      writingTilt(this.tilt,tip.x,w)
    }
    this.dock.pose(dt,p<1||awake&&!planning&&!looking,turn.active,tip,this.tilt,this.reduceMotion.matches)
    pen.scale.y=this.dock.lengthScale
    pen.position.copy(this.dock.nib).applyQuaternion(board.quaternion).add(board.position)
    pen.quaternion.multiplyQuaternions(board.quaternion,this.dock.tilt).multiply(pencilRotation)
  }
  get finishing(){return this.open&&this.raised>0}
  putAway(){
    this.look.cancel()
    if(!this.open)return
    this.peek=0
    this.dock.reset()
    this.turn.finish()
    this.root.parentElement!.style.transform=''
    this.open=false;this.raised=0;this.press=1;this.selected=undefined
    this.keyboard=this.hovering=false;this.awakeUntil=0
    this.tilt.identity();this.tracked=undefined;this.layoutVersion=-1
  }
  render(world:World,elapsed:number,reading:boolean){
    // A long frame during the first sheet upload must not skip the
    // approach or the contact. Only the hand animation uses this cap.
    const dt=Math.min(elapsed,1/30)
    if(reading){
      if(!this.open||this.press>=.80||this.root.classList.contains('cp-plan'))this.paper.update(this.look.showHint)
      this.fit(world)
      this.turn.update(dt,this.width,this.height)
    }else if(this.turn.active)this.turn.finish()
    this.open=true
    this.animate(dt,reading)
    if(reading)this.raised=Math.min(1,this.raised+dt*5)
    const {rig,renderer,camera}=world
    rig.holdClipboard(this.board,this.edge,this.dock.hand,this.dock.wrist,this.turn.extend,this.turn.pinch)
    this.scene.environment=world.scene.environment
    this.scene.environmentIntensity=.22
    const clear=renderer.autoClear
    this.scene.add(rig.group)
    rig.group.visible=true
    try{
      renderer.autoClear=false
      renderer.clearDepth()
      renderer.render(this.scene,this.eye)
    }finally{
      renderer.autoClear=clear
      camera.add(rig.group)
      rig.group.visible=false
    }
  }
}
