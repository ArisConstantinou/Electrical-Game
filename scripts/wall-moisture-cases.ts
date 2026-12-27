import * as T from 'three'
import {Water} from '../remake/water'
import type {Aim,Wall} from '../remake/world'
import type {WallMoisture} from '../remake/wall-moisture'
import {toLocal} from '../remake/plan'

// Read the same texture uniform used by the clay, joint and render shaders.
function mask(surface:WallMoisture){
  const m=new T.MeshStandardMaterial()
  let chained=false
  m.onBeforeCompile=()=>{chained=true}
  surface.attach(m)
  const program={vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader,
    uniforms:{} as Record<string,T.IUniform>}
  m.onBeforeCompile(program as Parameters<typeof m.onBeforeCompile>[0],{} as T.WebGLRenderer)
  m.dispose()
  if(!chained||!program.fragmentShader.includes('roughnessFactor=mix')||
     !program.vertexShader.includes('wetLocal=position'))throw Error('Wall material lost its existing shader or moisture')
  return ()=> (program.uniforms.wallMoisture.value as T.DataTexture).image.data as Uint8Array
}

export function wallMoistureCases(){
  const scene=new T.Scene(),water=new Water(scene)
  const spec={id:11,x:-1.3,z:.42,yaw:.79,width:2,height:2,depth:.2}
  const wall={spec} as Wall
  const root=new T.Group()
  root.position.set(spec.x,0,spec.z)
  root.rotation.y=spec.yaw
  root.updateMatrixWorld(true)
  function aim(back=false,x=.28,y=1.16):Aim{
    const local=new T.Vector3(x,y,back?-spec.depth:0)
    return {wall,local,world:root.localToWorld(local.clone()),distance:1.75,back,wettable:true}
  }
  water.reset([spec])
  const surface=water.bindWall(spec)
  const data=mask(surface),joint=mask(surface),other=mask(water.bindWall({...spec,id:12}))
  const tip=root.localToWorld(new T.Vector3(.28,1.16,1.75)),hit=aim()
  const run=(n:number,target:Aim|null,point=target?.world??null)=>{
    for(let i=0;i<n;i++)water.update(1/60,tip,point,target)
  }
  const value=(x:number,y:number,channel=0)=>data()[4*(Math.floor(y*80)*160+Math.floor((x+1)*80))+channel]??0
  try{
    run(27,{...hit,wettable:false})
    run(16,hit,new T.Vector3(0,0,0))
    run(20,null)
    if(data().some(Boolean))throw Error('A fitting or closer floor let water pass to masonry')
    run(4,hit)
    if(data().some(Boolean))throw Error('Water arrived ahead of the jet')
    run(9,null)
    if(!value(.28,1.16))throw Error('The trailing jet lost its wall on release')
    run(85,hit)
    if(value(.28,1.16)<220||!value(.28,1.16,1))throw Error('Expected soaking and surface sheen at the hit')
    if(data()!==joint()||other().some(Boolean)||data().some((v,i)=>i%4>1&&!!v))
      throw Error('Moisture leaked to another face or stopped at the bed joints')
    if(value(-.68,1.16)||value(.28,1.67))throw Error('Unrelated areas became wet')
    let drained=0
    for(let i=0;i<320;i++)surface.update(1/60,(p,ml)=>{
      const local=toLocal(spec,p.x,p.z)
      if(local.z<0||local.z>.065||Math.abs(local.x-.28)>.5||p.y!==0)throw Error('Runoff missed the rotated wall')
      drained+=ml
    })
    if(drained<=0||drained>320*1.6||!value(.28,1.16)||value(.28,1.16,1))
      throw Error('Film should drain before the pores dry')
    const rear=aim(true,-.45,.82)
    tip.copy(root.localToWorld(new T.Vector3(-.45,.82,-1.95)))
    run(35,rear)
    run(20,null)
    if(!value(-.45,.82,2)||value(-.45,.82))throw Error('Back-face hose contact selected the wrong channel')
    for(let i=0;i<500;i++)surface.update(.25,()=>{})
    if(data().some(Boolean))throw Error('Wetness did not dry')
    water.reset([spec])
    const fresh=mask(water.bindWall(spec))
    run(15,null)
    if(fresh().some(Boolean))throw Error('Stale water after site reset')
    console.log('Wall moisture passed jet travel, release, occlusion, both sides, drainage and drying.')
  }finally{water.dispose()}
}
