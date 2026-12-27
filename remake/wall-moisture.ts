import {DataTexture,LinearFilter,MeshStandardMaterial,Vector2,Vector3} from 'three'
import type {WallPlan} from './plan'
import {wetWall} from './water-gpu'
import {usingWebGPU} from './graphics'

// Wall-local, in metres. The two sides of the same slab never share water.
// Store absorbed water and the moving surface film separately, in ml/cell.
// The full buffers exist only for the faces that have actually been sprayed.
const density=80, tick=1/60
const capacity=.102, drying=capacity/105
type Drain=(point:Vector3,ml:number)=>void

class Face {
  private water:Float32Array
  private pores:Float32Array
  private left:number
  private right=-1
  private bottom:number
  private top=-1
  private accumulator=0
  private flowing=false
  private previous=new Vector2()
  private drop=new Vector3()
  private readonly c:number
  private readonly s:number

  constructor(private wall:WallPlan,private w:number,private h:number,private back:boolean){
    this.water=new Float32Array(w*h)
    this.pores=new Float32Array(w*h)
    this.left=w
    this.bottom=h
    this.c=Math.cos(wall.yaw)
    this.s=Math.sin(wall.yaw)
  }

  spray(x:number,y:number,ml:number,span:number,continuous:boolean){
    if(!this.flowing)this.accumulator%=tick
    const u=(x/this.wall.width+.5)*this.w-.5,v=y/this.wall.height*this.h-.5
    const radius=9.6+2.35*span
    const d=Math.hypot(u-this.previous.x,v-this.previous.y)
    // Sweeps must stay connected at low frame rates. Never bridge two
    // taps, a break in contact, or a jump across an opening.
    const n=continuous&&d<density*.5?Math.max(1,Math.ceil(d/(radius*.45))):1
    for(let i=1;i<=n;i++){
      const a=i/n
      this.dab(u*a+this.previous.x*(1-a),v*a+this.previous.y*(1-a),radius,ml/n)
    }
    this.previous.set(u,v)
    this.flowing=true
  }

  private weight(x:number,y:number,radial:number){
    const k=Math.max(0,1-(x*x+y*y)*radial)
    return k*k*k*k
  }
  private dab(u:number,v:number,r:number,ml:number){
    const x0=Math.max(0,Math.floor(u-r)),x1=Math.min(this.w-1,Math.ceil(u+r))
    const y0=Math.max(0,Math.floor(v-r)),y1=Math.min(this.h-1,Math.ceil(v+r))
    const radial=1/(r*r)
    // A dense centre with a feathered splash around it. Normalise over
    // the clipped footprint so edge hits never wrap onto the next row.
    let weight=0
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      weight+=this.weight(x-u,y-v,radial)
    }
    if(!weight)return
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      this.water[y*this.w+x]+=this.weight(x-u,y-v,radial)*ml/weight
    }
    this.left=Math.min(this.left,x0)
    this.right=Math.max(this.right,x1)
    this.bottom=Math.min(this.bottom,y0)
    this.top=Math.max(this.top,y1)
  }

  private advance(dt:number,drain:Drain){
    const {w,wall,water,pores}=this
    const x0=this.left,x1=this.right
    this.flowing=false
    // Bottom first. A volume can descend only one row per substep.
    for(let y=this.bottom;y<=this.top;y++)for(let x=x0;x<=x1;x++){
      const i=y*w+x
      if(pores[i])pores[i]=Math.max(0,pores[i]-drying*dt)
      if(!water[i])continue
      // Capillary pinning and varying absorption split the sheet into
      // rivulets. Vary them slowly down a column so each track persists.
      const hash=Math.imul(x+Math.imul((y>>3)+1,227),0x6ab7e517)>>>0
      const rough=hash/4294967296
      const absorbed=Math.min(water[i],capacity-pores[i],dt*(.22+rough*.32))
      pores[i]+=absorbed
      const film=water[i]-absorbed
      const out=Math.max(0,film-.012-.018*rough)*.92
      water[i]=Math.max(0,film-out-dt*.017)
      if(water[i])this.flowing=true
      if(!out)continue
      if(y===0){
        const local=(x+.5)/w*wall.width-wall.width/2
        const z=this.back?-wall.depth-.046:.046
        drain(this.drop.set(wall.x+local*this.c+z*this.s,0,wall.z-local*this.s+z*this.c),out)
      }else{
        // A persistent slope on each side of a run gathers water into
        // narrow tracks. Change direction roughly every two courses.
        const lane=Math.imul(x+(y>>4)*523+wall.id,0x269da973)
        const side=Math.imul(lane^(lane>>>14),0x7feb352d)<0?1:-1
        const spread=x+side>=0&&x+side<w?out*(.29+.39*rough):0
        water[i-w]+=out-spread
        if(spread){
          water[i-w+side]+=spread
          this.left=Math.min(this.left,x+side)
          this.right=Math.max(this.right,x+side)
        }
        this.bottom=Math.min(this.bottom,y-1)
        this.flowing=true
      }
    }
  }

  update(dt:number,image:Uint8Array,drain:Drain){
    this.accumulator+=dt
    const step=this.flowing?tick:.25
    if(this.accumulator<step)return false
    do{
      this.advance(step,drain)
      this.accumulator-=step
    }while(this.accumulator>=step)
    let alive=false
    for(let y=this.bottom;y<=this.top;y++)for(let x=this.left;x<=this.right;x++){
      const i=y*this.w+x,j=i*4+(this.back?2:0)
      image[j]=Math.min(255,Math.round(this.pores[i]*(255/capacity)))
      image[j+1]=Math.min(255,Math.round(this.water[i]*2100))
      if(this.pores[i]||this.water[i])alive=true
    }
    if(!alive)this.top=-1
    return true
  }
  get dry(){return this.top<0}
}

