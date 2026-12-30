import * as T from 'three'
import {handwheel,pourFlight} from './handling'

const {sin,cos,hypot,PI,max,min}=Math
const {smoothstep}=T.MathUtils

// A continuous viscous strand with an irregular section and a finite flight
// time. Material leaves the mouth before the first load reaches the tray.
// Positions and aggregate UVs are absolute functions of the replay clock.
export function pouringMortar(root:T.Group,paste:T.Material){
  const n=48,sides=22,cols=sides+1,count=(n+1)*cols
  const g=new T.BufferGeometry(),indices:number[]=[]
  const position=new T.BufferAttribute(new Float32Array(count*3),3)
  const color=new T.BufferAttribute(new Float32Array(count*3),3)
  const uv=new T.BufferAttribute(new Float32Array(count*2),2)
  for(let j=0;j<n;j++)for(let i=0;i<sides;i++){
    const a=j*cols+i
    indices.push(a,a+cols,a+1,a+1,a+cols,a+cols+1)
  }
  g.setIndex(indices)
  g.setAttribute('position',position);g.setAttribute('uv',uv);g.setAttribute('color',color)
  const stream=new T.Mesh(g,paste)
  stream.name='Wet batch · transfer to wheelbarrow'
  stream.castShadow=stream.receiveShadow=true
  stream.frustumCulled=false
  root.add(stream)
  return (t:number,lip:T.Vector3,surface:number)=>{
    stream.visible=handwheel(t).flow>0||handwheel(t-pourFlight*1.05).flow>0
    if(!stream.visible)return
    const fall=max(.065,lip.y-max(.445,surface)+.038)
    const reach=lip.z-.65
    for(let j=0;j<=n;j++){
      // Integrate the leading and trailing edges with the same travel time.
      const u=-.27+1.32*j/n,v=max(0,u),flight=u*pourFlight
      const time=t-flight
      const on=handwheel(time).flow
      const phase=21.4*time,thick=on*(1+.12*sin(phase)+.065*cos(1.63*phase))
      const dy=fall*(.11+1.78*v),l=hypot(dy,reach)
      const x=lip.x-.027*v+.007*sin(phase*.54)*v
      const y=lip.y+.023-fall*(.11*v+.89*v*v)-min(0,u)*.046
      const z=lip.z-reach*u
      const taper=1-.23*v+.33*smoothstep(u,.81,1)
      for(let i=0;i<cols;i++){
        const a=2*PI*i/sides,k=j*cols+i
        const knots=.112*sin(3*a+phase)+.082*cos(7*a-1.6*phase)+.042*sin(11*a+phase*2.9)
        const r=thick*taper*(1+knots),h=.027*r*sin(a)
        position.setXYZ(k,x+(.064-.021*v)*r*cos(a),y+h*reach/l,z-h*dy/l)
        uv.setXY(k,.5*i/sides,(u-t/pourFlight)*.56)
        const shade=.79+.35*knots+.053*sin(a+phase)
        color.setXYZ(k,shade*1.04,shade,shade*.95)
      }
    }
    position.needsUpdate=uv.needsUpdate=color.needsUpdate=true
    g.computeVertexNormals()
  }
}
