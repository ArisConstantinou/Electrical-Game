import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {pipeZ} from '../route'
import {dbBottom,inletDepth} from '../db-spec'
import {points,type Point} from './ring'
import {draws} from './sequence'

const V=T.Vector3,{smoothstep}=T.MathUtils
// Only the free ends are exposed. One group emerges from each open
// inlet. No terminals, lamp, switch gear or live light belongs to this pass.
export function throat(p:Point){
  return p.id?new V(0,-.034,pipeZ):new V(0,-dbBottom+.003,-inletDepth)
}
export function tailPath(p:Point,entry:number,core=0){
  const u=p.entries[entry],s=Math.sign(u),x=u+.00345*core
  const spread=s*(p.id===15?.041:p.id?.026:.012)
  const base=throat(p)
  return new T.CatmullRomCurve3([
    new V(x,base.y,base.z),new V(x,base.y+.019,base.z+.003),
    new V(x,base.y+.035,-.002),new V(x+spread*.27,base.y+.041,.036),
    new V(x+spread,base.y+.035+.004*core,.079),
    new V(x+spread+.009*core,base.y-.002+.014*core,.108),
    new V(x+spread*1.35+.023*core,base.y-.061+.019*core,.117+.008*core)
  ])
}

// One draw per finished end. Interleave the four pipe strips by section
// so drawRange can reveal all three cores together in either time direction.
function bundleAt(p:Point,entry:number){
  const paint=(g:T.BufferGeometry,hex:number)=>{
    const rgb=new T.Color(hex),v=g.attributes.position.count
    const a=new T.BufferAttribute(new Float32Array(v*3),3)
    for(let i=0;i<v;i++)a.setXYZ(i,rgb.r,rgb.g,rgb.b)
    g.setAttribute('color',a)
    return g
  }
  const ends:T.BufferGeometry[]=[],sleeves:T.BufferGeometry[]=[]
  for(const [i,colour] of [0x3980b4,0x71412e,0x518a4e].entries()){
    const path=tailPath(p,entry,i-1),tip=path.getPoint(1)
    const core=paint(new T.TubeGeometry(path,60,.00155,10),colour)
    sleeves.push(core)
    if(i===2)sleeves.push(paint(core.clone().translate(.00061,0,0),0xecc343))
    ends.push(paint(new T.SphereGeometry(.00158,10,7).translate(tip.x,tip.y,tip.z),colour))
  }
  const geo=mergeGeometries([...sleeves,...ends])!
  const indices=geo.index!.array,copy=indices.slice()
  for(let i=0;i<60;i++)for(let j=0;j<4;j++){
    const from=(j*60+i)*60
    indices.set(copy.subarray(from,from+60),(4*i+j)*60)
  }
  return geo
}
export function lightingTails(root:T.Group){
  const insulation=new T.MeshStandardMaterial({roughness:.5,vertexColors:true})
  const cables=draws.map(({point,entry,end})=>{
    const p=points[point],geo=bundleAt(p,entry),bundle=new T.Mesh(geo,insulation)
    bundle.name=p.name+' · isolated set '+(entry+1)
    bundle.position.copy(p.centre);bundle.rotation.y=p.yaw
    bundle.castShadow=bundle.receiveShadow=true
    root.add(bundle)
    let previous=-1
    return (t:number)=>{
      const sections=Math.round(60*smoothstep(t,end-.94,end-.13))
      if(previous===sections)return
      previous=sections
      bundle.visible=sections>0
      geo.setDrawRange(0,sections<60?sections*240:geo.index!.count)
    }
  })
  return (t:number)=>{for(const show of cables)show(t)}
}
