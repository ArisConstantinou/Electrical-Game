import {Box3,MathUtils,Matrix4,Object3D,Vector3,Vector4} from 'three'
import type {Wall} from './world'

// Support points in HX 18 coordinates, metres from the cutting edge.
// Keep the two glove envelopes separate from the chuck. They include the
// skinned fingertips and heels of the palms across the grip cycle.
const hull:Vector3[]=[]
function section(x0:number,x1:number,y0:number,y1:number,z0:number,z1:number){
  for(const x of [x0,x1])for(const y of [y0,y1])for(const z of [z0,z1])hull.push(new Vector3(x,y,z))
}
section(-.011,.011,-.011,.011,.18,.295)   // back of the shank
section(-.043,.043,-.043,.043,.292,.386)  // chuck
section(-.056,.056,-.056,.056,.386,.512)  // gearbox
section(-.109,.014,-.215,-.04,.367,.451)  // support handle
section(-.16,0,-.196,-.08,.357,.495)      // left glove
section(-.061,.061,-.136,.064,.48,.646)   // motor
section(-.047,.047,-.22,-.125,.495,.636)  // battery
section(-.035,.035,-.16,.029,.625,.745)   // rear D frame
section(-.046,.066,-.133,-.006,.646,.825) // right glove

// The first-person shader offsets the housing after world-space collision.
// Constrain that same perspective, never the physical pose or the player's
// camera. A lateral change of the eye moves each projected point by
// (viewZ - tipZ) / (zoom * scale), and leaves the cutting edge stationary.
export class HammerView {
  private points=hull.map(()=>new Vector4())
  private view=new Matrix4()
  private point=new Vector3()
  private correction=new Vector3()

  prepare(root:Object3D,eye:Vector3,advance:number){
    root.updateMatrix()
    if(Math.abs(advance)<=.00001)advance=0
    const scale=1+advance/eye.z
    const zoom=1+.85*Math.max(0,advance)
    for(let i=0;i<hull.length;i++){
      const p=this.point.copy(hull[i]).applyMatrix4(root.matrix)
      const w=(p.z-eye.z)/(zoom*scale)
      this.points[i].set(p.x/(zoom*scale),p.y/(zoom*scale),(p.z+advance)/scale,w)
    }
  }

  // Test finite faces, including the short end of a return. For each
  // separating plane find the smallest shift that clears the whole tool.
  // Exit immediately when a separating plane already exists.
  limit(eye:Vector3,camera:Matrix4,box:Box3,local?:Matrix4,wall?:Pick<Wall,'frontAt'>){
    const m=local?this.view.multiplyMatrices(local,camera).elements:camera.elements
    let minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity,coat=0
    for(const p of this.points){
      const u=p.x+p.w*eye.x,v=p.y+p.w*eye.y
      const y=m[13]+m[1]*u+m[5]*v+m[9]*p.z
      const z=m[14]+m[2]*u+m[6]*v+m[10]*p.z
      minY=Math.min(minY,y);maxY=Math.max(maxY,y)
      minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z)
      // A fixed plaster allowance would turn bare brick or a chipped
      // return into an invisible ledge, amplified at close range.
      if(wall?.frontAt&&Math.abs(z)<.04&&y>=0&&y<=box.max.y){
        const x=m[12]+m[0]*u+m[4]*v+m[8]*p.z
        coat=Math.max(coat,wall.frontAt(MathUtils.clamp(x,box.min.x,box.max.x),y))
      }
    }
    if(minY>box.max.y||maxY<box.min.y||minZ>box.max.z+coat+.004||maxZ<box.min.z-.004)return false
    // At a corner, neither axis alone has to separate a diagonal
    // tool from the masonry. Include its horizontal silhouette normal.
    const tip=this.points[0],rear=this.points[this.points.length-1]
    const dx=rear.x-tip.x+eye.x*(rear.w-tip.w),dy=rear.y-tip.y+eye.y*(rear.w-tip.w),dz=rear.z-tip.z
    const sx=m[2]*dx+m[6]*dy+m[10]*dz,sz=-(m[0]*dx+m[4]*dy+m[8]*dz)
    let best=Infinity
    for(let i=0;i<4;i++){
      const ax=i===0?1:i===2?m[0]:i===3?sx:0
      const az=i===1?1:i===2?m[2]:i===3?sz:0
      const size=Math.hypot(ax,az)
      if(size<.0001)continue
      const x=ax/size,z=az/size
      const near=box.min.z,far=box.max.z+coat
      const lo=x*(x<0?box.max.x:box.min.x)+z*(z<0?far:near)
      const hi=x*(x<0?box.min.x:box.max.x)+z*(z<0?near:far)
      const origin=x*m[12]+z*m[14]
      const nx=x*m[0]+z*m[2],ny=x*m[4]+z*m[6],nz=x*m[8]+z*m[10]
      const current=nx*eye.x+ny*eye.y
      let low=0,high=0
      for(const p of this.points){
        if(p.w<=.00001)continue
        const d=origin+nx*p.x+ny*p.y+nz*p.z
        high=Math.max(high,(hi+.004-d)/p.w-current)
        low=Math.min(low,(lo-.004-d)/p.w-current)
      }
      if(high<=.00001||low>=-.00001)return false
      const length2=nx*nx+ny*ny
      if(length2<.04)continue
      const push=high<-low?high:low
      const cost=push*push/length2
      if(cost<best){
        best=cost
        this.correction.set(nx,ny,0).multiplyScalar(push/length2)
      }
    }
    if(!Number.isFinite(best))return false
    eye.add(this.correction)
    return true
  }
}
