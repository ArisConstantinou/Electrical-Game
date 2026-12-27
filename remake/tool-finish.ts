import * as T from 'three'
import {grain} from './fracture'
import {finishes} from './surface'

const {min,max,floor,round,sqrt}=Math
const size=512,mask=size-1
let stock:T.DataTexture|undefined
const used=new WeakSet<T.Texture>()
// Models in one first-person rig are retired together. Reuse a single GPU
// binding across those models, but never borrow from a discardable NPC kit.
const shared=new WeakMap<T.Object3D,T.Texture>()

// One linear tile at a fixed scale of 21.5 cm. R = relief, G = roughness,
// B = deposits, A = pigment variation. Every part in a kit draws from the
// same source, including the apprentice's merged steel and polymer parts.
function surfaceTile(owner?:T.Object3D){
  const existing=owner&&shared.get(owner)
  if(existing)return existing
  if(!stock){
    let sample=0
    const data=new Uint8ClampedArray(size*size*4),rnd=()=>grain(++sample,237,51913)
    const at=(x:number,y:number)=>4*((x&mask)+size*(y&mask))
    function noise(x:number,y:number,n:number){
      const u=x*n/size,v=y*n/size,i=floor(u),j=floor(v)
      const a=grain(i,j,210),b=grain((i+1)%n,j,210)
      const c=grain(i,(j+1)%n,210),d=grain((i+1)%n,(j+1)%n,210)
      const fu=u-i,fv=v-j
      return (a+(b-a)*fu)*(1-fv)+(c+(d-c)*fu)*fv
    }
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const i=at(x,y),pit=rnd(),broad=noise(x,y,5),smear=noise(x,y,19)
      const fine=noise(x,y,79),speck=pit-.5
      const dust=max(0,.35*broad+.29*smear+.19*fine+.17*pit-.50)
      const rub=max(0,.67*smear+.33*broad-.68)
      data[i]=126+59*speck+23*(fine-.5)+dust*76
      data[i+1]=189+(fine-.5)*35+24*speck+165*dust-158*rub
      data[i+2]=dust*dust*181+max(0,pit-.989)*960
      data[i+3]=120+37*speck+52*(broad-.5)+51*(smear-.5)+38*(fine-.5)
    }
    // Taper paired scrape marks and break them up where the paint held.
    for(let j=0;j<320;j++){
      const x=rnd()*size,y=rnd()*size,len=2+65*rnd()**3
      const a=(rnd()-.5)*(j%3?.91:6.28),dx=Math.cos(a),dy=Math.sin(a)
      const bend=(rnd()-.5)*.11
      for(let d=0;d<len;d++){
        const s=d/len,weight=(.22+.78*rnd())*sqrt(1-(2*s-1)**2)
        const i=at(round(x+d*dx),round(y+d*(dy+s*bend)))
        data[i]-=weight*117
        data[i+1]-=weight*79
        data[i+2]+=weight*(j%4?56:0)
        data[i+3]+=weight*(j%4?87:-100)
      }
    }
    // Sparse mineral spatters, with smaller satellite grains.
    for(let j=0;j<130;j++){
      const cx=rnd()*size,cy=rnd()*size
      for(let k=0;k<8;k++){
        const r=k?.28+rnd()**3*1.25:.35+rnd()**3*3.35
        const x=round(cx+(rnd()-.5)*k*4),y=round(cy+(rnd()-.5)*k*4)
        const amount=.18+.69*rnd()
        for(let u=-4;u<=4;u++)for(let v=-4;v<=4;v++){
          const w=amount*min(1,r+.57+.41*rnd()-sqrt(u*u+v*v))
          if(w<=0)continue
          const i=at(x+u,y+v)
          data[i]+=113*w;data[i+1]+=95*w
          data[i+2]+=240*w;data[i+3]+=29*w
        }
      }
    }
    stock=new T.DataTexture(new Uint8Array(data.buffer),size,size)
    stock.name='Site kit · wear and cement'
    stock.wrapS=stock.wrapT=T.RepeatWrapping
    stock.magFilter=T.LinearFilter
    stock.minFilter=T.LinearMipmapLinearFilter
    stock.generateMipmaps=true
    stock.anisotropy=4
    stock.needsUpdate=true
  }
  // Release of a case, preview or worker must not invalidate another kit.
  const tile=stock.clone()
  used.add(tile)
  if(owner)shared.set(owner,tile)
  return tile
}

