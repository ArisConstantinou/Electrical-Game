import {MathUtils,PerspectiveCamera,Vector3} from 'three'
import {points,bore} from './ring'
import {cableStart,finalCheck} from './cable-pull'
import {barrowAt,stops,collecting,stopAt,pickAt} from './barrow-round'
import {cleanup,type Frame,tripod,trolley,joint} from './sequence'
import {moveDrum,takeWheel,lockWheel,fetchBarrow,laserStart,laserEnd} from './handling'

const V=Vector3,{clamp}=MathUtils
const {cos,sin}=Math
const close=(v:Vector3)=>{v.x=clamp(v.x,-2.14,2.14);v.z=clamp(v.z,-2.56,2.95);return v}
type Shot={eye:Vector3,aim:Vector3,fov:number}
function shot(eye:Vector3,aim:Vector3,fov=57):Shot{return {eye,aim,fov}}
function detail(id:number,side=1,wide=1){
  const p=points[id]
  if(p.lamp){
    const eye=p.world(side*1.04*wide,p.y+.28,1.26*wide)
    return shot(p.back?eye:close(eye),p.world(0,p.y-.08,.085),48)
  }
  return shot(close(p.world(side*(p.light?1:1.52)*wide,p.light?1.38:p.id?1.07:1.44,(p.light?.97:1.33)*wide)),
    p.world(0,p.light?1.1:p.id?.605:.98,.16),p.light?47:54)
}
// The operator blocks the opening in an over-the-shoulder view. Sight
// along the wall from the opposite side of the ladder, above the tool.
function highWork(id:number,hammer=false){
  const p=points[id],side=p.x<0?1:-1
  const eye=p.world(side*(hammer?1.32:.98),p.y+.16,hammer?.84:.601)
  return shot(eye,p.world(0,p.y-(hammer?.17:.04),hammer?.36:.145),hammer?56:48)
}
function cableView(frame:Frame,closeUp=false){
  const p=points[frame.subject!]
  const side=p.id===0||p.id===7||p.id===8||p.id===4?-1:1
  const level=p.id===0?1.39:p.lamp?p.y:p.light?1.24:.725
  const u=p.id?0:p.entries[frame.strip!]*.64
  const aim=p.world(u,level+(closeUp?p.back?.305:.18:.061),.245)
  const eye=p.world(u+side*(closeUp?.94:1.04),level+(closeUp?.18:.29),closeUp?.106:.45)
  return shot(eye,aim,closeUp?52:57)
}
function follow(a:Frame,t:number){
  if(a.cable)return cableView(a,!a.giving&&!!a.cable.turn.drift)
  const {x,z,yaw}=a.body
  const aim=new V(x,floorLevel(a)+.91,z)
  if(a.pose&&!a.carrying)aim.lerp(a.pose.target,.54)
  if(a.action==='pour')return tipView()
  if(a.action==='drill')return doorView(t)
  if(a.action==='barrow'&&!a.focus){
    const r=trolley(t)
    aim.lerp(new V(r.x,.76,r.z),.56)
  }
  if(a.focus)aim.lerp(a.focus,.72)
  if(z>3.32)return shot(new V(x-1.42,aim.y+.59,z+1.16),aim,63)
  // Tracking from the room centre keeps the camera on a stable side
  // even when a worker turns or picks up a distant destination.
  const dx=aim.x,dz=aim.z-.22,d=Math.hypot(dx,dz)
  if(a.action==='walk'||a.action==='sweep'||a.action==='stock'||a.action==='tripod'||a.action==='drum'||a.action==='barrow'){
    const eye=close(new V(aim.x-1.6*Math.cos(.44),2.16,aim.z-1.6*Math.sin(.44)))
    if(d>1.3)eye.set(aim.x-2.04*dx/d,2.24,aim.z-2.04*dz/d)
    return shot(eye,aim,63)
  }
  if(a.action==='laser')return shot(new V(.53,1.06,-1.34),tripod.clone().setY(.58),57)
  const side=(s:number)=>close(new V(aim.x+1.6*s*cos(yaw)+1.08*sin(yaw),1.43,aim.z-1.6*s*sin(yaw)+1.08*cos(yaw)))
  const l=side(-1),r=side(1)
  const sign=x*cos(yaw)-z*sin(yaw)
  return shot(sign>0?l:r,aim,60)
}
function floorLevel(a:Frame){return ((a.feet[0].grade??0)+(a.feet[1].grade??0))*.5}
function northWall(){
  return shot(new V(.02,1.59,1.92),new V(.02,1.12,-2.8),52)
}
function inspection(id:number,side:number){
  const p=points[id],eye=p.world(.195*side,p.y+.108,.464)
  return shot(eye,p.world(0,p.y-(p.lamp?.021:.085),.02),46)
}
function boardView(t:number){
  // Keep all three descending passes in view through the last bay.
  if(t<21)return shot(new V(-.93,1.08,-.285),new V(-2.223,.84,-1.75),64)
  return shot(new V(-.51,1.36,-1.69),new V(-2.4,.74,-1.75),62)
}
function tipView(){
  // Don't cut across the axle mid-turn. From here the crank, mouth
  // and landing in the wheelbarrow are visible throughout the pour.
  return shot(new V(.417,1.43,.045),new V(-.347,.821,1.158),55)
}
function wheelView(){
  // From the motor side both the rim hand and crank hand are in view.
  return shot(new V(.277,.801,2.025),new V(-.14,.832,1.316),50)
}
function trayView(t:number){
  const b=trolley(t)
  const target=new V(b.x,.61,b.z)
  // Bring the lens through the door along with the load.
  const exit=MathUtils.smoothstep(-b.x,.98,1.98)
  const eye=target.clone().add(new V(.45-.55*exit,1.14,-.94+.56*exit))
  return shot(eye,target,56)
}
// Keep both the source and the actual destination in view. The camera
// crosses the doorway only with a clear view of the outer pile.
function collectionView(crew:Frame[],time:number,detail:boolean){
  const elapsed=time-pickAt,i=stopAt(elapsed),s=stops[i],b=barrowAt(time)
  const left=crew[0],right=crew[1]
  const parked=elapsed>=s.park&&i<7
  if(parked&&detail&&i===0&&elapsed<18){
    const shift=MathUtils.smoothstep(elapsed,7.46,8.17)
    const eye=new V(-1.28,.97,-1.92).lerp(new V(-1.12,1.66,-2.14),shift)
    const look=new V(-1.96,.28,-1.55).lerp(new V(-1.47,.78,-1.27),shift)
    return shot(eye,look,59+13*shift)
  }
  if(parked){
    const anchor=[
      [-.14,1.95,-.40,-1.63,.65,-1.76],
      [-.33,1.87,.42,-1.86,.65,.76],
      [-1.42,1.96,-1.86,.09,.63,-1.93],
      [-.19,1.96,-.94,1.51,.64,-1.92],
      [-.13,1.99,.23,1.59,.66,.29],
      [1.18,1.82,1.00,1.05,.51,3.04],
      [-.89,2.26,.41,-1.03,.54,2.61]
    ][i]
    if(i===5&&elapsed>98&&elapsed<104)
      return shot(new V(.68,1.79,4.87),new V(1.44,.55,3.54),65)
    const [x,y,z,tx,ty,tz]=anchor
    const aim=new V(tx,ty,tz)
    if(detail){
      const f=left.focus?left:right.focus?right:null
      if(f)aim.lerp(f.focus!,i===0?.14:.24)
    }
    return shot(new V(x,y,z),aim,detail?58:70)
  }
  const eye=[
    [-1.17,2.31,1.87],[.65,2.38,.06],[1.18,2.24,1.18],
    [-1.67,2.30,.42],[-1.53,2.36,.98],[-.65,2.24,.43],
    [-1.92,2.37,1.04],[-1.96,2.39,-.59]
  ][i]
  const aim=new V(b.x,.54,b.z).lerp(new V(crew[2].body.x,.91,crew[2].body.z),.33)
  return shot(new V(eye[0],eye[1],eye[2]),aim,detail?59:69)
}
function brickView(t:number){
  if(t>=166&&t<179)return trayView(t)
  // After the barrow is out, follow the remaining chips into the pan.
  if(t>=196.5&&t<201.43)return shot(new V(-1.412,.79,-.528),new V(-2.212,.108,-1.302),52)
  if(t>=201.43&&t<202.91)return shot(new V(-1.103,.866,.614),new V(-1.994,.4,-.438),55)
  if(t>=202.91&&t<206.52)return shot(new V(-3.72,.87,1.014),new V(-2.962,.363,.496),56)
  // Track the descending courses, sliding along the wall past Mike's
  // knees to keep the blade and the falling faces visible at the slab.
  const y=clamp(1.496-(t-3.2)*.098,.114,1.47)
  const low=MathUtils.smoothstep(t,13.2,16.4),pile=MathUtils.smoothstep(t,20.1,21.5)
  return shot(new V(-1.636-.39*low+.48*pile,y+.216+.068*low+.22*pile,-1.052+.08*low-.228*pile),
    new V(-2.36+.2*pile,y-.035*pile,-1.75),46)
}
function gardenView(){
  return shot(new V(.73,1.65,5.75),new V(1.46,1.02,3.33),61)
}
function panView(t:number){
  if(t<169.57)return shot(new V(1.02,1.08,4.14),new V(1.83,.20,3.717),55)
  if(t<171.58)return shot(new V(.48,1.09,4.92),new V(1.27,.62,3.98),60)
  if(t<174.02||t>=191.95&&t<195.28||t>=220.48)return shot(new V(.092,.94,3.63),new V(.437,.42,4.217),62)
  if(t<180.23)return shot(new V(1.073,.95,2.4),new V(1.86,.24,2.86),58)
  if(t<190.03)return shot(new V(-.9,1.06,2.36),new V(.25,.316,2.89),54)
  if(t<198.35)return gardenView()
  if(t<202.35)return shot(new V(-.08,1.12,2.47),new V(-1.07,.235,2.96),53)
  if(t<216.35){
    const x=t<208?.405:t<212.3?-.276:-.973
    return shot(new V(x+.376,1.1,.35),new V(x,.341,1.374),59)
  }
  return shot(new V(-.63,1.46,1.34),new V(.87,.75,2.92),65)
}
function doorView(t:number){
  if(t>=bore.at&&t<bore.end)return shot(new V(1.34,.557,2.63),new V(1.942,.14,3),62)
  return shot(new V(1.12,1.3,1.87),new V(1.22,.15,3.2),60)
}
function mixerView(t:number){
  if(t>=takeWheel&&t<lockWheel)return tipView()
  const m=moveDrum(t)
  const c=cos(m.yaw),s=sin(m.yaw)
  const eye=new V(m.ax+.61*c-2.15*s,1.16,m.az-.61*s-2.15*c)
  return shot(eye,new V(m.ax+.59*c,.62,m.az-.59*s),55)
}
function stockView(portrait=false){
  return portrait?shot(new V(-2.675,1.52,-2.31),new V(-3.59,.07,-2.555),51):
    shot(new V(-3.53,1.46,-1.80),new V(-3.56,.064,-2.49),46)
}
function shoeView(crew:Frame[]){
  const active=crew.find(f=>f.feet.some(s=>(s.grade??0)>.01&&(s.grade??0)<.09))??crew[0]
  if(!active)return northWall()
  const {x,z,yaw}=active.body
  const side=(s:number)=>new V(x+s*.87*cos(yaw)-.19*sin(yaw),.29,z-s*.87*sin(yaw)-.19*cos(yaw))
  const eye=side(x*cos(yaw)-z*sin(yaw)>0?-1:1)
  return shot(z>3.32?eye:close(eye),new V(x,.124,z),48)
}
function directed(t:number,crew:Frame[]){
  if(t>=cableStart){
    const c=crew.find(f=>f.cable)?.cable
    if(!c)return shot(new V(-.127,2.52,2.87),new V(0,.935,-1.5),78)
    const {giver,puller,start}=c.pair
    const strain=c.turn.drift!==0||c.phase==='lubricate'
    const towards=strain||c.phase==='dress'||Math.floor((t-start)/4.12)%2===1
    return cableView(crew[towards?puller:giver],strain)
  }
  if(t<3)return shot(new V(1.46,2.43,2.56),new V(-.31,.61,-1.09),63)
  if(t<10.15)return boardView(t)
  if(t<14.32)return shot(new V(-1.87,1.58,-.38),new V(-.33,.81,.98),58)
  if(t<17.28)return shot(new V(2.07,1.81,.27),new V(.51+.14*(t-15),.65,.96+.47*(t-15)),62)
  if(t<20.15)return boardView(t)
  if(t<21.45)return shot(new V(-.17,1.89,5.48),new V(1.28,.72,4.24),57)
  if(t<fetchBarrow)return detail(1,1,1.31)
  if(t<takeWheel)return shot(new V(-1.99,1.69,-1.61),new V(-.13,.71,.36),62)
  if(t<lockWheel)return tipView()
  if(t<laserStart)return shot(new V(-1.93,1.87,-1.74),new V(.63,.69,.19),61)
  if(t<laserEnd)return shot(new V(-1.77,.91,-1.18),tripod.clone().add(new V(.19,.50,0)),52)
  if(t<47.1)return shot(new V(1.44,1.52,-2.16),new V(.79,.72,-.74),58)
  if(t<52.1)return detail(4,1)
  if(t<55)return detail(9,1)
  if(t<60.2)return detail(5,-1)
  if(t<64.45)return detail(11,-1)
  if(t<69.8)return detail(13,1)
  if(t<71.87)return shot(new V(-.04,1.86,.24),new V(-1.06,1.18,-2.52),60)
  if(t<74.3)return highWork(14,true)
  if(t<78.86)return highWork(16,true)
  if(t<83.9)return detail(0,-1,1.13)
  if(t<87.5)return shot(new V(.41,1.47,5.19),new V(1.98,.93,3.73),64)
  if(t<90)return northWall()
  if(t<bore.at)return highWork(15,true)
  if(t<bore.end)return doorView(t)
  if(t<102.5)return shot(new V(.01,1.26,-1.11),new V(1.11,.67,-2.61),63)
  if(t<106.2)return detail(2,-1)
  if(t<111.2)return detail(7,-1,1.25)
  if(t<115.69)return detail(3,-1,1.1)
  if(t<118.25)return shot(new V(-1.79,1.4,-1.19),new V(-.7,1.15,-.63),67)
  if(t<123.25)return detail(8,-1)
  if(t<125.12)return northWall()
  if(t<129.45)return highWork(15)
  if(t<132)return shot(new V(-.58,1.68,.22),new V(-1.93,1.05,.72),58)
  if(t<137.1)return detail(11,-1)
  if(t<139.81)return northWall()
  if(t<144.84)return highWork(14)
  if(t<148.45)return detail(13,1)
  if(t<149.9)return detail(7,-1,1.34)
  if(t<152.43)return shot(new V(.669,1.249,2.733),new V(.543,1.043,3.188),49)
  if(t<156.08)return northWall()
  if(t<158.19)return gardenView()
  if(t<163.16)return highWork(16)
  if(t<cleanup)return detail(0,-1)
  if(t<174.02)return panView(t)
  if(t<177.96)return shot(new V(.5,1.51,-1.85),new V(-1.62,.68,-.08),64)
  if(t<184.7)return mixerView(t)
  if(t<189.32)return shot(new V(.5,1.51,-1.85),new V(-1.62,.68,-.08),64)
  if(t<192)return shot(new V(1.83,1.85,-1.83),new V(-.35,.61,-.48),68)
  if(t<195.7)return shot(new V(-.18,1.14,-2.02),new V(-1.21,.46,-2.52),60)
  if(t<201.5)return shot(new V(-1.38,1.19,-.43),new V(-2.01,.31,-1.77),52)
  if(t<207.97)return panView(t)
  if(t<212.3)return shot(new V(-1.54,.79,-.08),new V(-2.12,.306,.83),63)
  if(t<223.32)return panView(t)
  if(t<226.52)return shot(new V(-2.681,1.19,1.78),new V(-2.998,.57,.53),60)
  if(t<233)return shot(new V(1.73,2.54,2.6),new V(-.4,.4,-.48),67)
  if(t<237.68)return shot(new V(-.37,1.28,-2.07),new V(-1.53,.967,-2.52),50)
  if(t<240.42)return detail(1,1)
  if(t<246)return shot(new V(-.75,.71,-1.51),new V(-.69,.13,-2.63),56)
  if(t<253.46)return detail(11,-1,1.25)
  if(t<259.08)return shot(new V(-.86,1.73,2.01),new V(-1.86,.42,.801),56)
  if(t<262.4)return shot(new V(.35,1.37,-2.02),new V(1.5,.9,-2.56),53)
  if(t<264.35)return detail(16,-1,1.42)
  if(t<266.62)return highWork(16)
  if(t<272)return doorView(t)
  if(t<279.8)return detail(0,-1,1.13)
  if(t<281.45)return detail(4,1)
  if(t<285){
    const z=-.81+.59*(t-283)
    return shot(new V(-.96,.29,z+.21),new V(-1.88,.137,z),49)
  }
  if(t<293)return detail(12,1,1.32)
  if(t<295.42)return stockView()
  if(t<298)return shot(new V(-1.1,2.66,-1.83),new V(.67,.18,.55),66)
  if(t<301.9)return detail(7,1)
  if(t<304.87)return detail(15,-1)
  if(t<306.4)return highWork(15)
  if(t<310.46){
    const focus=joint.origin.clone().setY(.07+.38*joint.position(t).lift)
    const eye=focus.clone().addScaledVector(joint.out,-.202).addScaledVector(joint.axis,.123)
    return shot(eye.setY(.414),focus,48)
  }
  if(t<315.2)return shot(new V(-1.73,.69,-2.32),new V(-2.39,.38,-1.75),55)
  if(t<320)return detail(0,-1,1.13)
  if(t<323.45)return shot(new V(.46,.382,-2.708),new V(0,.303,-2.705),51)
  if(t<327)return inspection(2,-1)
  if(t<331.55)return shot(new V(.08,1.6,-1.72),new V(1.11,1.6,-2.75),54)
  if(t<334.1)return shot(new V(.41,.70,-2.18),new V(1.43,.34,-2.698),48)
  if(t<337)return shot(new V(-1.84,.76,.01),new V(-2.31,.56,.77),55)
  if(t<340.62)return shot(new V(1.41,.84,.83),new V(2.31,.36,-.37),54)
  if(t<344.7)return detail(6,-1)
  return inspection(1,1)
}
export const overviewAt=finalCheck
export const cameras=['Auto camera','Mike','Alex','Leo','DB-01','Room view','Free camera',
  ...points.slice(1).map(p=>p.kind==='double'?'Socket '+p.id:p.name+(p.lamp?p.back?' · Porch box':' · Light box':p.kind==='outside'?' · Porch':' · Two-way')),
  'Wall guides','Mixer & wheel','Pipe rack','Foot contact','Porch conduit','Dustpan','Handwheel','Garden','Brick detail']
