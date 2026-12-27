import * as T from 'three'
import type {PowerKit} from './tools'

// Neutral distances from the centre of the held spring, in metres.
export const springSize={halfPipe:.200,nose:.0276,eye:.03864,radius:.00785}
export const wireSides=12

// The bent spine carries a parallel-transport frame. Winding the wire in that
// frame prevents the half-turn flips that a local "up" vector can introduce.
function winding(spine:T.CatmullRomCurve3,pitch=.002755){
  const radius=.0065,wire=.00135,steps=320,tau=Math.PI*2
  const frames=spine.computeFrenetFrames(steps,false)
  const length=spine.getLength()
  // Open the pitch slightly on the bend. The inside of each turn travels
  // less distance than the outside and needs clearance for the same wire.
  const travel=new Float64Array(steps+1)
  for(let i=1;i<=steps;i++){
    const bend=frames.tangents[i].angleTo(frames.tangents[i-1])
    travel[i]=travel[i-1]+Math.max(.0001,length/steps-radius*bend)
  }
  const turns=Math.floor(travel[steps]/pitch)
  const count=turns*40,sides=wireSides,cap=4
  const rings=count+1+2*cap,vertices=rings*sides+2
  const pos=new Float32Array(3*vertices),normal=new Float32Array(pos.length)
  const uv=new Float32Array(2*vertices),idx=new Uint32Array(6*rings*sides)
  const centres=new Float64Array((count+1)*3),radials=new Float64Array(centres.length)
  const p=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3(),t=new T.Vector3()
  const w=new T.Vector3(),out=new T.Vector3()
  for(let i=0,k=1;i<=count;i++){
    const d=i/count*travel[steps]
    while(k<steps&&travel[k]<d)k++
    const mix=(d-travel[k-1])/(travel[k]-travel[k-1])
    const a=tau*i/40
    spine.getPointAt(Math.min(1,(k-1+mix)/steps),p)
    u.lerpVectors(frames.normals[k-1],frames.normals[k],mix)
    v.lerpVectors(frames.binormals[k-1],frames.binormals[k],mix)
    u.multiplyScalar(Math.sin(a)).addScaledVector(v,Math.cos(a)).normalize()
    u.toArray(radials,3*i)
    p.addScaledVector(u,radius).toArray(centres,3*i)
  }
  // Use the physical wire tangent, not the much slower tangent of the
  // bent spine. Directly authored radial normals stay smooth at the seam.
  let write=0
  for(let ring=0;ring<rings;ring++){
    const i=T.MathUtils.clamp(ring-cap,0,count)
    const angle=(ring-cap-i)*Math.PI/(2*(cap+1))
    p.fromArray(centres,3*i)
    t.fromArray(centres,3*Math.min(i+1,count)).sub(w.fromArray(centres,3*Math.max(i-1,0))).normalize()
    u.fromArray(radials,3*i)
    v.crossVectors(t,u).normalize()
    u.crossVectors(v,t)
    const base=ring*sides
    for(let n=0;n<sides;n++){
      const a=tau*n/sides,j=base+n,next=base+(n+1)%sides
      w.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a))
        .multiplyScalar(Math.cos(angle)).addScaledVector(t,Math.sin(angle))
      w.toArray(normal,j*3)
      out.copy(p).addScaledVector(w,wire).toArray(pos,j*3)
      uv[j*2]=ring/(rings-1);uv[j*2+1]=n/sides
      if(ring>0){
        idx[write++]=j-sides;idx[write++]=next-sides;idx[write++]=j
        idx[write++]=j;idx[write++]=next-sides;idx[write++]=next
      }
    }
    if(ring===0||ring===rings-1){
      const tip=vertices-(ring===0?2:1)
      w.copy(t).multiplyScalar(ring===0?-1:1).toArray(normal,tip*3)
      out.copy(p).addScaledVector(w,wire).toArray(pos,tip*3)
      for(let n=0;n<sides;n++){
        const j=base+n,next=base+(n+1)%sides
        idx[write++]=tip;idx[write++]=ring===0?next:j;idx[write++]=ring===0?j:next
      }
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(pos,3))
  g.setAttribute('normal',new T.BufferAttribute(normal,3))
  g.setAttribute('uv',new T.BufferAttribute(uv,2))
  g.setIndex(new T.BufferAttribute(idx,1))
  return g
}

export function bendingSpring(k:PowerKit,inHand=false){
  const {root,tool,grip,piece,turned,rod,alloy,bright,surface,v}=k
  // Lay out a tangent semicircle between the two straight runs. Both
  // hand sockets lie on those runs, even with one hand slightly higher.
  const tilt=-.22
  tool.right=grip([.02784,-.101,.04825],tilt,0,0,springSize.radius)
  tool.left=grip([-.11249,-.086,.02391],tilt,0,0,springSize.radius)
  const up=v(0,Math.cos(tilt),Math.sin(tilt))
  const across=tool.right.p.clone().sub(tool.left.p)
  across.addScaledVector(up,-across.dot(up)).multiplyScalar(.5)
  const middle=tool.left.p.clone().lerp(tool.right.p,.5)
  const radius=across.length(),rise=.080,tail=.090
  const at=(x:number,y:number)=>middle.clone().addScaledVector(across,x).addScaledVector(up,y)
  // Evenly spaced knots avoid stretching the pitch at the tangencies.
  const points:T.Vector3[]=[]
  const leg=(i:number)=>rise-(rise+tail)*i/18
  for(let i=18;i>0;i--)points.push(at(-1,leg(i)))
  for(let i=0;i<=24;i++){
    const angle=Math.PI*(i/24-.5)
    points.push(at(Math.sin(angle),rise+radius*Math.cos(angle)))
  }
  for(let i=1;i<=18;i++)points.push(at(1,leg(i)))
  // The held coil runs straight through both hands. Leave enough space
  // between turns for the inside radius when the player flexes it.
  const {halfPipe,nose,eye}=springSize
  const spine=new T.CatmullRomCurve3(inHand?[v(-halfPipe-nose,0,0),v(0,0,0),v(halfPipe+eye,0,0)]:points)
  spine.arcLengthDivisions=1024
  const coil=piece(root,surface(0xb9bec2,.33,.79),winding(spine,inHand?.00294:undefined),[0,0,0])
  coil.name='Tempered steel · continuous round wire'
  for(const end of [0,1]){
    const cap=new T.Group()
    cap.name=end?'Retrieval eye':'Rounded insertion nose'
    cap.position.copy(spine.getPointAt(end))
    cap.quaternion.setFromUnitVectors(v(0,0,1),spine.getTangentAt(end).multiplyScalar(end?1:-1))
    root.add(cap)
    turned(cap,alloy,[[-.002,.0049],[-.002,.0053],[0,.0054],[.0014,.0076],[.004,.0076],
      [.0048,.0071],[.006,.0071],[.007,.00745],[.008,.00745],[.0086,.0065],[.009,.003]]).geometry.normalizeNormals()
    rod(cap,bright,.00725,.00725,.00065,[0,0,.0054])
    if(end){
      rod(cap,alloy,.0025,.004,.005,[0,0,.010])
      piece(cap,bright,new T.TorusGeometry(.008,.00165,16,56),[0,0,.019],Math.PI/2)
    }else{
      turned(cap,bright,[[.008,.0055],[.0086,.0066],[.011,.0064],[.014,.00585],[.017,.005],
        [.0195,.0039],[.021,.0029],[.0219,.0019],[.0224,.001],[.0225,.00025]]).geometry.normalizeNormals()
    }
  }
}
