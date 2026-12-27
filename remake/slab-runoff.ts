import * as T from 'three'
import {usingWebGPU} from './graphics'
import {edgeSurface,wetSoil} from './water-gpu'

// One channel for each 40 mm cell along each exposed edge. UV.y is the
// physical drop below the screed, not a stretched material coordinate.
const rows=200,cols=250,perimeter=2*(rows+cols)
const landSize=56,texels=landSize*20
const slab=new T.Box3(new T.Vector3(-5,-.304,-4),new T.Vector3(5,0,4))
const inside=(x:number,z:number)=>Math.abs(x)<=5&&Math.abs(z)<=4

function wetEdge(map:T.DataTexture){
  const pos:number[]=[],uv:number[]=[],indices:number[]=[]
  for(let side=0;side<4;side++){
    const front=side<2,sign=side%2?1:-1
    const length=front?5:4,start=front?side*cols:2*cols+(side-2)*rows
    const k=pos.length/3
    for(const [offset,y] of [[-.007,.0015],[.0016,-.005],[.0016,-.304]]){
      for(const s of [-1,1]){
        if(front)pos.push(s*length,y,sign*(4+offset))
        else pos.push(sign*(5+offset),y,s*length)
        uv.push(start+(s+1)*length*25,-y)
      }
    }
    for(const n of [k,k+2])indices.push(n,n+1,n+2,n+1,n+3,n+2)
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setIndex(indices)
  const mat=usingWebGPU()?edgeSurface(map,cols,rows):new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,
    uniforms:{channels:{value:map},clock:{value:0}},
    vertexShader:`
      varying vec2 uvEdge;
      void main(){
        uvEdge=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform sampler2D channels;
      uniform float clock;
      varying vec2 uvEdge;
      void main(){
        float lane=floor(uvEdge.x),h=uvEdge.y;
        vec4 state=texture2D(channels,vec2((lane+.5)/${perimeter}.0,.5));
        // Filter moisture across the face but keep each jet and its
        // seed centred on the physical outlet. Stop at concrete corners.
        float sideLength=lane<${2*cols}.0?${cols}.0:${rows}.0;
        float start=lane<${2*cols}.0?0.:${2*cols}.0;
        start+=floor((lane-start)/sideLength)*sideLength;
        float sampleX=clamp(uvEdge.x+.12*sin(uvEdge.x*3.+h*43.)+.06*sin(h*140.+uvEdge.x),start+.5,start+sideLength-.5);
        vec4 face=texture2D(channels,vec2(sampleX/${perimeter}.0,.5));
        if(max(face.r,state.g)<=0.||h>max(face.b,state.b)*.31)discard;
        // The damp face spreads between rivulets. Only a few of the
        // low points carry a visible ribbon at any given instant.
        float x=fract(uvEdge.x)-.5;
        float phase=state.a*19.7+lane*.43;
        float t=sqrt(max(0.,h)*.204);
        float wave=sin(t*39.-clock*39.+phase);
        float run=smoothstep(-.65,.78,sin(lane*1.17+state.a*6.28)+.46*wave);
        float path=x-(state.a-.5)*.68-.049*sin(h*49.+phase)-.02*sin(h*132.-phase);
        float width=.033+(.044+.103*run)*state.g*(1.+.26*wave);
        float f=abs(path)/width;
        float grit=fract(52.982*fract(dot(floor(vec2(uvEdge.x*11.,h*240.)),vec2(.06711,.005837))));
        float wet=face.r*(.85+.15*grit)*(.84+.16*sin(uvEdge.x*2.7+h*21.));
        float flow=state.g*(1.-smoothstep(.18,1.3,f))*(.15+.85*run);
        float shine=pow(max(0.,1.-abs(path/width+.36)),3.)*pow(.5+.5*wave,3.)*flow;
        vec3 color=vec3(.009,.006,.003)+vec3(.065,.078,.084)*flow+.41*shine;
        float opacity=.45*wet+.22*flow+.21*shine;
        if(opacity<.003)discard;
        gl_FragColor=vec4(color,opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  mat.forceSinglePass=true
  const mesh=new T.Mesh(geo,mat)
  mesh.name='Runoff · wet concrete lip'
  mesh.raycast=()=>{}
  return mesh
}

type Ground=(x:number,z:number)=>number
type Drop=(p:T.Vector3,ml:number,nx:number,nz:number)=>void

export class SlabRunoff {
  private ground?:Ground
  private readonly point=new T.Vector3()
  private readonly lanes=new Uint8Array(perimeter*4)
  private readonly film=new T.DataTexture(this.lanes,perimeter,1)
  readonly mesh=wetEdge(this.film)
  private readonly flow=new Float32Array(perimeter)
  private readonly waiting=new Float32Array(perimeter)
  private readonly active=new Set<number>()
  private readonly soil=new Uint8Array(texels*texels)
  private readonly moisture=new T.DataTexture(this.soil,texels,texels,T.RedFormat)
  private readonly soaked=new Set<number>()
  private dry=0
  private dirtChanged=false
  private upload=0
  private material?:T.MeshStandardMaterial
  private detach?:()=>void

  constructor(scene:T.Scene){
    this.mesh.visible=false
    this.film.minFilter=this.film.magFilter=T.LinearFilter
    scene.add(this.mesh)
    this.moisture.minFilter=this.moisture.magFilter=T.LinearFilter
    this.moisture.needsUpdate=true
  }

  bind(ground:Ground,terrain?:T.Object3D){
    this.ground=ground
    if(!(terrain instanceof T.Mesh)||!(terrain.material instanceof T.MeshStandardMaterial))return
    const mat=terrain.material
    if(this.material===mat)return
    this.detach?.()
    this.material=mat
    const removeWetness=wetSoil(mat,this.moisture,landSize)
    const compile=mat.onBeforeCompile,oldKey=mat.customProgramCacheKey,key=oldKey.call(mat)
    // Keep the landscape's own lighting, normal detail and exact terrain
    // triangles. Darken the grains and reduce roughness only where wet.
    const install:T.MeshStandardMaterial['onBeforeCompile']=(shader,renderer)=>{
      compile.call(mat,shader,renderer)
      shader.uniforms.soilWater={value:this.moisture}
      shader.vertexShader='varying vec2 soilXZ;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\nsoilXZ=(modelMatrix*vec4(position,1.)).xz;')
      shader.fragmentShader='varying vec2 soilXZ;\nuniform sampler2D soilWater;\n'+
        shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
          #include <roughnessmap_fragment>
          float soilFilm=texture2D(soilWater,soilXZ/${landSize}.0+.5).r;
          if(soilFilm>0.){
            float grain=fract(52.982*fract(dot(floor(soilXZ*143.),vec2(.06711,.005837))));
            float damp=smoothstep(.02,.84,sqrt(soilFilm)*(.8+.34*grain));
            diffuseColor.rgb*=mix(vec3(1.),vec3(.31,.28,.24),damp);
            roughnessFactor=mix(roughnessFactor,.32+.12*grain,damp);
          }`)
    }
    mat.onBeforeCompile=install
    mat.customProgramCacheKey=()=>key+'-wet-gravel'
    mat.needsUpdate=true
    this.detach=()=>{
      removeWetness()
      if(mat.onBeforeCompile!==install)return
      mat.onBeforeCompile=compile
      mat.customProgramCacheKey=oldKey
      mat.needsUpdate=true
    }
  }

  elevation(x:number,z:number){return inside(x,z)?0:this.ground?.(x,z)??0}

  floorDistance(ray:T.Ray,limit:number){
    const p=this.point
    const slabHit=ray.intersectBox(slab,p)
    const d=slabHit?p.distanceTo(ray.origin):Infinity
    const stop=Math.min(limit,d)
    // A downward shot over the edge must continue through air to the
    // terrain. Bracket the first crossing of the actual height field.
    if(this.ground&&Number.isFinite(stop)){
      for(let t=0;t<stop;){
        const prev=t
        t=Math.min(stop,t+.065)
        ray.at(t,p)
        if(inside(p.x,p.z)||p.y>this.ground(p.x,p.z))continue
        let lo=prev,hi=t
        for(let i=0;i<10;i++){
          const mid=(lo+hi)*.5
          ray.at(mid,p)
          if(inside(p.x,p.z)||p.y>this.ground(p.x,p.z))lo=mid
          else hi=mid
        }
        return hi
      }
    }
    return d<=limit?d:Infinity
  }

  // At a free boundary there is no neighbouring cell exerting back
  // pressure. Leave a thin pinned film and debit the mobile volume once,
  // even where two edges share a corner cell.
  spill(x:number,z:number,mm:number,mlPerCell:number){
    if(!this.ground||mm<=.016)return 0
    const a=z===0?x:z===rows-1?cols+x:-1
    const b=x===0?cols*2+z:x===cols-1?cols*2+rows+z:-1
    const index=Math.max(a,b)
    const pin=.016+.064*((Math.imul(index+7,0x732143ab)>>>0)/4294967296)
    const out=Math.max(0,mm-pin)*.42
    if(out){
      const ml=out*mlPerCell*(a>=0&&b>=0?.5:1)
      if(a>=0)this.feed(a,ml)
      if(b>=0)this.feed(b,ml)
    }
    return out
  }

  private feed(i:number,ml:number){
    this.flow[i]+=ml
    this.active.add(i)
    const k=i*4
    const seed=Math.imul(i+1,0x4ab19)
    this.lanes[k+3]=Math.imul(seed^(seed>>>13),0x45d9f3b)>>>24
    this.lanes[k]=Math.min(255,this.lanes[k]+1+ml*260)
    this.lanes[k+1]=Math.min(255,this.lanes[k+1]+1+ml*330)
  }

  soak(x:number,z:number,ml:number){
    if(!this.ground||ml<=0||inside(x,z))return
    const u=(x/landSize+.5)*texels-.5,v=(z/landSize+.5)*texels-.5
    const radius=1.3+Math.min(3.2,Math.sqrt(ml)*.94)
    const inv=1/(radius*radius)
    for(let j=Math.max(0,Math.ceil(v-radius));j<=Math.min(texels-1,v+radius);j++){
      for(let i=Math.max(0,Math.ceil(u-radius));i<=Math.min(texels-1,u+radius);i++){
        const s=1-((u-i)**2+(v-j)**2)*inv
        if(s<=0)continue
        const idx=i+texels*j
        this.soil[idx]=Math.min(255,this.soil[idx]+Math.ceil(ml*62*s*s))
        this.soaked.add(idx)
      }
    }
    this.dirtChanged=true
  }

  update(dt:number,time:number,drop:Drop){
    this.mesh.visible=this.active.size>0
    if(this.mesh.visible){
      this.mesh.material.uniforms.clock.value=time
      for(const i of this.active){
        const k=i*4,lanes=this.lanes
        this.waiting[i]+=dt
        const volume=this.flow[i]
        if(volume>0&&(volume>.26+lanes[k+3]*.001||this.waiting[i]>.15)){
          const front=i<cols*2
          const sign=(front?i<cols:i<cols*2+rows)?-1:1
          const along=((front?i%cols:(i-cols*2)%rows)+.5+(lanes[k+3]/255-.5)*.68)*.04
          const p=this.point
          if(front)p.set(along-5,.002,sign*4.005)
          else p.set(sign*5.005,.002,along-4)
          drop(p,volume,front?0:sign,front?sign:0)
          this.flow[i]=0
          this.waiting[i]=0
        }
        // The wet trace advances down the face at the speed of the
        // falling front, then loses sheen before its dark stain dries.
        const h=Math.sqrt(lanes[k+2]/255*.31/4.905)+dt
        lanes[k+2]=Math.min(255,Math.ceil(h*h*4.905*255/.31))
        lanes[k+1]=Math.max(0,lanes[k+1]-dt*470)
        if(this.dry+dt>=.25)lanes[k]=Math.max(0,lanes[k]-3)
        if(!lanes[k]&&!this.flow[i]){
          lanes[k+2]=0
          this.active.delete(i)
        }
      }
      this.film.needsUpdate=true
    }
    this.dry+=dt
    if(this.dry>=.25){
      this.dry-=.25
      if(this.soaked.size)this.dirtChanged=true
      for(const i of this.soaked)if(--this.soil[i]===0)this.soaked.delete(i)
    }
    this.upload-=dt
    if(this.dirtChanged&&this.upload<=0){
      this.moisture.needsUpdate=true
      this.dirtChanged=false
      this.upload=.08
    }
  }

  reset(){
    this.active.clear()
    this.flow.fill(0)
    this.waiting.fill(0)
    this.lanes.fill(0)
    this.mesh.visible=false
    this.soaked.clear()
    this.soil.fill(0)
    this.moisture.needsUpdate=true
    this.dirtChanged=false
    this.dry=this.upload=0
  }

  dispose(){
    this.detach?.()
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.moisture.dispose()
    this.film.dispose()
  }
}
