import {Box3,Bone,BufferGeometry,Matrix4,Object3D,SkinnedMesh,Vector3,Vector4,type Skeleton} from 'three'

// Pick the outermost skin vertices around each joint in bind space. Retain
// their actual weights, so a closing finger and a rolling thumb change the
// clearance without having to reskin the complete outfit on the CPU.
type Samples={R:number[],L:number[]}
const profiles=new WeakMap<BufferGeometry,Samples>()
function profile(skin:SkinnedMesh){
  const g=skin.geometry,cached=profiles.get(g)
  if(cached)return cached
  const p=g.getAttribute('position'),joints=g.getAttribute('skinIndex'),weights=g.getAttribute('skinWeight')
  const bones=skin.skeleton.bones
  const groups=bones.map(b=>/^(hand|thumb|index|middle|ring|little)/.test(b.name)?new Map<number,number>():null)
  const scores=new Float32Array(27*bones.length).fill(-Infinity)
  const q=new Vector3()
  for(let i=0;i<p.count;i++){
    let j=0
    for(let k=1;k<4;k++)if(weights.getComponent(i,k)>weights.getComponent(i,j))j=k
    const id=joints.getComponent(i,j),group=groups[id]
    if(!group||!weights.getComponent(i,j))continue
    q.fromBufferAttribute(p,i).applyMatrix4(skin.bindMatrix).applyMatrix4(skin.skeleton.boneInverses[id])
    let key=27*id
    for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)for(let z=-1;z<=1;z++,key++){
      const d=q.x*x+q.y*y+q.z*z
      if(d>scores[key]){scores[key]=d;group.set(key,i)}
    }
  }
  const result:Samples={L:[],R:[]}
  for(const [i,group] of groups.entries()){
    if(group)result[bones[i].name.endsWith('R')?'R':'L'].push(...new Set(group.values()))
  }
  profiles.set(g,result)
  return result
}

const v=()=>new Vector3()
type Joint={skeleton:Skeleton,id:number,pose:Matrix4}
// The gloves are fitted before construction. Store their immutable bind
// coordinates and nonzero influences in the original skin-weight order.
function samples(skin:SkinnedMesh,indices:number[],palette:Joint[]){
  const {skeleton,geometry}=skin
  const {position,skinWeight,skinIndex}=geometry.attributes
  const base=new Float64Array(indices.length*4),end=new Uint32Array(indices.length)
  const matrices:Matrix4[]=[],weights:number[]=[]
  const point=new Vector4()
  for(let j=0;j<indices.length;j++){
    const i=indices[j]
    point.set(position.getX(i),position.getY(i),position.getZ(i),1).applyMatrix4(skin.bindMatrix).toArray(base,j*4)
    for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k)
      if(weight===0)continue
      const id=skinIndex.getComponent(i,k)
      let joint=palette.find(p=>p.skeleton===skeleton&&p.id===id)
      if(!joint){
        joint={skeleton,id,pose:new Matrix4()}
        palette.push(joint)
      }
      matrices.push(joint.pose)
      weights.push(weight)
    }
    end[j]=weights.length
  }
  return {skin,indices,base,end,matrices,weights,bind:skin.bindMatrix.clone()}
}

export class GloveHull {
  private parts:ReturnType<typeof samples>[]=[]
  private palette:Joint[]=[]
  private points:Vector3[]=[]
  private bind=new Matrix4()
  private sample=v()
  private wrist=v()
  private hand:Bone
  constructor(model:Object3D,side:'R'|'L'){
    this.hand=model.getObjectByName('hand'+side) as Bone
    model.traverseVisible(o=>{
      if(!(o instanceof SkinnedMesh))return
      const indices=profile(o)[side]
      if(indices.length)this.parts.push(samples(o,indices,this.palette))
      for(let i=0;i<indices.length;i++)this.points.push(v())
    })
  }
  update(){
    this.hand.updateWorldMatrix(true,true)
    this.wrist.setFromMatrixPosition(this.hand.matrixWorld)
    // The IK solver can correct this grip several times per rendered frame.
    // Rebuild only the sampled joints on every pose, without using the
    // renderer's single-precision palette from the previous draw.
    for(const {skeleton,id,pose} of this.palette)
      pose.multiplyMatrices(skeleton.bones[id].matrixWorld,skeleton.boneInverses[id])
    let n=0
    for(const {skin,indices,base,end,matrices,weights,bind} of this.parts){
      this.bind.copy(skin.bindMatrixInverse).invert()
      if(skin.morphTargetInfluences||!skin.bindMatrix.equals(bind)){
        for(const i of indices)skin.getVertexPosition(i,this.points[n++]).applyMatrix4(this.bind)
        continue
      }
      let k=0
      for(let j=0;j<end.length;j++){
        const i=j*4,x=base[i],y=base[i+1],z=base[i+2],w=base[i+3]
        let px=0,py=0,pz=0
        for(;k<end[j];k++){
          const e=matrices[k].elements,weight=weights[k]
          px+=(e[0]*x+e[4]*y+e[8]*z+e[12]*w)*weight
          py+=(e[1]*x+e[5]*y+e[9]*z+e[13]*w)*weight
          pz+=(e[2]*x+e[6]*y+e[10]*z+e[14]*w)*weight
        }
        // Preserve the skin's actual local-to-world round trip, including
        // the pre-render bind inverse, for identical near-contact decisions.
        this.points[n++].set(px,py,pz).applyMatrix4(skin.bindMatrixInverse).applyMatrix4(this.bind)
      }
    }
  }
  expand(bounds:Box3,local?:Matrix4){
    const q=this.sample.copy(this.wrist)
    if(local)q.applyMatrix4(local)
    // The cuff remains padded around the wrist as the sleeve bends.
    bounds.expandByPoint(q.addScalar(-.048))
    bounds.expandByPoint(q.addScalar(.096))
    for(const p of this.points){
      q.copy(p)
      if(local)q.applyMatrix4(local)
      bounds.expandByPoint(q)
    }
    return bounds
  }
}
