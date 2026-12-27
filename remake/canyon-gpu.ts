import * as T from 'three'
import {NodeMaterial,QuadMesh,type WebGPURenderer,type Node} from 'three/webgpu'
import {Fn,clamp,dot,fract,max,mix,renderOutput,screenCoordinate,smoothstep,texture,uniform,uv,vec2,vec3,vec4} from 'three/tsl'

function pass(fragment:Node){
  const mat=new NodeMaterial()
  mat.fragmentNode=fragment
  mat.depthTest=mat.depthWrite=mat.toneMapped=false
  mat.blending=T.NoBlending
  return new QuadMesh(mat)
}

// In the WebGPU renderer the resolved main buffer is still linear. Convert
// into the original display-referred palette before measuring highlights.
export class NativeCanyonPass{
  private readonly frame:T.FramebufferTexture
  private readonly a:T.RenderTarget
  private readonly b:T.RenderTarget
  private readonly extract:QuadMesh
  private readonly horizontal:QuadMesh
  private readonly vertical:QuadMesh
  private readonly finish:QuadMesh
  private readonly amount=uniform(0)
  constructor(readonly width:number,readonly height:number){
    const scale=Math.min(.25,480/Math.max(width,height))
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
    this.a=new T.RenderTarget(w,h,{depthBuffer:false})
    this.b=new T.RenderTarget(w,h,{depthBuffer:false})
    this.frame=new T.FramebufferTexture(width,height)
    this.frame.magFilter=this.frame.minFilter=T.LinearFilter
    const luma=vec3(.2126,.7152,.0722)
    const source=texture(this.frame)
    const display=(p:Node<'vec2'>)=>renderOutput(source.sample(p),T.ACESFilmicToneMapping,T.SRGBColorSpace).rgb
    this.extract=pass(Fn(()=>{
      const sample=(x:number,y:number)=>{
        const c=display(uv().add(vec2(x*.25/w,y*.25/h))).toVar()
        const lum=dot(c,luma)
        const hot=smoothstep(.57,.98,lum.add(c.r.sub(c.b).mul(.13)))
        return vec4(c.mul(c).mul(hot),lum)
      }
      return sample(-1,-1).add(sample(1,-1)).add(sample(-1,1)).add(sample(1,1)).mul(.25)
    })())
    const blur=(map:T.Texture,x:number,y:number)=>pass(Fn(()=>{
      const field=texture(map)
      const pair=(spread:number)=>{
        const d=vec2(x*spread,y*spread)
        return field.sample(uv().add(d)).add(field.sample(uv().sub(d)))
      }
      return field.sample(uv()).mul(.227027).add(pair(1.384615).mul(.316216)).add(pair(3.230769).mul(.070270))
    })())
    this.horizontal=blur(this.a.texture,1.45/w,0)
    this.vertical=blur(this.b.texture,0,1.45/h)
    this.finish=pass(Fn(()=>{
      const src=display(uv()).toVar()
      const scatter=texture(this.a.texture,uv()).toVar()
      const y=dot(src,luma).toVar()
      const detail=clamp(y.sub(scatter.a),-.13,.13)
      const tone=y.mul(.94).add(.036).add(smoothstep(.10,.86,y).sub(y).mul(.105)).add(detail.mul(.14))
      const shade=smoothstep(.12,.53,y).oneMinus()
      const light=smoothstep(.26,.80,y)
      const red=smoothstep(.075,.35,src.r.sub(max(src.g,src.b)))
      const c=vec3(tone).add(src.sub(y).mul(red.mul(.24).add(.86))).toVar()
      c.addAssign(vec3(-.023,.003,.048).mul(shade).mul(red.mul(.9).oneMinus()))
      c.addAssign(vec3(.115,.012,.002).mul(shade).mul(red))
      c.addAssign(vec3(.109,.015,-.104).mul(light).mul(smoothstep(.8,1,y).mul(.7).oneMinus()))
      c.addAssign(scatter.rgb.mul(vec3(.42,.28,.155)).mul(c.clamp().oneMinus()))
      const p=uv().mul(2).sub(1)
      c.mulAssign(smoothstep(.18,1.93,dot(p,p)).mul(.205).oneMinus())
      const grain=fract(fract(dot(screenCoordinate.xy,vec2(.06711,.00584))).mul(52.982))
      c.addAssign(grain.sub(.5).mul(.010))
      return vec4(mix(src,c.clamp(),this.amount),1)
    })())
  }
  draw(renderer:WebGPURenderer,amount:number){
    renderer.copyFramebufferToTexture(this.frame)
    this.amount.value=amount
    const reset=renderer.info.autoReset,tone=renderer.toneMapping,color=renderer.outputColorSpace
    try{
      renderer.info.autoReset=false
      renderer.setRenderTarget(this.a)
      this.extract.render(renderer)
      renderer.setRenderTarget(this.b)
      this.horizontal.render(renderer)
      renderer.setRenderTarget(this.a)
      this.vertical.render(renderer)
      renderer.setRenderTarget(null)
      // The composited result is already ACES and sRGB encoded.
      renderer.toneMapping=T.NoToneMapping
      renderer.outputColorSpace=T.LinearSRGBColorSpace
      this.finish.render(renderer)
    }finally{
      renderer.setRenderTarget(null)
      renderer.toneMapping=tone
      renderer.outputColorSpace=color
      renderer.info.autoReset=reset
    }
  }
  dispose(){
    this.frame.dispose();this.a.dispose();this.b.dispose()
    for(const quad of [this.extract,this.horizontal,this.vertical,this.finish]){
      const mat=quad.material
      if(!Array.isArray(mat))mat.dispose()
    }
  }
}
