import {dbModel} from './db-model'
import {finishes} from './surface'
import {finishTool} from './tool-finish'
import * as T from 'three'
import {install} from './installation'
import {initialPlan,widthOf,type Solid} from './plan'
import type {HammerContact} from './contact'
import {slidePack} from './battery18'
import {brickHammer} from './brick-hammer'
import {hammer18} from './hammer18'
import {drill18} from './drill18'
import {grinder18} from './grinder18'
import {siteShovel,type ShovelCast} from './site-shovel'
import {bendingSpring} from './bending-spring'
import {pipeShears} from './pipe-shears'
import {brickTrowel} from './brick-trowel'
import {stockLength} from './pvc-stock'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Metres. The bit, blade or nozzle marks the origin. +Z points toward the operator.
// For grips, local +Y runs up the handle and +Z exits toward the heel of the hand.
export type ToolInput = {
  skim?:{point:T.Vector3,rotation:T.Quaternion,reach:number},paste?:number,
  strikeTime?:number,poll?:boolean,cutPipe?:boolean, bendPipe?:number,
  scoop?:{point:T.Vector3,elapsed:number,loaded:boolean,tray:Solid,paste?:number},
  stride?:number,lateral?:number,forward?:number,
  pit?:{depth:number,foot:T.Vector3},
  cast?:ShovelCast,
  grain?:'sand'|'cement'|'soil'|'mortar',soil?:boolean,soilPoint?:T.Vector3,sand?:boolean,dig?:number,tipOut?:number,wallDistance?:number,wallYaw?:number,
  seat?:{roll:number,progress:number,length?:number}, contactPose?:HammerContact, tool: string, moving: number, crouch: number, use: boolean, pulse: number,
  distance: number, time: number, charge: number, grounded: boolean, tilt: number, roll: number,
  bladeWidth?: number, pointed?: boolean, sprayColor?: string|number, level?: number, placed?:boolean, gang?:1|2, loaded?:boolean, flick?:number, windup?:number
}
export type Grip = { p:T.Vector3, q:T.Quaternion, pose:'rear'|'auxiliary', thickness:number, roll?:number, brick?:{curl:number,weight:number} }
export interface WorkingTool {
  root:T.Group
  right:Grip
  left?:Grip
  action:(s:ToolInput, squeeze:number)=>void
  stock?:T.Group
  pack?:(amount:number)=>void
  end:T.Vector3
}

export type Point = [number,number,number]
type Mat = T.MeshStandardMaterial
const v = (...xyz:Point) => new T.Vector3(...xyz)
const half = Math.PI/2
const grip = (p:Point, x=0, y=0, z=0, thickness=.021, pose:Grip['pose']='rear'):Grip =>
  ({p:v(...p),q:new T.Quaternion().setFromEuler(new T.Euler(x,y,z,'YXZ')),pose,thickness})

