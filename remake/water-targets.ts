import * as T from 'three'
import {WetRay,type Contact} from './wet-ray'
import type {WaterImpact} from './water'
import type {Wall} from './world'
import {wetSpots,bindWetSkin} from './water-gpu'
import {finishes} from './surface'
import {usingWebGPU} from './graphics'

const V=T.Vector3,patches=10
type Drip=(p:T.Vector3,ml:number)=>void

// Floor pools and masonry use their own conservation grids. Only coat actual
// objects here. Keep helpers, visual effects and the camera rig transparent.
const skip=new Set(['Finished slab · top','Screed · hairlines','Cyprus · vineyard foothills',
  'Shallow runoff on screed','Mixer · spilled sand and dry mortar','Pressurised hose stream','Impact spray and falling drops'])
const solid=(m:T.Material)=>m.visible&&m.colorWrite&&m.depthTest&&m.depthWrite&&!(m instanceof T.ShaderMaterial)

function frame(contact:Contact,out:T.Matrix4){
  const {anchor,instance,mesh}=contact
  if(instance!==undefined&&mesh instanceof T.InstancedMesh){
    mesh.getMatrixAt(instance,out)
    return out.premultiply(mesh.matrixWorld)
  }
  return out.copy(anchor.matrixWorld)
}

// The position and normal are local to the hit bone, rigid mesh or instance.
// Water clings to a sleeve while the worker turns and gravity still points down.
class Patch{
  readonly local=new V()
  readonly normal=new V()
  readonly at=new V()
  readonly out=new V()
  age=0
  soak=0
  free=0
  nextDrop=.075
  constructor(readonly hit:Contact){
    const inverse=frame(hit,new T.Matrix4()).invert()
    this.local.copy(hit.point).applyMatrix4(inverse)
    this.normal.copy(hit.normal).applyNormalMatrix(new T.Matrix3().getNormalMatrix(inverse))
    this.at.copy(hit.point)
  }
}

// The GPU program belongs to the garment material. The wet locations
// belong to the individual wearing it, even in a nested mirror render.
const skinFilms=new WeakMap<T.Material,T.Material>()
class WetFinish{
  private readonly spots:Patch[]=[]
  private readonly centres=new Float32Array(patches*4)
  private readonly directions=new Float32Array(patches*4)
  private readonly matrix=new T.Matrix4()
  private readonly normals=new T.Matrix3()
  private readonly drop=new V()
  private readonly tri=new T.Triangle()
  private readonly original:T.Material|T.Material[]
  private readonly film:T.Material|T.Material[]
  private readonly sharedSkin:boolean
  constructor(readonly mesh:T.Mesh){
    this.original=mesh.material
    this.sharedSkin=usingWebGPU()&&mesh instanceof T.SkinnedMesh&&!Array.isArray(this.original)
    if(this.sharedSkin)bindWetSkin(mesh,{centres:this.centres,directions:this.directions})
    this.film=Array.isArray(this.original)?this.original.map(m=>this.finish(m)):this.finish(this.original)
    mesh.material=this.film
  }

