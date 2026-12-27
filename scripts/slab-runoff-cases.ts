import * as T from 'three'
import {Water} from '../remake/water'
import {ground} from '../remake/landscape'

export function slabRunoffCases(){
  const scene=new T.Scene(),water=new Water(scene)
  const soil=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshStandardMaterial())
  const m=soil.material,initial=m.onBeforeCompile
  const probe=water as unknown as {
    runoff:{depth:Float32Array,add:(p:T.Vector3,mm:number,t:number)=>void},
    edge:{active:Set<number>,soaked:Set<number>,mesh:T.Mesh,soak:(x:number,z:number,ml:number)=>void},
    particles:{position:T.Vector3,size:number,amount:number}[]
  }
  const {runoff,edge,particles}=probe
  const tip=new T.Vector3(0,1.25,0),point=new T.Vector3()
  const ray=new T.Ray(tip.clone(),new T.Vector3(0,-1,0))
  const volume=()=>runoff.depth.reduce((a,b)=>a+b,0)
  const tick=()=>water.update(1/60,tip,null)
  try{
    water.bindGround(ground,soil)
    const shader={vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader,
      uniforms:{} as Record<string,T.IUniform>}
    m.onBeforeCompile(shader as Parameters<typeof m.onBeforeCompile>[0],{} as T.WebGLRenderer)
    if(!shader.fragmentShader.includes('roughnessFactor=mix')||!shader.uniforms.soilWater)
      throw Error('Terrain wet shader missing')
    const mask=shader.uniforms.soilWater.value.image.data as Uint8Array
    for(const [x,z] of [[0,0],[4.999,1],[5.01,1],[-5.7,.3],[.08,4.03],[12.4,8.5]]){
      ray.origin.set(x,1.6,z)
      const d=water.floorDistance(ray,4.2)
      if(Math.abs(d-(ray.origin.y-ground(x,z)))>.0001||water.floorDistance(ray,d-.02)!==Infinity)
        throw Error('Hose missed slab or soil at '+[x,z])
    }

    // Supply only the screed solver. No hose spray particles are available
    // to fake edge drainage. A falling drop must precede the wet ground.
    for(const [x,z] of [[4.98,0],[-4.98,0],[0,3.98],[0,-3.98],[5,4]]){
      water.reset([])
      const p=point.set(x,0,z)
      let falling=false,trace=false
      for(let f=0;f<90;f++){
        if(f<45)runoff.add(p,1,f/60)
        tick()
        trace||=edge.mesh.visible
        falling||=particles.some(q=>q.size>0&&q.amount>0&&q.position.y<-.024&&
          q.position.y>ground(q.position.x,q.position.z)&&Math.hypot(q.position.x-x,q.position.z-z)<.45)
        if(!falling&&edge.soaked.size)throw Error('Ground wet before edge drops landed')
      }
      if(!falling||!trace||!edge.soaked.size||!mask.some(Boolean)||!(volume()<45&&volume()>=0))
        throw Error('Missing edge discharge at '+[x,z])
    }

    // Measure water that actually reaches the terrain, not just water
    // removed by the grid. A second deposit by a splash breaks this sum.
    let drained=0
    const soak=edge.soak.bind(edge)
    edge.soak=(x,z,ml)=>{drained+=ml;soak(x,z,ml)}
    for(const fps of [10,60,120]){
      water.reset([])
      drained=0
      point.set(4.88,0,0)
      for(let f=0;f<10*fps;f++){
        if(f<2*fps)runoff.add(point,160/fps,f/fps)
        water.update(1/fps,tip,null)
      }
      if(drained<1||Math.abs(512-drained-volume()*1.6)>.005)throw Error('Water balance failed at '+fps+' fps')
    }
    edge.soak=soak
    water.reset([])
    if(edge.active.size||edge.soaked.size||edge.mesh.visible||mask.some(Boolean))throw Error('Stale runoff on reset')
    point.set(6,ground(6,.5),.5)
    tip.set(5.4,1.3,.5)
    for(let i=0;i<42;i++)water.update(1/60,tip,point)
    if(!edge.soaked.size||volume()!==0)throw Error('Off-site spray hit the slab')
    water.reset([])
    let wet=0
    tip.set(0,1.4,1)
    point.set(0,1.3,0)
    const gear={normal:new T.Vector3(0,0,1),wet:(p:T.Vector3,ml:number)=>{
      if(p.distanceTo(point)>.0001)throw Error('Surface impact moved')
      wet+=ml
    }}
    for(let i=0;i<3;i++)water.update(1/60,tip,point,null,gear)
    if(wet!==0)throw Error('Gear dampened before jet arrival')
    for(let i=0;i<48;i++)tick()
    if(Math.abs(wet-3.2)>.001||volume()<=0)throw Error('Gear impact or water tail lost')
    console.log('Slab runoff passed all four edges, corner, airborne drips, soil, range, gear, tail and reset.')
  }finally{
    water.dispose()
    soil.geometry.dispose()
    m.dispose()
    if(scene.children.length||m.onBeforeCompile!==initial)throw Error('Lingering runoff resources')
  }
}
