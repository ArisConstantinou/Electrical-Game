import * as T from 'three'
import {buildTool,type ToolInput} from '../remake/tools'
import {clod} from '../remake/slurry'
import {release} from '../remake/site-kit'

// Rays from above measure the actual metal and the underside of the
// serving. A visible heap can still float or show below the blade.
export function trowelLoadCases(){
  const item=buildTool('trowel'),mix=item.root.getObjectByName('Wet mortar')!
  const load=mix.children[0] as T.Mesh,blade=item.root.getObjectByName('Forged blade · 260 × 122 mm') as T.Mesh
  const dose=clod()
  const input:ToolInput={tool:'trowel',moving:0,crouch:0,use:false,pulse:0,distance:Infinity,
    time:1,charge:0,grounded:true,tilt:0,roll:0,loaded:true}
  const material=new T.MeshBasicMaterial({side:T.DoubleSide})
  const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0))
  function probe(mesh:T.Mesh){
    const sample=new T.Mesh(mesh.geometry,material)
    sample.matrixWorld.copy(mesh.matrixWorld)
    return sample
  }
  try{
    item.action(input,0)
    item.root.updateMatrixWorld(true)
    if(!mix.visible||!load.castShadow||!load.receiveShadow)throw Error('Missing loaded trowel or its shadows')
    if(!load.geometry.index||!dose.geometry.index)throw Error('Faceted, unshared mortar triangles')
    const paste=probe(load),steel=probe(blade)
    let count=0
    for(let i=-9;i<=9;i++)for(let j=-15;j<=15;j++){
      ray.ray.origin.set(i*.005,.10,.145+j*.005)
      const hits=ray.intersectObject(paste,false)
      if(!hits.length)continue
      const metal=ray.intersectObject(steel,false)
      const base=hits[hits.length-1].point.y
      if(metal.length<2||base>metal[0].point.y||base<=metal[metal.length-1].point.y)
        throw Error('Mortar misses the blade at '+[i*5,145+j*5]+' mm')
      count++
    }
    if(count<230)throw Error('Trowel footprint collapsed')
    for(const flick of [.08,.10,.115,.131,.145]){
      item.action({...input,flick},0)
      const s=mix.scale
      if(Math.abs(s.x*s.y*s.z-1)>1e-6||item.end.distanceTo(mix.position)>.0001)
        throw Error('Trowel changed serving volume or lost its release point')
    }
    if(item.end.x<.038||item.end.z>.101)throw Error('Load never reached the casting lip')
    item.action({...input,loaded:false},0)
    if(mix.visible)throw Error('Trowel retained a second helping')
    console.log(count,'loaded trowel contact samples, cast and release passed.')
  }finally{
    material.dispose()
    release(item.root)
    release(dose)
  }
}
