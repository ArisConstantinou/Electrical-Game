import * as T from 'three'

type BoneBox={index:number,centre:T.Vector3,half:T.Vector3}

// Bound each immutable apprentice primitive in its bind pose once. A live
// vertex is a convex combination of the positions produced by its bones,
// so their transformed boxes enclose it throughout any change of pose.
function measure(g:T.BufferGeometry){
  const {position,skinWeight,skinIndex}=g.attributes
  if(!position||!skinWeight||!skinIndex||g.morphAttributes.position?.length)return null
  const rest=new Map<number,T.Box3>(),v=new T.Vector3()
  for(let i=0;i<position.count;i++){
    v.fromBufferAttribute(position,i)
    let sum=0
    for(let j=0;j<4;j++){
      const weight=skinWeight.getComponent(i,j)
      if(weight===0)continue
      if(!(weight>0))return null
      sum+=weight
      const index=skinIndex.getComponent(i,j)
      let box=rest.get(index)
      if(!box){box=new T.Box3();rest.set(index,box)}
      box.expandByPoint(v)
    }
    if(Math.abs(sum-1)>1e-6)return null
  }
  return Array.from(rest,([index,box])=>({
    index,centre:box.getCenter(new T.Vector3()),half:box.getSize(new T.Vector3()).multiplyScalar(.5)
  }))
}

// Only the apprentice template has immutable geometry and standard
// skinning. The projected first-person rig deliberately bypasses this.
const restBoxes=new WeakMap<T.BufferGeometry,BoneBox[]|null>()
export function prepareSkinBounds(root:T.Object3D){
  root.traverse(o=>{
    if(o instanceof T.SkinnedMesh&&!restBoxes.has(o.geometry))
      restBoxes.set(o.geometry,measure(o.geometry))
  })
}

export class SkinBounds {
  private readonly space=new T.Matrix4()
  private readonly transform=new T.Matrix4()
  private readonly centre=new T.Vector3()
  private readonly radius=new T.Vector3()
  private readonly bounds=new T.Box3()

  // The result is scratch space. Re-evaluate the live pose for each query,
  // since hands and feet can move between hose contact and the mirror.
  worldBox(mesh:T.SkinnedMesh){
    const boxes=restBoxes.get(mesh.geometry)
    if(!boxes?.length||mesh.morphTargetInfluences?.length)return
    const {bones,boneInverses}=mesh.skeleton
    this.space.multiplyMatrices(mesh.matrixWorld,mesh.bindMatrixInverse)
    const bounds=this.bounds.makeEmpty()
    for(const {index,centre,half} of boxes){
      if(!bones[index]||!boneInverses[index])return
      const transform=this.transform.multiplyMatrices(this.space,bones[index].matrixWorld)
        .multiply(boneInverses[index]).multiply(mesh.bindMatrix)
      const m=transform.elements,p=this.centre.copy(centre).applyMatrix4(transform)
      const {x,y,z}=half
      const r=this.radius.set(Math.abs(m[0])*x+Math.abs(m[4])*y+Math.abs(m[8])*z,
        Math.abs(m[1])*x+Math.abs(m[5])*y+Math.abs(m[9])*z,
        Math.abs(m[2])*x+Math.abs(m[6])*y+Math.abs(m[10])*z)
      bounds.expandByPoint(p.sub(r))
      bounds.expandByPoint(p.addScaledVector(r,2))
    }
    return bounds.expandByScalar(.002)
  }
}
