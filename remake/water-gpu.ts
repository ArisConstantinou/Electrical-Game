import * as T from 'three'
import {NodeMaterial,type MeshStandardNodeMaterial,type Node} from 'three/webgpu'
import {cameraPosition,float,materialColor,materialRoughness,positionLocal,positionWorld,texture,uniform,uniformArray,uv,varying,vec2,vec4,wgslFn} from 'three/tsl'

// Three's WebGPU renderer converts the site's standard finishes to node
// materials. Layer wetness onto that result, keeping the maps and lighting.
type Coat=(material:NodeMaterial)=>void
const coatings=new WeakMap<T.Material,Coat>()
export function decorateWetMaterial(source:T.Material,material:NodeMaterial){
  coatings.get(source)?.(material)
}

function coat(mat:NodeMaterial,layer:Node<'vec4'>){
  const color=vec4((mat.colorNode??materialColor) as Node<'vec4'>)
  mat.colorNode=color.mul(vec4(layer.rgb,1))
  if('roughnessNode' in mat)(mat as MeshStandardNodeMaterial).roughnessNode=layer.a
}

const roughness=(mat:NodeMaterial)=>'roughnessNode' in mat?((mat as MeshStandardNodeMaterial).roughnessNode??materialRoughness):float(1)

const relief=`
fn runoffGrain(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.1031,.1030,.0973));
  q+=vec3f(dot(q,q.yzx+33.33));
  return fract((q.x+q.y)*q.z);
}
fn runoffNoise(p:vec2f)->f32{
  let b=floor(p);
  var f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(runoffGrain(b),runoffGrain(b+vec2f(1.,0.)),f.x),
             mix(runoffGrain(b+vec2f(0.,1.)),runoffGrain(b+1.),f.x),f.y);
}`
const masonry=wgslFn<[Node,Node,Node,Node]>(`
fn wetBrick(p:vec3f,halfDepth:f32,sampleWet:vec4f,rough:f32)->vec4f{
  let film=select(sampleWet.rg,sampleWet.ba,p.z<halfDepth);
  if(film.x+film.y<=0.){return vec4f(1.,1.,1.,rough);}
  let pore=.65*runoffNoise(p.xy*63.)+.35*runoffNoise(p.xy*251.);
  let damp=smoothstep(.08,1.08,sqrt(film.x)+film.y+.51*(pore-.5));
  let gloss=smoothstep(.035,.87,film.y+.22*(pore-.5));
  return vec4f(mix(vec3f(1.),vec3f(.4,.35,.32),damp),mix(mix(rough,.64,damp),.16+.12*pore,gloss));
}
${relief}`)
export function wetWall(source:T.Material,scale:T.Vector3,map:T.DataTexture){
  coatings.set(source,mat=>{
    const size=uniform(scale)
    const film=texture(map,positionLocal.xy.mul(size.xy).add(vec2(.5,0)))
    coat(mat,masonry(positionLocal,size.z,film,roughness(mat)) as Node<'vec4'>)
  })
}

const gravel=wgslFn<[Node,Node,Node]>(`
fn wetGravel(xz:vec2f,film:f32,rough:f32)->vec4f{
  if(film<=0.){return vec4f(1.,1.,1.,rough);}
  let grain=fract(52.982*fract(dot(floor(xz*143.),vec2f(.06711,.005837))));
  let damp=smoothstep(.02,.84,sqrt(film)*(.8+.34*grain));
  return vec4f(mix(vec3f(1.),vec3f(.31,.28,.24),damp),mix(rough,.32+.12*grain,damp));
}`)
export function wetSoil(source:T.Material,map:T.DataTexture,size:number){
  coatings.set(source,mat=>{
    const p=positionWorld.xz
    coat(mat,gravel(p,texture(map,p.div(size).add(.5)).r,roughness(mat)) as Node<'vec4'>)
  })
  return ()=>{coatings.delete(source)}
}

