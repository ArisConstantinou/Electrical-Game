import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {dbWidth,dbHeight,dbDepth,dbPorts,inletDepth} from './db-spec'

// DB-01, from the user's DB Studio enclosure, rail and room-pipes profiles.
// Sheet and hardware dimensions below are in millimetres. Batch by finish
// only after forming the holes, threads and bent sections.
const pi=Math.PI
const enamel=0xe6e5db,zinc=0xb3babd,brass=0xc79544,black=0x343b3c,pvc=0xedece4
const w=dbWidth*1000,h=dbHeight*1000,d=dbDepth*1000,base=-h/2
const strip=(x:number,y:number,width:number,height:number,r=0,path=new T.Shape())=>{
  const l=x-width/2,b=y-height/2,t=b+height,a=l+width
  path.moveTo(l+r,b);path.lineTo(a-r,b);path.quadraticCurveTo(a,b,a,b+r)
  path.lineTo(a,t-r);path.quadraticCurveTo(a,t,a-r,t);path.lineTo(l+r,t)
  path.quadraticCurveTo(l,t,l,t-r);path.lineTo(l,b+r);path.quadraticCurveTo(l,b,l+r,b)
  return path
}
function hole(s:T.Shape,x:number,y:number,r:number){
  const ring=new T.Path()
  ring.absarc(x,y,r,0,2*pi,true);s.holes.push(ring)
}
const form=(s:T.Shape,depth:number,quality=7)=>new T.ExtrudeGeometry(s,{depth,bevelEnabled:false,curveSegments:quality})
function ring(outer:number,inner:number,depth:number,hex=false){
  const s=new T.Shape()
  if(hex){
    s.moveTo(outer,0)
    for(let i=1;i<=6;i++)s.lineTo(outer*Math.cos(i*pi/3),outer*Math.sin(i*pi/3))
  }else s.absarc(0,0,outer,0,2*pi,false)
  hole(s,0,0,inner)
  return form(s,depth,12)
}
export function dbModel(){
  const root=new T.Group()
  root.name='DB-01 · 430 × 255 × 100 · first fix'
  const finishes=new Map<number,T.BufferGeometry[]>()
  function part(m:number,g:T.BufferGeometry,x=0,y=0,z=0){
    const shapes=finishes.get(m)??[]
    g.translate(x,y,z)
    shapes.push(g.index?g.toNonIndexed():g)
    finishes.set(m,shapes)
  }
  const bar=(m:number,x:number,y:number,z:number,a:number,b:number,c:number,r=.3)=>
    part(m,new RoundedBoxGeometry(a,b,c,1,r),x,y,z)
  const pan=strip(0,0,w,h,2.4)
  for(const s of [-1,1])for(const v of [-1,1]){
    pan.holes.push(strip(s*(w/2-12.8),v*(h/2-12.8),6,11,3))
  }
  part(enamel,form(pan,2),0,0,-d)
  // Rolled perimeter, inset seam and the rail's two support pillars.
  for(const s of [-1,1]){
    bar(enamel,s*(w/2-.8),0,-49,1.6,h-3.2,98)
    bar(enamel,s*(w/2-4.1),0,-.8,8.2,h,1.6)
    bar(enamel,0,s*(h/2-4.1),-.8,w-15,8.2,1.6)
    bar(zinc,s*193,0,-97.5,1.4,h-36,1)
    bar(zinc,0,s*(h/2-19),-97.5,w-44,1.3,1)
    const upright=strip(0,0,35,145,3)
    for(let i=-3;i<=3;i++)upright.holes.push(strip(0,i*18,6,11,3))
    part(zinc,form(upright,1.6),s*179.5,0,-67)
    for(const side of [-1,1])bar(zinc,s*179.5+side*16.8,0,-82.3,1.4,143,31.4)
  }
  bar(enamel,0,h/2-.8,-49,w,1.6,98)
  const bottom=strip(0,-50,w,96,1)
  for(const x of dbPorts)hole(bottom,x*1000,-inletDepth*1000,10.48)
  part(enamel,form(bottom,1.6,16).rotateX(pi/2),0,base+1.6)
  // A continuous slotted 35 mm top-hat section, without breakers.
  const length=18*18+2*5.4,rail=strip(0,0,length,25,.5)
  for(let i=-6;i<=6;i++)rail.holes.push(strip(i*24,0,15,6,3))
  part(zinc,form(rail,1.4),0,0,-65.4)
  for(const s of [-1,1]){
    bar(zinc,0,s*12,-60.6,length,1.35,7.8)
    bar(zinc,0,s*14.45,-56.5,length,6.1,1.4)
  }
  // Insulated neutral and earth saddles with open terminal bores.
  for(const [x,length,color,count] of [[-98,112,0x296047,12],[82,145,0x265380,16]]){
    const y=86
    bar(color,x,y,-88,length+12,21,19,1.8)
    bar(color,x,y,-77,length+9,17,3.8,1)
    const metal=strip(0,0,length,12,1)
    for(let i=0;i<count;i++)hole(metal,(i-(count-1)/2)*8.5,0,2.5)
    part(brass,form(metal,11),x,y,-75)
    for(let i=0;i<count;i++){
      const u=x+(i-(count-1)/2)*8.5
      part(zinc,new T.CylinderGeometry(2.6,2.9,2,12),u,y+6.6,-69)
      bar(black,u,y+7.61,-69,4.2,.06,.65,.02)
    }
    for(const side of [-1,1])bar(color,x+side*(length/2+2),y,-69,4,19,14,.8)
  }
  // Through fittings, with a bore on both sides of the sheet. The lower
  // socket receives a 20 mm pipe through its lip to a shoulder 8 mm in.
  for(const offset of dbPorts){
    const x=offset*1000,z=-inletDepth*1000
    function seat(m:number,outer:number,inside:number,start:number,end:number,hex=false){
      part(m,ring(outer,inside,end-start,hex).rotateX(pi/2),x,base-start,z)
    }
    seat(black,13.4,9.7,0,2)
    seat(zinc,14.75,8.35,2,7.5,true)
    seat(zinc,10.45,8.35,7.5,15.4)
    const helix=Array.from({length:101},(_,i)=>{
      const a=i*pi/10
      return new T.Vector3(10.72*Math.cos(a),-7.9-i*.071,10.72*Math.sin(a))
    })
    part(zinc,new T.TubeGeometry(new T.CatmullRomCurve3(helix),100,.34,5,false),x,base,z)
    seat(pvc,14.6,8.35,15.3,22.8,true)
    seat(pvc,12.6,8.35,22.8,30)
    seat(pvc,12.6,10.08,30,37)
    seat(pvc,13,10.08,37,38)
    seat(black,13.4,8.35,-2.4,-1.6)
    seat(zinc,13.9,8.35,-3,-2.4)
    seat(zinc,14.3,8.35,-5.9,-3,true)
    seat(black,10.6,8.35,-7,-5.9)
    seat(pvc,10.2,8.35,-3,2)
  }
  for(const [color,parts] of finishes){
    const metal=color===brass||color===zinc
    const geo=mergeGeometries(parts)
    geo.scale(.001,.001,.001)
    const surface=new T.MeshStandardMaterial({color,metalness:metal?.71:color===enamel?.24:.04,
      roughness:metal?.36:color===black?.78:.49})
    const part=new T.Mesh(geo,surface)
    part.castShadow=part.receiveShadow=true
    part.name=color===brass?'Terminal bars':color===zinc?'Slotted rail and fittings':color===enamel?'Enamelled metal enclosure':'Insulation and seals'
    root.add(part)
  }
  return root
}
