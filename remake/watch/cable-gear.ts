import * as T from 'three'
import {SiteKit} from '../site-kit'
import type {Grip} from '../tools'
import {points} from './ring'
import type {Frame} from './sequence'
import {throat} from './lighting'

const V=T.Vector3,up=new V(0,1,0),{smoothstep:ease}=T.MathUtils
const {PI,cos,sin}=Math

// A tube with a moving centreline. Reuse its buffers and parallel transport
// its section round both gloves. No geometry churn during a pull or a seek.
function flexible(parent:T.Group,material:T.Material,radius:number,offset=0){
  const n=66,sides=8,geo=new T.BufferGeometry(),indices:number[]=[]
  const position=new T.BufferAttribute(new Float32Array(3*(n+1)*sides),3).setUsage(T.DynamicDrawUsage)
  const normal=position.clone()
  for(let i=0;i<n;i++)for(let j=0;j<sides;j++){
    const a=i*sides+j,b=i*sides+(j+1)%sides
    indices.push(a,b,a+sides,b,b+sides,a+sides)
  }
  geo.setAttribute('position',position);geo.setAttribute('normal',normal);geo.setIndex(indices)
  const mesh=new T.Mesh(geo,material)
  mesh.frustumCulled=false;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh)
  const x=new V(),y=new V(),dir=new V(),p=new V(),r=new V(),q=new V(),side=new V()
  return (path:T.CatmullRomCurve3,cut=1)=>{
    mesh.visible=cut>0
    if(!mesh.visible)return
    x.set(1,0,0)
    for(let i=0;i<=n;i++){
      const u=i/n*cut
      path.getPoint(u,p)
      dir.subVectors(path.getPoint(Math.min(1,u+.0003),q),path.getPoint(Math.max(0,u-.0003),r)).normalize()
      y.crossVectors(dir,x).normalize()
      x.crossVectors(y,dir).normalize()
      p.addScaledVector(x,offset)
      for(let j=0;j<sides;j++){
        const a=2*PI*j/sides,k=i*sides+j
        side.copy(x).multiplyScalar(cos(a)).addScaledVector(y,sin(a))
        position.setXYZ(k,p.x+side.x*radius,p.y+side.y*radius,p.z+side.z*radius)
        normal.setXYZ(k,side.x,side.y,side.z)
      }
    }
    position.needsUpdate=normal.needsUpdate=true
  }
}

// The leading turns come off the coil as cable is given, even while the
// puller is still taking up slack. At the other end the draw tape piles up.
function coil(root:T.Group,mat:T.Material,rad:number){
  const steps=48,turns=18,r=.141
  const path=new T.CatmullRomCurve3(Array.from({length:steps*turns+1},(_,i)=>{
    const a=i*2*PI/steps
    return new V(-r*cos(a),.008+.012*i/steps,r*sin(a))
  }))
  const geo=new T.TubeGeometry(path,steps*turns,rad,8)
  const roll=new T.Mesh(geo,mat)
  roll.castShadow=roll.receiveShadow=true
  root.add(roll)
  return (metres:number,x:number,d:number)=>{
    const count=Math.min(steps*turns,Math.max(0,Math.round(metres/(2*PI*r)*steps)))
    geo.setDrawRange(0,count*8*6)
    roll.position.set(x,0,d)
    roll.rotation.y=-count*2*PI/steps
    roll.visible=!!count
    return new V(x-r,.008+.012*count/steps,d)
  }
}

function lubeBottle(){
  const k=new SiteKit(),plastic=k.material('Cable lubricant · translucent ivory',0xe8ede3,.39)
  const blue=k.material('Lubricant · blue cap',0x116c9c,.41)
  // An angled squeeze spout reaches the line without inverting the
  // wrist or bringing a forearm across the wearer's face.
  k.rod(plastic,[0,-.071,0],[0,.049,0],.027,16)
  k.rod(blue,[0,-.05,0],[0,.024,0],.0276,16)
  k.rod(plastic,[0,.049,0],[0,.066,0],.027,16,.014)
  k.rod(blue,[0,.066,0],[0,.084,0],.015,16)
  k.rod(blue,[0,.081,0],[-.094,.104,-.061],.007,12,.004)
  k.rod(blue,[-.094,.104,-.061],[-.094,.087,-.061],.0045,12,.003)
  k.flush()
  k.root.name='Cable lubricant · long runs only'
  return k.root
}

