import {finishes} from './surface'
import * as T from 'three'

const {cos,sin,atan2,PI,exp}=Math
const {lerp,smoothstep}=T.MathUtils
const turn=2*PI
const V=T.Vector3
type Rim={index:number,angle:number,point:T.Vector3}
type Cloth={pos:number[],tint:number[],uv:number[],joints:number[],weights:number[],faces:number[],seams:number[][]}

// The worker scan has one open boundary at each glove. Preserve that boundary
// exactly (including its original skin weights) when sewing on a knitted cuff.
// UV seams in the scan duplicate some indices, so count edges by position.
function edgeOfGlove(geo:T.BufferGeometry,local:T.Matrix4,length:number){
  const pos=geo.getAttribute('position'),index=geo.index
  const samples=new Map<number,Rim>(),weld=new Map<string,number>(),edges=new Map<number,number>()
  const keys=new Map<number,number>()
  for(let i=0;i<pos.count;i++){
    const point=new V().fromBufferAttribute(pos,i).applyMatrix4(local)
    point.y-=length
    if(point.lengthSq()>.062**2)continue
    const key=point.toArray().map(v=>Math.round(v*1e6)).join(',')
    if(!weld.has(key)){
      weld.set(key,i)
      samples.set(i,{index:i,point,angle:atan2(point.z,point.x)})
    }
    keys.set(i,weld.get(key)!)
  }
  const stride=pos.count
  for(let i=0;i<(index?.count??stride);i+=3){
    for(let k=0;k<3;k++){
      const a=keys.get(index?index.getX(i+k):i+k),b=keys.get(index?index.getX(i+(k+1)%3):i+(k+1)%3)
      if(a===undefined||b===undefined||a===b)continue
      const edge=Math.min(a,b)*stride+Math.max(a,b)
      edges.set(edge,(edges.get(edge)??0)+1)
    }
  }
  const rim=new Set<number>()
  for(const [edge,count] of edges)if(count===1){
    rim.add(Math.floor(edge/stride));rim.add(edge%stride)
  }
  return [...rim].map(i=>samples.get(i)!).sort((a,b)=>a.angle-b.angle)
}

const knit=new T.Color(0x1e262e), cotton=new T.Color(0x394b55)
const reinforcement=new T.Color(0x2a3944),thread=new T.Color(0x819194)
const orange=new T.Color(0xe06924),reflector=new T.Color(0xb1bcb9)
const rows=[0,1.8,3,4,5,7,9,10,11,12,14,16,18,20,22,24,26,28,30,31,32,33,34,35,36,37,38,
  39,40,41,42,44,46,48,50,52,54,56,58,60,62,64,66,68,70,72,74,76,78,80,82,84]
for(let i=87;i<=510;i+=3)rows.push(i)

