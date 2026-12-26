import * as T from 'three'
import {install} from './installation'
import {initialPlan,widthOf} from './plan'
import {sideHandleAngle,type HammerContact} from './contact'
import {shovelLoad} from './shovel-load'
import {clod} from './slurry'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Metres. The bit, blade or nozzle marks the origin. +Z points toward the operator.
// For grips, local +Y runs up the handle and +Z exits toward the heel of the hand.
export type ToolInput = {
  sand?:boolean,dig?:number,tipOut?:number,wallDistance?:number,
  seat?:{roll:number,progress:number}, contactPose?:HammerContact, tool: string, moving: number, crouch: number, use: boolean, pulse: number,
  distance: number, time: number, charge: number, grounded: boolean, tilt: number, roll: number,
  bladeWidth?: number, pointed?: boolean, sprayColor?: string|number, level?: number, placed?:boolean, gang?:1|2, loaded?:boolean, flick?:number, windup?:number
}
export type Grip = { p:T.Vector3, q:T.Quaternion, pose:'rear'|'auxiliary', thickness:number }
export interface WorkingTool {
  root:T.Group
  right:Grip
  left?:Grip
  action:(s:ToolInput, squeeze:number)=>void
  end:T.Vector3
}

type Point = [number,number,number]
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

export function buildTool(id:string,articulatedLead=false):WorkingTool {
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
  switch(id) {
    case 'hammer': {
      // SDS breaker. A parallel anti-vibration cradle isolates the rear grip.
      const bit=pivot(root,'Indexable SDS shank')
      const blade=pivot(bit,'Flared cutting edge')
      const point=pivot(bit,'Point chisel')
      plate(blade,alloy,[[-.025,0],[.025,0],[.025,.012],[.009,.070],[-.009,.070],[-.025,.012]],.008,[0,0,0],half)
      plate(blade,bright,[[0,0],[.010,.004],[.010,-.004]],.05,[0,0,.001],0,-half,0,0)
      rod(point,alloy,.010,.0001,.071,[0,0,.0355])
      rod(bit,alloy,.010,.009,.256,[0,0,.188],half,0,0,32)
      rod(bit,steel,.011,.010,.032,[0,0,.29])
      turned(root,rubber,[[.294,.010],[.294,.027],[.30,.034],[.31,.034],[.312,.032],[.315,.032],[.317,.034],[.327,.034],[.334,.042],[.371,.042],[.377,.036],[.38,.034]])
      knurl(root,.042,.030,.351,32)
      rod(root,steel,.035,.035,.013,[0,0,.379])
      turned(root,nylon,[[.383,.034],[.388,.043],[.397,.046],[.475,.048],[.483,.055],[.508,.055],[.517,.049]])
      rod(root,alloy,.048,.048,.025,[0,0,.409])
      for(const z of [.392,.421,.434,.446,.458,.47,.483]) rod(root,rubber,.049,.049,.004,[0,0,z])
      support(.409,sideHandleAngle)
      // Tapered magnesium gear housing, offset drive motor and split seam.
      form(root,nylon,[.108,.118,.169],[0,-.009,.535],.035)
      form(root,rubber,[.102,.125,.116],[0,-.016,.512],.026)
      form(root,red,[.113,.194,.151],[0,-.044,.575],.031)
      form(root,red,[.110,.101,.117],[0,-.113,.556],.023,-.14)
      form(root,rubber,[.104,.026,.109],[0,-.16,.551],.011,-.14)
      form(root,darkRed,[.004,.003,.11],[0,.052,.575],.001)
      form(root,nylon,[.089,.012,.054],[0,.054,.557],.005)
      rod(root,rubber,.025,.026,.009,[0,.063,.563],0)
      rod(root,red,.018,.018,.004,[0,.069,.563],0)
      form(root,nylon,[.012,.013,.042],[0,.075,.563],.003,0,.47)
      for(let i=-2;i<3;i++) {
        const a=i*.46
        form(root,enamel,[.002,.001,.005],[Math.sin(a)*.031,.061,.563-Math.cos(a)*.031],0,0,-a)
      }
      for(const side of [-1,1]) {
        vents(side*.0566,-.084,.546,8,.009,.037,-.35)
        for(const z of [.533,.614]) for(const y of [.021,-.11]) screws([side*.0566,y,z],side)
        decal(root,'FERRUM','HX 56   /   SDS  •  MAX',.109,.033,[side*.0567,-.018,.574],0,side*half,0,'#841711')
        form(root,nylon,[.006,.022,.091],[side*.053,-.129,.56],.003,-.12)
      }
      const cradle=pivot(root,'Isolated D frame')
      for(const y of [.003,-.133]) {
        form(cradle,rubber,[.063,.052,.046],[0,y,.647],.015)
        form(cradle,red,[.057,.042,.105],[0,y,.683],.016)
        for(let i=0;i<3;i++) form(cradle,nylon,[.061,.046,.004],[0,y,.648+.008*i],.001)
      }
      form(cradle,nylon,[.046,.162,.051],[0,-.064,.714],.020,-.06)
      form(cradle,rubber,[.043,.135,.049],[0,-.065,.719],.019,-.06)
      for(let i=0;i<6;i++) form(cradle,nylon,[.033,.003,.006],[0,-.043-i*.011,.741+i*.0006],.001)
      const trigger=pivot(root,'Percussion switch',0,-.021,.693)
      form(trigger,rubber,[.026,.061,.019],[0,-.025,-.009],.006)
      rod(root,red,.006,.006,.061,[0,.002,.711],0,0,half)
      rod(root,rubber,.013,.011,.049,[0,-.171,.712],0)
      if(!articulatedLead)pipe(root,rubber,[[0,-.184,.712],[.006,-.28,.725],[-.016,-.43,.702],[.003,-.67,.65]],.006)
      decal(root,'HX 56','ACTIVE  /  DAMPING',.044,.022,[0,.0244,.685],-half,0)
      tool.right=grip([0,-.065,.713],-.06,0,0,.022,'auxiliary')
      tool.action=(s,k)=>{
        const travel=.0015*k*(1-s.pulse)
        bit.position.z=travel
        bit.rotation.z=s.roll
        blade.scale.x=T.MathUtils.clamp((s.bladeWidth??.05)/.05,.15,1.8)
        blade.visible=!s.pointed
        point.visible=!blade.visible
        tool.end.z=travel
        trigger.rotation.x=-.19*k
        cradle.position.z=0
        tool.right.p.z=.713+cradle.position.z
      }
      break
    }
    case 'driver':
    case 'drill': {
      const drill=id==='drill'
      const l=drill?.16:.085
      const spin=pivot(root,'Chuck and cutting flutes')
      if(drill) {
        rod(spin,steel,.0045,.0045,l,[0,0,l*.5])
        for(let j=0;j<2;j++) {
          const points:Point[]=[]
          for(let i=0;i<=200;i++) {
            const a=.31*i+Math.PI*j
            points.push([.0045*Math.sin(a),.0045*Math.cos(a),.004+i*.0006])
          }
          pipe(spin,alloy,points,.0015,200)
        }
        form(spin,bright,[.012,.004,.005],[0,0,.0025],.0003)
      } else {
        rod(spin,alloy,.0037,.0037,l,[0,0,l/2],half,0,0,6)
        rod(spin,bright,.0029,.0006,.009,[0,0,.0045],half,0,0,4)
        rod(spin,red,.006,.006,.021,[0,0,.05])
      }
      const back=l+(drill?.164:.116)
      turned(spin,alloy,[[l,.005],[l,.014],[l+.01,.018],[l+.015,.021],[l+.036,.021],[l+.044,.026],[l+.046,.026],[l+.046,0]])
      knurl(spin,.021,.022,l+.027)
      if(drill) {
        rod(root,nylon,.03,.03,.038,[0,0,l+.063])
        knurl(root,.030,.025,l+.063,20)
        rod(root,bright,.031,.031,.004,[0,0,l+.08])
      }
      form(root,red,[.073,.086,.11],[0,-.006,back-.032],.028)
      form(root,nylon,[.075,.07,.032],[0,0,back+.013],.016)
      rod(root,rubber,.031,.031,.01,[0,0,back+.031])
      rod(root,nylon,.023,.023,.006,[0,0,back+.039])
      for(let i=0;i<7;i++) form(root,slit,[.029,.002,.003],[0,(i-3)*.005,back+.042],.0004)
      form(root,red,[.044,.143,.055],[0,-.093,back-.018],.014,-.12)
      form(root,rubber,[.045,.102,.049],[0,-.096,back-.012],.016,-.12)
      form(root,nylon,[.035,.011,.03],[0,.037,back-.043],.004)
      const trigger=pivot(root,'Speed trigger',0,-.039,back-.046)
      form(trigger,rubber,[.029,.037,.018],[0,-.013,-.009],.005)
      for(const side of [-1,1]) {
        vents(side*.0365,.006,back-.025,4,.006,.019,-.22)
        screws([side*.0365,-.023,back-.014],side,.003)
        decal(root,drill?'D 18':'ID 18',drill?'TWIN  /  SPEED':'IMPACT',.047,.019,[side*.0366,-.005,back-.052],0,side*half,0,'#9b2218')
      }
      form(root,red,[.074,.039,.096],[0,-.161,back-.022],.014)
      form(root,nylon,[.079,.054,.115],[0,-.194,back-.023],.007)
      form(root,rubber,[.082,.013,.118],[0,-.217,back-.023],.004)
      form(root,darkRed,[.062,.018,.008],[0,-.183,back+.034],.004)
      for(let i=0;i<4;i++)form(root,green,[.008,.003,.002],[i*.011-.0165,-.18,back+.038],0)
      tool.right=grip([0,-.086,back-.016],-.12)
      tool.action=(s,k)=>{spin.rotation.z=s.time*46*k;trigger.position.z=back-.046+.008*k}
      break
    }
    case 'grinder': {
      const spin=pivot(root,'Abrasive wheel',0,0,.0625)
      rod(spin,nylon,.0625,.0625,.004,[0,0,0],0,0,half,64)
      rod(spin,red,.038,.038,.005,[0,0,0],0,0,half)
      rod(spin,steel,.018,.018,.02,[0,0,0],0,0,half)
      for(let j=0;j<4;j++) rod(spin,slit,.003,.003,.021,[0,Math.sin(j*half)*.012,Math.cos(j*half)*.012],0,0,half)
      const shroud=new T.CylinderGeometry(.067,.067,.035,50,1,true,-half,Math.PI)
      const guard=nylon.clone()
      guard.side=T.DoubleSide
      piece(root,guard,shroud,[0,0,.063],0,0,half)
      form(root,alloy,[.058,.064,.082],[.041,0,.084],.017)
      rod(root,red,.032,.031,.15,[.041,0,.184])
      rod(root,rubber,.029,.03,.106,[.041,0,.303])
      rod(root,nylon,.032,.032,.026,[.041,0,.358])
      for(let i=0;i<8;i++)rod(root,nylon,.030,.030,.002,[.041,0,.266+i*.01])
      form(root,slit,[.027,.013,.036],[.041,.029,.214],.004)
      decal(root,'FERRUM','AG 125  /  CUT',.089,.020,[.041,.032,.16],-half,0,half)
      support(.132,-1.16,.86)
      tool.right=grip([.041,0,.30],-half,0,0,.029)
      tool.action=(s,k)=>{spin.rotation.x=s.time*97*k}
      break
    }
    case 'box': {
      // Carry the same mouldings used at installation. The tool origin is the
      // rear bearing face, 35 mm behind the installed wall datum.
      const wall=initialPlan.walls[0]
      const casing=(gang:1|2)=>{
        const outlet={wall:wall.id,x:0,y:0,gang}
        const model=install(outlet,{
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
      pipe(root,surface(0x406d59),[[0,-.211,.135],[.01,-.33,.15],[-.05,-.51,.18],[-.25,-.67,.45]],.011)
      tool.right=grip([0,-.074,.129],-.12,0,0,.0215)
      tool.action=(_,k)=>{trigger.rotation.x=-.30*k}
      break
    }
    case 'level': {
      const bubble=pivot(root,'Spirit bubble',0,0,.019)
      form(root,bright,[.020,.010,.012],[0,0,0],.0049)
      for (const sign of [-1,1]) {
        form(root,red,[.455,.011,.036],[0,sign*.021,.018],.002)
        form(root,bright,[.435,.002,.034],[0,sign*.027,.018],.0004)
        form(root,rubber,[.020,.056,.039],[sign*.225,0,.018],.004)
        form(root,red,[.129,.033,.026],[sign*.107,0,.018],.001)
        form(root,nylon,[.015,.034,.031],[sign*.207,0,.018],.001)
        form(root,nylon,[.009,.034,.032],[sign*.04,0,.018],.002)
        rod(root,green,.009,.009,.032,[sign*.185,0,.018],0)
        for(const offset of [-.007,.007]) rod(root,slit,.0092,.0092,.001,[sign*.185,offset,.018],0)
        rod(root,slit,.0103,.0103,.0014,[sign*.011,0,.018],0,0,half)
      }
      const tube=green.clone()
      tube.transparent=true;tube.opacity=.79;tube.depthWrite=false
      rod(root,tube,.010,.010,.075,[0,0,.018],0,0,half)
      decal(root,'AXIS','ALU   /   450',.068,.022,[-.10,0,.0314],0,0,0,'#a81518')
      tool.right=grip([.135,0,.018],0,0,half,.024,'auxiliary')
      tool.left=grip([-.135,0,.018],0,0,-half,.024,'auxiliary')
      tool.action=s=>{bubble.position.x=T.MathUtils.clamp((s.level??s.roll)*.18,-.023,.023)}
      break
    }
    case 'pvc': {
      // The midpoint of the wall-facing tangent is the placement contact.
      // Match the open 20 mm section and 1.75 mm wall of the installed run.
      const radius=.010, bore=radius-.00175, span=.2
      const conduit=pivot(root,'Cut PVC-U · 20 mm',0,0,radius)
      conduit.rotation.z=-half
      const pvc=surface(0xdcdfe0,.39,0)
      pvc.vertexColors=true
      // A single continuous profile folds around both saw cuts and returns
      // through the bore. Neither end is capped, even deep inside the tube.
      const section=[
        [-span+.00018,radius-.0002],[-span+.00024,radius-.00007],
        [-span+.00038,radius],[span-.00038,radius],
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
        uv.setXY(i,inside?0:(pos.getY(i)+span)/(2*span),1-uv.getX(i))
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
        g.fillText('PVC-U   Ø20 × 1.75 mm',1024,161)
        g.fillStyle='#8296a0'
        for(const x of [70,88,1960,1978]) g.fillRect(x-3,0,6,c.height)
        for(const y of [134,187]) g.fillRect(739,y,570,2)
        const map=new T.CanvasTexture(c)
        map.colorSpace=T.SRGBColorSpace
        map.anisotropy=8
        pvc.map=map
      }
      tool.right=grip([.127,0,radius],0,0,-half,radius,'auxiliary')
      tool.left=grip([-.127,0,radius],0,0,-half,radius,'auxiliary')
      break
    }
    case 'spring': {
      const points:Point[]=[]
      // A close wound helix follows the bent spine. Each turn is in its
      // local normal and binormal plane rather than a stack of floating rings.
      const path=new T.CatmullRomCurve3([v(-.098,-.18,.043),v(-.112,-.014,.01),v(-.056,.055,0),v(.018,.014,.018),v(.024,-.188,.07)])
      const n=197*10
      const frames=path.computeFrenetFrames(n,false)
      for(let i=0;i<=n;i++) {
        const a=i*.2*Math.PI
        const pt=path.getPointAt(i/n).addScaledVector(frames.normals[i],.0065*Math.sin(a)).addScaledVector(frames.binormals[i],.0065*Math.cos(a))
        points.push([pt.x,pt.y,pt.z])
      }
      pipe(root,steel,points,.00135,n)
      piece(root,alloy,new T.TorusGeometry(.009,.0015,8,32),[.024,-.197,.07])
      rod(root,alloy,.007,.004,.021,[-.098,-.185,.043],0)
      tool.right=grip([.02784,-.101,.04825],-.243,0,-.065,.00785)
      tool.left=grip([-.11249,-.086,.02391],-.20,0,.141,.00785)
      break
    }
    case 'cutter': {
      // V blade and opposing rounded anvil share the same steel pivot.
      const jaw=pivot(root,'Blade pivot',0,-.035,.010)
      plate(root,steel,[[-.022,-.025],[-.036,-.006],[-.034,.024],[-.023,.034],[.021,.034],[.023,.021],[-.010,.021],[-.019,.011],[-.019,-.006],[.018,-.029],[.017,-.052],[-.017,-.052]],.015,[0,0,.010])
      plate(jaw,bright,[[-.011,-.012],[-.018,.027],[-.003,.047],[.022,.031],[.012,-.015]],.004,[0,0,.011])
      plate(jaw,alloy,[[-.010,-.050],[-.010,.001],[.009,.003],[.016,-.046]],.011,[0,0,0])
      form(jaw,red,[.021,.107,.023],[.015,-.089,0],.009,0,0,.05)
      form(root,red,[.022,.125,.026],[-.021,-.099,.010],.009,0,0,-.075)
      rod(root,alloy,.010,.010,.026,[0,-.035,.010])
      rod(root,steel,.006,.006,.03,[0,-.035,.010],half,0,0,6)
      tool.right=grip([.004,-.105,.01],0,0,.048,.025)
      tool.action=(_,k)=>{jaw.rotation.z=.20-.275*k;tool.right.p.x=.004-.010*k}
      break
    }
    case 'trowel': {
      plate(root,steel,[[0,0],[.035,.090],[.043,.135],[.036,.15],[-.036,.15],[-.043,.135],[-.035,.09]],.002,[0,0,0],half)
      pipe(root,alloy,[[0,.004,.086],[0,.009,.123],[0,.038,.145],[0,.042,.175]],.006)
      rod(root,bright,.015,.016,.016,[0,.042,.177])
      turned(root,surface(0x935736,.52),[[.183,.013],[.189,.016],[.2,.015],[.234,.019],[.263,.018],[.288,.014],[.294,.017],[.301,.014],[.303,0]],[0,.042,0])
      rod(root,alloy,.013,.013,.004,[0,.042,.302])
      const mix=pivot(root,'Wet mortar',0,.01,.085)
      const mound=clod()
      mix.add(mound)
      tool.action=s=>{
        mix.visible=!!s.loaded
        const slide=T.MathUtils.smoothstep(s.flick??-1,.086,.146)
        mix.position.set(.024*slide,.012,.09-.028*slide)
        mix.rotation.x=-.12*slide
        mix.scale.set(1.05+.28*slide,.82+.16*slide,1.36-.4*slide)
        tool.end.copy(mix.position)
      }
      tool.right=grip([0,.042,.242],-half,0,0,.018,'auxiliary')
      break
    }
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
    case 'shovel': {
      const axis=.028,bar=1.031,hand=.61,shaftRadius=.018,barRadius=.019
      // Form the rolled cheeks, rear step, flutes and tapered socket seat
      // from one pressed steel sheet. Its ground edge stays at the tool tip.
      const blade=new T.BufferGeometry(),skin=surface(0xffffff,.42,.71)
      const xyz:number[]=[],colour:number[]=[],tris:number[]=[]
      const cols=64,rows=36,stride=cols+1,layer=stride*(rows+1)
      const smooth=T.MathUtils.smoothstep,gauss=(x:number)=>Math.exp(-x*x)
      const shade=new T.Color(),worn=new T.Color(0xd0cec4)
      function quad(a:number,b:number,c:number,d:number){tris.push(a,b,c,a,c,d)}
      for(const face of [0,1])for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
        const u=2*i/cols-1,t=j/rows,a=Math.abs(u),lip=smooth(a,.80,1)
        const edge=smooth(t,0,.30),rear=smooth(t,.72,1)
        const x=u*(.106-.006*rear),z=t*.251+.008*a**6*(1-t)-.014*rear*a**8
        const scoop=(.008*u*u+.035*lip)*edge+.012*rear
        const ridge=.025*smooth(t,.46,.86)*gauss(u/.18)
        const flutes=.0038*gauss((a-.49)/.076)*smooth(t,.18,.4)*(1-rear)
        xyz.push(x,scoop+ridge+flutes-face*(.0008+.002*smooth(t,0,.056)),z)
        const wear=(1-smooth(t,0,.105))*.74+lip*.14
        shade.setHex(0x697077).lerp(worn,wear)
        shade.multiplyScalar(.96+.076*Math.sin(i*42+j*.23)+.035*Math.cos(i*13.4-j*.77))
        colour.push(shade.r,shade.g,shade.b)
        const k=face*layer+j*stride+i
        if(i&&j){
          if(face)quad(k-stride-1,k-stride,k,k-1)
          else quad(k-stride-1,k-1,k,k-stride)
        }
        if(face)continue
        if(!j&&i)quad(k-1,k,k+layer,k-1+layer)
        if(j===rows&&i)quad(k,k-1,k-1+layer,k+layer)
        if(!i&&j)quad(k,k-stride,k-stride+layer,k+layer)
        if(i===cols&&j)quad(k-stride,k,k+layer,k-stride+layer)
      }
      blade.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
      blade.setAttribute('color',new T.Float32BufferAttribute(colour,3))
      blade.setIndex(tris);blade.computeVertexNormals();skin.vertexColors=true
      piece(root,skin,blade,[0,0,0])
      turned(root,alloy,[[.184,0],[.19,.011],[.215,.020],[.242,.023],[.274,.022],
        [.332,.020],[.337,.021],[.34,.021],[.341,.017]],[0,axis,0])
      for(const side of [-1,1]){
        form(root,steel,[.064,.009,.024],[side*.053,.014,.243],.004)
        for(let i=0;i<5;i++)form(root,alloy,[.003,.002,.018],[side*(.032+i*.010),.018,.243],.0008)
      }
      // Sealed ash. Grain follows the length of the shaft and darkens
      // where it meets the collars. Keep a constant radius under the hand.
      const ash=surface(0xffffff,.64,.015),wood=new T.CylinderGeometry(shaftRadius,shaftRadius,.56,72,48)
      const pos=wood.getAttribute('position'),grain=new T.BufferAttribute(new Float32Array(pos.count*3),3)
      for(let i=0;i<pos.count;i++){
        const theta=Math.atan2(pos.getX(i),pos.getZ(i)),y=pos.getY(i)
        const line=theta+.023*Math.sin(y*12+theta*2)+.014*Math.sin(y*19+theta*4)
        shade.setHex(0xb07d4f).multiplyScalar((1+.10*Math.sin(26*line)+.068*Math.cos(45*line)+.08*Math.sin(9*line))*
          (1-.32*smooth(Math.abs(y),.226,.271)))
        grain.setXYZ(i,shade.r,shade.g,shade.b)
      }
      wood.setAttribute('color',grain);ash.vertexColors=true
      piece(root,ash,wood,[0,axis,hand],half)
      turned(root,red,[[.86,.017],[.861,.021],[.865,.022],[.891,.022],[.908,.019],[.915,.012],[.916,0]],[0,axis,0])
      for(const z of [.303,.88]){
        rod(root,nylon,.007,.007,.045,[0,axis,z],0)
        rod(root,steel,.005,.005,.046,[0,axis,z],0)
      }
      // Open D yoke: the crossbar is its own straight spindle. No spline
      // spans the finger opening or bulges through the grip centre.
      for(const s of [-1,1]){
        pipe(root,red,[[s*.006,axis,.897],[s*.022,axis,.918],[s*.064,axis,.949],
          [s*.078,axis,.976],[s*.078,axis,bar]],.012,24)
        rod(root,red,.020,.020,.023,[s*.077,axis,bar],0,0,half)
        rod(root,darkRed,.014,.014,.002,[s*.089,axis,bar],0,0,half)
        rod(root,steel,.006,.006,.002,[s*.090,axis,bar],0,0,half)
        for(const x of [.054,.058,.062])rod(root,nylon,.0194,.0194,.0016,[s*x,axis,bar],0,0,half)
      }
      rod(root,rubber,barRadius,barRadius,.136,[0,axis,bar],0,0,half,48)
      tool.right=grip([0,axis,bar],0,0,-half,barRadius)
      tool.left=grip([0,axis,.668],-half,0,0,shaftRadius)
      const sand=shovelLoad()
      root.add(sand)
      tool.action=s=>{
        const load=s.dig??0,tip=s.tipOut??0
        const amount=tip>0?1-T.MathUtils.smoothstep(tip,.31,.60):
          load>0?T.MathUtils.smoothstep(load,.28,.54):s.sand?1:0
        sand.visible=amount>.01
        sand.scale.set(.73+amount*.27,Math.max(.01,amount),.7+.3*amount)
        sand.position.z=tip?-.082*(1-amount):.04*(1-amount)
      }
      break
    }
    default: throw Error('No held tool model for '+id)
  }
  // Rotation about the actual spindle leaves the hand centre on the
  // handle. A side handle, a D crossbar and a shaft need different rolls.
  const roll:Record<string,[number,number?]>={
    spring:[.43,-.38],cutter:[.035],spray:[.08],hammer:[-.25,-.13],
    box:[-.205],level:[-.85,.85],trowel:[-2.65],hose:[.19],tape:[.03],
    drill:[-.08],driver:[-.11],shovel:[.36,-1.305],grinder:[2.68,.68],pvc:[.34,.73]
  }
  const up=new T.Vector3(0,1,0),[right,left=0]=roll[id]
  tool.right.q.multiply(new T.Quaternion().setFromAxisAngle(up,right))
  tool.left?.q.multiply(new T.Quaternion().setFromAxisAngle(up,left))
  batch(root)
  root.traverse(o=>{
    if(o instanceof T.Mesh) {
      o.castShadow=true
      o.receiveShadow=true
      o.raycast=()=>{}
    }
  })
  return tool
}
