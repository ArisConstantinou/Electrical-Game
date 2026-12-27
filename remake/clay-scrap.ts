import * as T from 'three'
import {grain} from './fracture'

const {sin,cos,abs,min,max}=Math
const slices=[0,.012,.055,.15,.32,.5,.68,.85,.945,.988,1]

// A single cross section is shared by the fracture, the fired skin and the
// recesses. Skip faces between solid cells so a chipped end stays watertight.
export function cutBlock(length:number,cells:number){
  const half=cells*.02+.004,seed=91*cells
  const xEdges=Array.from({length:cells*2+2},(_,i)=>Math.floor(i/2)*.04+(i%2)*.008-half)
  const yEdges=[0,.008,.047,.054,.092,.1]
  function subdivide(edges:number[]){
    const out=[edges[0]]
    for(let i=1;i<edges.length;i++){
      const lo=edges[i-1],hi=edges[i],n=Math.ceil((hi-lo)/.007)
      for(let j=1;j<=n;j++)out.push(j===n?hi:lo+(hi-lo)*j/n)
    }
    return out
  }
  const xs=subdivide(xEdges),ys=subdivide(yEdges)
  const split=xs.reduce((a,b)=>abs(a)<abs(b)?a:b)
  const full=(x:number,y:number)=>x>=0&&x<xs.length-1&&y>=0&&y<ys.length-1&&
    (((xs[x]+xs[x+1])*.5+half)%.04<.008||yEdges.some((v,i)=>!(i%2)&&ys[y]>=v&&ys[y]<yEdges[i+1]))

  type Vertex={x:number,y:number,z:number,shade:number,depth:number,dust:number}
  function point(i:number,j:number,t:number):Vertex{
    const u=xs[i],v=ys[j],a=grain(i,j,seed),b=grain(j,i,seed+7)
    // Coarse missing chunks with fine, continuous chips along the thin webs.
    const fault=.006*(1+sin(u*117+v*48+seed))+.003*(1+cos(u*213-v*96))+
      .008*a*a+.024*v/.1*(.63+.37*sin(u*68+cells))
    const z=(t-.5)*length-t*fault+(1-t)*.002*b
    const lip=t===1||t===0
    const chip=lip?.0006+.0017*a*a:.00015
    const x=i===0||i===xs.length-1?Math.sign(u)*(half-chip):u+chip*(b-.5)
    const y=v===0?(lip?chip*.42:0):v===.1?.101-chip:v+chip*(a-.5)
    const d=min(t,1-t)*(length-fault)
    const dust=(.03+.25*max(0,sin(u*63+z*38+cells)+cos(v*73-u*18)-1.12))*(.4+b)
    const shade=(.73+.16*b+.12*sin(17*z+u*52+cells)+.12*a)*(v<.009?.68:v<.02?.89:1)
    return {x,y,z,shade,depth:d,dust}
  }
  // Compute a shared vertex just once, including at a three-way web joint.
  const grid=xs.map((_,x)=>ys.map((_,y)=>slices.map(t=>point(x,y,t))))
  function batch(skin:boolean){
    const positions:number[]=[],colors:number[]=[],uv:number[]=[]
    function vertex(p:Vertex,axis:number,right:boolean){
      const {x,y,z,depth,shade,dust}=p
      positions.push(x,y,z)
      if(skin){
        // Use two separate cuts of the wall atlas along a shared
        // longitudinal groove. No mirrored stains or flat centre strip.
        const second=axis===1&&right
        const u=(second?.56:.447)+z*3.1
        const v=axis===0?.055+y*8.8:.5+(x-(split+(right?half:-half))*.5)*7.35
        const column=(cells+Number(second))%2,row=(cells+axis)%4
        uv.push((column+u)/2,(row+v)/4)
        colors.push(shade*.9,shade*1.10+dust*.71,shade*1.21+dust*1.03)
      }else{
        // Inner walls lose skylight from both mouths, not linearly across
        // the entire brick. End grain and internal faces use metric grit.
        const occlusion=axis===2?.99:.047+.68/(1+(depth/.014)**2)
        const light=shade*occlusion
        uv.push((axis===0?z:x)*4.74+cells*.27,(axis===1?z:y)*4.74+cells*.19)
        colors.push(light*3.68,light*(1.12+dust),light*(.56+.86*dust))
      }
    }
    function quad(a:Vertex,b:Vertex,c:Vertex,d:Vertex,axis:number,flip:boolean){
      const right=(a.x+c.x)*.5>split
      vertex(a,axis,right);vertex(flip?d:b,axis,right);vertex(c,axis,right)
      vertex(a,axis,right);vertex(c,axis,right);vertex(flip?b:d,axis,right)
    }
    function finish(){
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
      g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
      g.computeVertexNormals()
      return g
    }
    return {quad,finish}
  }
  const face=batch(true),broken=batch(false)
  for(let i=0;i<xs.length-1;i++)for(let j=0;j<ys.length-1;j++){
    if(!full(i,j))continue
    const a=grid[i][j],b=grid[i+1][j],c=grid[i+1][j+1],d=grid[i][j+1]
    for(const k of [0,slices.length-1])broken.quad(a[k],b[k],c[k],d[k],2,k===0)
    function edge(start:Vertex[],end:Vertex[],axis:number,positive:boolean,outer:boolean){
      const target=outer?face:broken
      for(let k=1;k<slices.length;k++)
        target.quad(start[k-1],end[k-1],end[k],start[k],axis,axis===0?!positive:positive)
    }
    if(!full(i-1,j))edge(a,d,0,false,i===0)
    if(!full(i+1,j))edge(b,c,0,true,i===xs.length-2)
    if(!full(i,j-1))edge(a,b,1,false,j===0)
    if(!full(i,j+1))edge(d,c,1,true,j===ys.length-2)
  }
  return {skin:face.finish(),core:broken.finish()}
}
