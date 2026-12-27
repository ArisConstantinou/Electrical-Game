import * as T from 'three'
import {grain} from './fracture'
import {sequence} from './site-kit'

const {min,max,floor,sin,cos,PI}=Math
const tau=2*PI
const clamp=(x:number)=>min(1,max(0,x))

// Periodic, low-frequency stains. The same patches meet at the longitudinal
// seam on a turned vessel. White printing never supplies the paper relief.
function cloud(u:number,v:number,xs:number,ys:number,seed:number){
  const x=u*xs,y=v*ys,i=floor(x),j=floor(y),a=(i+1)%xs,b=(j+1)%ys
  const p=(x-i)**2*(3-2*(x-i)),q=(y-j)**2*(3-2*(y-j))
  return (grain(i,j,seed)*(1-p)+grain(a,j,seed)*p)*(1-q)
    +(grain(i,b,seed)*(1-p)+grain(a,b,seed)*p)*q
}

function data(bytes:Uint8Array,w:number,h:number){
  const t=new T.DataTexture(bytes,w,h)
  t.wrapS=t.wrapT=T.RepeatWrapping
  t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter
  t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true
  return t
}

// Red stores raised deposits and exposed coating, green stores roughness.
// Linear data and sRGB pigment have separate colour spaces and mip chains.
type Vessel='pail'|'drum'|'liner'
type Coating={rgb:Uint8Array,finish:Uint8Array,w:number,h:number}
// Only the immutable pixels are shared between site loads. Each scene still
// has independent materials, GPU resources, wet patches and disposal.
const coatings=new Map<Vessel,Coating>()
function paint(kind:Vessel){
  const cached=coatings.get(kind)
  if(cached)return cached
  const pail=kind==='pail',inside=kind==='liner',w=pail?768:1024,h=pail?256:512
  const coat=inside?[105,96,81]:pail?[20,63,80]:[210,82,21]
  const scratch=inside?[175,169,154]:pail?[141,158,159]:[103,83,64]
  const seed=pail?671:inside?158:295,rng=sequence(seed)
  const rgb=new Uint8Array(4*w*h),finish=new Uint8Array(rgb.length)
  const cement=new Uint8Array(w*h),scuff=new Uint8Array(w*h)
  // Seed clusters instead of uniform polka dots. A splash has a core,
  // satellites and sometimes a thinner run ending in a hanging bead.
  function dab(field:Uint8Array,x:number,y:number,r:number,opacity:number,stretch=1){
    const rx=r+.5,ry=r*stretch+.5
    for(let i=max(0,floor(y-ry));i<=min(h-1,y+ry);i++)
      for(let j=floor(x-rx);j<=x+rx;j++){
        const d=((i-y)/ry)**2+((j-x)/rx)**2
        if(d>1)continue
        const n=i*w+(j+w)%w
        field[n]=max(field[n],255*opacity*clamp((1-d)*2.8+.35*(rng()-.5)))
      }
  }
  for(let i=0;i<(pail?45:68);i++){
    const x=rng()*w,y=h*(i%3?rng()**2*.78:1-rng()**2*.53)
    const size=.4+4.4*rng()**2
    for(let j=0;j<42;j++){
      const a=tau*rng(),d=(2+size*10)*rng()**1.8
      dab(cement,x+d*cos(a),y+d*sin(a),.28+size*rng()**4,.24+.73*rng(),1+.54*rng())
    }
    if(i%3===0){
      const length=(.028+.46*rng()**2)*h,offset=rng()*5-2
      for(let j=0;j<length;j++){
        const t=j/length
        dab(cement,x+offset*t+sin(t*12)*.55,y+j,.45+size*(.35+.08*sin(t*19)),.46+rng()*.26)
      }
      dab(cement,x+offset,y+length,size*.52,.91,1.42)
    }
  }
  for(let i=0;i<(inside?580:290);i++){
    const x=rng()*w,y=rng()*h,k=(rng()-.5)*(inside?.035:.45),length=2+74*rng()**3
    for(let j=0;j<length;j++)if(rng()>.13)
      dab(scuff,x+j,y+j*k+sin(j*.13)*.24,.24+rng()**3,.12+rng()*.66)
  }
  for(let row=0;row<h;row++)for(let x=0;x<w;x++){
    // The top of the original vessel is the last row in a DataTexture.
    const u=x/w,v=row/h,i=row*w+x,j=4*((h-1-row)*w+x)
    const dust=cloud(u,v,17,7,seed),pores=cloud(u,v,83,41,seed+2),g=grain(x,row,seed+5)
    const patch=.62*dust+.38*pores
    const lip=clamp(1-v*(pail?13:10))
    const abrasion=clamp(scuff[i]/245+max(0,pores-.78)*lip*5)
    const heel=clamp((v-.74)*4)
    const scale=clamp(cement[i]/245+clamp((patch-.39+.1*g)*3.9)*lip**2+
      max(0,patch-.57)*heel*1.6+(inside?.08+.21*patch:0))
    const worn=clamp((patch-.41)*.32+.22*heel+.08*lip)
    const stripe=inside?14*(grain(7,row,4)-.5):0
    const variation=34*(patch-.5)+26*(g-.5)+stripe
    for(let k=0;k<3;k++){
      const raw=coat[k]*(1-abrasion)+scratch[k]*abrasion
      const film=raw*(1-worn)+(161-15*k)*worn
      rgb[j+k]=max(1,min(255,film*(1-scale)+(182-10*k)*scale+variation*(1+scale)))
    }
    rgb[j+3]=255
    finish[j]=min(255,83+20*g+17*pores+scale*(93+36*g)-46*abrasion)
    finish[j+1]=min(255,(inside?171:pail?159:123)+78*scale+38*worn+45*(dust-.4))
    finish[j+3]=255
  }
  const coating={rgb,finish,w,h}
  coatings.set(kind,coating)
  return coating
}