const spot=wgslFn<[Node,Node,Node]>(`
fn wetSpot(p:vec3f,centre:vec4f,n:vec4f)->f32{
  let d=p-centre.xyz;
  if(centre.w<=0.||dot(d,d)>.27){return 0.;}
  let coat=1.-smoothstep(.012,.065,abs(dot(n.xyz,d)));
  if(coat<=0.){return 0.;}
  let radius=.04+.128*centre.w;
  let grain=sin(84.*d.x+sin(112.*d.z))*cos(78.*d.y+37.*d.z);
  let drop=1.-smoothstep(.47,1.,length(d)/radius+.09*grain);
  let fall=-d.y;
  let side=dot(d,vec3f(-n.z,0.,n.x))+.005*sin(46.*fall+grain);
  var trail=max(1.-smoothstep(.004,.016,abs(side)),.72*(1.-smoothstep(.002,.011,abs(side-.036))));
  trail*=smoothstep(0.,.06,fall)*(1.-smoothstep(n.w,n.w+.055,fall));
  return coat*max(drop,trail)*smoothstep(0.,.38,centre.w);
}`)
const finish=wgslFn<[Node,Node]>(`
fn wetFinish(wet:f32,rough:f32)->vec4f{
  return vec4f(mix(vec3f(1.),vec3f(.43,.50,.56),wet),mix(rough,min(rough,.19),wet));
}`)
type Film={centres:Float32Array,directions:Float32Array}
const activeFilms=new WeakMap<T.Object3D,Film>()
export function bindWetSkin(mesh:T.Object3D,film?:Film){
  if(film)activeFilms.set(mesh,film)
  else activeFilms.delete(mesh)
}
export function wetSpots(source:T.Material,centres:Float32Array,directions:Float32Array,sharedSkin=false){
  const patch=(data:Float32Array,i:number)=>{
    const node=uniform(new T.Vector4())
    if(sharedSkin){
      const field=data===centres?'centres':'directions'
      return node.onObjectUpdate(frame=>{
        const film=frame.object&&activeFilms.get(frame.object)
        return film?node.value.fromArray(film[field],4*i):node.value.set(0,0,0,0)
      })
    }
    return node.onRenderUpdate(()=>node.value.fromArray(data,4*i))
  }
  coatings.set(source,mat=>{
    let wet=spot(positionWorld,patch(centres,0),patch(directions,0)) as Node<'float'>
    for(let i=1;i<centres.length/4;i++){
      wet=wet.max(spot(positionWorld,patch(centres,i),patch(directions,i)) as Node<'float'>)
    }
    coat(mat,finish(wet,roughness(mat)) as Node<'vec4'>)
  })
}

