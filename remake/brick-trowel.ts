import * as T from 'three'
import {trowelLoad} from './trowel-load'
import type {PowerKit} from './tools'

// Half-outline of a 260 mm pointing blade. The curved shoulders roll into
// the heel, with a stiffer central spine and two ground cutting edges.
function blade(){
  const outline=new T.CatmullRomCurve3([
    [.001,0],[.0035,.0012],[.008,.007],[.018,.027],[.032,.062],
    [.045,.107],[.054,.155],[.060,.205],[.061,.229],[.060,.241],
    [.057,.250],[.053,.256],[.047,.2594],[.042,.260]
  ].map(([x,z])=>new T.Vector3(x,0,z)))
  const columns=44,rows=76,stride=columns+1,layer=stride*(rows+1)
  const pos:number[]=[],colors:number[]=[],uv:number[]=[],tri:number[]=[]
  const tint=new T.Color(),edge=new T.Color(0xe4e5e2),base=new T.Color(0xa3a5a6)
  const smooth=T.MathUtils.smoothstep
  for(let face=0;face<2;face++)for(let row=0;row<=rows;row++){
    const t=row/rows,p=outline.getPointAt(1-(1-t)**1.25)
    for(let i=0;i<=columns;i++){
      // Concentrate rows near the honed edge without losing the flat face.
      const q=2*i/columns-1,u=q*(1.38-.38*q*q),x=p.x*u,z=p.z
      const margin=Math.min(p.x-Math.abs(x),z,.260-z)
      const grind=1-smooth(margin,0,.0036)
      const crown=(1-u*u)*smooth(z,0,.15)
      const half=(.00060+.00054*crown)*(1-.58*grind)
      pos.push(x,.00060*crown+(face?-half:half),z)
      uv.push(.5+x/.122,z/.260)
      const brushing=.045*Math.sin(x*4600+z*13)+.022*Math.sin(x*1419-z*51)
      const forge=.10*Math.sin(x*104+z*40)*Math.cos(z*65)
      tint.copy(base).multiplyScalar((face?.85:1)+brushing+forge).lerp(edge,.88*grind)
      colors.push(tint.r,tint.g,tint.b)
    }
  }
  const quad=(a:number,b:number,c:number,d:number)=>tri.push(a,b,c,a,c,d)
  for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
    const a=j*stride+i,b=a+layer
    quad(a,a+stride,a+stride+1,a+1)
    quad(b,b+1,b+stride+1,b+stride)
  }
  for(let i=0;i<columns;i++){
    const b=rows*stride+i
    quad(i,i+1,i+1+layer,i+layer)
    quad(b,b+layer,b+1+layer,b+1)
  }
  for(let j=0;j<rows;j++){
    const a=j*stride,b=a+columns
    quad(a,a+layer,a+layer+stride,a+stride)
    quad(b,b+stride,b+layer+stride,b+layer)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setIndex(tri)
  g.computeVertexNormals()
  return g
}

export function brickTrowel(k:PowerKit){
  const {root,tool,grip,piece,turned,rod,pipe,alloy,bright,surface,pivot}=k
  const metal=surface(0xffffff,.37,.74)
  metal.vertexColors=true
  const head=piece(root,metal,blade(),[0,0,0])
  head.name='Forged blade · 260 × 122 mm'
  // The flattened tang lies on the blade before rising into the ferrule.
  const tang=pipe(root,alloy,[[0,.002,.147],[0,.0037,.162],[0,.005,.187],[0,.008,.205],
    [0,.017,.219],[0,.038,.233],[0,.050,.246],[0,.0539,.261],[0,.054,.280]],.0066,64)
  const p=tang.geometry.getAttribute('position')
  for(let i=0;i<p.count;i++){
    const z=p.getZ(i),weld=1-T.MathUtils.smoothstep(z,.183,.222)
    const width=T.MathUtils.smoothstep(z,.14,.164)
    p.setX(i,p.getX(i)*(1+weld*(width*.99-.41)))
    const height=.0016+(p.getY(i)-.0016)*(1-.54*weld)
    p.setY(i,Math.max(.0005,height))
  }
  tang.geometry.computeVertexNormals()
  for(const s of [-1,1])pipe(root,alloy,[[s*.004,.0016,.147],[s*.0088,.002,.160],
    [s*.0096,.0021,.179],[s*.008,.002,.194],[s*.005,.0019,.203]],.0012,26)

  const axis=.054
  turned(root,alloy,[[.254,.006],[.255,.009],[.258,.012],[.260,.0145],[.263,.015],
    [.264,.0145],[.267,.0145],[.268,.015],[.279,.0155],[.281,.015],[.282,.013]],[0,axis,0]).geometry.normalizeNormals()
  rod(root,bright,.0148,.0148,.001,[0,axis,.2653])
  const ash=surface(0xffffff,.54,.025)
  const handle=turned(root,ash,[[.280,.013],[.283,.0152],[.288,.0162],[.294,.016],
    [.303,.0157],[.312,.0166],[.326,.018],[.341,.0185],[.356,.0182],[.369,.0173],
    [.381,.0157],[.387,.0154],[.390,.0165],[.395,.018],[.399,.0178],[.403,.0165],[.405,.014]],
    [0,axis,0])
  handle.geometry.normalizeNormals()
  const wood=handle.geometry.getAttribute('position'),grain:number[]=[],tone=new T.Color()
  for(let i=0;i<wood.count;i++){
    const y=wood.getY(i),theta=Math.atan2(wood.getX(i),wood.getZ(i))
    const fibre=theta+.055*Math.sin(y*61+theta)+.031*Math.sin(y*101)
    const stripe=.12*Math.sin(19*fibre)+.075*Math.cos(27*fibre+y*15)+.09*Math.sin(6*fibre)
    tone.setHex(0xa65e32).multiplyScalar(1+stripe)
    grain.push(tone.r,tone.g,tone.b)
  }
  ash.vertexColors=true
  handle.geometry.setAttribute('color',new T.Float32BufferAttribute(grain,3))
  rod(root,alloy,.0132,.0142,.0038,[0,axis,.406])
  rod(root,bright,.005,.005,.001,[0,axis,.408])
  const mix=pivot(root,'Wet mortar',0,.017,.145)
  mix.add(trowelLoad())
  tool.action=s=>{
    mix.visible=!!s.loaded
    const slide=T.MathUtils.smoothstep(s.flick??-1,.086,.146)
    // Let the paste spread across the steel during the flick, preserving
    // its volume and keeping the bed on the blade until it leaves the lip.
    const spread=1+.09*slide,settle=1-.06*slide
    const fill=Math.cbrt(s.paste??1)
    mix.position.set(.039*slide,.017*settle*fill,.145-.045*slide)
    mix.scale.set(spread,settle,1/(spread*settle)).multiplyScalar(fill)
    tool.end.copy(mix.position)
  }
  tool.right=grip([0,axis,.336],-k.half,0,0,.018,'auxiliary')
}
