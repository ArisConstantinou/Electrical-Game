import {DataTexture,RepeatWrapping,SRGBColorSpace,LinearFilter,LinearMipmapLinearFilter} from 'three'

// Metric die for the untouched stretcher. The round channels only belong
// to the cross section. A stamped face carries many shallow parallel keys.
// Reference: https://chrysafisbricks.com/products/building-brick-ch02
// Atlas rows: flat-laid, two rows on edge, upright thermal blocks.
const W=512,H=192,columns=4,rows=4
const clamp=(x:number)=>Math.max(0,Math.min(1,x))
const smooth=(x:number)=>{const a=clamp(x);return a*a*(3-2*a)}

function fields(){
  let state=173773
  function unit(){
    state=Math.imul(1664525,state)+1013904223|0
    return (state>>>0)/4294967296
  }
  const bank=Float32Array.from({length:65536},()=>unit()-.5)
  function noise(x:number,y:number){
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j
    const a=(i+j*251)&65535,b=(a+251)&65535
    return (1-v)*(bank[a]+u*(bank[a+1&65535]-bank[a]))+v*(bank[b]+u*(bank[b+1&65535]-bank[b]))
  }
  return {unit,noise}
}

function maps(w:number,h:number){
  const rgb=new Uint8Array(w*h*4),relief=new Float32Array(w*h)
  const normal=new Uint8Array(rgb.length)
  function pixel(p:number,r:number,g:number,b:number,z:number){
    const i=4*p
    rgb[i]=Math.min(255,Math.max(0,r))
    rgb[i+1]=Math.min(255,Math.max(0,g))
    rgb[i+2]=Math.min(255,Math.max(0,b))
    rgb[i+3]=255
    relief[p]=z
  }
  function finish(){
    for(let i=0;i<relief.length;i++){
      const u=i%w,v=Math.floor(i/w)
      const x=.5*(relief[u?i-1:i]-relief[u===w-1?i:i+1])
      const y=.5*(relief[v?i-w:i]-relief[v===h-1?i:i+w])
      const scale=127/Math.sqrt(1+x*x+y*y)
      normal[4*i]=128+x*scale;normal[4*i+1]=128+y*scale
      normal[4*i+2]=128+scale;normal[4*i+3]=255
    }
    const make=(data:Uint8Array)=>{
      const map=new DataTexture(data,w,h)
      map.wrapS=map.wrapT=RepeatWrapping
      map.magFilter=LinearFilter
      map.minFilter=LinearMipmapLinearFilter
      map.generateMipmaps=true
      map.anisotropy=8
      map.needsUpdate=true
      return map
    }
    const colour=make(rgb)
    colour.colorSpace=SRGBColorSpace
    return {colour,normal:make(normal)}
  }
  return {pixel,finish}
}

// Bake once for all walls. The same pore, chip and mortar fields drive
// colour and surface slope, so the highlight turns with the work light.
export function firedFaces(){
  const {unit,noise}=fields(),sheet=maps(W*columns,H*rows)
  for(let id=0;id<columns*rows;id++){
    const ox=id%columns*W,oy=(id>>2)*H
    const thermal=id>=12
    const press=thermal?36:id>=4?24:12
    const pitch=(H-20)/press,phase=unit()*.6
    const lime=unit(),kiln=unit()-.5
    for(let j=0;j<H;j++)for(let i=0;i<W;i++){
      const x=ox+i,y=oy+j
      const grit=unit()-.5,grains=noise(x*.62,y*.62)
      const clay=noise(x*.026,y*.037),fines=noise(x*.21,y*.24)
      const drag=noise(x*.014,y*.89)
      const heat=noise(x*.006,y*.012)
      const across=Math.min(i-10,W-11-i),along=Math.min(j-10,H-11-j)
      const edge=Math.min(across,along)
      // Squeeze-out forms in clumps along the edge, with only occasional
      // lime spatters on the smooth centre. No shared seams across bricks.
      const paste=clay*18+fines*8+grains*5+grit*2+heat*26+lime*8-7
      const wash=thermal?0:smooth((paste-edge+2)*.34)
      const fleck=smooth((fines*.54+grains*.24+grit*.22+clay*.27-.353)*17)
      const cover=thermal?0:Math.max(wash,fleck)
      const wobble=.68*noise(x*.007,y*.032)+.13*fines+.08*grit
      const cycle=(j-10+wobble)/pitch+phase
      const d=Math.abs(cycle-Math.floor(cycle)-.5)
      const run=smooth((along+1)*.33)*smooth((across+2+clay*8)*.16)
      const key=smooth(((thermal?.23:.15)-d+.017*drag)*(thermal?5:8.5))*run
      const rim=smooth((.115-Math.abs(d-.154))*14)*run
      const pit=smooth((grains*.47+grit*.32+fines*.21-.30)*23)
      // The die leaves an asymmetric lip. Dry clay loses small flakes
      // along the arris and collects a little grit in the recessed lines.
      const flake=smooth((3+heat*8+clay*11+grit*3-edge)*.52)
      const streak=noise(x*.006,y*.14)
      const depth=(thermal?1.56:1.92)+.82*heat+.72*drag+.5*streak
      const occlusion=1-((thermal?.28:.235)+.09*heat)*key+.066*rim-.56*pit-.17*flake
      const light=(1+(.29*heat+.17*clay+.115*fines+.09*drag+.108*grit+.075*streak))*occlusion
      const ash=1+.20*clay+.19*grains+.24*grit-.28*pit
      const bloom=thermal?0:smooth((paste-edge+25)/27)*.35+.17*smooth((heat+clay*.52-.23)*7)
      const t=light*(1-cover)*(1-bloom)*(thermal?.93:1),m=ash*cover+light*(1-cover)*bloom
      const height=(.34*fines+.18*grit+.19*drag-.84*pit-depth*key+.32*rim-1.5*flake)*(1-cover)
        +cover*(1+.55*grains+.63*grit+.38*fines)
      sheet.pixel(y*W*columns+x,(201+kiln*29)*t+148*m,(112+kiln*38)*t+135*m,(70+kiln*31)*t+108*m,height)
    }
  }
  return sheet.finish()
}

export function brokenGrain(){
  const {unit,noise}=fields(),sheet=maps(384,384)
  for(let j=0;j<384;j++)for(let i=0;i<384;i++){
    const grit=unit()-.5,sand=noise(i*.42,j*.42),lime=noise(i*.13,j*.13)
    const pore=smooth((grit*.5+sand*.5-.295)*19)
    const n=124+29*lime+26*sand+34*grit-65*pore
    sheet.pixel(384*j+i,n,n*.98,n*.95,sand*.67+grit*.45+lime*.45-pore*.80)
  }
  return sheet.finish()
}
