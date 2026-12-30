import * as T from 'three'
import {loosePipe} from '../installation'
import {floorMeshPath} from '../floor-route'
import {runs} from './ring'
import {insertion} from './pipe-stock'
import {joint,stockPlan} from './sequence'

const {smoothstep}=T.MathUtils
// Two open lengths cut on the actual return path. The left tube itself
// expands into the bell, including its bore. No loose sleeve is added.
export function assembleReturn(){
  const {id,origin,axis,along,joint:at}=joint
  const path=runs[id].path,stock=stockPlan.plans[id],root=new T.Group()
  const atOffset=(s:number)=>origin.clone().addScaledVector(axis,s)
  const edge=(distance:number)=>along.findIndex(s=>s>=at+distance)
  const left=path.slice(0,edge(-.044))
  left.push(...[-.04,-.027,-.016,-.011,-.008,-.005,-.002,0,.006,.016,insertion-.001,insertion].map(atOffset))
  const right=[0,.006,.017,.028,.04].map(atOffset).concat(path.slice(edge(.044)))
  const updates=[left,right].map((points,i)=>{
    const total=stock.cuts[i],part=loosePipe(floorMeshPath(points),false,true,undefined,{total,cuts:[total],joints:[],offcut:0})
    part.name=i?'S10 return · spigot':'S10 return · factory bell'
    root.add(part)
    const mesh=part.children[0] as T.Mesh<T.BufferGeometry>,g=mesh.geometry
    const pos=g.getAttribute('position') as T.BufferAttribute
    pos.setUsage(T.DynamicDrawUsage)
    const v=new T.Vector3(),radial=new T.Vector3(),weights=new Float32Array(pos.count)
    for(let k=0;k<pos.count;k++){
      v.fromBufferAttribute(pos,k).sub(origin)
      const u=v.dot(axis),distance=v.length()
      if(!i&&u>-.012&&distance<.044){
        radial.copy(v).addScaledVector(axis,-u)
        const extra=T.MathUtils.lerp(.00185,.00168,smoothstep(radial.length(),.00825,.010))
        v.addScaledVector(radial.normalize(),extra*smoothstep(u,-.011,0)).add(origin)
        pos.setXYZ(k,v.x,v.y,v.z)
      }
      weights[k]=1-smoothstep(distance,.177,.54)
    }
    const rest=pos.array.slice()
    g.computeVertexNormals()
    mesh.frustumCulled=false
    return (gap:number,lift:number)=>{
      const shift=(i?.5:-.5)*gap
      for(let k=0;k<pos.count;k++){
        const w=weights[k]
        if(!w)continue
        pos.setXYZ(k,rest[k*3]+w*shift*axis.x,rest[k*3+1]+w*lift,rest[k*3+2]+w*shift*axis.z)
      }
      pos.needsUpdate=true
    }
  })
  let last=-1
  return {root,seek(t:number){
    const time=T.MathUtils.clamp(t,joint.at,joint.end)
    if(time===last)return
    last=time
    const {gap,lift}=joint.position(time)
    for(const apply of updates)apply(gap,lift)
  }}
}