function addSleeve(cloth:Cloth,glove:T.SkinnedMesh,side:number){
  const sk=glove.skeleton,geo=glove.geometry
  const skin=geo.getAttribute('skinIndex'),weights=geo.getAttribute('skinWeight')
  const joint=(key:string)=>sk.bones.findIndex(b=>b.name.replaceAll('.','')===key+(side>0?'R':'L'))
  const fore=joint('forearm'),upper=joint('upper_arm'),hand=joint('hand')
  const thumb=joint('thumb01')
  if(fore<0||upper<0||hand<0)return false
  const jointFrame=(i:number)=>glove.bindMatrix.clone().invert().multiply(sk.boneInverses[i].clone().invert())
  const f=jointFrame(fore),b=jointFrame(upper)
  const length=sk.bones[hand].position.length(),upperLength=sk.bones[fore].position.length()
  const rim=edgeOfGlove(geo,f.clone().invert(),length)
  if(rim.length<12)return false
  const count=rim.length,segments=count*2,offset=cloth.pos.length/3
  const p=new V(),q=new V(),colour=new T.Color()
  // The face at the wrist has the scan's native topology. The next ring
  // doubles it, allowing rounded ribs without a T-junction at the join.
  cloth.seams.push([offset,offset+count])
  for(let i=0;i<=count;i++){
    const src=rim[i%count],id=src.index
    p.fromBufferAttribute(geo.getAttribute('position'),id)
    cloth.pos.push(p.x,p.y,p.z)
    cloth.tint.push(knit.r*.62,knit.g*.62,knit.b*.62)
    cloth.uv.push((src.angle-rim[0].angle)/turn+(i===count?1:0),0)
    for(let j=0;j<4;j++){
      cloth.joints.push(skin.getComponent(id,j))
      cloth.weights.push(weights.getComponent(id,j))
    }
    if(i===count)continue
    const a=offset+i,d=offset+count+1+i*2
    cloth.faces.push(a,a+1,d+1, a,d+1,d, a+1,d+2,d+1)
  }

  const base=cloth.pos.length/3
  for(let k=1;k<rows.length;k++){
    const start=cloth.pos.length/3
    cloth.seams.push([start,start+segments])
    const mm=rows[k],s=mm*.001
    const elbow=s-length
    const above=smoothstep(elbow,-.044,.047)
    const cuff=smoothstep(mm,38,53),release=smoothstep(mm,2,17)
    const jointMix=smoothstep(elbow,-.066,.068)
    for(let i=0;i<=segments;i++){
      const n=Math.floor(i/2)%count,src=rim[n],next=rim[(n+1)%count]
      const theta=src.angle+(i%2?.5:0)*(next.angle-src.angle+(n===count-1?turn:0))+(i===segments?turn:0)
      const u=(theta-rim[0].angle)/turn
      const a=lerp(theta,rim[0].angle+turn*i/segments,smoothstep(mm,0,29))
      const x=cos(a),z=sin(a)
      // Distances below are millimetres. Wrist and elbow taper are fitted
      // to the elliptical section of the two source arms in bone space.
      const turnup=sin(a*2+side)*2.4+sin(a*3+mm*.018+side)*1.5
      const t=mm+turnup*cuff+sin(a*3+side)*.9
      const bell=(at:number,width:number)=>exp(-((t-at)**2)/(width*width))
      const thick=smoothstep(mm,27,178)
      const roll=.53*cos(32*a)+.34*sin(9*a+side)
      const cuffEdge=.85*bell(4,1.4)+.75*bell(30,1.2)+1.2*bell(39,1.6)
      const gathered=3.3*bell(52,5)-1.4*bell(59,2)+2.5*bell(67,4)
      const fluting=sin(5*a+mm*.008)+.8*sin(9*a-mm*.022+side)+.7*cos(2*a+mm*.026)
      const drape=gathered+fluting+2*bell(101,7)-1.2*bell(111,4)+2.1*bell(159,10)
        +(2.8+1.6*sin(a))*bell(201,9)-1.3*bell(211,4)+3.4*bell(232,8)+2*bell(278,12)
      const seamAngle=a+side*(.83+.18*sin(s*12))
      const seam=Math.abs(atan2(sin(seamAngle),cos(seamAngle)))
      const nearSeam=seam<.11
      const ridge=1.2*exp(-((seam-.079)**2)/.002)
      const rib=roll+cuffEdge+1.3*bell(10,2.4)
      const edge=lerp(rib,drape+ridge,cuff)
      const rx=lerp(29+mm*.061,39+15*thick+19*smoothstep(elbow,.02,.22),cuff)+edge
      const rz=lerp(33+mm*.052,40+11*thick+20*smoothstep(elbow,.01,.23),cuff)+edge
      const cx=side*(1.7+2.6*thick),cz=5.8*smoothstep(mm,12,106)-8*above
      p.set((cx+x*rx)*.001,length-s,(cz+z*rz)*.001).applyMatrix4(f)
      if(above){
        q.set((cx+x*rx)*.001,upperLength-elbow,(cz+z*rz)*.001).applyMatrix4(b)
        p.lerp(q,above)
      }
      if(release<1){
        q.copy(src.point)
        if(i%2)q.lerp(next.point,.5)
        q.y+=length-s
        q.x*=1+s*7;q.z*=1+s*7
        q.applyMatrix4(f)
        p.lerp(q,release)
      }
      cloth.pos.push(p.x,p.y,p.z)
      const panel=smoothstep(t,144,157)*(1-smoothstep(t,286,300))*smoothstep(-side*x,.22,.38)
      colour.copy(knit).lerp(cotton,cuff).lerp(reinforcement,panel)
      if(mm>=32&&mm<=35)colour.copy(reflector)
      else if(mm===37||mm===38)colour.copy(orange)
      else if(nearSeam&&mm>46)colour.lerp(thread,mm%6<3?.43:.1)
      const shade=(.87+.08*cos(4*a+t*.021)+.035*sin(8*a-t*.04))*(1+edge*.042)
        *(1-.29*bell(42,3))*(1-.18*bell(6,1.7))
      cloth.tint.push(colour.r*shade,colour.g*shade,colour.b*shade)
      cloth.uv.push(lerp(u,i/segments,smoothstep(mm,0,29)),s)

      if(mm<43){
        // Ease the source glove weights into the forearm as the cuff
        // leaves the wrist. Retain the thumb root's small influence.
        const mix=smoothstep(mm,0,42)
        let total=0
        for(const j of [fore,hand,thumb]){
          const weightAt=(id:number)=>{
            for(let c=0;c<4;c++)if(skin.getComponent(id,c)===j)return weights.getComponent(id,c)
            return 0
          }
          const weight=lerp(weightAt(src.index),weightAt(next.index),i%2?.5:0)*(1-mix)
          cloth.joints.push(Math.max(0,j));cloth.weights.push(weight);total+=weight
        }
        cloth.joints.push(fore);cloth.weights.push(Math.max(0,1-total))
      }else{
        cloth.joints.push(fore,upper,0,0)
        cloth.weights.push(1-jointMix,jointMix,0,0)
      }
      if(i<segments&&k<rows.length-1){
        const id=base+(k-1)*(segments+1)+i,nextRow=id+segments+1
        cloth.faces.push(id,id+1,nextRow, id+1,nextRow+1,nextRow)
      }
    }
  }
  return true
}