// Pass the centres, not the evaluated displacements. In a long sweep most
// pixels of the wet bounding rectangle are dry and discard immediately.
export const rippleCount=8
const centres=Array.from({length:rippleCount},(_,i)=>'centre'+i)
const ripple=`
fn waterRipple(p:vec2f,centre:vec3f,clock:f32)->vec2f{
  let d=p-centre.xy;
  let age=clock-centre.z;
  if(age>=1.){return vec2f(0.);}
  let r=length(d);
  let wave=r-.76*age;
  if(abs(wave)>=.125){return vec2f(0.);}
  let envelope=max(0.,1.-age)*max(0.,1.-abs(wave)*8.);
  return .045*d/max(.012,r)*sin(89.*wave)*envelope;
}`
const surface=wgslFn<Node[]>(`
fn runoffSurface(p:vec3f,eye:vec3f,projected:vec4f,clock:f32,film:f32,
                 mirror:texture_2d<f32>,linearMirror:sampler,border:f32,
                 ${centres.map(name=>name+':vec3f').join(',')})->vec4f{
  if(film<.018){discard;}
  let wet=film-.07*runoffNoise(31.*p.xz)-.036*runoffNoise(88.*p.xz);
  let coverage=smoothstep(-.012,.03,wet);
  if(coverage<=.001){discard;}
  let pool=smoothstep(.03,.31,wet);
  var ripples=vec2f(0.);
  ${centres.map(name=>'ripples+=waterRipple(p.xz,'+name+',clock);').join('\n  ')}
  let slope=ripples+.004*vec2f(sin(dot(p.xz,vec2f(18.,7.))+clock*2.7),sin(dot(p.xz,vec2f(-9.,27.))-clock*3.1));
  let n=normalize(vec3f(slope.x,1.,slope.y));
  let grazing=pow(1.-clamp(dot(n,normalize(eye-p)),0.,1.),4.);
  let fresnel=.14+.85*grazing;
  let coord=clamp(projected.xy/projected.w+slope*(.33/border),vec2f(.001),vec2f(.999));
  let reflected=textureSampleLevel(mirror,linearMirror,vec2f(coord.x,1.-coord.y),0.).rgb;
  let lip=1.-smoothstep(0.,.034,abs(wet-.07));
  let shade=mix(vec3f(.012,.017,.021),reflected,pool*fresnel)+lip*vec3f(.055,.062,.07)*(1.+grazing);
  return vec4f(shade,coverage*mix(.28,.47+.41*grazing,pool));
}
${ripple}
${relief}`)
function transparent(){
  const mat=new NodeMaterial()
  mat.transparent=true
  mat.depthWrite=false
  mat.fog=false
  return mat
}

export function runoffSurface(u:Record<string,T.IUniform>,border:number){
  const mat=transparent()
  const clock=uniform(0).onRenderUpdate(()=>u.clock.value as number)
  const impacts=uniformArray(u.impacts.value,'vec3')
  const lookup=uniform(u.textureMatrix.value as T.Matrix4)
  const projected=varying(lookup.mul(vec4(positionLocal,1)))
  const film=texture(u.depthMap.value,positionWorld.xz.div(vec2(10,8)).add(.5))
  const mirror=texture(u.tDiffuse.value)
  mat.fragmentNode=surface(positionWorld,cameraPosition,projected,clock,film.r,mirror,mirror,uniform(border),
    ...centres.map((_,i)=>impacts.element(i)))
  return Object.assign(mat,{uniforms:u})
}

const beam=wgslFn<[Node,Node,Node,Node,Node,Node,Node]>(`
fn jetVertex(tc:vec2f,tip:vec3f,hit:vec3f,span:vec2f,flight:f32,clock:f32,normalOnly:f32)->vec3f{
  let t=mix(span.x,span.y,tc.y);
  let theta=tc.x*6.2831853;
  let phase=(flight*t-clock)*81.;
  let lift=4.905*flight*flight;
  let axis=normalize(hit-tip+vec3f(0.,lift*(1.-2.*t),0.));
  let right=normalize(cross(axis,select(vec3f(0.,1.,0.),vec3f(0.,0.,1.),abs(axis.y)>.99)));
  let top=cross(axis,right);
  let radial=right*cos(theta)+top*sin(theta);
  if(normalOnly>0.){return radial+.19*cos(2.*theta+phase)*axis;}
  var centre=mix(tip,hit,t)+vec3f(0.,lift*t*(1.-t),0.);
  centre+=t*t*.006*(sin(phase)*right+cos(phase*1.41)*top);
  let radius=(.0065+.006*t*t)*(1.+.12*sin(phase*2.+3.*theta)+.12*sin(phase*3.7));
  return centre+radius*radial;
}`)
const stream=wgslFn<[Node,Node,Node,Node,Node]>(`
fn jetLight(n:vec3f,eye:vec3f,t:f32,flight:f32,clock:f32)->vec4f{
  let phase=(flight*t-clock)*81.;
  let v=normalize(eye);
  let norm=normalize(n);
  let reflected=reflect(-v,norm);
  let rim=pow(max(0.,1.-abs(dot(v,norm))),2.);
  let light=smoothstep(-.32,.52,reflected.y);
  let glint=pow(max(0.,sin(phase*2.4+reflected.x*8.)),6.);
  let rgb=mix(vec3f(.047,.094,.106),vec3f(.56,.82,1.),light)+glint*.65+rim*.36;
  return vec4f(rgb,(.43+rim*.4+glint*.25)*(1.-.29*t));
}`)
export function jetSurface(){
  const mat=transparent()
  const tip=uniform(new T.Vector3()),hit=uniform(new T.Vector3()),span=uniform(new T.Vector2())
  const flight=uniform(0),clock=uniform(0)
  const t=uv().y.mul(span.y.sub(span.x)).add(span.x)
  mat.positionNode=beam(uv(),tip,hit,span,flight,clock,uniform(0))
  const n=varying(beam(uv(),tip,hit,span,flight,clock,uniform(1)) as Node<'vec3'>)
  mat.fragmentNode=stream(n,cameraPosition.sub(positionWorld),t,flight,clock)
  return Object.assign(mat,{uniforms:{tip,hit,span,flight,clock}})
}

