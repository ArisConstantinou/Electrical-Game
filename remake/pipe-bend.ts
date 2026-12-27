import * as T from 'three'
import {pipeFinish} from './tool-finish'
import type {WorkingTool} from './tools'
import {movingProfile} from './tool-clearance'
import {springSize,wireSides} from './bending-spring'

// Distances are measured along the neutral axis, in metres. Only the
// middle 176 mm yields. Both hands stay on the straight portions.
const span=springSize.halfPipe,shoulder=.088,hold=.139,radius=.010,bore=.00825
const half=Math.PI/2,around=48,steps=64

export function conduitMaterial(){
  const mat=new T.MeshStandardMaterial({color:0xdcdfe0,roughness:.39,vertexColors:true})
  pipeFinish(mat)
  if(typeof document==='undefined')return mat
  const c=document.createElement('canvas')
  c.width=2048;c.height=322
  const g=c.getContext('2d')!
  g.fillStyle='#fff'
  g.fillRect(0,0,c.width,c.height)
  // Two fine extrusion lines and the cut length's original factory print.
  g.fillStyle='#e7e9ea'
  for(const y of [104,218])g.fillRect(0,y,c.width,2)
  g.textAlign='center';g.textBaseline='middle'
  g.fillStyle='#324c5b';g.font='bold 34px monospace'
  g.fillText('PVC-U   Ø20 × 1.75 mm',1024,161)
  g.fillStyle='#8296a0'
  for(const y of [132,189])g.fillRect(772,y,504,2)
  for(const x of [44,60,1988,2004])g.fillRect(x-2,0,4,c.height)
  // A local centre tick stays over the crown throughout the stroke.
  g.fillRect(1022,112,4,20)
  mat.map=new T.CanvasTexture(c)
  mat.map.colorSpace=T.SRGBColorSpace
  mat.map.anisotropy=8
  return mat
}

