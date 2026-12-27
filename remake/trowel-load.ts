import * as T from 'three'
import {sandFinish} from './mortar'

// A half-millimetre per texel. Keep the aggregate attached to the scoop
// while the wrists turn and fade its relief in the distant crew views.
function grit(){
  const n=128,data=new Uint8Array(n*n)
  let seed=881
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    const u=seed/4294967296
    data[i]=u<.04?32:u>.955?222:91+74*u
  }
  const map=new T.DataTexture(data,n,n,T.RedFormat)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.generateMipmaps=true
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.needsUpdate=true
  return map
}

// Metres relative to the centre of the quantity released by the wrist.
// The thin skirt beds into the crown of the steel. Its underside is
// above the blade's lower face across the entire resting footprint.
export function trowelLoad(){
  const slices=96,rings=32
  const p:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[]
  const {sin,cos,PI,exp}=Math
  function vertex(x:number,y:number,z:number,shade:number){
    p.push(x,y-.017,z)
    colors.push(shade,shade,shade)
    uv.push((x+.41*y)/.064,(z-.23*y)/.064)
  }
  function point(r:number,a:number,cap:number,rim:number){
    const edge=.048*sin(3*a+.4)+.033*sin(5*a+2)+.021*sin(9*a-.35)+.013*cos(16*a+.75)+.008*cos(28*a)
    const span=r*(1+r*r*edge)
    const u=span*cos(a),v=span*sin(a)
    const x=.038*u*(1+.13*v)+.0023*v*v,z=.066*v+.002*u
    // A folded ridge and the streaks left as the blade cuts the batch.
    const sweep=u+.21*v+.19*v*v
    const fold=.0041*exp(-19*(sweep+.19)**2)-.0031*exp(-51*(sweep-.14)**2)
    const paste=sin(9*u+4*v)*cos(8*v-2*u)+.56*cos(16*u-3*v)*sin(13*v)
    const drag=sin(26*sweep+2*v)+.52*cos(43*sweep-3*v)
    const depth=.029-.003*v+.002*u+fold+.0016*paste+.00064*drag
    const height=rim+depth*cap
    const shade=(.63+.37*T.MathUtils.smoothstep(height,0,.013))*(1+.053*paste+.022*drag)
    vertex(x,height,z,shade)
  }
  point(0,0,1,.0035)
  for(let j=1;j<=rings+2;j++){
    const t=Math.min(j/rings,1)*PI/2
    const r=j<=rings?.982*sin(t):j===rings+1?.989:1
    const rim=j<=rings?.0035:j===rings+1?.0019:.00039
    for(let i=0;i<slices;i++){
      point(r,i*2*PI/slices,cos(t),rim)
      const a=1+(j-1)*slices+i,b=1+(j-1)*slices+(i+1)%slices
      if(j===1)indices.push(0,b,a)
      else indices.push(a-slices,b-slices,b,a-slices,b,a)
    }
  }
  const base=p.length/3
  vertex(0,.00039,0,.63)
  for(let i=0;i<slices;i++)indices.push(base,base-slices+i,base-slices+(i+1)%slices)
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(indices)
  g.computeVertexNormals()
  const mat=new T.MeshStandardMaterial({color:0x736b5e,roughness:.46,vertexColors:true,bumpMap:grit(),bumpScale:.00032})
  sandFinish(mat)
  const load=new T.Mesh(g,mat)
  load.name='Fresh mortar · scooped bed'
  return load
}
