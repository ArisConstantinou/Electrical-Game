import * as T from 'three'
import {grain} from './fracture'

type Surface='alloy'|'canvas'|'polymer'
const texels=new Map<Surface,Uint8Array>()
const size=256
const {floor,abs,min,max}=Math

// Repeat in object space. Build the small tiles once, including for the
// crew's folding frames. Each owner disposes its own GPU texture.
function tile(surface:Surface){
  const found=texels.get(surface)
  if(found)return found
  const pixels=new Uint8Array(size*size*4)
  const metal=surface==='alloy',cloth=surface==='canvas'
  const seed=metal?43:cloth?59:71
  function noise(x:number,y:number,n:number){
    const u=x*n/size,v=y*n/size,i=floor(u),j=floor(v)
    const a=grain(i,j,seed),b=grain((i+1)%n,j,seed)
    const c=grain(i,(j+1)%n,seed),d=grain((i+1)%n,(j+1)%n,seed)
    return (a+(b-a)*(u-i))*(1-v+j)+(c+(d-c)*(u-i))*(v-j)
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const grit=grain(x,y,seed),wash=noise(x,y,5),pores=noise(x,y,39)
    const dust=max(0,.61*wash+.39*pores-.58)*1.58
    const base=metal?171:cloth?160:204
    const mark=metal?27*grain(1,y,17)+18*noise(x,y,13):
      cloth?29*((x+y)&1)+18*(((x-y)&3)<2?1:0):11*pores
    const v=base+mark+36*(grit-.5)+49*(wash-.5)+47*(pores-.5)
    const i=4*(x+y*size)
    pixels[i]=min(255,v+dust*40)
    pixels[i+1]=min(255,v-dust*16)
    pixels[i+2]=min(255,v-dust*63)
    pixels[i+3]=255
  }
  // Drag marks left by boots, and discontinuous grains of dry mortar.
  const strokes=metal?175:cloth?16:51
  for(let i=0;i<strokes;i++){
    const x=floor(grain(i,0,seed)*size),y=floor(grain(i,1,seed)*size)
    const length=3+floor(38*grain(i,2,seed)**2),slope=(grain(i,3,seed)-.5)*.54
    const pale=grain(i,4,seed)>.39
    for(let j=0;j<length;j++){
      const n=4*(((x+j)&255)+((y+Math.round(j*slope))&255)*size)
      const k=(1-abs(j/length-.5))*(.4+.55*grain(i,j,1))
      for(let c=0;c<3;c++)pixels[n+c]+=((pale?252:61)-pixels[n+c])*k
    }
  }
  texels.set(surface,pixels)
  return pixels
}

export function wear(surface:Surface){
  const map=new T.DataTexture(tile(surface),size,size)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.generateMipmaps=true
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.anisotropy=8
  map.needsUpdate=true
  return map
}

// Box and RoundedBox both keep the six faces in axis order. The long
// direction follows the extrusion, so a millimetre scratch stays that size
// on a tread, an upright, a strip of webbing or a pocket.
export function boxUV(g:T.BufferGeometry,w:number,h:number,d:number,scale:number,seed:number){
  const uv=g.attributes.uv,du=grain(seed,6,12),dv=grain(seed,5,16)
  for(let i=0;i<uv.count;i++){
    const axis=floor(i*3/uv.count)
    const a=axis===0?d:w,b=axis===1?d:h
    const u=uv.getX(i)*a/scale,v=uv.getY(i)*b/scale
    uv.setXY(i,du+(b>a?v:u),dv+(b>a?u:v))
  }
}
