import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {makeStepFrame} from './step-frame'

const clear=0x35f8da,blocked=0xff4a40
const {cos,sin,PI}=Math

// Bake the actual locked-open mechanism into one translucent draw. Preserve
// the distinction between aluminium, tread grooves and dark rubber, even in
// rooms where the player is placing the ladder entirely in shadow.
function openFrame(){
  const {root}=makeStepFrame(true)
  root.updateMatrixWorld(true)
  const parts:T.BufferGeometry[]=[],materials=new Set<T.Material>()
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    const geometry:T.BufferGeometry=o.geometry
    geometry.applyMatrix4(o.matrixWorld)
    const {color,normal}=geometry.attributes
    for(let i=0;i<color.count;i++){
      const light=.68+.25*normal.getY(i)-.12*normal.getX(i)+.08*normal.getZ(i)
      const shade=light*(.28+color.getX(i)+.4*color.getY(i))
      color.setXYZ(i,shade,shade,shade)
    }
    geometry.deleteAttribute('normal')
    geometry.deleteAttribute('uv')
    parts.push(geometry)
    materials.add(o.material)
  })
  const geometry=mergeGeometries(parts,false)
  for(const g of parts)g.dispose()
  for(const m of materials)m.dispose()
  if(!geometry)throw Error('Missing open ladder preview')
  return geometry
}

function tint(opacity:number){
  return new T.MeshBasicMaterial({transparent:true,opacity,vertexColors:true,
    depthWrite:false,toneMapped:false,fog:false})
}

// World-sized strokes stay legible in perspective. A single RGBA buffer
// holds the translucent fill, fine outline, corners, arrows and dark edging.
function floorInk(){
  const positions:number[]=[],colors:number[]=[]
  function triangle(ax:number,az:number,bx:number,bz:number,cx:number,cz:number,
    alpha:number,color=0xffffff){
    positions.push(ax,0,az)
    if((bx-ax)*(cz-az)>(bz-az)*(cx-ax))positions.push(cx,0,cz,bx,0,bz)
    else positions.push(bx,0,bz,cx,0,cz)
    const c=new T.Color(color)
    for(let i=0;i<3;i++)colors.push(c.r,c.g,c.b,alpha)
  }
  function line(ax:number,az:number,bx:number,bz:number,w:number,alpha:number,color?:number){
    const s=w*.5/Math.hypot(bx-ax,bz-az),u=(bz-az)*s,v=(ax-bx)*s
    triangle(ax-u,az-v,bx-u,bz-v,bx+u,bz+v,alpha,color)
    triangle(ax-u,az-v,bx+u,bz+v,ax+u,az+v,alpha,color)
  }
  function arc(radius:number,start:number,end:number,w:number,alpha:number,color?:number){
    const count=Math.ceil(Math.abs(end-start)*10)
    for(let i=0;i<count;i++){
      const a=start+(end-start)*i/count,b=start+(end-start)*(i+1)/count
      const inner=radius-w/2,outer=radius+w/2
      triangle(inner*cos(a),inner*sin(a),outer*cos(a),outer*sin(a),outer*cos(b),outer*sin(b),alpha,color)
      triangle(inner*cos(a),inner*sin(a),outer*cos(b),outer*sin(b),inner*cos(b),inner*sin(b),alpha,color)
    }
  }
  function finish(){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(positions,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,4))
    return new T.Mesh(geo,tint(1))
  }
  return {triangle,line,arc,finish}
}

function footprint(){
  const {triangle,line,arc,finish}=floorInk()
  const x=.27,z=.35
  line(-x,0,x,0,z*2,.085)
  for(const sign of [-1,1]){
    for(const dark of [true,false]){
      const ink=dark?0x071410:0xffffff
      const w=dark?.014:.006
      line(sign*x,-z,sign*x,z,w,.73,ink)
      line(-x,sign*z,x,sign*z,w,.73,ink)
      // Opposite tangents follow the same turn about the footprint centre.
      const a=sign===1?0:PI,r=.343,b=a+.33
      arc(r,a-.38,b,w,.88,ink)
      const h=dark?.028:.020
      triangle((r-h)*cos(b),(r-h)*sin(b),(r+h)*cos(b),(r+h)*sin(b),
        r*cos(b)-2*h*sin(b),r*sin(b)+2*h*cos(b),.96,ink)
    }
    for(const end of [-1,1]){
      line(sign*(x-.082),end*(z-.006),sign*x,end*(z-.006),.012,1)
      line(sign*(x-.006),end*z,sign*(x-.006),end*(z-.082),.012,1)
    }
  }
  // The climb starts on +Z. Both chevrons point into the front treads.
  for(const tip of [.379,.445]){
    for(const dark of [true,false]){
      const w=dark?.033:.021
      for(const side of [-1,1])
        line(0,tip,side*.091,tip+.055,w,.98,dark?0x071410:0xffffff)
    }
  }
  const mesh=finish()
  mesh.name='Footprint and approach'
  mesh.position.y=.006
  mesh.renderOrder=31
  return mesh
}

function obstruction(){
  const {line,arc,finish}=floorInk()
  arc(.043,0,PI*2,.086,.94,0x21100d)
  arc(.082,0,PI*2,.013,1,blocked)
  arc(.093,0,PI*2,.004,.96)
  for(const sign of [-1,1])line(-.033,-sign*.033,.033,sign*.033,.015,1)
  const mesh=finish()
  mesh.name='Placement obstruction'
  mesh.material.depthTest=false
  mesh.renderOrder=34
  mesh.visible=false
  return mesh
}

export class StepPreview {
  readonly root=new T.Group()
  private readonly frame=new T.Mesh(openFrame(),tint(.53))
  private readonly hidden=new T.Mesh(this.frame.geometry,tint(.16))
  private readonly floor=footprint()
  private readonly marker=obstruction()

  constructor(){
    this.root.name='Ladder placement'
    this.root.visible=false
    this.frame.name='Open ladder silhouette'
    this.frame.renderOrder=33
    this.hidden.name='Obstructed section'
    this.hidden.material.depthFunc=T.GreaterDepth
    this.hidden.material.color.setHex(blocked)
    this.hidden.renderOrder=32
    this.root.add(this.floor,this.hidden,this.frame,this.marker)
    for(const mesh of this.root.children)mesh.raycast=()=>{}
  }

  show(x:number,z:number,yaw:number,valid:boolean,hit?:{x:number,z:number}){
    this.root.position.set(x,0,z)
    this.root.rotation.y=yaw
    this.root.visible=true
    this.frame.material.color.setHex(valid?clear:blocked)
    this.floor.material.color.copy(this.frame.material.color)
    this.floor.material.depthTest=valid
    this.hidden.visible=!valid
    this.marker.visible=!valid&&!!hit
    if(!valid&&hit){
      // Convert just the point, so picking up or rotating the preview
      // does not move the warning away from the world-space obstruction.
      const dx=hit.x-x,dz=hit.z-z,c=cos(yaw),s=sin(yaw)
      this.marker.position.set(c*dx-s*dz,.012,s*dx+c*dz)
    }
  }
}