export function toolTexture(m:T.MeshStandardMaterial){
  return m.roughnessMap&&used.has(m.roughnessMap)?m.roughnessMap:null
}

// Sample in the frame of the part rather than screen space. A gouge follows
// the spindle as it spins and retains its width around a rolled edge.
export function wearShader(s:Parameters<T.Material['onBeforeCompile']>[0],crew=false){
  const vary='varying vec3 kitPoint,kitNormal;\n'
  s.vertexShader=vary+s.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n kitPoint=position; kitNormal=normal;')
  const r=crew?'vCrewFinish.x':'roughness'
  s.fragmentShader=vary+s.fragmentShader
    .replace('#include <roughnessmap_fragment>',`
      vec3 kitP=kitPoint*4.65;
      vec3 kitW=kitNormal*kitNormal;
      kitW*=kitW;
      kitW/=max(.00001,kitW.x+kitW.y+kitW.z);
      vec4 kit=texture2D(roughnessMap,kitP.zy)*kitW.x+
               texture2D(roughnessMap,kitP.xz+vec2(.41,.19))*kitW.y+
               texture2D(roughnessMap,kitP.xy+vec2(.17,.57))*kitW.z;
      float powder=clamp(kit.b*(.66+.36*max(0.,kitNormal.y))*(1.-.69*smoothstep(.72,.93,${r})),0.,.86);
      diffuseColor.rgb=mix(diffuseColor.rgb*(.50+.99*kit.a),vec3(.47,.391,.29),powder);
      float roughnessFactor=mix(clamp(${r}*(.45+.84*kit.g),.16,1.),.89,powder);
    `)
    .replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      vec3 kitX=dFdx(-vViewPosition),kitY=dFdy(-vViewPosition);
      vec2 kitD=vec2(dFdx(kit.r),dFdy(kit.r))*.00021/
        max(vec2(length(kitX),length(kitY)),vec2(.00030));
      vec3 kitU=normalize(kitX),kitV=normalize(kitY);
      vec3 kitA=cross(kitV,normal),kitB=cross(normal,kitU);
      float kitDet=dot(kitU,kitA);
      normal=normalize(max(abs(kitDet),.0001)*normal-sign(kitDet)*(kitD.x*kitA+kitD.y*kitB));
    `)
}

function workShader(s:Parameters<T.Material['onBeforeCompile']>[0]){wearShader(s)}
export function standardToolFinish(m:T.MeshStandardMaterial){
  return m.onBeforeCompile===workShader&&!!toolTexture(m)
}

function mark(m:T.MeshStandardMaterial){
  m.onBeforeCompile=workShader
  m.customProgramCacheKey=()=>'site-tool-v1'
  finishes.set(m,{kind:'tool'})
}

// The inspection copy drops the first-person projection. Three deliberately
// leaves compile callbacks behind when cloning a material.
export function inspectionFinish(source:T.Material){
  const copy=source.clone()
  if(copy instanceof T.MeshStandardMaterial&&toolTexture(copy))mark(copy)
  return copy
}

export function pipeFinish(m:T.MeshStandardMaterial){
  m.roughnessMap=surfaceTile()
  mark(m)
}

export function finishTool(root:T.Object3D,id:string,owner?:T.Object3D){
  let map:T.Texture|undefined
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    const m=o.material
    if(!(m instanceof T.MeshStandardMaterial)||m.transparent||m.emissive.getHex()||
       m.roughnessMap||m.bumpMap||m.normalMap||finishes.has(m)||
       m.onBeforeCompile!==T.Material.prototype.onBeforeCompile||
       (m.map&&id!=='pvc'))return
    m.roughnessMap=map??=surfaceTile(owner)
    mark(m)
  })
}