function surface(color:number, roughness=.56, metalness=.05) {
  return new T.MeshStandardMaterial({color,roughness,metalness})
}
function piece(parent:T.Object3D, mat:Mat, shape:T.BufferGeometry, p:Point, rx=0, ry=0, rz=0) {
  const part = new T.Mesh(shape, mat)
  part.position.set(...p)
  part.rotation.set(rx, ry, rz)
  parent.add(part)
  return part
}
function form(parent:T.Object3D, mat:Mat, size:Point, p:Point, r=.003, rx=0, ry=0, rz=0) {
  return piece(parent,mat,r ? new RoundedBoxGeometry(...size,4,r) : new T.BoxGeometry(...size),p,rx,ry,rz)
}
function rod(parent:T.Object3D, mat:Mat, top:number, bot:number, length:number, p:Point, rx=half, ry=0, rz=0, sides=32) {
  return piece(parent,mat,new T.CylinderGeometry(top,bot,length,sides),p,rx,ry,rz)
}
function pipe(parent:T.Object3D, mat:Mat, points:Point[], radius:number, segments=32) {
  const path = new T.CatmullRomCurve3(points.map(x=>v(...x)))
  return piece(parent,mat,new T.TubeGeometry(path,segments,radius,20),[0,0,0])
}
// Turned part. Pairs are station along Y, radius.
function turned(parent:T.Object3D, mat:Mat, stations:number[][], p:Point=[0,0,0], rx=half, sides=64) {
  return piece(parent,mat,new T.LatheGeometry(stations.map(([y,r])=>new T.Vector2(r,y)),sides),p,rx)
}
function plate(parent:T.Object3D,mat:Mat, profile:number[][], thick:number,p:Point,rx=0,ry=0,rz=0,bevel=.00065) {
  const shape = new T.Shape(profile.map(([x,y])=>new T.Vector2(x,y)))
  shape.closePath()
  const geo=new T.ExtrudeGeometry(shape,{depth:thick,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:4})
  geo.translate(0,0,-thick/2)
  return piece(parent,mat,geo,p,rx,ry,rz)
}
function pivot(parent:T.Object3D,name:string,x=0,y=0,z=0) {
  const g=new T.Group()
  g.name=name
  g.position.set(x,y,z)
  parent.add(g)
  return g
}

// Local artwork. The serial plate is its own material, so housing, rubber,
// machined steel and ink retain different highlights in direct sun.
function decal(parent:T.Object3D, title:string, note:string, w:number,h:number,p:Point,rx:number,ry:number,rz=0,tone='#221f20') {
  const c=document.createElement('canvas')
  c.width=768
  c.height=Math.max(128,Math.round(c.width*h/w))
  const g=c.getContext('2d')!
  g.fillStyle=tone
  g.fillRect(0,0,c.width,c.height)
  g.fillStyle='#ffb042'
  g.beginPath()
  g.moveTo(35,c.height*.16);g.lineTo(72,c.height*.16);g.lineTo(50,c.height*.84);g.lineTo(13,c.height*.84)
  g.fill()
  g.fillStyle='#fff7e9'
  g.font='italic 900 '+Math.round(c.height*.53)+'px Arial'
  g.fillText(title,92,c.height*.57,642)
  g.font='700 '+Math.round(c.height*.19)+'px Arial'
  g.fillStyle='#e2dbc8'
  g.fillText(note,96,c.height*.85,622)
  const map=new T.CanvasTexture(c)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  const mat=surface(0xffffff,.48)
  mat.map=map
  return piece(parent,mat,new T.PlaneGeometry(w,h),p,rx,ry,rz)
}

// Batching does not weld moving parts to their housings. Each pivot owns its
// local meshes, and children keep their own scale and local rotation.
function batch(g:T.Group) {
  const buckets=new Map<Mat,T.Mesh[]>()
  for (const o of g.children) {
    if(o instanceof T.Group) batch(o)
    if(!(o instanceof T.Mesh)) continue
    const list=buckets.get(o.material)??[]
    list.push(o)
    buckets.set(o.material,list)
  }
  for(const [m,list] of buckets) {
    if(list.length<2)continue
    const parts=list.map(o=>{
      o.updateMatrix()
      const geo=o.geometry as T.BufferGeometry
      const moved=geo.index ? geo.toNonIndexed() : geo
      if(moved!==geo)geo.dispose()
      return moved.applyMatrix4(o.matrix)
    })
    const merged=mergeGeometries(parts,false)
    if(!merged) throw Error('Could not batch tool subassembly '+g.name)
    g.remove(...list)
    piece(g,m,merged,[0,0,0])
    parts.forEach(x=>x.dispose())
  }
}

