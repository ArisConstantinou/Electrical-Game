import {type Material,MeshStandardMaterial,type Texture} from 'three'
import type {Node,NodeMaterial,MeshStandardNodeMaterial} from 'three/webgpu'
import {attribute,cameraProjectionMatrix,materialColor,materialMetalness,materialRoughness,materialNormal,
  normalView,normalGeometry,positionGeometry,positionView,positionViewDirection,texture,uniform,uv,vec2,vec3,vec4,wgslFn,
  dot,mix,smoothstep,normalMap} from 'three/tsl'
import {eyeTransforms,finishes} from './surface'
import {toolTexture} from './tool-finish'

// Match the contact-aware view projection in WorkerRig. The vertex has
// already gone through skinning and instancing when positionView is read.
const eyeProjection=wgslFn(`
fn workerProjection(pos:vec3f, proj:mat4x4f, eye:vec3f, advance:f32, axis:vec3f)->vec4f{
  let physical=proj*vec4f(pos,1.);
  let lens=vec2f(proj[0][0],proj[1][1]);
  let zoom=1.+.85*max(0.,advance);
  let xy=(physical.xy+lens*eye.xy*(pos.z-eye.z))/zoom;
  var clip=vec4f(xy,physical.zw);
  if(abs(advance)>.00001){
    let depth=physical.w-advance;
    clip=vec4f(xy,-proj[2][2]*depth+proj[3][2]*(1.+advance/eye.z),depth);
  }
  if(eye.z<0. && pos.z-eye.z<.22){
    let along=dot(pos-vec3f(0.,0.,eye.z),axis);
    let shift=lens*along*((axis.xy+eye.xy*axis.z)*physical.w/(zoom*clip.w)-axis.xy);
    clip=mix(vec4f(physical.xy+shift,physical.zw),clip,smoothstep(.016,.18,along));
  }
  return clip;
}`)

const fired=wgslFn(`
fn clayBody(base:vec3f, grit:f32, mottling:f32, dragged:f32, y:f32)->vec4f {
  let bloom=smoothstep(.20,.33,.58*dragged+.42*mottling+.27*(grit-.14));
  let dust=.26*(1.-smoothstep(0.,.23,y+.28*(mottling-.14)));
  let porous=vec3f(.53,.174,.082)*clamp(.65+1.9*dragged+.52*grit,.44,1.34);
  var body=mix(base,porous,.51);
  body=mix(body,dot(body,vec3f(.38,.47,.15))*vec3f(1.24,.81,.62),.55);
  body*=clamp(.93+1.64*(grit-.14)+1.5*(mottling-.14),.46,1.55);
  body=mix(body,vec3f(.38,.30,.218)*(.8+1.4*grit),clamp(.71*bloom+dust,0.,.76));
  let height=dot(base,vec3f(.00049,.00035,0.))+.0043*grit+.0042*dragged+.0013*bloom;
  return vec4f(body,height);
}`)
const reliefUV=wgslFn(`
fn brickAtlas(st:vec2f)->vec2f {
  let cell=st*vec2f(2.,4.);
  let id=floor(cell);
  return vec2f(.37+id.x*.33+(id.y%2.)*.0833,.025+id.y*.15)+(fract(cell)-.5)*vec2f(.132,.037);
}`)
const firedNormal=wgslFn(`
fn firedNormal(p:vec3f, n:vec3f, h:f32, at:vec2f, pits:vec2f)->vec3f{
  let dx=dpdx(p);
  let dy=dpdy(p);
  let span=max(vec2f(length(dx),length(dy)),vec2f(.00039));
  let detail=vec2f(dot(dpdx(at),pits),dot(dpdy(at),pits));
  let grad=clamp((vec2f(dpdx(h),dpdy(h))-3.1*detail)/span,vec2f(-.92),vec2f(.92));
  let u=normalize(dx);
  let v=normalize(dy);
  let a=cross(v,n);
  let b=cross(n,u);
  let det=dot(u,a);
  return normalize(abs(det)*n-sign(det)*(grad.x*a+grad.y*b));
}`)

const weave=wgslFn(`
fn weave(st:vec2f)->vec3f {
  let thread=st*vec2f(188.,760.);
  let fibre=sin(6.283185*thread.x+2.1*thread.y)*cos(3.141593*thread.y);
  let fade=1.-smoothstep(.15,.55,length(fwidth(thread)));
  let wale=cos(6.283185*st.x*74.);
  let cuff=1.-smoothstep(.038,.044,st.y);
  let hem=1.-smoothstep(.00045,.0011,abs(st.y-.044));
  let stitch=smoothstep(-.55,-.35,cos(st.x*6.283185*83.));
  return vec3f(1.+.135*fibre*fade+.09*wale*cuff*(1.-smoothstep(.25,.55,fwidth(st.x)*74.)))+
         vec3f(.11,.12,.12)*hem*stitch;
}`)

