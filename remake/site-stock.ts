import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {grain} from './fracture'
import {wear} from './stock-wear'
import type {SiteKit} from './site-kit'

const {abs,PI,cos,sin,max,min}=Math

// All timber parts remain in the site's single batch of pine, including
// the cut ends. Grain follows each board, independent of world position.
export function board(kit:SiteKit,m:T.MeshStandardMaterial,x:number,y:number,z:number,
  length:number,yaw:number,tone:number,row:number,last:boolean){
  const seed=Math.floor((z+10)*1e3)+row*1007+(x>0?907:0)
  const radius=.0029+.0015*grain(seed,1,7)
  const g=new RoundedBoxGeometry(length,.046,.207,3,radius)
  const {position:p,uv,normal:n}=g.attributes
  const colors=new T.BufferAttribute(new Float32Array(p.count*3),3)
  const u=grain(seed,5,21),v=grain(seed,6,9)
  const red=.87+grain(seed,2,9)*.26,blue=.86+grain(seed,3,7)*.38
  const chalk=grain(seed,4,91)>.72
  const tint=new T.Color(),paint=new T.Color(0x507682),dust=new T.Color(.96,.93,.87)
  for(let i=0;i<p.count;i++){
    const a=p.getX(i),b=p.getY(i),c=p.getZ(i),nx=abs(n.getX(i)),ny=n.getY(i)
    const upper=b>0,edge=1-max(nx,abs(ny),abs(n.getZ(i)))
    const end=nx>.65
    const light=(!upper?.59:last?1:.86)*(ny<-.65?.48:1)
    const cut=1-.29*nx
    const nick=grain(Math.round((a+c)*1000),Math.round(b*1e3),seed)
    const value=tone*(cut*light+edge*(.68+nick))
    tint.setRGB(red*value,value,blue*value)
    if(end&&chalk&&a>0)tint.lerp(paint,.62)
    if(last&&ny>.65)tint.lerp(dust,.12)
    colors.setXYZ(i,tint.r,tint.g,tint.b)
    const across=ny>.65||ny<-.65?c:b
    uv.setXY(i,u+(end?b*.53:a*.43),v+(end?c*.58:across*.43))
  }
  g.setAttribute('color',colors)
  kit.add(g.rotateY(yaw).translate(x,y,z),m)
}

export function fittings(kit:SiteKit,steel:T.MeshStandardMaterial,red:T.MeshStandardMaterial,
  plug:T.MeshStandardMaterial,px:number,z:number){
  // The foot plate is loaded through a welded collar. Four recessed
  // anchoring holes and the stop on the cross pin stay in the same batches.
  kit.rod(steel,[px,.014,z],[px,.022,z],.05,32,.043)
  kit.rod(red,[px,.022,z],[px,.038,z],.043,32,.0365)
  for(const a of [-.055,.055])for(const b of [-.055,.055])
    kit.rod(plug,[px+a,.0139,z+b],[px+a,.0145,z+b],.006,16)
  kit.rod(steel,[px,2.652,z],[px,2.67,z],.031,32,.044)
  kit.rod(steel,[px,1.79,z+.081],[px,1.79,z+.089],.014,20)
  const loop=new T.TorusGeometry(.026,.0026,8,36)
  loop.rotateY(PI/2).translate(px,1.766,z-.074)
  kit.add(loop,steel)
  // A continuous helical screw with a separate adjustment nut and stops.
  const path:T.Vector3[]=[]
  for(let i=0;i<=11*36;i++){
    const a=i/36*2*PI
    path.push(new T.Vector3(px+.041*cos(a),1.535+i/36*.016,z+.041*sin(a)))
  }
  const thread=new T.TubeGeometry(new T.CatmullRomCurve3(path),path.length-1,.0036,6)
  kit.add(thread,steel,1.24)
  for(const side of [-1,1]){
    kit.rod(steel,[px+side*.153,1.64,z],[px+side*.173,1.64,z],.013,16)
    kit.rod(red,[px+side*.171,1.64,z],[px+side*.179,1.64,z],.017,20)
  }
  kit.rod(steel,[px,1.599,z],[px,1.61,z],.05,32)
  kit.rod(steel,[px,1.667,z],[px,1.675,z],.05,32)
}

export function metalStock(materials:T.MeshStandardMaterial[]){
  const map=wear('alloy')
  for(const m of materials){
    m.map=m.roughnessMap=m.bumpMap=map
    m.bumpScale=.00023
    m.roughness=min(.97,m.roughness*1.28)
    m.userData.tile=.267
  }
}

// Diffuse daylight falls away below the threaded sleeve and at each shoe.
// A warm film is strongest at slab level and on upward-facing surfaces.
export function postDust(mesh:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>){
  const {position:p,normal:n,color,uv}=mesh.geometry.attributes
  const tint=new T.Color(),dust=new T.Color(.38,.275,.155)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const base=1-T.MathUtils.smoothstep(y,0,.26)
    const under=1-T.MathUtils.smoothstep(abs(y-1.6),.046,.145)
    const k=grain(Math.round(100*x),Math.round(100*z),Math.round(10*y))
    const wash=base*(.17+.28*k)+max(0,n.getY(i))*.13
    tint.copy(mesh.material.color).multiplyScalar((1-.3*under-.19*base)*(.84+.25*k))
    tint.lerp(dust,wash)
    color.setXYZ(i,color.getX(i)*tint.r,color.getY(i)*tint.g,color.getZ(i)*tint.b)
    // Offset the same paint sample on each post without moving the holes.
    uv.setXY(i,uv.getX(i)+Math.round(x)*.21,uv.getY(i)+Math.round(z)*.13)
  }
  mesh.material.color.setScalar(1)
}