export type PowerKit={
  tool:WorkingTool,root:T.Group,red:Mat,darkRed:Mat,nylon:Mat,rubber:Mat,slit:Mat,steel:Mat,alloy:Mat,bright:Mat,yellow:Mat,enamel:Mat,green:Mat,
  v:typeof v,half:number,grip:typeof grip,surface:typeof surface,piece:typeof piece,form:typeof form,rod:typeof rod,pipe:typeof pipe,
  turned:typeof turned,plate:typeof plate,pivot:typeof pivot,decal:typeof decal,
  screws:(pos:Point,side?:number,r?:number)=>void,vents:(x:number,y:number,z:number,n:number,s?:number,len?:number,slant?:number)=>void,
  knurl:(group:T.Group,rad:number,depth:number,z:number,n?:number)=>void,support:(z:number,a:number,scale?:number)=>void,
  battery:(x:number,y:number,z:number,rx?:number,large?:boolean)=>T.Group
}

// In an inspection copy the level can turn freely. Project the world's up
// direction onto the two vial axes without changing the held tool's state.
export function previewLevel(root:T.Object3D,orientation:T.Quaternion){
  const bubble=root.getObjectByName('Spirit bubble')!
  const {x,y,z,w}=orientation
  const incline=2*(x*y+w*z)
  bubble.position.x=T.MathUtils.clamp(incline*.18,-.023,.023)
  const vertical=T.MathUtils.clamp((1-2*(x*x+z*z))*.12,-.008,.008)
  for(const name of ['Left plumb bubble','Right plumb bubble'])root.getObjectByName(name)!.position.y=vertical
}

