import * as T from 'three'

type Side = -1 | 1
const up = new T.Vector3(0,1,0)

// The source character is in metres. Only read its bind data: the same
// character is subsequently trimmed and rebound for the first-person hands.
function joint(s:T.Skeleton,name:string){
  const i=s.bones.findIndex(b=>b.name===name)
  if(i<0)throw new Error('Missing workwear joint '+name)
  return new T.Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert())
}

class Leg {
  readonly thigh=new T.Bone()
  readonly shin=new T.Bone()
  readonly boot=new T.Bone()
  readonly bones=[this.thigh,this.shin,this.boot]
  readonly bounds=new T.Box3()
  readonly toFoot:T.Matrix4
  readonly upper:number
  readonly lower:number
  private readonly across=new T.Vector3(1,0,0)
  private readonly down=new T.Vector3()
  private readonly pole=new T.Vector3()
  private readonly knee=new T.Vector3()
  private readonly x=new T.Vector3()
  private readonly y=new T.Vector3()
  private readonly z=new T.Vector3()
  private readonly frame=new T.Matrix4()
  private readonly angle=new T.Euler(0,0,0,'YXZ')

  constructor(skeleton:T.Skeleton,readonly side:Side){
    const suffix=side===1?'R':'L'
    const hip=joint(skeleton,'thigh'+suffix),knee=joint(skeleton,'shin'+suffix)
    const ankle=joint(skeleton,'foot'+suffix),toe=joint(skeleton,'toe'+suffix).sub(ankle)
    this.upper=hip.distanceTo(knee)
    this.lower=knee.distanceTo(ankle)
    this.thigh.name='step-thigh'+suffix
    this.shin.name='step-shin'+suffix
    this.boot.name='step-boot'+suffix
    this.align(this.thigh,hip,knee,this.upper)
    this.align(this.shin,knee,ankle,this.lower)
    this.boot.position.copy(ankle)
    this.boot.quaternion.setFromAxisAngle(up,Math.atan2(-toe.x,-toe.z))
    for(const bone of this.bones)bone.updateMatrix()
    this.toFoot=this.boot.matrix.clone().invert()
  }

  private align(bone:T.Bone,from:T.Vector3,to:T.Vector3,length:number){
    const {x,y,z,across}=this
    y.subVectors(to,from)
    bone.scale.y=y.length()/length
    y.normalize()
    z.crossVectors(across,y).normalize()
    x.crossVectors(y,z)
    bone.position.copy(from)
    bone.quaternion.setFromRotationMatrix(this.frame.makeBasis(x,y,z))
  }

  pose(ankle:T.Vector3,hip:T.Vector3,yaw:number,pitch:number){
    const {boot,bounds,across,knee,down,pole,upper,lower}=this
    // The animation targets the instep. Offset the anatomical ankle so
    // pitching rotates the whole sole around that same contact reference.
    boot.scale.set(1,-.084/bounds.min.y,.260/(bounds.max.z-bounds.min.z))
    boot.quaternion.setFromEuler(this.angle.set(pitch,yaw,0,'YXZ'))
    boot.position.set(0,0,-.155-bounds.min.z*boot.scale.z).applyQuaternion(boot.quaternion).add(ankle)
    across.set(Math.cos(yaw),0,-Math.sin(yaw))
    down.subVectors(boot.position,hip)
    const distance=down.length()
    if(distance<1e-6)down.set(0,-1,0)
    else down.multiplyScalar(1/distance)
    pole.set(-across.z,0,across.x).negate().addScaledVector(across,this.side*.14)
    pole.addScaledVector(down,-pole.dot(down))
    if(pole.lengthSq()<1e-8)pole.copy(up)
    pole.normalize()
    // Preserve a small knee bend throughout the final weight transfer.
    const span=T.MathUtils.clamp(distance,.04,upper+lower-.001)
    const along=(upper*upper-lower*lower+span*span)/(2*span)
    knee.copy(hip).addScaledVector(down,distance*along/span)
      .addScaledVector(pole,Math.sqrt(Math.max(0,upper*upper-along*along)))
    this.align(this.thigh,hip,knee,upper)
    this.align(this.shin,knee,boot.position,lower)
  }
}

export class StepBoots {
  readonly root=new T.Group()
  private readonly left:Leg
  private readonly right:Leg
  private readonly waist=new T.Bone()