function texture(w:number,h:number){
  const map=new DataTexture(new Uint8Array(4*w*h),w,h)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  return map
}

// All sections of a wall, including later replacement fracture geometry,
// use the same local coordinates. Atlas UV seams never interrupt a drip.
export class WallMoisture {
  private readonly map:{value:DataTexture}
  private readonly size:Vector3
  private faces:(Face|undefined)[]=[]
  private width:number
  private height:number
  constructor(readonly wall:WallPlan){
    this.width=Math.ceil(wall.width*density)
    this.height=Math.ceil(wall.height*density)
    // Keep a stable sampled texture in the native bind group, including
    // when the first spray arrives after the wall was already drawn.
    this.map={value:usingWebGPU()?texture(this.width,this.height):texture(1,1)}
    this.size=new Vector3(1/wall.width,1/wall.height,-.5*wall.depth)
  }

  attach(material:MeshStandardMaterial,brick=false){
    if(usingWebGPU())wetWall(material,this.size,this.map.value,brick)
    const compile=material.onBeforeCompile,key=material.customProgramCacheKey()
    // Brick and joint draws bind their own atlas, scale and grain. Other
    // finishes retain their wall-specific colour and texture nodes.
    const wetKey=key+'-wet-masonry'+(usingWebGPU()&&!brick?this.map.value.id:'')
    material.customProgramCacheKey=()=>wetKey
    material.onBeforeCompile=(shader,renderer)=>{
      compile.call(material,shader,renderer)
      shader.uniforms.wallMoisture=this.map
      shader.uniforms.wetScale={value:this.size}
      shader.vertexShader='varying vec3 wetLocal;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\nwetLocal=position;')
      shader.fragmentShader=`
        uniform sampler2D wallMoisture;
        uniform vec3 wetScale;
        varying vec3 wetLocal;
        float capillaryGrain(vec2 p){
          vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
          q+=dot(q,q.yzx+33.33);
          return fract((q.x+q.y)*q.z);
        }
        float capillaryNoise(vec2 p){
          vec2 b=floor(p),f=fract(p);
          f=f*f*(3.-2.*f);
          return mix(mix(capillaryGrain(b),capillaryGrain(b+vec2(1.,0.)),f.x),
                     mix(capillaryGrain(b+vec2(0.,1.)),capillaryGrain(b+1.),f.x),f.y);
        }
      `+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        vec4 wetSample=texture2D(wallMoisture,wetLocal.xy*wetScale.xy+vec2(.5,0.));
        vec2 waterLayer=wetLocal.z<wetScale.z?wetSample.ba:wetSample.rg;
        if(waterLayer.x+waterLayer.y>0.){
          float pore=.65*capillaryNoise(wetLocal.xy*63.)+.35*capillaryNoise(wetLocal.xy*251.);
          float damp=smoothstep(.08,1.08,sqrt(waterLayer.x)+waterLayer.y+.51*(pore-.5));
          float gloss=smoothstep(.035,.87,waterLayer.y+.22*(pore-.5));
          diffuseColor.rgb*=mix(vec3(1.),vec3(.40,.35,.32),damp);
          roughnessFactor=mix(roughnessFactor,.64,damp);
          roughnessFactor=mix(roughnessFactor,.16+.12*pore,gloss);
        }
      `)
    }
  }

  spray(x:number,y:number,back:boolean,ml:number,distance:number,continuous:boolean){
    if(ml<=0)return
    if(this.map.value.image.width===1){
      this.map.value.dispose()
      this.map.value=texture(this.width,this.height)
    }
    const face=this.faces[+back]??=new Face(this.wall,this.width,this.height,back)
    face.spray(x,y,ml,distance,continuous)
  }
  update(dt:number,drain:Drain){
    let dirty=false
    for(let i=0;i<this.faces.length;i++){
      const face=this.faces[i]
      if(!face)continue
      if(face.update(dt,this.map.value.image.data as Uint8Array,drain))dirty=true
      if(face.dry)this.faces[i]=undefined
    }
    if(dirty)this.map.value.needsUpdate=true
  }
  dispose(){
    this.map.value.dispose()
    this.faces.length=0
  }
}