export function buildTool(id:string,inHand=false,owner?:T.Object3D):WorkingTool {
  const root=new T.Group()
  root.name='Operator / '+id
  const red=surface(0xbd241b,.44), darkRed=surface(0x771b18,.58)
  const nylon=surface(0x343b41), rubber=surface(0x171b1e,.81), slit=surface(0x070b0e,.92)
  const steel=surface(0xa6a7a5,.32,.82), alloy=surface(0x687078,.43,.70), bright=surface(0xd0cdc1,.26,.88)
  const yellow=surface(0xf9931d,.38), enamel=surface(0xece7da,.37), green=surface(0xade82b,.30)
  const tool:WorkingTool={root,right:grip([0,-.08,.1]),end:v(0,0,0),action:()=>{}}

  const screws=(p:Point,side=1,r=.005)=>{
    rod(root,slit,r*1.3,r*1.3,.0018,p,0,0,half,18)
    rod(root,steel,r,r,.002,[p[0]+side*.0006,p[1],p[2]],0,0,half,18)
    rod(root,nylon,r*.52,r*.52,.001,[p[0]+side*.0013,p[1],p[2]],0,0,half,6)
  }
  const vents=(x:number,y:number,z:number,n:number,s=.008,len=.04,slant=.22)=>{
    for(let i=0;i<n;i++) {
      const o=z+s*i
      form(root,slit,[.002,len,.004],[x,y,o],.001,slant)
      form(root,nylon,[.002,len,.001],[x+Math.sign(x)*.0004,y,o+.002],0,slant)
    }
  }
  const knurl=(group:T.Group, rad:number, depth:number,z:number, n=24)=>{
    for(let i=0;i<n;i++) {
      const a=i*Math.PI*2/n
      form(group,nylon,[.003,.0025,depth],[Math.sin(a)*rad,Math.cos(a)*rad,z],.0007,0,0,-a)
    }
  }
  function support(z:number, a:number, scale=1) {
    const handle=pivot(root,'Clamping band and auxiliary grip',0,0,z)
    handle.rotation.z=a
    rod(handle,alloy,.013,.013,.068,[0,-.066,0],0)
    rod(handle,rubber,.038,.033,.011,[0,-.090,0],0)
    turned(handle,rubber,[[-.215,0],[-.215,.024],[-.211,.026],[-.202,.024],[-.187,.021],[-.141,.0198],[-.116,.021],[-.104,.023],[-.098,.029],[-.092,.029],[-.092,0]],[0,0,0],0)
    for(let i=0;i<10;i++) rod(handle,nylon,.0212,.0212,.002,[0,-.123-i*.0068,0],0)
    rod(handle,red,.025,.025,.004,[0,-.207,0],0)
    handle.scale.setScalar(scale)
    tool.left=grip([Math.sin(a)*.151*scale,-Math.cos(a)*.151*scale,z],0,0,a,.021*scale,'auxiliary')
  }
  const kit:PowerKit={root,tool,red,darkRed,nylon,rubber,slit,steel,alloy,bright,yellow,enamel,green,
    v,half,grip,surface,piece,form,rod,pipe,turned,plate,pivot,decal,screws,vents,knurl,support,
    battery:(x,y,z,rx=0,large=false)=>slidePack(kit,x,y,z,rx,large)}
  switch(id) {
    case 'mason': brickHammer(kit);break
    case 'hammer': hammer18(kit);break
    case 'driver':
    case 'drill': drill18(kit,id==='drill');break
    case 'grinder': grinder18(kit);break
    case 'db': {
      const cabinet=dbModel()
      cabinet.position.z=.100
      root.add(cabinet)
      tool.right=grip([.221,-.018,.079],0,0,0,.016,'auxiliary')
      tool.left=grip([-.221,-.018,.079],0,0,0,.016,'auxiliary')
      tool.action=s=>{root.visible=!s.placed}
      break
    }
    case 'box': {
      // Carry the same mouldings used at installation. The tool origin is the
      // rear bearing face, 35 mm behind the installed wall datum.
      const wall=initialPlan.walls[0]
      const casing=(gang:1|2)=>{
        const outlet={wall:wall.id,x:0,y:0,gang}
        const model=install(outlet,{cover:true,
          placed:true,angle:0,mortar:0,wet:0,pipe:false,bent:false,cut:false,secured:false
        },wall)
        model.position.z=.035
        model.visible=gang===1
        root.add(model)
        return {model,gripX:widthOf(outlet)*.5+.012}
      }
      const single=casing(1),double=casing(2)
      tool.right=grip([single.gripX,-.004,.012],0,0,0,.018,'auxiliary')
      tool.action=s=>{
        root.visible=!s.placed
        single.model.visible=s.gang!==2
        double.model.visible=s.gang===2
        tool.right.p.x=s.gang===2?double.gripX:single.gripX
      }
      break
    }
    case 'spray': {
      const paint=surface(0xfc7324,.39)
      turned(root,steel,[[-.215,0],[-.215,.032],[-.214,.034],[-.211,.034],[-.208,.033],[-.046,.033],[-.043,.034],[-.04,.034],[-.039,.032],[-.034,.031],[-.026,.022],[-.025,.015],[-.022,.014],[-.022,.011],[-.023,0]],[0,0,.015],0)
      rod(root,nylon,.0334,.0334,.156,[0,-.126,.015],0)
      for(const [y,l] of [[-.19,.022],[-.06,.021],[-.08,.005]]) rod(root,paint,.0336,.0336,l,[0,y,.015],0)
      rod(root,enamel,.004,.004,.02,[0,-.016,.015],0)
      const cap=pivot(root,'Atomiser')
      rod(cap,paint,.014,.014,.018,[0,0,.015],0)
      rod(cap,slit,.0028,.0028,.003,[0,0,.0015])
      for(let i=-3;i<=3;i++) form(cap,darkRed,[.019,.001,.001],[0,.009,.015+i*.002],0)
      decal(root,'MARK','SITE  /  400',.034,.022,[0,-.094,.0485],0,0)
      tool.right=grip([0,-.060,.015],0,0,0,.0335)
      tool.action=(s,k)=>{
        paint.color.set(s.sprayColor??0xfc7324)
        cap.position.y=-.004*k
        tool.end.y=cap.position.y
      }
      break
    }
    case 'hose': {
      turned(root,nylon,[[0,.003],[0,.023],[.005,.028],[.031,.028],[.046,.021],[.079,.015],[.116,.018],[.126,.026],[.144,.027],[.15,.019],[.151,0]])
      rod(root,yellow,.027,.027,.018,[0,0,.019])
      rod(root,slit,.008,.008,.004,[0,0,.002])
      knurl(root,.028,.023,.021,18)
      form(root,nylon,[.042,.157,.046],[0,-.060,.127],.017,-.12)
      form(root,rubber,[.043,.103,.044],[0,-.074,.129],.016,-.12)
      const trigger=pivot(root,'Flow lever',0,-.017,.107)
      form(trigger,yellow,[.022,.085,.014],[0,-.037,-.016],.005,.3)
      rod(root,alloy,.015,.015,.037,[0,-.147,.135],0)
      rod(root,yellow,.022,.022,.042,[0,-.17,.135],0)
      for(let i=0;i<6;i++)rod(root,rubber,.019,.019,.003,[0,-.19-.005*i,.135],0)
      const tail=pipe(root,surface(0x406d59),[[0,-.211,.135],[.01,-.33,.15],[-.05,-.51,.18],[-.25,-.67,.45]],.011)
      tail.name='Hose · supply line'
      const collar=pivot(root,'Hose · free coupling',-.25,-.67,.45)
      collar.quaternion.setFromUnitVectors(v(0,1,0),v(-.20,-.16,.27).normalize())
      rod(collar,rubber,.014,.013,.024,[0,-.008,0],0)
      rod(collar,yellow,.018,.018,.023,[0,.009,0],0)
      rod(collar,steel,.012,.014,.009,[0,.025,0],0)
      rod(collar,slit,.009,.009,.001,[0,.0296,0],0)
      tool.right=grip([0,-.074,.129],-.12,0,0,.0215)
      tool.action=(_,k)=>{trigger.rotation.x=-.30*k}
      break
    }
    case 'level': {
      const fluid=surface(0xbde525,.34,0),glass=surface(0xeaffd1,.12,0)
      fluid.transparent=glass.transparent=true
      fluid.depthWrite=glass.depthWrite=false
      fluid.opacity=.46;glass.opacity=.16
      fluid.side=T.DoubleSide
      const air=surface(0xfaffdf,.15,0)
      // Darker grazing angles outline the meniscus through the tinted liquid.
      finishes.set(air,{kind:'bubble'})
      air.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
          float facingAir=abs(dot(normal,geometryViewDir));
          outgoingLight=mix(vec3(.045,.061,.012),outgoingLight,smoothstep(.04,.58,facingAir));
          #include <opaque_fragment>`)
      }
      const bubble=pivot(root,'Spirit bubble',0,.002,.018)
      piece(bubble,air,new T.CapsuleGeometry(.0053,.0068,12,40),[0,0,0],0,0,half)
      // Thin rings leave the bore open even when looking down the vial.
      const vial=(x:number,r:number,length:number,mark:number)=>{
        const horizontal=x===0
        const turn=horizontal?half:0
        rod(root,fluid,r-.001,r-.001,length,[x,0,.018],0,0,turn,64)
        rod(root,glass,r,r,length,[x,0,.018],0,0,turn,64)
        for(const offset of [-mark,mark]){
          const at:Point=horizontal?[offset,0,.018]:[x,offset,.018]
          piece(root,slit,new T.TorusGeometry(r+.00005,.00049,10,64),at,horizontal?0:half,turn)
        }
      }
      vial(0,.01,.075,.011)
      form(root,red,[.455,.011,.036],[0,-.021,.018],.002)
      form(root,bright,[.435,.002,.034],[0,-.027,.018],.0004)
      for (const sign of [-1,1]) {
        // Upper sight opening over the horizontal vial.
        form(root,red,[.1925,.011,.036],[sign*.13125,.021,.018],.002)
        form(root,bright,[.1825,.002,.034],[sign*.12625,.027,.018],.0004)
        form(root,rubber,[.020,.056,.039],[sign*.225,0,.018],.004)
        form(root,red,[.129,.033,.026],[sign*.107,0,.018],.001)
        form(root,nylon,[.015,.034,.031],[sign*.207,0,.018],.001)
        form(root,nylon,[.009,.034,.032],[sign*.04,0,.018],.002)
        vial(sign*.185,.009,.032,.007)
        const plumb=pivot(root,sign<0?'Left plumb bubble':'Right plumb bubble',sign*.185,.008,.018)
        piece(plumb,air,new T.CapsuleGeometry(.00435,.0028,10,32),[0,0,0])
      }
      decal(root,'AXIS','ALU   /   450',.068,.022,[-.10,0,.0314],0,0,0,'#a81518')
      tool.right=grip([.135,0,.018],0,0,half,.024,'auxiliary')
      tool.left=grip([-.135,0,.018],0,0,-half,.024,'auxiliary')
      tool.action=s=>{bubble.position.x=T.MathUtils.clamp((s.level??s.roll)*.18,-.023,.023)}
      break
    }
    case 'pvc': {
      // The midpoint of the wall-facing tangent is the placement contact.
      // Match the open 20 mm section and 1.75 mm wall of the installed run.
      const radius=.010, bore=radius-.00175, span=stockLength/2
      const conduit=pivot(root,'3 m PVC-U · 20 mm',0,0,radius)
      conduit.rotation.z=-half
      tool.stock=conduit
      tool.action=s=>{
        const length=s.seat?.length??stockLength
        // Short offcuts are already visible in the chase. Avoid showing a
        // second piece suspended between two hands wider than the offcut.
        conduit.visible=length>=.32
        conduit.scale.y=Math.min(stockLength,length)/stockLength
      }
      const pvc=surface(0xdcdfe0,.39,0)
      pvc.vertexColors=true
      // A single continuous profile folds around both saw cuts and returns
      // through the bore. Neither end is capped, even deep inside the tube.
      const section=[
        [-span+.00018,radius-.0002],[-span+.00024,radius-.00007],
        [-span+.00038,radius],...Array.from({length:29},(_,i)=>[-span+(i+1)*.1,radius]),[span-.00038,radius],
        [span-.00024,radius-.00007],[span-.00018,radius-.0002],
        [span-.00018,bore+.00014],[span-.00024,bore+.00004],[span-.00035,bore],
        [span-.004,bore],[span-.021,bore],[0,bore],
        [-span+.021,bore],[-span+.004,bore],[-span+.00035,bore],
        [-span+.00024,bore+.00004],[-span+.00018,bore+.00014],
        [-span+.00018,radius-.0002]
      ]
      const part=turned(conduit,pvc,section,[0,0,0],0,72)
      const geo=part.geometry, pos=geo.getAttribute('position'), uv=geo.getAttribute('uv')
      const colors=new T.BufferAttribute(new Float32Array(pos.count*3),3)
      for(let i=0;i<pos.count;i++) {
        const x=pos.getY(i), r=Math.hypot(pos.getX(i),pos.getZ(i))
        const angle=Math.atan2(pos.getX(i),pos.getZ(i))
        if(Math.abs(x)>span-.001) {
          const cut=.000086*Math.cos(angle+.6*Math.sign(x))+.000021*Math.sin(angle*15)
          pos.setY(i,x+cut)
        }
        const inside=r<bore+.0001
        const shade=inside?.065+.54*Math.exp((Math.abs(x)-span)/.007):r<radius-.0001?1.12:1
        colors.setXYZ(i,shade,shade,shade)
        // Wrap the printing around the cylinder. Put the UV seam against
        // the wall, so the operator always sees the full diameter marking.
        uv.setXY(i,inside?0:pos.getY(i)/.5+.5,1-uv.getX(i))
      }
      geo.setAttribute('color',colors)
      part.rotation.y=Math.PI
      // Fine longitudinal witness lines left by the extrusion die.
      const bead=surface(0xdfe2e3,.31,0)
      for (const a of [-1.12,1.12]) {
        const r=radius-.000035
        rod(conduit,bead,.00008,.00008,2*span-.001,[r*Math.sin(a),0,r*Math.cos(a)],0,0,0,8)
      }
      if(typeof document!=='undefined') {
        const c=document.createElement('canvas')
        c.width=2048;c.height=322
        const g=c.getContext('2d')!
        g.fillStyle='#fff'
        g.fillRect(0,0,c.width,c.height)
        g.fillStyle='#344d5b'
        g.textAlign='center'
        g.textBaseline='middle'
        g.font='bold 30px monospace'
        g.fillText('PVC-U   Ø20 × 1.75 mm   3 m',1024,161)
        g.fillStyle='#8296a0'
        for(const x of [70,88,1960,1978]) g.fillRect(x-3,0,6,c.height)
        for(const y of [134,187]) g.fillRect(703,y,642,2)
        const map=new T.CanvasTexture(c)
        map.colorSpace=T.SRGBColorSpace
        map.anisotropy=8
        map.wrapS=T.RepeatWrapping
        pvc.map=map
      }
      tool.right=grip([.127,0,radius],0,0,-half,radius,'auxiliary')
      tool.left=grip([-.127,0,radius],0,0,-half,radius,'auxiliary')
      break
    }
    case 'spring': bendingSpring(kit,inHand);break
    case 'cutter': pipeShears(kit);break
    case 'trowel': brickTrowel(kit);break
    case 'tape': {
      form(root,rubber,[.079,.079,.049],[0,.015,.03],.020)
      form(root,yellow,[.074,.069,.052],[0,.018,.03],.018)
      rod(root,nylon,.028,.028,.056,[0,.018,.029])
      form(root,red,[.03,.009,.027],[0,.053,.029],.003)
      decal(root,'5 m','STEEL',.033,.022,[0,.018,.0573],0,0)
      const strip=pivot(root,'Tape slide',-.02,-.016,.03)
      form(strip,yellow,[.23,.002,.019],[-.115,0,0],0)
      form(strip,steel,[.006,.017,.021],[-.23,-.007,0],.001)
      for(let i=1;i<46;i++)form(strip,slit,[.0007,.0004,i%2?.004:.010],[-i*.005,.0013,.005],0)
      tool.right=grip([.008,.014,.030],0,0,0,.031)
      tool.action=(_,k)=>{strip.scale.x=.13+.87*k;tool.end.set(-.02-.23*strip.scale.x,-.016,.03)}
      break
    }
    case 'shovel': siteShovel(kit);break
    default: throw Error('No held tool model for '+id)
  }
  // Rotation about the actual spindle leaves the hand centre on the
  // handle. A side handle, a D crossbar and a shaft need different rolls.
  const roll:Record<string,[number,number?]>={
    spring:[.43,-.38],cutter:[.035],spray:[.08],hammer:[-.25,-.13],mason:[-.1],
    db:[-.35,.35],box:[-.205],level:[-.85,.85],trowel:[-2.65],hose:[.19],tape:[.03],
    drill:[-.08],driver:[-.11],shovel:[-1.26,-1.23],grinder:[2.35,.68],pvc:[.34,.73]
  }
  const up=new T.Vector3(0,1,0),[right,left=0]=roll[id]
  tool.right.q.multiply(new T.Quaternion().setFromAxisAngle(up,right))
  tool.left?.q.multiply(new T.Quaternion().setFromAxisAngle(up,left))
  batch(root)
  finishTool(root,id,owner)
  root.traverse(o=>{
    if(o instanceof T.Mesh) {
      o.castShadow=id!=='level'||!o.material.transparent
      o.receiveShadow=true
      o.raycast=()=>{}
    }
  })
  return tool
}
