import * as T from 'three'
import {SiteKit,type Point} from '../site-kit'
import {appliances} from './appliances'
import {finishes} from './finishes'
import {clamp} from '../plan'

type XY=[number,number]
const Z=-2.8
const socket:[number,number,number][]=[[-1.77,1.21,.153],[-1.29,1.21,.153],[-.77,1.31,.087],[.99,1.26,.087]]
const panel:XY=[-.235,1.57]
const routes:XY[][]=[
  [[-1.77,1.21],[-1.77,2.104],[-.379,2.104],[-.379,1.686]],
  [[-1.29,1.21],[-1.29,2.17],[-.319,2.17],[-.319,1.686]],
  [[-.77,1.31],[-.77,2.237],[-.259,2.237],[-.259,1.686]],
  [[-.77,2.825],[-.77,2.306],[-.199,2.306],[-.199,1.686]],
  [[.99,1.26],[.99,2.225],[-.107,2.225],[-.107,1.686]]
]
// Roll a constant-radius elbow into each run. Both the holes and the PVC
// are derived from this one centreline, never painted on a wall surface.
function route(points:XY[]){
  const curve=new T.CurvePath<T.Vector3>()
  const v=([x,y]:XY)=>new T.Vector3(x,y,Z-.015)
  let last=v(points[0])
  for(let i=1;i<points.length-1;i++){
    const p=v(points[i]),prev=v(points[i-1]),next=v(points[i+1])
    const r=Math.min(.058,p.distanceTo(prev)*.35,p.distanceTo(next)*.35)
    const a=prev.sub(p).normalize().multiplyScalar(r).add(p)
    const b=next.sub(p).normalize().multiplyScalar(r).add(p)
    curve.add(new T.LineCurve3(last,a))
    curve.add(new T.CubicBezierCurve3(a,a.clone().lerp(p,.55228475),b.clone().lerp(p,.55228475),b))
    last=b
  }
  curve.add(new T.LineCurve3(last,v(points.at(-1)!)))
  return curve
}
const runs=routes.map(route)
const spans=runs.flatMap(curve=>{
  const line=curve.getPoints(8)
  return line.slice(1).map((b,i)=>{
    const a=line[i],dx=b.x-a.x,dy=b.y-a.y
    return {x:a.x,y:a.y,dx,dy,len:1/Math.max(1e-14,dx*dx+dy*dy),
      lo:Math.min(a.x,b.x)-.185,hi:Math.max(a.x,b.x)+.185,bottom:Math.min(a.y,b.y)-.185,top:Math.max(a.y,b.y)+.185}
  })
})
function channel(x:number,y:number){
  let d=1
  for(const s of spans){
    if(x<s.lo||x>s.hi||y<s.bottom||y>s.top)continue
    const a=x-s.x,b=y-s.y,t=clamp((a*s.dx+b*s.dy)*s.len,0,1)
    d=Math.min(d,(a-s.dx*t)**2+(b-s.dy*t)**2)
  }
  return Math.sqrt(d)
}
function recess(x:number,y:number){
  let d=Math.max(Math.abs(x-panel[0])-.224,Math.abs(y-panel[1])-.144)
  for(const [u,v,w] of socket)d=Math.min(d,Math.max(Math.abs(x-u)-w/2,Math.abs(y-v)-.045))
  return d
}
export function occupiedByFixture(x:number,y:number){
  return recess(x,y)<.005||channel(x,y)<.013
}
export function exposed(x:number,y:number){
  const ripple=.005*Math.cos(23*x+17*y)+.004*Math.sin(74*x-67*y)+.006*Math.sin(8*x+7*y)
  return Math.min(channel(x,y)-.082,recess(x,y)-.057)+ripple
}
export function existingCut(x:number,y:number){
  if(y<1.10||x< -1.94||x>1.17)return 0
  const dx=channel(x,y),chip=.003*Math.sin(x*272+y*182)+.004*Math.cos(x*95-y*112)
  if(recess(x,y)<.012+chip)return .073
  if(dx<.029+chip)return .045+chip
  return dx<.037+chip?.017:0
}