function clothMaterial(){
  const mat=new T.MeshStandardMaterial({name:'Slate cotton twill and ribbed cuff',roughness:.89,vertexColors:true,side:T.DoubleSide})
  finishes.set(mat,{kind:'twill'})
  mat.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 twillUv;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n twillUv=uv;')
    shader.fragmentShader='varying vec2 twillUv;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 thread=twillUv*vec2(188.,760.);
      float fibre=sin(6.283185*thread.x+2.1*thread.y)*cos(3.141593*thread.y);
      float fade=1.-smoothstep(.15,.55,length(fwidth(thread)));
      float wale=cos(6.283185*twillUv.x*74.);
      float cuff=1.-smoothstep(.038,.044,twillUv.y);
      float hem=1.-smoothstep(.00045,.0011,abs(twillUv.y-.044));
      float stitch=smoothstep(-.55,-.35,cos(twillUv.x*6.283185*83.));
      diffuseColor.rgb*=1.+.135*fibre*fade+.09*wale*cuff*(1.-smoothstep(.25,.55,fwidth(twillUv.x)*74.));
      diffuseColor.rgb+=vec3(.11,.12,.12)*hem*stitch;
    `)
  }
  return mat
}

// Called once on the isolated first-person arms in their original bind pose.
// No per-frame cuff updates. The worker's own skeleton deforms the garment.
export function fitWorkwear(scene:T.Group){
  let glove:T.SkinnedMesh|undefined
  const layers:T.SkinnedMesh[]=[]
  scene.traverse(o=>{
    if(!(o instanceof T.SkinnedMesh)||!o.visible)return
    if(o.material.name==='Scanned graphite work glove')glove=o
    else layers.push(o)
  })
  if(!glove||!glove.parent)return
  const cloth:Cloth={pos:[],tint:[],uv:[],joints:[],weights:[],faces:[],seams:[]}
  if(!addSleeve(cloth,glove,1)||!addSleeve(cloth,glove,-1))return
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(cloth.pos,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(cloth.tint,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(cloth.uv,2))
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(cloth.joints,4))
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(cloth.weights,4))
  geo.setIndex(cloth.faces)
  geo.computeVertexNormals()
  // Match normals across the UV cut, including the moving wrist seam.
  const normals=geo.getAttribute('normal'),n=new V(),other=new V()
  for(const [a,b] of cloth.seams){
    n.fromBufferAttribute(normals,a).add(other.fromBufferAttribute(normals,b)).normalize()
    normals.setXYZ(a,n.x,n.y,n.z);normals.setXYZ(b,n.x,n.y,n.z)
  }
  const mesh=new T.SkinnedMesh(geo,clothMaterial())
  mesh.name='First-person work shirt · articulated sleeves and cuffs'
  mesh.bindMode=glove.bindMode
  mesh.bind(glove.skeleton,glove.bindMatrix)
  mesh.position.copy(glove.position);mesh.rotation.copy(glove.rotation);mesh.scale.copy(glove.scale)
  mesh.frustumCulled=false
  mesh.castShadow=mesh.receiveShadow=true
  mesh.raycast=()=>{}
  glove.parent.add(mesh)
  for(const layer of layers)layer.visible=false
}