  private finish(source:T.Material){
    const shared=this.sharedSkin&&skinFilms.get(source)
    if(shared)return shared
    const mat=source.clone()
    // The dry material can be shared by the whole crew. Its custom
    // vertex attributes are still used by this one worker's wet finish.
    const finish=finishes.get(source)
    if(finish)finishes.set(mat,finish)
    wetSpots(mat,this.centres,this.directions,this.sharedSkin)
    if(this.sharedSkin){
      skinFilms.set(source,mat)
      const dispose=()=>{
        source.removeEventListener('dispose',dispose)
        skinFilms.delete(source)
        mat.dispose()
      }
      source.addEventListener('dispose',dispose)
    }
    const base=source.customProgramCacheKey()+(usingWebGPU()?'|'+mat.uuid:'')
    mat.customProgramCacheKey=()=>base+'|hose-film-1'
    mat.onBeforeCompile=(s,renderer)=>{
      source.onBeforeCompile(s,renderer)
      s.uniforms.hoseCentres={value:this.centres}
      s.uniforms.hoseNormals={value:this.directions}
      s.vertexShader='varying vec3 hoseWorld;\n'+s.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        hoseWorld = cameraPosition + mvPosition.xyz * mat3(viewMatrix);
      `)
      s.fragmentShader=`
        varying vec3 hoseWorld;
        uniform vec4 hoseCentres[${patches}];
        uniform vec4 hoseNormals[${patches}];
        float hoseFilm(vec3 p){
          float wet=0.;
          for(int i=0;i<${patches};i++){
            vec4 patchCentre=hoseCentres[i];
            if(patchCentre.w<=0.)break;
            vec3 d=p-patchCentre.xyz;
            if(dot(d,d)>.27)continue;
            vec4 n=hoseNormals[i];
            float depth=dot(n.xyz,d);
            float coat=1.-smoothstep(.012,.065,abs(depth));
            if(coat<=0.)continue;
            float radius=.04+.128*patchCentre.w;
            float grain=sin(84.*d.x+sin(112.*d.z))*cos(78.*d.y+37.*d.z);
            float spot=1.-smoothstep(.47,1.,length(d)/radius+.09*grain);
            // Narrow, uneven streams below the saturated contact patch.
            float fall=-d.y;
            float side=dot(d,vec3(-n.z,0.,n.x))+.005*sin(46.*fall+grain);
            float trail=max(1.-smoothstep(.004,.016,abs(side)),.72*(1.-smoothstep(.002,.011,abs(side-.036))));
            trail*=smoothstep(.0,.06,fall)*(1.-smoothstep(n.w,n.w+.055,fall));
            wet=max(wet,coat*max(spot,trail)*smoothstep(.0,.38,patchCentre.w));
          }
          return wet;
        }
      `+s.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        float hoseWet=hoseFilm(hoseWorld);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.43,.50,.56),hoseWet);
      `).replace('#include <lights_physical_fragment>',`
        roughnessFactor=mix(roughnessFactor,min(roughnessFactor,.19),hoseWet);
        #include <lights_physical_fragment>
      `)
    }
    return mat
  }

  add(hit:Contact,ml:number){
    let spot=this.spots.find(s=>s.hit.anchor===hit.anchor&&s.hit.instance===hit.instance&&
      s.at.distanceToSquared(hit.point)<.005&&s.hit.normal.dot(hit.normal)>.55)
    if(!spot){
      spot=new Patch(hit)
      if(this.spots.length===patches){
        // Reuse the oldest sample during a long sweep. Unreleased water
        // follows the advancing edge rather than growing a particle queue.
        spot.free=this.spots.shift()!.free
      }
      this.spots.push(spot)
    }
    const absorb=Math.min(ml*.42,4-spot.soak)
    spot.soak+=absorb
    spot.free+=ml-absorb
  }

  step(dt:number,drip:Drip){
    if(this.mesh.material!==this.film)return false
    this.centres.fill(0)
    let count=0
    for(const s of this.spots){
      s.age+=dt
      s.soak=Math.max(0,s.soak-dt*.087)
      if(!s.soak&&!s.free)continue
      this.spots[count]=s
      const k=count++*4
      frame(s.hit,this.matrix)
      const {triangle,mesh}=s.hit
      if(triangle){
        const {a,b,c}=this.tri,{bary}=triangle
        mesh.getVertexPosition(triangle.a,a).applyMatrix4(mesh.matrixWorld)
        mesh.getVertexPosition(triangle.b,b).applyMatrix4(mesh.matrixWorld)
        mesh.getVertexPosition(triangle.c,c).applyMatrix4(mesh.matrixWorld)
        s.at.copy(a).multiplyScalar(bary.x).addScaledVector(b,bary.y).addScaledVector(c,bary.z)
        this.tri.getNormal(s.out)
        if(s.out.dot(this.drop.copy(s.normal).applyNormalMatrix(this.normals.getNormalMatrix(this.matrix)))<0)s.out.negate()
      }else{
        s.at.copy(s.local).applyMatrix4(this.matrix)
        s.out.copy(s.normal).applyNormalMatrix(this.normals.getNormalMatrix(this.matrix))
      }
      const saturation=Math.min(1,s.soak*.30+Math.min(s.free,.22))
      s.at.toArray(this.centres,k)
      this.centres[k+3]=saturation
      s.out.toArray(this.directions,k)
      this.directions[k+3]=Math.min(.38,s.age*.21)*saturation*(1-s.out.y*s.out.y)
      if(s.free>0&&s.age>=s.nextDrop){
        s.nextDrop=s.age+.075
        const ml=Math.min(s.free,Math.max(.5,s.free*.44))
        s.free-=ml
        this.drop.copy(s.at).addScaledVector(s.out,.018)
        this.drop.y-=Math.min(this.directions[k+3],.09)
        drip(this.drop,ml)
      }
    }
    this.spots.length=count
    return count>0
  }

  dispose(){
    if(this.mesh.material===this.film)this.mesh.material=this.original
    if(this.sharedSkin){bindWetSkin(this.mesh);return}
    if(Array.isArray(this.film))this.film.forEach(m=>m.dispose())
    else this.film.dispose()
  }
}