  constructor(scene:T.Group){
    const parts:T.SkinnedMesh<T.BufferGeometry,T.Material>[]=[]
    scene.traverse(o=>{
      if(o instanceof T.SkinnedMesh && /work twill|Cordura|cotton topstitch|Tread rubber|abrasion tread edge|safety shoe upper|heel stabiliser|footwear print/i.test(o.material.name))
        parts.push(o)
    })
    if(!parts.length)throw new Error('Missing worker footwear')
    this.root.name='Climbing workwear'
    this.left=new Leg(parts[0].skeleton,-1)
    this.right=new Leg(parts[0].skeleton,1)
    this.waist.name='step-waist'
    this.waist.position.lerpVectors(this.left.thigh.position,this.right.thigh.position,.5)
    this.waist.updateMatrix()
    const bones=[...this.left.bones,...this.right.bones,this.waist]
    this.root.add(...bones)
    const skeleton=new T.Skeleton(bones,bones.map(b=>b.matrix.clone().invert()))
    for(const part of parts)this.attach(part,skeleton)
    // Tuck the dark undershirt into the belt. The first-person camera can
    // see straight down into the open waist when looking at the lower rungs.
    const fabric=new T.SphereGeometry(1,40,14)
    const p=fabric.attributes.position
    const round=(n:number)=>Math.sign(n)*Math.abs(n)**.62
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i),a=Math.atan2(z,x)
      const fold=1+.016*Math.sin(13*a)+.009*Math.cos(21*a)
      p.setXYZ(i,.181*round(x)*fold,.027*round(p.getY(i)),.112*round(z)*fold)
    }
    fabric.computeVertexNormals()
    const shirt=new T.Mesh(fabric,new T.MeshStandardMaterial({color:0x1e3140,roughness:.94}))
    shirt.name='Tucked shirt hem'
    shirt.position.set(0,1.028,-.015).sub(this.waist.position)
    shirt.receiveShadow=true
    shirt.raycast=()=>{}
    this.waist.add(shirt)
  }

  // Compact the shared GLB materials to leg triangles. Keep both UV sets,
  // authored normals, cloth weights and boot detail without copying the
  // torso geometry, textures, or full animation skeleton.
  private attach(src:T.SkinnedMesh<T.BufferGeometry,T.Material>,skeleton:T.Skeleton){
    const g=src.geometry,a=g.attributes,p=a.position
    const name=src.material.name
    const cloth=/work twill|Cordura/i.test(name)
    const limit=cloth ? 1.06 : .24
    const remap=new Int32Array(p.count).fill(-1)
    const vertices:number[]=[],triangles:number[]=[]
    const index=g.index,count=index?index.count:p.count
    for(let i=0;i<count;i+=3){
      const x=index?index.getX(i):i,y=index?index.getX(i+1):i+1,z=index?index.getX(i+2):i+2
      if(p.getY(x)>limit||p.getY(y)>limit||p.getY(z)>limit)continue
      if(remap[x]<0)remap[x]=vertices.push(x)-1
      if(remap[y]<0)remap[y]=vertices.push(y)-1
      if(remap[z]<0)remap[z]=vertices.push(z)-1
      triangles.push(remap[x],remap[y],remap[z])
    }
    if(!vertices.length)return
    const geo=new T.BufferGeometry()
    geo.setIndex(triangles)
    for(const key of ['position','normal','uv','uv1']){
      const attr=a[key]
      if(!attr)continue
      const size=attr.itemSize,buf=new Float32Array(vertices.length*size)
      for(let j=0;j<vertices.length;j++)
        for(let k=0;k<size;k++)buf[j*size+k]=attr.getComponent(vertices[j],k)
      geo.setAttribute(key,new T.BufferAttribute(buf,size))
    }
    const ids=new Uint16Array(vertices.length*4),weights=new Float32Array(vertices.length*4)
    const isFoot=src.skeleton.bones.map(b=>/^(foot|toe)/.test(b.name))
    const isShin=src.skeleton.bones.map(b=>/^shin/.test(b.name))
    const point=new T.Vector3()
    for(let j=0;j<vertices.length;j++){
      const i=vertices[j],right=p.getX(i)>0,offset=right?3:0
      let foot=cloth?0:1,shin=0
      if(cloth){
        for(let k=0;k<4;k++){
          const id=a.skinIndex.getComponent(i,k),w=a.skinWeight.getComponent(i,k)
          if(isFoot[id])foot+=w
          if(isShin[id])shin+=w
        }
        // Keep the hem inside the padded collar even with a raised toe.
        foot=Math.max(foot,1-T.MathUtils.smoothstep(p.getY(i),.16,.245))
        shin*=1-foot
      }else{
        const leg=right?this.right:this.left
        leg.bounds.expandByPoint(point.fromBufferAttribute(p,i).applyMatrix4(leg.toFoot))
      }
      ids[4*j]=offset
      ids[4*j+1]=offset+1
      ids[4*j+2]=offset+2
      // The seam between the legs belongs to the pelvis. Weighting it to
      // either thigh would pull the fly apart on alternating steps.
      const waist=T.MathUtils.smoothstep(p.getY(i),.65,.855)
      ids[4*j+3]=6
      weights[4*j]=(1-shin-foot)*(1-waist)
      weights[4*j+3]=(1-shin-foot)*waist
      weights[4*j+1]=shin
      weights[4*j+2]=foot
    }
    geo.setAttribute('skinIndex',new T.BufferAttribute(ids,4))
    geo.setAttribute('skinWeight',new T.BufferAttribute(weights,4))
    const mesh=new T.SkinnedMesh(geo,src.material.clone())
    mesh.name='Step '+name
    mesh.bind(skeleton,new T.Matrix4())
    mesh.frustumCulled=false
    mesh.raycast=()=>{}
    mesh.receiveShadow=mesh.castShadow=true
    this.root.add(mesh)
  }

  pose(side:Side,ankle:T.Vector3,hip:T.Vector3,yaw:number,pitch:number){
    const leg=side===1?this.right:this.left
    leg.pose(ankle,hip,yaw,pitch)
    this.waist.position.lerpVectors(this.left.thigh.position,this.right.thigh.position,.5)
    this.waist.quaternion.setFromAxisAngle(up,yaw)
  }
}