const lip=wgslFn<[Node,Node,Node,Node,Node,Node]>(`
fn wetRim(tc:vec2f,clock:f32,channels:texture_2d<f32>,linearRim:sampler,cols:f32,rows:f32)->vec4f{
  let lane=floor(tc.x);
  let h=tc.y;
  let perimeter=2.*(rows+cols);
  let state=textureSampleLevel(channels,linearRim,vec2f((lane+.5)/perimeter,.5),0.);
  let sideLength=select(rows,cols,lane<2.*cols);
  var start=select(2.*cols,0.,lane<2.*cols);
  start+=floor((lane-start)/sideLength)*sideLength;
  let sampleX=clamp(tc.x+.12*sin(tc.x*3.+h*43.)+.06*sin(h*140.+tc.x),start+.5,start+sideLength-.5);
  let face=textureSampleLevel(channels,linearRim,vec2f(sampleX/perimeter,.5),0.);
  if(max(face.r,state.g)<=0.||h>max(face.b,state.b)*.31){discard;}
  let x=fract(tc.x)-.5;
  let phase=state.a*19.7+lane*.43;
  let time=sqrt(max(0.,h)*.204);
  let wave=sin(time*39.-clock*39.+phase);
  let run=smoothstep(-.65,.78,sin(lane*1.17+state.a*6.28)+.46*wave);
  let path=x-(state.a-.5)*.68-.049*sin(h*49.+phase)-.02*sin(h*132.-phase);
  let width=.033+(.044+.103*run)*state.g*(1.+.26*wave);
  let f=abs(path)/width;
  let grit=fract(52.982*fract(dot(floor(vec2f(tc.x*11.,h*240.)),vec2f(.06711,.005837))));
  let wet=face.r*(.85+.15*grit)*(.84+.16*sin(tc.x*2.7+h*21.));
  let flow=state.g*(1.-smoothstep(.18,1.3,f))*(.15+.85*run);
  let shine=pow(max(0.,1.-abs(path/width+.36)),3.)*pow(.5+.5*wave,3.)*flow;
  let color=vec3f(.009,.006,.003)+vec3f(.065,.078,.084)*flow+.41*shine;
  let opacity=.45*wet+.22*flow+.21*shine;
  if(opacity<.003){discard;}
  return vec4f(color,opacity);
}`)
export function edgeSurface(map:T.DataTexture,cols:number,rows:number){
  const mat=transparent(),clock=uniform(0),channel=texture(map)
  mat.side=T.DoubleSide
  mat.fragmentNode=lip(uv(),clock,channel,channel,uniform(cols),uniform(rows))
  return Object.assign(mat,{uniforms:{clock}})
}
