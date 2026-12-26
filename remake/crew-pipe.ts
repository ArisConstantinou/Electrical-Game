import {Vector3} from 'three'
import {covers,lead,ports,type Box,type Port,type Links} from './ports'
import {pipeZ,clearance} from './route'
import {obstruction,type XY} from './tracing'
import type {Wall} from './world'

type Stamp={x:number,y:number,gang:1|2,id?:number}
type Entry={port:Port,index:number,path:Vector3[]}
type Trace={error:string,problem?:XY,path:Vector3[],links:Links}

function guide(wall:Wall,back:boolean,points:number[]){
  const z=back?-wall.spec.depth-pipeZ:pipeZ
  const path:Vector3[]=[]
  for(let i=0;i<points.length;i+=2){
    const p=new Vector3(points[i],points[i+1],z)
    if(!Number.isFinite(p.x+p.y)||Math.abs(p.x)>wall.spec.width/2+.01||p.y<-.01||p.y>wall.spec.height+.01)return []
    const previous=path.at(-1)
    if(previous){
      const gap=p.distanceTo(previous)
      if(gap<=.0001)continue
      // Some old saves contain only the endpoints and corners.
      const count=Math.ceil(gap/.0111)
      for(let j=1;j<count;j++)path.push(previous.clone().lerp(p,j/count))
    }
    path.push(p)
  }
  return path
}

// Keep a straight throat through the plastic. Only the short transition to
// the off-centre knockout may deviate from the original painted line.
function entry(path:Vector3[],box:Box,used:string[]):Entry|undefined{
  let index=path.findIndex(p=>!covers(box,p,.061))
  if(index<0)index=path.length-1
  const to=path[index]
  if(!to||covers(box,to,.024))return
  const dir=new Vector3(to.x-box.x,to.y-box.y,0).normalize()
  const rank=(port:Port)=>lead(port,.041).distanceTo(to)-.032*dir.dot(port.normal)
  const port=ports(box).filter(p=>!used.includes(p.link.port)&&
    p.normal.dot(to.clone().sub(p.tip))>.025).sort((a,b)=>rank(a)-rank(b))[0]
  if(!port)return
  const stem=[0,.003,.006,.009,.012,.015,.018,.021].map(d=>lead(port,d))
  const a=stem.at(-1)!,length=a.distanceTo(to)
  const u=lead(port,.021+length*.38)
  const v=to.clone().lerp(a,.34)
  const ahead=path[Math.min(index+3,path.length-1)]
  if(to.distanceTo(ahead)>.001)v.copy(to).addScaledVector(ahead.clone().sub(to).normalize(),-length*.3)
  const curve=[...stem]
  const steps=Math.ceil(length/.0027)
  for(let i=1;i<steps;i++){
    const t=i/steps,s=1-t
    curve.push(a.clone().multiplyScalar(s**3).addScaledVector(u,3*s*s*t)
      .addScaledVector(v,3*s*t*t).addScaledVector(to,t**3))
  }
  return {port,index,path:curve}
}

// Ask the hammer to open the very same inlet before the case goes in.
export function crewLead(wall:Wall,back:boolean,points:number[],stamp:Stamp,atEnd:boolean,used:string[]=[]){
  const path=guide(wall,back,points)
  const inlet=entry(atEnd?path.reverse():path,{...stamp,id:stamp.id??0,wall,back},used)
  if(!inlet)return []
  const xy:number[]=[]
  for(const p of inlet.path.slice(3)){
    if(!xy.length||Math.hypot(p.x-xy.at(-2)!,p.y-xy.at(-1)!)>=.004)xy.push(p.x,p.y)
  }
  return xy
}

// Constrain bends to their neighbouring samples. A global shortest path
// would skip a dogleg if the player also opened a shortcut across it.
function rounded(points:Vector3[],start:number,end:number){
  let path=points
  for(let k=0;k<3;k++){
    path=path.map((p,i)=>{
      if(i<=start||i>=path.length-1-end)return p
      return p.clone().multiplyScalar(.5).addScaledVector(path[i-1],.25).addScaledVector(path[i+1],.25)
    })
  }
  const dense=[path[0]]
  for(const p of path.slice(1)){
    const a=dense.at(-1)!,dist=p.distanceTo(a)
    if(dist<.00001)continue
    const n=Math.ceil(dist/.00395)
    for(let i=1;i<=n;i++)dense.push(i===n?p:a.clone().lerp(p,i/n))
  }
  return dense
}

export function crewTrace(wall:Wall,back:boolean,points:number[],first:Box|undefined,last:Box|undefined,
  used:(id:number)=>string[],reader:(open:Port[])=>(x:number,y:number)=>number):Trace{
  const fail=(error:string,problem?:XY):Trace=>({error,problem,path:[],links:[null,null]})
  if(points.length<4||points.length%2||!points.every(Number.isFinite))return fail('Mark a continuous route')
  if(first&&first===last)return fail('Choose different boxes')
  const guidePath=guide(wall,back,points)
  if(guidePath.length<2)return fail('Extend the spray line on the wall')
  const a=first?entry(guidePath,first,used(first.id)):undefined
  const b=last?entry([...guidePath].reverse(),last,used(last.id)):undefined
  if(first&&!a||last&&!b)return fail('Extend the line beyond a free box port')
  const lo=a?.index??0,hi=guidePath.length-1-(b?.index??0)
  if(lo>hi)return fail('Leave room between the two boxes for PVC')
  const controls=[...(a?.path??[]),...guidePath.slice(lo,hi+1),...(b?.path??[]).reverse()]
  if(controls.length<2||controls[0].distanceTo(controls.at(-1)!)<.035)return fail('Extend the spray line')
  const path=rounded(controls,a?5:0,b?5:0)
  const open=[a?.port,b?.port].filter((port):port is Port=>!!port)
  const problem=obstruction(path,reader(open))
  if(problem){
    const {x,y}=problem
    if(first&&covers(first,problem,.002)||last&&covers(last,problem,.002))return fail('Box entry obstructed')
    const d=wall.body.contactDepth(x,y,back)
    if(!Number.isFinite(d)||d>=wall.spec.depth-.0001)return fail('No backing for conduit')
    if(d>=clearance&&(back||!wall.frontAt?.(x,y)))return fail('Clear fittings from the PVC route')
    return fail('Widen the chase beside the guide',{x,y})
  }
  return {path,error:'',links:[a?.port.link??null,b?.port.link??null]}
}
