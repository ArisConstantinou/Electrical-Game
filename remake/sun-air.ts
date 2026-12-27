import * as T from 'three'

// Sixteen slices of the view frustum, packed into one small render target.
// Each sample integrates light between the eye and that depth. A surface
// fetches only the two surrounding slices, so light behind it cannot wash
// over the foreground. The shadow sampler uses the existing PCF depth map.
export class SunAir {
  private atlas=new T.WebGLRenderTarget(128*4,72*4,{depthBuffer:false,format:T.RedFormat})
  private pass=new T.Scene()
  private view=new T.OrthographicCamera(-1,1,1,-1,0,1)
  private uniforms={
    lightDepth:{value:null as T.DepthTexture|null},
    eyeToLight:{value:new T.Matrix4()},
    extent:{value:new T.Vector2(1,1)},
    viewSun:{value:new T.Vector3()},
    strength:{value:0}
  }
  private shader=new T.ShaderMaterial({
    uniforms:this.uniforms,depthTest:false,depthWrite:false,
    vertexShader:`
      varying vec2 uv0;
      void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      varying vec2 uv0;
      uniform highp sampler2DShadow lightDepth;
      uniform mat4 eyeToLight;
      uniform vec2 extent;
      uniform vec3 viewSun;
      void main(){
        vec2 tile=floor(uv0*4.);
        float z=(tile.x+tile.y*4.)*.6;
        vec3 ray=vec3((fract(uv0*4.)*2.-1.)*extent,-1.);
        float facing=max(0.,dot(normalize(ray),viewSun));
        float phase=.135+.41*pow(facing,4.)+1.28*pow(facing,24.);
        vec3 stepUV=(eyeToLight*vec4(ray*z/20.,0.)).xyz;
        vec3 q=eyeToLight[3].xyz+stepUV*.5;
        float sum=0.;
        for(int i=0;i<20;i++){
          // Do not extend the shadow map's clamped borders across the valley.
          float lit=texture(lightDepth,q);
          vec2 edge=abs(q.xy-.5);
          sum+=mix(lit,1.,smoothstep(.475,.5,max(edge.x,edge.y)));
          q+=stepUV;
        }
        float scatter=(.018+phase*(sum/20.))*z*.105;
        gl_FragColor=vec4(scatter,0.,0.,1.);
      }`
  })
  private quad=new T.Mesh(new T.PlaneGeometry(2,2),this.shader)
  private attached=new WeakSet<T.Material>()
  constructor(private renderer:T.WebGLRenderer,private sun:T.DirectionalLight){
    this.quad.frustumCulled=false
    this.pass.add(this.quad)
  }
  bind(scene:T.Scene){
    const attach=(m:T.Material)=>{
      if(!(m instanceof T.MeshStandardMaterial)||m.transparent||!m.fog||this.attached.has(m))return
      this.attached.add(m)
      const compile=m.onBeforeCompile,key=m.customProgramCacheKey()
      m.customProgramCacheKey=()=>key+'-sun-air'
      m.onBeforeCompile=(s,r)=>{
        compile.call(m,s,r)
        s.uniforms.solarDust={value:this.atlas.texture}
        s.uniforms.airScale=this.uniforms.extent
        s.uniforms.airStrength=this.uniforms.strength
        // Linear offscreen reflections use a different camera.
        s.fragmentShader=`
          #ifdef TONE_MAPPING
          uniform sampler2D solarDust;
          uniform vec2 airScale;
          uniform float airStrength;
          float airSlice(float layer, vec2 uv){
            return texture2D(solarDust,(vec2(mod(layer,4.),floor(layer*.25))+uv)*.25).r;
          }
          #endif
        `+s.fragmentShader.replace('#include <tonemapping_fragment>',`
          #ifdef TONE_MAPPING
          float layer=clamp(vViewPosition.z/.6,0.,14.999);
          vec2 uvAir=.5-.5*vViewPosition.xy/(max(vViewPosition.z,.001)*airScale);
          uvAir=clamp(uvAir,vec2(.004,.007),vec2(.996,.993));
          float f=mix(airSlice(floor(layer),uvAir),airSlice(floor(layer)+1.,uvAir),fract(layer));
          gl_FragColor.rgb+=airStrength*vec3(1.,.51,.205)*f;
          #endif
          #include <tonemapping_fragment>`)
      }
      m.needsUpdate=true
    }
    scene.traverse(o=>{
      if(o instanceof T.Mesh)Array.isArray(o.material)?o.material.forEach(attach):attach(o.material)
    })
  }
  invalidate(){
    this.uniforms.strength.value=0
  }
  update(camera:T.PerspectiveCamera,amount:number){
    const u=this.uniforms,shadow=this.sun.shadow,map=shadow.map?.depthTexture
    u.strength.value=0
    if(!map?.compareFunction||!amount||this.renderer.getRenderTarget())return
    const e=camera.projectionMatrix.elements
    u.extent.value.set(1/e[0],1/e[5])
    u.strength.value=amount
    u.eyeToLight.value.multiplyMatrices(shadow.matrix,camera.matrixWorld)
    u.viewSun.value.subVectors(this.sun.position,this.sun.target.position).transformDirection(camera.matrixWorldInverse)
    u.lightDepth.value=map
    // Reuse the most recently completed light pass. No readback or additional
    // shadow rendering. Capturing the next frame follows moving casters.
    this.renderer.setRenderTarget(this.atlas)
    try{this.renderer.render(this.pass,this.view)}
    finally{this.renderer.setRenderTarget(null)}
  }
  dispose(){
    this.quad.geometry.dispose()
    this.shader.dispose()
    this.atlas.dispose()
  }
}