function conduit(){
  // Trace the entire wall in section, over the rounded cut edges, down
  // the bore and back out. The end annuli never cover the spring.
  const rings:{distance:number,r:number,axial:number,radial:number}[]=[]
  const ring=(distance:number,r:number,angle:number)=>{
    rings.push({distance,r,axial:Math.sin(angle),radial:Math.cos(angle)})
  }
  const bevel=.00022
  const lip=(side:number,inside:boolean)=>{
    for(let i=0;i<=3;i++){
      const angle=(side*(inside?-1:1)>0?i:3-i)*half/3
      const inset=bevel*(1-Math.cos(angle))
      ring(side*(span-bevel+bevel*Math.sin(angle)),inside?bore+inset:radius-inset,
        side*(inside?Math.PI-angle:angle))
    }
  }
  lip(-1,false)
  for(let i=0;i<=steps;i++)ring(shoulder*(i*2/steps-1),radius,0)
  lip(1,false)
  lip(1,true)
  for(const depth of [.002,.007,.022])ring(span-depth,bore,Math.PI)
  for(let i=steps;i>=0;i-=2)ring(shoulder*(i*2/steps-1),bore,Math.PI)
  for(const depth of [.022,.007,.002])ring(depth-span,bore,Math.PI)
  lip(-1,true)
  rings.push(rings[0])
  const width=around+1,count=width*rings.length
  const g=new T.BufferGeometry()
  const pos=new T.BufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage)
  const normal=new T.BufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage)
  const uv=new T.BufferAttribute(new Float32Array(count*2),2)
  const color=new T.BufferAttribute(new Float32Array(count*3),3)
  const idx=new Uint16Array((rings.length-1)*around*6)
  const radial=new Float32Array(width)
  let k=0
  for(let j=0;j<width;j++)radial[j]=Math.sin((j/around-.5)*Math.PI*2)
  for(let i=0;i<rings.length;i++){
    const {distance:d,r,radial:n}=rings[i]
    const inside=n<-.01
    const shade=inside?.065+.54*Math.exp((Math.abs(d)-span)/.007):n<.99?1.09:1
    for(let j=0;j<width;j++){
      const v=i*width+j,z=Math.cos((j/around-.5)*Math.PI*2)
      pos.setZ(v,z*r);normal.setZ(v,z*n)
      color.setXYZ(v,shade,shade,shade)
      uv.setXY(v,inside?0:.5+d/(span*2),j/around)
      if(i&&j<around){
        idx[k++]=v-width;idx[k++]=v;idx[k++]=v+1
        idx[k++]=v+1;idx[k++]=v+1-width;idx[k++]=v-width
      }
    }
  }
  g.setAttribute('position',pos);g.setAttribute('normal',normal)
  g.setAttribute('color',color);g.setAttribute('uv',uv)
  g.setIndex(new T.BufferAttribute(idx,1))
  g.boundingSphere=new T.Sphere(new T.Vector3(),span+radius)
  const mesh=new T.Mesh(g,conduitMaterial())
  mesh.name='PVC-U · 400 mm spring bend'
  const bounds=Array.from({length:18},()=>new T.Box3())
  const centre=new T.Vector3()
  movingProfile(g,bounds)
  const deform=(angle:number,rise:number)=>{
    const R=angle?shoulder/angle:0
    for(const box of bounds)box.makeEmpty()
    for(let i=0;i<rings.length;i++){
      const {distance:d,r,axial:a,radial:n}=rings[i]
      const s=T.MathUtils.clamp(d,-shoulder,shoulder)
      const theta=angle*s/shoulder,sin=Math.sin(theta),cos=Math.cos(theta)
      const x=(angle?R*sin:s)+(d-s)*cos
      const y=rise-R*(1-cos)-(d-s)*sin
      if(i<=steps+8){
        const k=Math.min(17,Math.floor((i-4)/4)+1)
        const p=centre.set(x,y,0)
        bounds[k].expandByPoint(p)
        if(i>=4&&i<=steps+4&&i%4===0)bounds[k-1].expandByPoint(p)
      }
      // The bare wire needs the same clearance path, but no PVC vertices.
      if(!mesh.visible)continue
      for(let j=0;j<width;j++){
        const v=i*width+j,h=radial[j]
        pos.setX(v,x+r*sin*h);pos.setY(v,y+r*cos*h)
        normal.setX(v,a*cos+n*sin*h);normal.setY(v,-a*sin+n*cos*h)
      }
    }
    for(const box of bounds)box.expandByScalar(mesh.visible?radius:springSize.radius)
    if(mesh.visible)pos.needsUpdate=normal.needsUpdate=true
  }
  return {mesh,deform,bounds}
}

// Keep the full winding for the bare spring. Bend each wire cross section
// about the same neutral axis as the conduit. Never accumulate deformation.
function bareSpring(g:T.BufferGeometry){
  const pos=g.getAttribute('position') as T.BufferAttribute
  const normal=g.getAttribute('normal') as T.BufferAttribute
  const xyz=pos.array.slice(),n=normal.array.slice()
  pos.setUsage(T.DynamicDrawUsage);normal.setUsage(T.DynamicDrawUsage)
  g.boundingSphere=new T.Sphere(new T.Vector3(),span+springSize.eye+springSize.radius)
  let prior=0
  return (angle:number,rise:number)=>{
    if(angle===prior)return
    prior=angle
    if(!angle){
      pos.array.set(xyz);normal.array.set(n)
    }else{
      const R=shoulder/angle
      // The winding ends with one extra vertex at each tip.
      for(let i=0,end=0;i<pos.count;i=end){
        end=i<pos.count-2?i+wireSides:i+1
        const d=T.MathUtils.clamp(xyz[i*3],-shoulder,shoulder)
        const theta=angle*d/shoulder,sin=Math.sin(theta),cos=Math.cos(theta)
        const cx=R*sin,cy=rise-R*(1-cos)
        for(let j=i*3;j<end*3;j+=3){
          const x=xyz[j]-d,y=xyz[j+1]
          pos.array[j]=cx+x*cos+y*sin
          pos.array[j+1]=cy-x*sin+y*cos
          normal.array[j]=n[j]*cos+n[j+1]*sin
          normal.array[j+1]=-n[j]*sin+n[j+1]*cos
        }
      }
    }
    pos.needsUpdate=normal.needsUpdate=true
  }
}