export class WaterTargets{
  private readonly ray=new WetRay()
  private readonly excluded=new Set<T.Object3D>()
  private readonly finishes=new Map<T.Mesh,WetFinish>()
  private readonly centre=new V()
  atStation=false
  constructor(private scene:T.Scene,private camera:T.Camera){}

  reset(walls:readonly Wall[],coat:T.Object3D){
    this.dispose()
    this.excluded.add(coat)
    for(const wall of walls)this.excluded.add(wall.body.group)
  }

  prepare(fixed:readonly T.Object3D[]=[]){
    this.ray.setFixed(fixed)
    for(const root of this.scene.children){
      if(root===this.camera)continue
      root.traverseVisible(o=>{if(o instanceof T.SkinnedMesh)this.ray.prepare(o)})
    }
  }

  // Compile the actual wet garment shaders during the loading draws.
  // No contacts, drips or game state are generated by this pass.
  primeSkins(model:T.Object3D,draw:()=>void){
    const temporary:WetFinish[]=[]
    try{
      model.traverseVisible(o=>{
        if(o instanceof T.SkinnedMesh&&!Array.isArray(o.material)&&solid(o.material)&&!this.finishes.has(o))
          temporary.push(new WetFinish(o))
      })
      if(temporary.length)draw()
    }finally{
      for(const finish of temporary)finish.dispose()
    }
  }

  private visit(o:T.Object3D,ray:T.Ray){
    if(!o.visible||o===this.camera||this.excluded.has(o)||skip.has(o.name))return
    if(o.name.startsWith('Site apprentice ')){
      this.centre.copy(o.position).y+=1
      if(ray.distanceSqToPoint(this.centre)>2.25)return
    }
    if(o instanceof T.Mesh&&o.layers.test(this.camera.layers)&&
      (Array.isArray(o.material)?o.material.some(solid):solid(o.material)))this.ray.mesh(o)
    for(const child of o.children)this.visit(child,ray)
  }

  // The endpoint has already been clipped to floor, terrain, range and wall.
  // Only a nearer rendered surface can intercept the hose or charge a mixer.
  hit(ray:T.Ray,endpoint:T.Vector3):WaterImpact|null{
    this.atStation=false
    this.ray.start(ray,ray.origin.distanceTo(endpoint))
    for(const root of this.scene.children)this.visit(root,ray)
    const result=this.ray.hit
    if(!result)return null
    endpoint.copy(result.point)
    for(let o:T.Object3D|null=result.mesh;o;o=o.parent)
      if(o.name==='Mortar station'){this.atStation=true;break}
    return {normal:result.normal,wet:(_,ml)=>{
      if(!(ml>0)||!result.mesh.parent)return
      let finish=this.finishes.get(result.mesh)
      if(!finish){
        this.finishes.set(result.mesh,finish=new WetFinish(result.mesh))
      }
      finish.add(result,ml)
    }}
  }

  update(dt:number,drip:Drip){
    for(const [mesh,finish] of this.finishes){
      let root:T.Object3D=mesh
      while(root.parent&&root.visible)root=root.parent
      if(root===this.scene&&finish.step(dt,drip))continue
      finish.dispose()
      this.finishes.delete(mesh)
    }
  }

  dispose(){
    this.ray.setFixed([])
    for(const finish of this.finishes.values())finish.dispose()
    this.finishes.clear()
    this.excluded.clear()
    this.atStation=false
  }
}