export const extraViews={wall:23,mixer:24,stock:25,feet:26,door:27,pan:28,wheel:29,yard:30,bricks:31}
export class ObserverCamera {
  overhead=false
  private readonly near:number
  private top=60
  private bottom=130
  private width=0
  private height=0
  private mapTop=60
  private mapShift=0
  get pinBounds(){return [this.mapTop+15,this.height-this.bottom-15]}
  resize(controls:HTMLElement){
    this.width=innerWidth;this.height=innerHeight
    this.top=controls.querySelector('header')!.getBoundingClientRect().bottom+4
    this.bottom=this.height-controls.querySelector('.watch-desk')!.getBoundingClientRect().top+4
    // Keep the plan in a stable frame when the cable meter comes and goes.
    // On a short landscape phone there is space between the side panels.
    // A portrait phone has room below them instead.
    const inset=controls.querySelector('aside')!.getBoundingClientRect()
    const right=this.height<=520||this.width<=855?233:288
    const radius=.37*(this.height-this.bottom-this.top)+34
    const left=inset.right+6,space=this.width-left-right
    const below=this.width<this.height||this.height>520&&space<2*radius
    this.mapTop=below?Math.max(inset.bottom+8,this.top+112):this.top
    this.mapShift=below?0:clamp(radius+right-this.width/2,0,(right-left)/2)
  }
  restore(){this.camera.near=this.near;this.camera.clearViewOffset()}

