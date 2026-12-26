import {Box3,BufferGeometry,Matrix4,Mesh,Object3D,PerspectiveCamera,Vector3} from 'three'
import type {Wall} from './world'
import type {Solid} from './plan'
import type {PieceBounds} from './site-kit'

// Compact the visible triangles once per geometry. Bins preserve the narrow
// bit and independent moving parts instead of fitting one box around the gun.
const profiles=new WeakMap<BufferGeometry,Box3[]>()
function cells(g:BufferGeometry){
  const cached=profiles.get(g)
  if(cached)return cached
  const p=g.getAttribute('position'),q=new Vector3()
  const bins=new Map<number,Box3>()
  for(let i=0;i<p.count;i++){
    q.fromBufferAttribute(p,i)
    const key=Math.floor(q.x*32)+256*Math.floor(q.y*32)+65536*Math.floor(q.z*32)
    let b=bins.get(key)
    if(!b)bins.set(key,b=new Box3())
    b.expandByPoint(q)
  }
  const out=[...bins.values()]
  profiles.set(g,out)
  return out
}

type Face={wall:Wall,local:Matrix4,box:Box3}
const axes=['x','y','z'] as const
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const margin=.0015

export class ToolClearance{
  private walls:Face[]=[]
  private obstacles:Box3[]=[]
  private meshes:Mesh[]=[]
  private bounds=new Box3()
  private sample=new Box3()
  private matrix=new Matrix4()
  private eye=v()
  private shift=v()
  private move=v()
  private normal=v()
  private correction=v()
  private best=0
  private ground?:(x:number,z:number)=>number

  bind(walls:Wall[],structure:Object3D[],solids:Solid[],ground?:(x:number,z:number)=>number){
    this.ground=ground
    this.walls=walls.map(wall=>{
      const {width,height,depth}=wall.spec
      return {wall,local:wall.root.matrixWorld.clone().invert(),
        box:new Box3(v(-width/2,0,-depth),v(width/2,height,0))}
    })
    this.obstacles=solids.map(s=>new Box3(v(s.x-s.w/2,0,s.z-s.d/2),v(s.x+s.w/2,s.top,s.z+s.d/2)))
    for(const mesh of structure)for(const {box} of (mesh.userData.pieces??[]) as PieceBounds[]){
      if(!box.isEmpty())this.obstacles.push(box)
    }
  }

  private gather=(node:Object3D)=>{
    if(node instanceof Mesh&&node.geometry.getAttribute('position'))this.meshes.push(node)
  }

  private measure(local?:Matrix4){
    this.bounds.makeEmpty()
    for(const m of this.meshes){
      if(local)this.matrix.multiplyMatrices(local,m.matrixWorld)
      else this.matrix.copy(m.matrixWorld)
      for(const b of cells(m.geometry)){
        this.sample.copy(b).applyMatrix4(this.matrix)
        this.bounds.union(this.sample)
      }
    }
    this.bounds.translate(this.shift)
  }

  // At a jamb the closest separating face can be the end of the wall.
  // Always move to the eye side, including when a short tool is entirely
  // beyond a thin partition after a quick turn.
  private separate(box:Box3,face?:Face,front=box.max.z,back=box.min.z){
    const {min,max}=this.bounds
    const eye=this.eye
    if(min.x>box.max.x||max.x<box.min.x||min.y>box.max.y||max.y<box.min.y)return
    if(min.z>front||max.z<back){
      if(!face||min.z>front&&eye.z>=back||max.z<back&&eye.z<=front)return
    }
    let distance=Infinity
    for(const axis of axes){
      const high=axis==='z'?front:box.max[axis],low=axis==='z'?back:box.min[axis]
      const sign=eye[axis]>high?1:eye[axis]<low?-1:0
      if(!sign)continue
      const d=(sign>0?high-min[axis]:max[axis]-low)+margin
      if(d<distance){
        distance=d
        this.normal.set(0,0,0)[axis]=sign
      }
    }
    if(!Number.isFinite(distance)||distance<=this.best)return
    if(face)this.normal.transformDirection(face.wall.root.matrixWorld)
    this.correction.copy(this.normal).multiplyScalar(distance)
    this.best=distance
  }

