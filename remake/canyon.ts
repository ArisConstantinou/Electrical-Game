import * as T from 'three'
import {isGPU,type GameRenderer} from './graphics'
import {NativeCanyonPass} from './canyon-gpu'

// The scene has already gone through ACES, sRGB conversion and the browser's
// MSAA resolve. Keep that image at native resolution. Only the light scatter
// and neighbourhood luminance are calculated on the small targets.
const vertexShader=`
  varying vec2 coord;
  void main(){
    coord=uv;
    gl_Position=vec4(position.xy,0.,1.);
  }`
const common=`
  varying vec2 coord;
  uniform sampler2D frame;
  uniform sampler2D field;
  uniform vec2 stepUV;
  const vec3 luma=vec3(.2126,.7152,.0722);
`
function pass(fragment:string,uniforms:Record<string,T.IUniform>){
  return new T.ShaderMaterial({vertexShader,fragmentShader:common+fragment,uniforms,
    toneMapped:false,blending:T.NoBlending,depthWrite:false,depthTest:false})
}

class CanyonPass {
  private screen=new T.Scene()
  private eye=new T.OrthographicCamera(-1,1,1,-1,0,1)
  private frame:T.FramebufferTexture
  private a=new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  private b=new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  private uniforms={
    frame:{value:null as T.Texture|null},field:{value:this.a.texture},
    stepUV:{value:new T.Vector2()},amount:{value:0}
  }
  private extract=pass(`
    vec4 sampleLight(vec2 offset){
      vec3 c=texture2D(frame,coord+offset*stepUV).rgb;
      float y=dot(c,luma);
      float hot=smoothstep(.57,.98,y+.13*(c.r-c.b));
      return vec4(c*c*hot,y);
    }
    void main(){
      gl_FragColor=.25*(sampleLight(vec2(-1.,-1.))+sampleLight(vec2(1.,-1.))
                       +sampleLight(vec2(-1.,1.))+sampleLight(vec2(1.,1.)));
    }`,this.uniforms)
  private diffuse=pass(`
    void main(){
      vec4 c=.227027*texture2D(field,coord);
      vec2 d=stepUV*1.384615;
      c+=.316216*(texture2D(field,coord+d)+texture2D(field,coord-d));
      d=stepUV*3.230769;
      c+=.070270*(texture2D(field,coord+d)+texture2D(field,coord-d));
      gl_FragColor=c;
    }`,this.uniforms)
  private finish=pass(`
    uniform float amount;
    void main(){
      vec3 src=texture2D(frame,coord).rgb;
      vec4 scatter=texture2D(field,coord);
      float y=dot(src,luma);
      // A soft toe keeps the gloves readable. Use local contrast for the
      // chiselled relief without adding hard outlines to silhouettes.
      float detail=clamp(y-scatter.a,-.13,.13);
      float tone=.036+.94*y+.105*(smoothstep(.10,.86,y)-y)+.14*detail;
      float shade=1.-smoothstep(.12,.53,y);
      float light=smoothstep(.26,.80,y);
      float red=smoothstep(.075,.35,src.r-max(src.g,src.b));
      vec3 c=vec3(tone)+(src-y)*(.86+.24*red);
      // Blue steel in shadow, copper in direct sun, ivory at the hot core.
      c+=shade*vec3(-.023,.003,.048)*(1.-.9*red);
      c+=shade*red*vec3(.115,.012,.002);
      c+=light*vec3(.109,.015,-.104)*(1.-.70*smoothstep(.80,1.,y));
      c+=scatter.rgb*vec3(.42,.28,.155)*(1.-clamp(c,0.,1.));
      vec2 p=coord*2.-1.;
      c*=1.-.205*smoothstep(.18,1.93,dot(p,p));
      float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
      c+=(grain-.5)*.010;
      gl_FragColor=vec4(mix(src,clamp(c,0.,1.),amount),1.);
    }`,this.uniforms)
  private quad=new T.Mesh(new T.PlaneGeometry(2,2),this.extract)

  constructor(readonly width:number,readonly height:number){
    this.frame=new T.FramebufferTexture(width,height)
    this.frame.magFilter=this.frame.minFilter=T.LinearFilter
    this.uniforms.frame.value=this.frame
    const scale=Math.min(.25,480/Math.max(width,height))
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
    this.a.setSize(w,h)
    this.b.setSize(w,h)
    this.quad.frustumCulled=false
    this.screen.add(this.quad)
  }
  draw(renderer:T.WebGLRenderer,amount:number){
    renderer.copyFramebufferToTexture(this.frame)
    const clear=renderer.autoClear,reset=renderer.info.autoReset
    const u=this.uniforms,{width:w,height:h}=this.a
    try{
      renderer.autoClear=false
      renderer.info.autoReset=false
      u.amount.value=amount
      u.stepUV.value.set(.25/w,.25/h)
      this.quad.material=this.extract
      renderer.setRenderTarget(this.a)
      renderer.render(this.screen,this.eye)
      this.quad.material=this.diffuse
      u.field.value=this.a.texture
      u.stepUV.value.set(1.45/w,0)
      renderer.setRenderTarget(this.b)
      renderer.render(this.screen,this.eye)
      u.field.value=this.b.texture
      u.stepUV.value.set(0,1.45/h)
      renderer.setRenderTarget(this.a)
      renderer.render(this.screen,this.eye)
      this.quad.material=this.finish
      u.field.value=this.a.texture
      renderer.setRenderTarget(null)
      renderer.render(this.screen,this.eye)
    }finally{
      if(renderer.getRenderTarget())renderer.setRenderTarget(null)
      renderer.info.autoReset=reset
      renderer.autoClear=clear
    }
  }
  dispose(){
    this.frame.dispose()
    this.a.dispose()
    this.b.dispose()
    this.quad.geometry.dispose()
    this.extract.dispose()
    this.diffuse.dispose()
    this.finish.dispose()
  }
}

export class CanyonLook {
  private pass?:CanyonPass
  private native?:NativeCanyonPass
  private size=new T.Vector2()
  private amount=0
  set strength(value:number){
    this.amount=Number.isFinite(value)?T.MathUtils.clamp(value,0,1):0
    if(!this.amount)this.dispose()
  }
  get strength(){return this.amount}
  draw(renderer:GameRenderer){
    if(!this.amount||renderer.getRenderTarget())return
    const {x,y}=renderer.getDrawingBufferSize(this.size)
    if(!x||!y)return
    if(isGPU(renderer)){
      if(this.native?.width!==x||this.native.height!==y){
        this.dispose()
        this.native=new NativeCanyonPass(x,y)
      }
      this.native.draw(renderer,this.amount)
      return
    }
    if(this.pass?.width!==x||this.pass.height!==y){
      this.dispose()
      this.pass=new CanyonPass(x,y)
    }
    this.pass.draw(renderer,this.amount)
  }
  dispose(){
    this.pass?.dispose()
    this.pass=undefined
    this.native?.dispose()
    this.native=undefined
  }
}