const sand=wgslFn(`
fn sandShade(p:vec3f)->f32{
  let d=max(length(dpdx(p)),length(dpdy(p)));
  var a=fract(floor(p*1.6)*vec3f(.1031,.11369,.13787));
  a+=vec3f(dot(a,a.yxz+19.19));
  let fleck=fract((a.x+a.y)*a.z);
  var b=fract(floor(p*4.2)*vec3f(.1031,.11369,.13787));
  b+=vec3f(dot(b,b.yxz+19.19));
  let fine=fract((b.x+b.y)*b.z);
  return max(.15,1.+(.5-fine)*.32*(1.-smoothstep(.20,.84,d))+
    ((fleck-.5)*.38-.31*step(.946,fleck))*(1.-smoothstep(.5,1.9,d)));
}`)

const vest=wgslFn(`
fn safetyVest(cloth:vec3f, panel:f32)->vec4f {
  let x=abs(cloth.x);
  let y=cloth.y;
  var aa=clamp(.58*max(fwidth(cloth.x),fwidth(cloth.y)),.00035,.0035);
  // Cut the armholes and neckline continuously across the scan's
  // disconnected fabric islands, before the rig deforms the shirt.
  var front=1.-smoothstep(-.075,-.025,cloth.z);
  var neck=length(vec2(x,(1.515-y)*mix(1.49,1.025,front)))-.129;
  var shoulder=.151+.044*smoothstep(1.316,1.468,y)
                     +.052*(1.-smoothstep(1.175,1.262,y));
  var opening=min(neck,min(shoulder-x,y-.997));
  var lip=clamp(.62*fwidth(opening),.00032,.0026);
  var jacket=smoothstep(-lip,lip,opening);
  var binding=1.-smoothstep(.0022-lip,.0022+lip,abs(opening));
  var stitch=1.-smoothstep(.00046-lip,.00046+lip,abs(opening-.0042));
  var ribFade=1.-smoothstep(.0005,.0017,aa);
  var ribs=cos(2660.*(cloth.x+.61*cloth.y+cloth.z))*ribFade;
  var rail=.110+.040*smoothstep(1.304,1.461,y);
  var braces=max(abs(x-rail)-.021,1.154-y);
  var belts=min(abs(y-1.058),abs(y-1.155))-.022;
  var edge=min(belts,braces);
  var silver=1.-smoothstep(-aa,aa,edge);
  var piping=1.-smoothstep(.0007-aa,.0007+aa,abs(edge-.0015));
  var zipper=front*(1.-smoothstep(.010-aa,.010+aa,x));
  var teeth=(1.-smoothstep(.003-aa,.003+aa,x))*
    (.69+.2*cos(1745.*y)*ribFade);
  var navy=vec3f(.041,.070,.090);
  var orange=vec3f(.92,.115,.013);
  var web=mix(orange,vec3f(.46,.51,.49),silver)*(1.-piping*.53);
  web=mix(web,vec3f(.013,.018,.021)+vec3f(.21,.22,.21)*teeth,zipper);
  web=mix(navy,web,jacket);
  web=mix(web,vec3f(.013,.022,.028)*(1.+.22*ribs),binding);
  web*=1.-stitch*(.34+.16*ribs);
  web*=1.+.035*ribs;
  if(panel>.5){
    // The stitched pocket has its own flap and reinforced welt.
    var fold=smoothstep(1.299-aa,1.299+aa,y);
    var seam=1.-smoothstep(.001-aa,.001+aa,abs(y-1.297));
    web=mix(orange*.79,navy,fold)*(1.-seam*.62);
    silver=0.;
  }
  var refTrim=silver*jacket*(1.-zipper)*(1.-binding);
  return vec4f(web,refTrim);
}`)

function concrete(m:MeshStandardNodeMaterial,grain:Texture,relief:Texture,frame:boolean){
  const at=uv().mul(frame?4.17:4.37).add(vec2(.37,frame?.19:.23))
  const grit=texture(grain,at).g
  const wash=texture(grain,uv().mul(vec2(frame?.86:1.63,.43))).g
  const tint=frame?grit.sub(.3).mul(1.48).add(wash.sub(.3).mul(.74)).add(.99).clamp(.72,1.15):
    grit.sub(.14).mul(1.18).add(wash.sub(.14).mul(.64)).add(1).clamp(.72,1.21)
  m.colorNode=materialColor.rgb.mul(tint)
  const detail=normalMap(texture(relief,at)) as unknown as Node<'vec3'>
  m.normalNode=materialNormal.add(detail.sub(normalView).mul(frame?1.45:.52)).normalize()
}


const toolNormal=wgslFn(`
fn toolNormal(p:vec3f,n:vec3f,h:f32)->vec3f{
  let dx=dpdx(p);
  let dy=dpdy(p);
  let grad=vec2f(dpdx(h),dpdy(h))*.00021/max(vec2f(length(dx),length(dy)),vec2f(.00030));
  let u=normalize(dx);
  let v=normalize(dy);
  let a=cross(v,n);
  let b=cross(n,u);
  let det=dot(u,a);
  return normalize(max(abs(det),.0001)*n-sign(det)*(grad.x*a+grad.y*b));
}`)

