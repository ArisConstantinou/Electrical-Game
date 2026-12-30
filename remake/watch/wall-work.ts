import * as T from 'three'
import {grain} from '../fracture'
import {sandFinish} from '../mortar'
import {SiteKit} from '../site-kit'
import {pipeZ} from '../route'
import {points,finishPlane,type Point} from './ring'
import {bindings,guides,type Strip} from './sequence'

const V=T.Vector3,{sin,cos,PI}=Math
const {smoothstep,clamp}=T.MathUtils

// Three existing coats meet both ends of each masonry panel. Only the
// side edges feather out. The finished plane sets the depth of the boxes.
function coat(g:Strip,layer:number,mat:T.Material,root:T.Group){
  const {point:p,u,hi,lo}=g
  const n=Math.ceil((hi-lo)/.011),across=12,stride=across+1
  const verts:number[]=[],tint:number[]=[],index:number[]=[]
  const seed=Math.round(371*u+209*p.id)+17*layer,reverse=layer===1
  const surface=[.008,.012,finishPlane][layer]
  for(let i=0;i<=n;i++){
    const row=reverse?n-i:i,v=row/n,y=lo+v*(hi-lo)
    const edge=(side:number)=>.061-.007*layer+.006*sin(23*v+seed+side*2)+
      .004*cos(71*v+side*seed)+.007*(grain(row,side,seed)-.5)
    for(let j=0;j<=across;j++){
      const s=j/across,h=2*s-1,w=edge(h<0?1:2)
      const x=h*w,grit=grain(row,j,seed+57)-.5
      const rim=smoothstep(Math.abs(h),.65,1)
      const face=surface+grit*(layer===2?.0008:.0027)+.00045*cos(431*x+seed+v*1.6)
      const depth=T.MathUtils.lerp(face,layer?[0,.005,.009][layer]:-.026,rim)
      verts.push(x,row===0?lo:row===n?hi:y+.005*grit,depth)
      const c=(1+.094*grit-.18*rim+.027*sin(181*x+v*5))*(.93+.035*layer)
      tint.push(c,c*.976,c*.94)
      if(!i||!j)continue
      const a=i*stride+j,b=a-stride
      if(reverse)index.push(b-1,a-1,b,b,a-1,a)
      else index.push(b-1,b,a-1,b,a,a-1)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(verts,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(tint,3))
  geo.setIndex(index);geo.computeVertexNormals()
  const mesh=new T.Mesh(geo,mat)
  mesh.name='Wall '+p.w.id+' · '+['key coat','levelling coat','ruled face'][layer]
  mesh.position.copy(p.world(u,0));mesh.rotation.y=p.yaw
  mesh.receiveShadow=mesh.castShadow=true;root.add(mesh)
}

function bar(p:Point,y:number,root:T.Group){
  const kit=new SiteKit(),rod=kit.material('Ribbed crossbar',0x604835,.66,1,undefined,undefined,1,.46)
  const rib=kit.material('Worked steel',0x87674e,.55,1,undefined,undefined,1,.54)
  const a=p.entries[0]-.043,b=p.entries.at(-1)!+.043
  kit.rod(rod,[a,0,0],[b,0,0],.00355,14)
  for(const s of [-1,1]){
    const x=s<0?a:b
    kit.rod(rod,[x-s*.002,0,.0001],[x+s*.008,0,-.042],.0038,14)
  }
  const count=Math.floor((b-a)/.0068)
  for(let i=1;i<count;i++){
    const ring=new T.TorusGeometry(.0036,.00072,4,10).rotateY(PI/2).rotateZ(.33)
    kit.add(ring.translate(a+(b-a)*i/count,0,0),rib,.89+.18*grain(i,p.id,33))
  }
  kit.flush()
  const group=kit.root
  group.name=p.name+' · reinforcement across chase'
  group.position.copy(p.world(0,y,p.seat+(p.id?pipeZ:-.027)+.0146))
  group.rotation.y=p.yaw;root.add(group)
  return group
}

function lashing(p:Point,entry:number,u:number,root:T.Group){
  const kit=new SiteKit(),steel=kit.material('Annealed tie wire',0x363434,.41,1,undefined,undefined,1,.61)
  const half=entry+1<p.entries.length?(p.entries[entry+1]-p.entries[entry])*.5:0
  for(const s of [-1,1]){
    const vs=[new V(0,.001*s,.006),new V(-half-.005,.006*s,.005),
      new V(-half-.011,.006*s,-.013),new V(-half-.008,.005*s,-.023),
      new V(0,.003*s,-.026),new V(half+.008,.005*s,-.023),
      new V(half+.011,.006*s,-.013),new V(half+.005,.006*s,.005),new V(0,.001*s,.006)]
    kit.add(new T.TubeGeometry(new T.CatmullRomCurve3(vs),36,.00103,7),steel)
    const helix=Array.from({length:27},(_,j)=>{
      const q=j/26,a=q*PI*5
      return new V(s*.00115*sin(a)+.002*q*q,s*.00115*cos(a)+.004*q*q,.005+.012*q-.003*q*q)
    })
    kit.add(new T.TubeGeometry(new T.CatmullRomCurve3(helix),32,.00104,7),steel)
  }
  kit.flush()
  const knot=kit.root
  knot.position.x=u;knot.name=p.name+' · twisted binding wire';root.add(knot)
  return knot
}

export function wallWork(root:T.Group){
  const sand=new T.MeshStandardMaterial({color:0x9c9587,vertexColors:true,roughness:.92,side:T.DoubleSide})
  sandFinish(sand)
  for(const g of guides)for(let i=0;i<3;i++)coat(g,i,sand,root)
  const fasteners=bindings.flatMap(({rows},id)=>{
    const p=points[id],bars:T.Group[]=[]
    return rows.map(({row,y,i,u,anchor,twist})=>{
      const first=!bars[row],cross=bars[row]??=bar(p,y,root)
      const wire=lashing(p,i,u,cross)
      return (t:number)=>{
        if(first){
          cross.visible=t>=anchor-.28
          cross.scale.x=.03+.97*smoothstep(t,anchor-.28,anchor)
        }
        wire.visible=t>=twist-.49
        wire.scale.z=.12+.88*clamp((t-twist+.49)/.49,0,1)
      }
    })
  })
  return (t:number)=>{
    for(const secure of fasteners)secure(t)
  }
}