// Only the short portions outside each mouth can be seen. Their last
// turns sit inside the bore and the other ends seat inside the collars.
class Lead extends T.Curve<T.Vector3>{
  constructor(private length:number){super()}
  getPoint(t:number,out=new T.Vector3()){
    const z=.002-(1-t)*(this.length+.016)
    const phase=z*(Math.PI*2/.00276)
    const r=.0065-.0007*T.MathUtils.smoothstep(z,-.001,.002)
    return out.set(r*Math.cos(phase),r*Math.sin(phase),z)
  }
}

export function makePipeBend(tool:WorkingTool){
  const {root,right}=tool,left=tool.left!
  const coil=root.getObjectByName('Tempered steel · continuous round wire') as T.Mesh
  const nose=root.getObjectByName('Rounded insertion nose')!
  const eye=root.getObjectByName('Retrieval eye')!
  const flex=bareSpring(coil.geometry)
  const pipe=conduit()
  root.add(pipe.mesh)
  const ends=[{side:-1,cap:nose,grip:left,length:springSize.nose},{side:1,cap:eye,grip:right,length:springSize.eye}]
  const leads:T.Mesh[]=[]
  const tails=[new T.Box3(),new T.Box3()]
  movingProfile(coil.geometry,[...pipe.bounds,...tails])
  for(const {cap,grip,length} of ends){
    const lead=new T.TubeGeometry(new Lead(length),Math.ceil((length+.016)/.00276)*32,.00135,12,false)
    const wire=new T.Mesh(lead,coil.material)
    wire.name='Spring · exposed winding'
    leads.push(wire)
    cap.add(wire)
    wire.castShadow=wire.receiveShadow=pipe.mesh.castShadow=pipe.mesh.receiveShadow=true
    wire.raycast=pipe.mesh.raycast=()=>{}
    grip.pose='auxiliary'
  }
  const roll=new T.Quaternion(),Y=new T.Vector3(0,1,0),Z=new T.Vector3(0,0,1)
  const mouth=new T.Vector3()
  let last=-1,lastRoll=-1
  const update=(bend:number,rollAngle:number,loaded:boolean)=>{
    bend=T.MathUtils.clamp(bend,0,1)
    if(last===bend&&lastRoll===rollAngle&&loaded===pipe.mesh.visible)return
    last=bend;lastRoll=rollAngle
    pipe.mesh.visible=loaded
    coil.visible=!loaded
    const angle=bend*Math.PI/4,sin=Math.sin(angle),cos=Math.cos(angle)
    const join=angle?shoulder*sin/angle:shoulder
    const rise=join*Math.tan(angle/2)+(hold-shoulder)*sin
    pipe.deform(angle,rise)
    if(!loaded)flex(angle,rise)
    for(let i=0;i<ends.length;i++){
      const {side,cap,grip,length}=ends[i]
      leads[i].visible=loaded
      grip.thickness=loaded?radius:springSize.radius
      const tail=span+length-shoulder
      cap.position.set(side*(join+tail*cos),(hold-shoulder-tail)*sin,0)
      mouth.set(-side*length*cos,length*sin,0).add(cap.position)
      tails[i].makeEmpty().expandByPoint(mouth).expandByPoint(cap.position).expandByScalar(springSize.radius)
      cap.rotation.set(0,side*half,-side*angle,'ZYX')
      cap.rotateZ(half)
      grip.p.set(side*(join+(hold-shoulder)*cos),0,0)
      // Keep thumbs inwards and roll around the tangent, leaving room
      // for both exposed windings beside the cuffs at full deflection.
      grip.q.setFromAxisAngle(Z,side*(half-angle))
        .multiply(roll.setFromAxisAngle(Y,-side*T.MathUtils.lerp(.8,rollAngle,T.MathUtils.smoothstep(bend,0,1))))
    }
  }
  update(0,.1,false)
  return update
}