function firstFix(kit:SiteKit){
  const white=kit.material('Porcelain faceplate',0xf3f2e9,.29)
  const tube=kit.material('Pearl PVC',0xe8eced,.37)
  const shadow=kit.material('Knockout interiors',0x22272b,.78)
  const alloy=kit.material('Channel and captive screws',0x929996,.4,1,undefined,undefined,1,.62)
  const steel=kit.material('Painted enclosure',0xd9dedb,.38)
  const grey=kit.material('Moulded breaker detail',0x6a7278,.56)
  const ink=kit.material('Printed identification',0x324150,.56)
  const body=kit.material('Protective devices',0xe4e9e9,.51)
  const cable=[0x287aaf,0x844a33,0x4a514f,0x568853].map((c,i)=>kit.material('Loom '+i,c,.5))
  const v=(x:number,y:number,z:number):Point=>[x,y,Z+z]
  const box=(mat:T.MeshStandardMaterial,x:number,y:number,z:number,w:number,h:number,t:number,r=.0015,light=1)=>
    kit.block(mat,v(x,y,z),[w,h,t],r,undefined,light)
  const screw=(x:number,y:number,z:number)=>{
    kit.rod(alloy,v(x,y,z),v(x,y,z+.001),.003,20)
    box(ink,x,y,z+.0012,.0038,.00066,.0004,0)
  }
  for(const curve of runs){
    const len=curve.getLength()
    kit.add(new T.TubeGeometry(curve,Math.ceil(len/.004),.0105,32,false),tube)
    for(let i=.17;i<len-.09;i+=.306){
      const f=i/len,p=curve.getPointAt(f),d=curve.getTangentAt(f)
      if(Math.min(Math.abs(d.x),Math.abs(d.y))>.08||recess(p.x,p.y)<.043)continue
      const a=p.clone().addScaledVector(d,-.006),b=p.clone().addScaledVector(d,.006)
      kit.rod(alloy,a.toArray(),b.toArray(),.0118,24)
      const horizontal=Math.abs(d.x)>.7
      box(alloy,p.x,p.y,-.022,horizontal?.014:.045,horizontal?.045:.014,.006,.001)
    }
  }
  for(const [i,[x,y,w]] of socket.entries()){
    box(grey,x,y,-.004,w-.005,.081,.072,.005)
    box(white,x,y,.033,w,.087,.009,.005)
    for(const s of [-1,1])screw(x+s*(w*.5-.008),y,.038)
    if(i<2){
      for(const s of [-1,1]){
        const a=x+s*.031
        box(shadow,a,y+.008,.0378,.0048,.009,.0018,.0006)
        for(const k of [-1,1])box(shadow,a+.011*k,y-.006,.0378,.0085,.0048,.0018,.0005)
        box(body,a+.017,y+.021,.039,.010,.018,.004,.001)
        box(ink,a+.017,y+.025,.041,.0042,.0014,.0005,0)
      }
    }else{
      box(grey,x,y,.038,.045,.054,.003,.003)
      kit.block(white,v(x,y,.040),[.042,.051,.007],.003,[.091,0,0])
    }
  }
  const [x,y]=panel
  box(steel,x,y,-.058,.439,.276,.014,.003)
  box(grey,x,y,-.048,.403,.256,.004,.002)
  for(const sign of [-1,1]){
    box(steel,x+sign*.214,y,-.012,.013,.280,.085,.003)
    box(white,x+sign*.213,y,.031,.023,.278,.006,.002)
    box(steel,x,y+sign*.136,-.012,.418,.009,.086,.002)
    box(white,x,y+sign*.136,.031,.437,.012,.006,.002)
    for(const edge of [-1,1])screw(x+sign*.212,y+edge*.12,.0342)
    box(alloy,x,y+sign*.025,-.032,.389,.012,.008)
    box(alloy,x,y+sign*.104,-.027,.294,.009,.009)
    for(let k=0;k<14;k++)screw(x+(k-6.5)*.020,y+sign*.104,-.021)
  }
  // Decorative disconnected switchgear. No circuit simulation.
  for(let i=0;i<15;i++){
    const a=x+(i-7)*.0214
    box(body,a,y,-.012,.0209,.096,.050,.0013,.94+.015*(i%4))
    box(white,a,y,.018,.0206,.063,.029,.0012)
    for(const s of [-1,1])screw(a,y+s*.040,.013)
    box(ink,a,y-.003,.034,.014,.021,.005,.001)
    box(i<2?shadow:cable[0],a,y-.006,.039,.015,.009,.009,.0014)
    for(let k=0;k<3;k++)box(ink,a,y+.014+k*.003,.033,.011-.002*k,.001,.0007,0)
    for(const s of [-1,1]){
      const lead=new T.CatmullRomCurve3([
        new T.Vector3(...v(a,y+s*.044,-.009)),
        new T.Vector3(...v(a,y+s*(.063+(i%3)*.008),-.018)),
        new T.Vector3(...v(a*.94+x*.06+.017*s,y+s*.087,-.029)),
        new T.Vector3(...v(x+(i-7)*.017,y+s*.102,-.031))
      ])
      kit.add(new T.TubeGeometry(lead,20,.00185,8,false),cable[(i+(s>0?1:0))%4])
    }
  }
}

export function utilityRoom(scene:T.Scene){
  const kit=new SiteKit()
  kit.root.name='Finished utility room'
  finishes(kit);firstFix(kit);appliances(kit)
  kit.flush()
  // Broad bounced light from the open side of the room.
  const windowLight=new T.SpotLight(0xfff9ef,14.6,8,1.19,.79,2)
  windowLight.name='Diffuse window key'
  windowLight.position.set(2.16,2.16,-.32)
  windowLight.target.position.set(.03,1.26,-2.79)
  windowLight.castShadow=true
  windowLight.shadow.mapSize.set(2048,2048)
  windowLight.shadow.bias=-.00009
  windowLight.shadow.normalBias=.0017
  windowLight.shadow.radius=4
  windowLight.shadow.camera.near=.18
  kit.root.add(windowLight,windowLight.target)
  const fill=new T.HemisphereLight(0xfffaf2,0xeee9e2,.55)
  kit.root.add(fill)
  scene.add(kit.root)
  return kit
}