  private wallTest(face:Face,hammer:boolean){
    const {wall,box,local}=face
    const back=this.eye.z<box.min.z*.5
    const limits=this.bounds
    if(limits.min.x>box.max.x+.005||limits.max.x<box.min.x-.005||
       limits.min.y>box.max.y||limits.max.y<0)return
    const leading=back?box.min.z-limits.max.z:limits.min.z
    if(leading>.048)return
    // A crosswise approach sees the finite thickness of the return.
    if(this.eye.z>=box.min.z&&this.eye.z<=0){
      this.separate(box,face,.012,box.min.z-.012)
      return
    }
    // HammerContact already samples the actual chisel edge and shaft
    // against both sides of the damaged wall. Avoid a second plane at
    // the mouth of a chase that would push the chisel off its backing.
    if(hammer&&this.eye.x>=box.min.x&&this.eye.x<=box.max.x&&this.eye.y>=0&&this.eye.y<=box.max.y)return
    let deepest=0
    for(const mesh of this.meshes){
      this.matrix.multiplyMatrices(local,mesh.matrixWorld)
      for(const b of cells(mesh.geometry)){
        const part=this.sample.copy(b).applyMatrix4(this.matrix).translate(this.shift)
        const z=back?box.min.z-part.max.z:part.min.z
        if(z>.048||part.min.x>box.max.x||part.max.x<box.min.x||part.min.y>box.max.y||part.max.y<0)continue
        const l=Math.max(part.min.x,box.min.x),r=Math.min(part.max.x,box.max.x)
        const bottom=Math.max(0,part.min.y),top=Math.min(part.max.y,box.max.y)
        for(let i=0;i<5;i++){
          const x=i===4?(l+r)*.5:i&1?l:r,y=i===4?(bottom+top)*.5:i&2?bottom:top
          const coat=back?0:wall.frontAt?.(x,y)??0
          const d=coat>0?-coat:Math.min(wall.body.contactDepth(x,y,back),wall.pipeDepth?.(x,y,back)??Infinity,wall.boxDepth?.(x,y,back)??Infinity)
          deepest=Math.max(deepest,-z-d+margin)
        }
      }
    }
    if(deepest<=this.best)return
    // Use the finite slab edge if clearing a return takes less travel.
    if(back)this.separate(box,face,0,limits.max.z-deepest+margin)
    else this.separate(box,face,limits.min.z+deepest-margin)
  }

  resolve(root:Object3D,camera:PerspectiveCamera,cuttingFace?:Wall){
    if(!root.visible||!this.walls.length&&!this.obstacles.length&&!this.ground)return 0
    root.updateWorldMatrix(true,true)
    this.meshes.length=0
    root.traverseVisible(this.gather)
    if(!this.meshes.length)return 0
    this.move.set(0,0,0)
    for(let pass=0;pass<6;pass++){
      this.best=0
      this.shift.copy(this.move)
      this.eye.copy(camera.position)
      this.measure()
      if(this.ground){
        const {min,max}=this.bounds
        const floor=this.ground((min.x+max.x)*.5,(min.z+max.z)*.5)
        if(min.y<floor+margin){
          this.best=floor+margin-min.y
          this.correction.set(0,this.best,0)
        }
      }
      for(const box of this.obstacles){
        if(this.bounds.intersectsBox(box))this.separate(box)
      }
      for(const face of this.walls){
        this.eye.copy(camera.position).applyMatrix4(face.local)
        if(face.box.distanceToPoint(this.eye)>1.85)continue
        this.shift.copy(this.move).applyMatrix4(face.local).sub(this.normal.setFromMatrixPosition(face.local))
        this.measure(face.local)
        this.wallTest(face,face.wall===cuttingFace)
      }
      if(this.best<.00001)break
      this.move.add(this.correction)
    }
    const distance=this.move.length()
    if(distance>0){
      this.move.transformDirection(camera.matrixWorldInverse)
      root.position.addScaledVector(this.move,distance)
    }
    return distance
  }
}