// Mirror the WebGL material in tool-finish. Put the vertex tint into the
// substrate before the pale deposits, even on a merged apprentice hammer.
function workSurface(m:MeshStandardNodeMaterial,source:MeshStandardMaterial,packed:Texture,rough:Node<'float'>){
  const pos=positionGeometry.mul(4.65)
  const sq=normalGeometry.mul(normalGeometry),weight=sq.mul(sq)
  const w=weight.div(dot(weight,vec3(1)).max(.00001))
  const kit=texture(packed,pos.zy).mul(w.x)
    .add(texture(packed,pos.xz.add(vec2(.41,.19))).mul(w.y))
    .add(texture(packed,pos.xy.add(vec2(.17,.57))).mul(w.z))
  const dust=kit.b.mul(normalGeometry.y.max(0).mul(.36).add(.66))
    .mul(smoothstep(.72,.93,rough).mul(-.69).add(1)).clamp(0,.86)
  const tint=source.vertexColors?materialColor.rgb.mul(attribute('color','vec3') as Node<'vec3'>):materialColor.rgb
  m.vertexColors=false
  m.colorNode=mix(tint.mul(kit.a.mul(.99).add(.50)),vec3(.47,.391,.29),dust)
  m.roughnessNode=mix(rough.mul(kit.g.mul(.84).add(.45)).clamp(.16,1),.89,dust)
  m.normalNode=toolNormal(positionView,normalView,kit.r)
}

export function decorateSurface(source:Material,mat:NodeMaterial){
  const view=eyeTransforms.get(source)
  if(view){
    const advance=uniform(0).onRenderUpdate(()=>view.advance.value)
    mat.vertexNode=eyeProjection(positionView,cameraProjectionMatrix,uniform(view.eye),advance,uniform(view.axis))
  }
  const f=finishes.get(source)
  if(!f||!(source instanceof MeshStandardMaterial))return
  const m=mat as MeshStandardNodeMaterial
  switch(f.kind){
    case 'clay':{
      const grain=uniform(f.offset).onObjectUpdate(({material})=>{
        const finish=material&&finishes.get(material)
        return finish?.kind==='clay'?finish.offset:f.offset
      })
      const p=positionGeometry.xy,at=p.add(grain)
      const grit=texture(f.aggregate,vec2(dot(at,vec2(3.43,2.62)),dot(at,vec2(-2.62,3.43)))).g
      const patch=texture(f.aggregate,at.mul(vec2(.68,.94))).g
      const drag=texture(f.aggregate,at.mul(vec2(1.65,3.9))).g
      const clay=fired(materialColor.rgb,grit,patch,drag,p.y) as Node<'vec4'>
      m.colorNode=vec4(clay).rgb
      const pits=texture(f.relief,reliefUV(uv()) as Node<'vec2'>).rg.mul(2).sub(1)
      m.normalNode=firedNormal(positionView,normalView,vec4(clay).w,p,pits)
      break
    }
    case 'frame':if(source.map&&source.normalMap)concrete(m,source.map,source.normalMap,true);break
    case 'concrete':if(f.grain&&f.relief)concrete(m,f.grain,f.relief,false);break
    case 'floor':m.roughnessNode=materialRoughness.mul(.72).add(.39).clamp(.43,.9);break
    case 'porcelain':if(source.map){
      const mineral=texture(source.map).rgb,flake=texture(source.map,uv().mul(3.17).add(vec2(.19,.62))).g
      m.colorNode=vec3(source.color.r,source.color.g,source.color.b).mul(mineral.sub(.31).mul(.22).add(flake.sub(.31).mul(.08)).add(.994).clamp(.89,1.075))
    }break
    case 'skim':if(source.map)m.colorNode=uniform(source.color).mul(texture(source.map).g.mul(.098).add(.93));break
    case 'sand':m.colorNode=materialColor.rgb.mul(sand(positionGeometry.mul(1000)) as Node<'float'>);break
    case 'twill':m.colorNode=materialColor.rgb.mul(weave(uv()) as Node<'vec3'>);break
    case 'bubble':m.colorNode=mix(vec3(.045,.061,.012),materialColor.rgb,smoothstep(.04,.58,dot(normalView,positionViewDirection).abs()));break
    case 'tool':{
      const packed=toolTexture(source)
      if(packed)workSurface(m,source,packed,uniform(source.roughness))
      break
    }
    case 'crew':{
      const finish=attribute('crewFinish','vec2') as Node<'vec2'>
      const packed=toolTexture(source)
      if(packed)workSurface(m,source,packed,finish.x)
      else m.roughnessNode=finish.x
      m.metalnessNode=finish.y
      break
    }
    case 'vest':{
      const trim=vest(positionGeometry,attribute('cutPanel','float')) as Node<'vec4'>
      m.colorNode=materialColor.rgb.mul(trim.rgb)
      m.roughnessNode=mix(materialRoughness,.41,trim.a)
      m.metalnessNode=mix(materialMetalness,.25,trim.a)
      break
    }
  }
}