  mode=0
  private inRole=false
  takeOver(active:boolean){
    this.inRole=active
    this.keys.clear();this.cursor=undefined
    if(active)this.overhead=false
    else{this.camera.near=this.near;this.camera.updateProjectionMatrix()}
  }
  private keys=new Set<string>()
  private cursor?:{x:number,y:number,id:number}
  private yaw=0
  private pitch=0
  constructor(private camera:PerspectiveCamera,area:HTMLElement,signal:AbortSignal,private change:()=>void){
    this.near=camera.near
    this.resize(area.parentElement!)
    const free=()=>{
      if(this.mode===6)return
      const dir=camera.getWorldDirection(new V())
      this.yaw=this.overhead?0:Math.atan2(-dir.x,-dir.z)
      this.pitch=this.overhead?-.92:Math.asin(clamp(dir.y,-1,1))
      this.mode=6;this.change()
    }
    area.addEventListener('pointerdown',e=>{
      if(this.inRole||this.cursor||e.button!==0)return
      this.cursor={x:e.clientX,y:e.clientY,id:e.pointerId}
      if(e.isTrusted)area.setPointerCapture(e.pointerId)
    },{signal})
    area.addEventListener('pointermove',e=>{
      const c=this.cursor
      if(!c||e.pointerId!==c.id)return
      free()
      this.yaw-=(e.isTrusted?e.clientX-c.x:e.movementX)*.004
      this.pitch=clamp(this.pitch-(e.isTrusted?e.clientY-c.y:e.movementY)*.004,-1.52,1.44)
      c.x=e.clientX;c.y=e.clientY;this.change()
    },{signal})
    for(const key of ['pointerup','pointercancel','lostpointercapture'])area.addEventListener(key,()=>{this.cursor=undefined},{signal})
    window.addEventListener('keydown',e=>{
      if(this.inRole||e.altKey||e.ctrlKey||e.metaKey||!['KeyW','KeyS','KeyA','KeyD','KeyE','KeyQ'].includes(e.code))return
      e.preventDefault();free();this.keys.add(e.code);this.change()
    },{signal})
    window.addEventListener('keyup',e=>this.keys.delete(e.code),{signal})
    window.addEventListener('blur',()=>this.keys.clear(),{signal})
  }
  get moving(){return this.mode===6&&!!this.keys.size}
  choose(mode:number){
    if(mode<0||mode>=cameras.length)return
    this.mode=mode
    if(mode===6){
      const dir=this.camera.getWorldDirection(new V())
      this.yaw=this.overhead?0:Math.atan2(-dir.x,-dir.z);this.pitch=this.overhead?-.92:Math.asin(dir.y)
    }
    this.change()
  }
  view(t:number,crew:Frame[],dt:number,time:number){
    const camera=this.camera
    const {width:w,height:h,bottom}=this
    const was=this.overhead
    this.overhead=!this.inRole&&(this.mode===5||this.mode===0&&t>=overviewAt)
    const top=this.overhead?this.mapTop:this.top
    const usable=this.overhead?Math.max(1,h-bottom-top):Math.max(h*.4,h-bottom-top)
    if(!this.inRole)camera.near=this.overhead?6.25:this.near
    const offset=(bottom-top)/2,shift=this.overhead?this.mapShift:0
    if(!camera.view?.enabled||camera.view.offsetX!==shift||camera.view.offsetY!==offset||camera.view.fullHeight!==h||camera.view.fullWidth!==w)
      camera.setViewOffset(w,h,shift,offset,w,h)
    if(this.inRole&&crew.length)return
    if(this.overhead){
      camera.position.set(0,8.65,.2)
      camera.rotation.set(-Math.PI/2,0,0,'YXZ')
      const fov=2*Math.atan(Math.max(3.43*h/usable/8.1,3.21*h/w/8.1))*180/Math.PI
      if(camera.fov!==fov||!was){camera.fov=fov;camera.updateProjectionMatrix()}
    }else if(this.mode===6){
      if(was){camera.position.set(0,2.56,1.96);camera.fov=67;camera.updateProjectionMatrix()}
      const down=(key:string)=>+this.keys.has('Key'+key)
      const u=down('D')-down('A'),v=down('W')-down('S'),speed=dt*2.15/Math.max(1,Math.hypot(u,v))
      camera.position.x+=speed*(u*cos(this.yaw)-v*sin(this.yaw))
      camera.position.z-=speed*(v*cos(this.yaw)+u*sin(this.yaw))
      // Only the directed shots are constrained to the living room.
      // Keep the observer free to follow the crew outside or rise above the roof.
      camera.position.y=Math.max(.08,camera.position.y+(down('E')-down('Q'))*dt*1.5)
      camera.rotation.set(this.pitch,this.yaw,0,'YXZ')
    }else{
      const selected=this.mode-6
      const s=collecting(time)&&(this.mode===extraViews.bricks||this.mode===0)?collectionView(crew,time,!!this.mode):
        this.mode===extraViews.bricks?brickView(t):this.mode===extraViews.pan?panView(t):this.mode===extraViews.yard?gardenView():
        this.mode===extraViews.wheel?wheelView():this.mode===extraViews.door?doorView(t):
        this.mode===extraViews.wall?northWall():this.mode===extraViews.mixer?mixerView(t):
        this.mode===extraViews.stock?stockView(camera.aspect<1):
        this.mode===extraViews.feet?shoeView(crew):this.mode>6?
        t>=345?inspection(selected,points[selected].x>.1?-1:1):
        detail(selected,points[selected].x>.1?-1:1,.82):
        this.mode===4?boardView(t):this.mode&&crew.length?follow(crew[this.mode-1],t):directed(t,crew)
      camera.position.copy(s.eye);camera.lookAt(s.aim)
      const fov=clamp(s.fov+Math.max(0,1.46-camera.aspect)*29+Math.max(0,.76-usable/h)*35,45,103)
      if(camera.fov!==fov||was){camera.fov=fov;camera.updateProjectionMatrix()}
    }
    camera.updateMatrixWorld()
  }
}
