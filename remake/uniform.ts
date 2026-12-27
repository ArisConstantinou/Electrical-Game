import {finishes} from './surface'
import {grain} from './fracture'
import * as T from 'three'

const {abs,cos,sin,PI}=Math
const {smoothstep}=T.MathUtils

// Isolate only the relief pocket. One continuous cut runs over the
// rest of the garment, regardless of the scan's triangulated seams.
function shirtPanels(geometry:T.BufferGeometry){
  const pos=geometry.getAttribute('position'),index=geometry.index!
  const parent=Int32Array.from({length:pos.count},(_,i)=>i)
  function find(i:number){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  for(let i=0;i<index.count;i+=3){
    const p=find(index.getX(i))
    parent[find(index.getX(i+1))]=p
    parent[find(index.getX(i+2))]=p
  }
  const limits=new Map<number,T.Box3>(),v=new T.Vector3()
  for(let i=0;i<pos.count;i++){
    const root=find(i)
    let box=limits.get(root)
    if(!box)limits.set(root,box=new T.Box3())
    box.expandByPoint(v.fromBufferAttribute(pos,i))
  }
  const panel=new T.BufferAttribute(new Float32Array(pos.count),1)
  for(let i=0;i<pos.count;i++){
    const {min,max}=limits.get(find(i))!
    const pocket=min.x>.035&&max.x<.15&&max.z<-.12
    panel.setX(i,pocket?1:0)
  }
  geometry.setAttribute('cutPanel',panel)
}

function vest(mat:T.MeshStandardMaterial){
  mat.color.setScalar(1)
  finishes.set(mat,{kind:'vest'})
  mat.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float cutPanel; varying vec4 vCover;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n vCover=vec4(position,cutPanel);')
    shader.fragmentShader='varying vec4 vCover;\n'+shader.fragmentShader
      .replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 cloth=vCover.xyz;
        float x=abs(cloth.x), y=cloth.y;
        float aa=clamp(.58*max(fwidth(cloth.x),fwidth(cloth.y)),.00035,.0035);
        // Cut the armholes and neckline continuously across the scan's
        // disconnected fabric islands, before the rig deforms the shirt.
        float front=1.-smoothstep(-.075,-.025,cloth.z);
        float neck=length(vec2(x,(1.515-y)*mix(1.49,1.025,front)))-.129;
        float shoulder=.151+.044*smoothstep(1.316,1.468,y)
                           +.052*(1.-smoothstep(1.175,1.262,y));
        float opening=min(neck,min(shoulder-x,y-.997));
        float lip=clamp(.62*fwidth(opening),.00032,.0026);
        float jacket=smoothstep(-lip,lip,opening);
        float binding=1.-smoothstep(.0022-lip,.0022+lip,abs(opening));
        float stitch=1.-smoothstep(.00046-lip,.00046+lip,abs(opening-.0042));
        float ribFade=1.-smoothstep(.0005,.0017,aa);
        float ribs=cos(2660.*(cloth.x+.61*cloth.y+cloth.z))*ribFade;
        float rail=.110+.040*smoothstep(1.304,1.461,y);
        float braces=max(abs(x-rail)-.021,1.154-y);
        float belts=min(abs(y-1.058),abs(y-1.155))-.022;
        float edge=min(belts,braces);
        float silver=1.-smoothstep(-aa,aa,edge);
        float piping=1.-smoothstep(.0007-aa,.0007+aa,abs(edge-.0015));
        float zipper=front*(1.-smoothstep(.010-aa,.010+aa,x));
        float teeth=(1.-smoothstep(.003-aa,.003+aa,x))*
          (.69+.2*cos(1745.*y)*ribFade);
        vec3 navy=vec3(.041,.070,.090);
        vec3 orange=vec3(.92,.115,.013);
        vec3 web=mix(orange,vec3(.46,.51,.49),silver)*(1.-piping*.53);
        web=mix(web,vec3(.013,.018,.021)+vec3(.21,.22,.21)*teeth,zipper);
        web=mix(navy,web,jacket);
        web=mix(web,vec3(.013,.022,.028)*(1.+.22*ribs),binding);
        web*=1.-stitch*(.34+.16*ribs);
        web*=1.+.035*ribs;
        if(vCover.w>.5){
          // The stitched pocket has its own flap and reinforced welt.
          float fold=smoothstep(1.299-aa,1.299+aa,y);
          float seam=1.-smoothstep(.001-aa,.001+aa,abs(y-1.297));
          web=mix(orange*.79,navy,fold)*(1.-seam*.62);
          silver=0.;
        }
        float refTrim=silver*jacket*(1.-zipper)*(1.-binding);
        diffuseColor.rgb*=web;
      `)
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.41,refTrim);')
      .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n metalnessFactor=mix(metalnessFactor,.25,refTrim);')
  }
}

// Knit wristbands are turned around the actual forearm spindle. The return
// at either end tucks into the cloth instead of leaving open cylinder edges.
function cuff(bone:T.Bone,hand:T.Bone){
  const pos=hand.position.y
  const profile=[[31,-54],[40,-54],[42,-52],[42,-49],[40,-47],[39,-44],
    [39,-42],[39.5,-41],[39.5,-39],[39,-38],[38.5,-32],[38,-14],
    [38.4,-12],[38.4,-10],[38,-9],[38,-6],[37,-4],[29,-3],[26,-7]]
  const geometry=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(.001*r,pos+.001*y)),96)
  const p=geometry.getAttribute('position')
  const color=new T.BufferAttribute(new Float32Array(p.count*3),3)
  const dye=new T.Color()
  for(let i=0;i<p.count;i++){
    const pIndex=i%profile.length
    const a=2*PI*Math.floor(i/profile.length)/96
    const thread=.5+.5*cos(a*32)
    const radius=1+.016*thread+.009*sin(3*a)
    p.setXYZ(i,p.getX(i)*radius,p.getY(i),p.getZ(i)*radius)
    dye.setHex(pIndex===7||pIndex===8?0xc2cec7:pIndex===12||pIndex===13?0xe16a28:0x1e262a)
    dye.multiplyScalar(.74+.26*thread)
    color.setXYZ(i,dye.r,dye.g,dye.b)
  }
  geometry.setAttribute('color',color)
  geometry.computeVertexNormals()
  const band=new T.Mesh(geometry,new T.MeshStandardMaterial({roughness:.88,vertexColors:true,side:T.DoubleSide}))
  band.name='Ribbed knit cuff · '+bone.name
  band.castShadow=band.receiveShadow=true
  bone.add(band)
}

// Tailor the visible sleeve and glove directly on the scanned arms. Keep
// all four skin weights and the hand/finger topology. This also keeps seam
// duplicates coincident throughout a walk, turn and raised inspection pose.
function tailorArms(mesh:T.SkinnedMesh){
  const {geometry:g,skeleton}=mesh
  const p=g.getAttribute('position'),names=skeleton.bones.map(b=>b.name)
  const color=new T.BufferAttribute(new Float32Array(p.count*3),3)
  const target=new T.Vector3(),local=new T.Vector3(),shade=new T.Color()
  const glove=new T.Color(0x152636),cloth=new T.Color(0x394b55)
  const skin=(mesh.material as T.MeshStandardMaterial).color
  const indices=g.getAttribute('skinIndex'),weights=g.getAttribute('skinWeight')
  const sides=['L','R'].map(s=>{
    const f=names.indexOf('forearm'+s),h=names.indexOf('hand'+s)
    cuff(skeleton.bones[f],skeleton.bones[h])
    const bind=skeleton.boneInverses[f].clone().multiply(mesh.bindMatrix)
    return {bind,undo:bind.clone().invert()}
  })
  for(let i=0;i<p.count;i++){
    target.fromBufferAttribute(p,i)
    const {bind,undo}=sides[target.x>0?1:0]
    local.copy(target).applyMatrix4(bind)
    const s=local.y,a=Math.atan2(local.z,local.x)
    const arm=smoothstep(abs(target.x),.128,.168)
    const wrist=smoothstep(s,.195,.214)
    let finger=0
    for(let k=0;k<4;k++){
      if(/^(thumb|index|middle|ring|little)/.test(names[indices.getComponent(i,k)]))finger+=weights.getComponent(i,k)
    }
    const fold=sin(95*s+2.35*sin(2*a+6*s))*.0018+.0011*sin(6*a+9*s)
    const gather=.0024*cos(118*s+1.6*cos(3*a))*smoothstep(s,.09,.16)
    const thickness=(.0065+fold+gather)*arm*smoothstep(s,-.114,-.065)*(1.-smoothstep(s,.158,.198))
    // Ease the underlayer beneath the elastic rather than allowing a
    // fold or the ulnar ridge to poke through its outer edge.
    const r=Math.max(.019,Math.hypot(local.x,local.z))
    const padded=r+thickness+.001*wrist*(1-finger)
    const compression=smoothstep(s,.174,.190)*(1-smoothstep(s,.238,.246))
    const scale=(padded-compression*Math.max(0,padded-.0355))/r
    local.x*=scale;local.z*=scale
    target.copy(local).applyMatrix4(undo)
    p.setXYZ(i,target.x,target.y,target.z)
    shade.copy(skin).lerp(cloth,arm).lerp(glove,wrist)
    shade.multiplyScalar(1+arm*(1-wrist)*fold*54-.19*finger)
    color.setXYZ(i,shade.r,shade.g,shade.b)
  }
  g.setAttribute('color',color)
  g.computeVertexNormals();g.computeBoundingSphere()
  // The head and the arms share a skin material in the source GLB.
  mesh.material=new T.MeshStandardMaterial({name:'Slate cotton and dipped work gloves',vertexColors:true,roughness:.86,side:T.DoubleSide})
}

// The reduced scan has separate head and arm panels below the collar.
// Ease both hidden panels under the same neckline in the bind pose, and
// let the jacket hem clear the trouser waistband during a deep squat.
function fitLayers(mesh:T.SkinnedMesh,neck:boolean){
  const g=mesh.geometry,p=g.getAttribute('position')
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    if(neck){
      const tuck=smoothstep(y,1.399,1.448)*(1-smoothstep(y,1.491,1.527))*
        smoothstep(z,.010,.048)*smoothstep(abs(x),.025,.067)
      p.setXYZ(i,x*(1-.067*tuck),y-.006*tuck,z-.021*tuck)
    }else{
      const hem=(1-smoothstep(y,1.009,1.107))*smoothstep(y,.931,.974)*smoothstep(z,.006,.062)
      p.setXYZ(i,x*(1+.045*hem),y,z+.020*hem)
    }
  }
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere()
}

// The tape and screwdrivers live on the skinned work trousers. Bake their
// abrasion into bind-space colours so they keep the existing body batch,
// including when a worker gets wet. Leave garment prints and PPE alone.
function pocketTools(g:T.BufferGeometry,m:T.MeshStandardMaterial){
  const p=g.attributes.position,n=g.attributes.normal
  const colors=new T.BufferAttribute(new Float32Array(p.count*3),3)
  const steel=m.metalness>.5,base=m.color.clone()
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const random=grain(Math.round(x*490),Math.round(y*490),Math.round(z*490))
    const grainy=grain(Math.floor(x*76),Math.floor(y*76),Math.floor(z*76))
    const up=Math.max(0,n.getY(i))
    const rub=Math.max(0,random*.65+grainy*.35-.70)
    const light=(steel?.78:.62)+.12*grainy+.11*up
    const dust=(steel?.014:.027)+up*.072+rub*.43
    colors.setXYZ(i,base.r*light+.35*dust,base.g*light+.287*dust,base.b*light+.202*dust)
  }
  g.setAttribute('color',colors)
  m.vertexColors=true
  m.color.setScalar(1)
  m.roughness=steel?.44:.64
}

export function fitUniform(model:T.Object3D){
  model.traverse(o=>{
    if(!(o instanceof T.SkinnedMesh))return
    o.castShadow=o.receiveShadow=true
    const m=o.material as T.MeshStandardMaterial
    if(m.name==='Milwaukee hand-tool red'||m.name==='Tool steel'){
      pocketTools(o.geometry,m)
    }else if(m.name==='Milwaukee grey cotton'){
      shirtPanels(o.geometry)
      fitLayers(o,false)
      vest(m)
    }else if(m.name.startsWith('Skin')){
      fitLayers(o,true)
      if(o.geometry.boundingBox!.max.x>.30)tailorArms(o)
    }else if(m.name==='Natural nail plate'){
      o.visible=false
    }else if(m.name==='Grey rib-knit crew collar'||m.name==='Grey cotton topstitch'){
      if(m.name==='Grey cotton topstitch')fitLayers(o,false)
      // Coplanar scan islands at the hems flicker when the shoulder turns.
      m.color.setHex(0x374852)
      m.polygonOffset=true
      m.polygonOffsetFactor=-1
      m.polygonOffsetUnits=-2
    }
  })
}