export function cableGear(parent:T.Group){
  const root=new T.Group(),loose=new T.Group()
  root.name='Cable draw · both grips';root.visible=false
  parent.add(root);root.add(loose)
  const mat=(color:number)=>new T.MeshStandardMaterial({color,roughness:.48})
  const brown=mat(0x995031),blue=mat(0x1d94dc),earth=mat(0x8db93f),tape=mat(0xf59329)
  const cores=[flexible(loose,blue,.0028,-.0056),flexible(loose,brown,.0028),flexible(loose,earth,.0028,.0056)]
  const lead=flexible(loose,tape,.0036)
  const stock=coil(loose,blue,.0059),received=coil(loose,tape,.0037)
  const bottle=lubeBottle()
  const gel=new T.Mesh(new T.CylinderGeometry(.0025,.0035,.024,8),mat(0xc8efe6))
  gel.position.set(-.094,.075,-.061)
  bottle.add(gel)
  const band=new T.Mesh(new T.CylinderGeometry(.009,.009,.021,12),mat(0xfbda63))
  loose.add(bottle,band)
  const path=new T.CatmullRomCurve3()
  const grip=(pos:T.Vector3,axis:T.Vector3,roll?:number,r=.008):Grip=>({
    p:root.localToWorld(pos.clone()),q:root.quaternion.clone().multiply(new T.Quaternion().setFromUnitVectors(up,axis.clone().normalize())),
    thickness:r,pose:'auxiliary',roll
  })
  return (f?:Frame):Grip[]|undefined=>{
    root.visible=!!f?.cable
    if(!f?.cable)return
    const c=f.cable,p=points[f.subject!],u=p.entries[f.strip!],base=throat(p),give=!!f.giving
    const low=p.id&&!p.light,side=p.id?0:u*.64
    const y=p.y+base.y,depth=p.seat+base.z
    root.position.copy(p.world(0,0,0));root.rotation.y=p.yaw
    root.updateMatrixWorld(true)
    const dressing=c.phase==='dress'?ease(c.level,.09,.94):0
    const pull=give?0:c.tug+.24*c.strain
    const reach=give?1-c.arm:pull
    const skew=give?c.skew:0
    // Keep a guide hand just clear of the rim. Take successive lengths
    // with the other hand, bending at the elbow with the planted stance.
    const front=new V(u-.044+.018*skew,y+.079+(low?.079:0),.122+.043*pull)
    const back=new V(side+.091+.158*reach+.093*skew,y+.043+(low?.13:0)+.064*pull-.048*skew,
      .158+.145*reach+.024*skew)
    const entry=new V(u,y,depth)
    const curve=new V(u,y+.031,.021)
    const middle=front.clone().lerp(back,.55)
    middle.y-=give?.019+.12*Math.abs(skew)+.035*c.arm:.018-.012*pull
    middle.x+=.103*skew
    const dx=p.id===16?.48:p.id===8?.48:.50
    const tail=stock(give?c.pair.length-c.dispensed:0,dx,.38)
    const tapeEnd=received(give?0:c.metres,dx,.38)
    const end=give?tail:tapeEnd
    const drop=new V(dx-.064,Math.max(.118,back.y-.265),.289)
    // Pinch the cable along the palm, not the varying tangent of the
    // hanging span. Roll is measured relative to the wall in both hands.
    const high=p.lamp||!p.id
    const leading=high?new V(0,1,1):new V(1,1,0)
    const trailing=!p.id?give?new V(1,1,0):new V(.55,.9,.28):p.lamp?new V(0,1,0):
      give?new V(0,.7,-1):new V(-.5,1,-.38)
    const through=(centre:T.Vector3,axis:T.Vector3,s:number)=>{
      const d=axis.clone().normalize().multiplyScalar(s*.027)
      return [centre.clone().sub(d),centre,centre.clone().add(d)]
    }
    bottle.visible=!give&&c.phase==='lubricate'
    // Let go with the right glove to work the bottle. Keep the line
    // supported in the left hand and lead the slack past the nozzle.
    path.points=bottle.visible?
      [entry,curve,...through(front,leading,1),front.clone().add(new V(.08,-.03,.014)),
        front.clone().add(new V(.082,-.15,.023)),drop,end]:
      [entry,curve,...through(front,leading,1),middle,...through(back,trailing,-1),drop,end]
    const wires=give?1: ease(c.progress,1-.42/c.pair.count,1)*.74
    const fraction=1-dressing
    for(const draw of cores)draw(path,wires*fraction)
    lead(path,give?0:fraction)
    band.visible=dressing<.02&&!bottle.visible
    if(band.visible){
      // A flying mark makes the direction of travel legible at arm's length.
      const k=give?1-c.arm:c.tug
      const u=(2.11+5.7*k)/10
      path.getPoint(u,band.position);band.quaternion.setFromUnitVectors(up,path.getTangent(u))
    }
    let take=grip(back,trailing,!p.id&&!give?.524:.262)
    if(bottle.visible){
      const lift=ease(c.level,0,.32)-ease(c.level,.67,1)
      bottle.position.copy(front).add(new V(.174,-.094,.075))
      bottle.position.addScaledVector(new V(.046,-.102,.008),1-lift)
      gel.visible=c.level>.32&&c.level<.67
      gel.scale.x=gel.scale.z=.86+.23*sin(12*PI*c.level)
      take=grip(bottle.position,up,.19,.027)
    }
    return [take,grip(front,leading,-.262)]
  }
}
