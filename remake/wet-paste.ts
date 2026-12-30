import * as T from 'three'
import {mortarMaterial} from '../src/systems/MortarAppearance'

const {sin,cos}=Math
const {clamp}=T.MathUtils
const crop=224
const fields=['map','bumpMap','roughnessMap'] as const
let batch:T.MeshStandardMaterial|undefined
let spoon:T.MeshStandardMaterial|undefined

function mix(){
  // Retain the sand and pore maps from the original 60 litre barrow.
  // Patchy cement laitance catches a much wider highlight than water.
  const m=mortarMaterial()
  m.name='Wet mortar · quartz grains and paste'
  m.roughness=.86;m.bumpScale=.00122
  m.color.setRGB(.504,.448,.389)
  const grain=m.bumpMap as T.DataTexture
  const data=grain.image.data!
  const size=grain.image.width
  const rough=new Uint8Array(data.length)
  const colour=(m.map as T.DataTexture).image.data!
  for(let i=0;i<rough.length;i+=4){
    const g=data[i]
    const x=(i/4)%size,y=Math.floor(i/(size*4))
    const damp=.5+.24*sin(.073*x+.15*sin(y*.27))+.20*cos(.049*y+sin(.135*x))
    const b=clamp(105+.62*g-83*damp+(g<81?56:0),83,239)
    // Cement paste fills small voids between darker sand and exposed
    // grains. Keep the same pores in the diffuse, bump and gloss maps.
    const delta=12-20*damp+(g<81?-30:g>178?19:0)
    for(let k=0;k<3;k++)colour[i+k]=clamp(colour[i+k]+delta,0,255)
    rough.set([b,b,b,255],i)
  }
  const spec=new T.DataTexture(rough,size,size)
  spec.wrapS=spec.wrapT=T.RepeatWrapping
  spec.repeat.set(2,2);spec.magFilter=T.LinearFilter;spec.minFilter=T.LinearMipmapLinearFilter
  spec.generateMipmaps=true;spec.anisotropy=4;spec.needsUpdate=true
  m.roughnessMap=spec
  m.vertexColors=true
  return m
}

// Sample the same paste as the tray for the steel blade and airborne dose.
// A 16 cm tile fits a full trowelful without enlarging the sand grains.
function serving(source:T.MeshStandardMaterial){
  const copy=source.clone()
  for(const key of fields){
    const t=source[key]! as T.DataTexture
    const {width,data}=t.image
    const dest=new Uint8Array(crop*crop*4)
    for(let i=0;i<crop;i++){
      const offset=4*((i+91)*width+146)
      dest.set(data!.subarray(offset,offset+crop*4),i*crop*4)
    }
    const map=new T.DataTexture(dest,crop,crop)
    map.colorSpace=t.colorSpace
    map.wrapS=map.wrapT=T.ClampToEdgeWrapping
    map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter
    map.generateMipmaps=true;map.anisotropy=4;map.needsUpdate=true
    copy[key]=map
  }
  return copy
}
export const servingSpan=crop/(512*2*1.36)
export function wetPaste(small=false){
  const base=batch??=mix()
  const source=small?(spoon??=serving(base)):base
  const m=source.clone()
  // Keep the images shared. Each independent actor can dispose its own
  // texture handles on a rewind or equipment change.
  for(const key of fields)m[key]=source[key]!.clone()
  return m
}