export function vessel(m:T.MeshStandardMaterial,kind:Vessel){
  const {rgb,finish,w,h}=paint(kind)
  m.map=data(rgb,w,h)
  m.map.colorSpace=T.SRGBColorSpace
  m.map.name='Mixer · '+kind+' pigment'
  m.roughnessMap=m.bumpMap=data(finish,w,h)
  m.bumpMap.name='Mixer · '+kind+' relief'
  m.roughness=1
  m.bumpScale=kind==='pail'?.00072:.00145
  m.metalness=kind==='liner'?.32:kind==='pail'?.01:.13
}

// Sand and cement share the grain scale, but not the colour or roughness.
let aggregate:Uint8Array|undefined
export function mineral(){
  const n=256
  if(aggregate)return data(aggregate,n,n)
  const bytes=new Uint8Array(n*n*4)
  for(let i=0;i<n*n;i++){
    const x=i%n,y=floor(i/n),g=grain(x,y,36)
    const d=cloud(x/n,y/n,6,6,593),s=cloud(x/n,y/n,70,70,296)
    const v=min(255,165+52*(g-.5)+84*(s-.5)+53*(d-.5)+(g>.976?53:g<.025?-76:0))
    bytes.set([v,min(255,v+1),max(0,v-3),255],4*i)
  }
  aggregate=bytes
  return data(bytes,n,n)
}

let paper:HTMLCanvasElement|undefined
function printPaper(){
  if(paper)return paper
  const rng=sequence(1422)
  const canvas=document.createElement('canvas'),w=canvas.width=1024,h=canvas.height=768
  const c=canvas.getContext('2d')!
  c.fillStyle='#c6ad85';c.fillRect(0,0,w,h)
  c.fillStyle='#283e44'
  for(const x of [88,866]){
    c.fillRect(x,0,62,h);c.fillRect(x+69,0,6,h)
  }
  c.textAlign='center'
  c.font='900 64px Arial';c.fillText('CEM II',288,376)
  c.font='bold 31px Arial';c.fillText('25 kg',288,420)
  c.fillRect(191,392,46,3)
  c.fillRect(339,392,46,3)
  for(const y of [134,519]){
    c.save()
    c.translate(512,y+58)
    if(y===134)c.rotate(PI)
    c.fillStyle='#24373d';c.fillRect(-366,-54,732,108)
    c.fillStyle='#e3d3b1';c.font='900 54px Arial';c.fillText('CEM II   /   25 kg',0,17)
    for(const s of [-1,1])for(let i=0;i<2;i++)c.fillRect(s*(274+i*16),-19,6,38)
    c.restore()
  }
  // Crinkles emerge in both directions from the folded valve ends.
  for(let i=0;i<260;i++){
    const x=rng()<.5?rng()*82:w-rng()*82,y=rng()*h
    const span=(512-x)*(.12+rng()**3*.68),slope=68*(rng()-.5)
    for(let pass=0;pass<2;pass++){
      c.lineWidth=.5+2.9*rng()
      c.strokeStyle=pass?'#fff5cd40':'#482b163b'
      c.beginPath();c.moveTo(x,y+pass*2)
      c.quadraticCurveTo(x+.34*span,y+slope*.37+pass*2,x+span,y+slope)
      c.stroke()
    }
  }
  const pixels=c.getImageData(0,0,w,h)
  for(let i=0;i<w*h;i++){
    const x=i%w,y=floor(i/w),g=rng()
    const rustle=cloud(x/w,y/h,16,14,132),stain=cloud(x/w,y/h,64,46,367)
    const tint=(g-.5)*24+37*(rustle-.5)+24*(stain-.5)+6*sin(x*2)
    const dust=clamp((rustle+stain+.3*g-1.37)*1.12)
    for(let j=0;j<3;j++){
      const k=i*4+j
      pixels.data[k]=pixels.data[k]*(1-dust)+(177-j*12)*dust+tint
    }
  }
  c.putImageData(pixels,0,0)
  paper=canvas
  return canvas
}

export function printBag(){
  if(typeof document==='undefined')return new T.Texture()
  const map=new T.CanvasTexture(printPaper())
  map.wrapS=map.wrapT=T.RepeatWrapping;map.anisotropy=8
  map.colorSpace=T.SRGBColorSpace
  return map
}
