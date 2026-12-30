import * as T from 'three'
import {SiteKit} from '../site-kit'
import type {Grip} from '../tools'
import type {Frame} from './sequence'
import {bins,shifts,panState,panX,panZ} from './cleanup'
import {grain} from '../fracture'

const V=T.Vector3,up=new V(0,1,0),{sin,cos,PI}=Math
const {lerp,clamp,smoothstep}=T.MathUtils

function rubble(amount:number,seed:number){
  const m=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),
    new T.MeshStandardMaterial({roughness:.96,flatShading:true}),amount)
  const color=new T.Color()
  for(let i=0;i<amount;i++){
    const r=grain(i,seed,18)
    m.setColorAt(i,color.setHex([0x95482e,0x743420,0xc9794c,0x9b9383,0xba9575][Math.floor(r*5)]))
  }
  m.receiveShadow=m.castShadow=true
  m.frustumCulled=false
  return m
}
function fill(m:T.InstancedMesh,amount:number,pan:boolean){
  const o=new T.Object3D()
  for(let i=0;i<amount;i++){
    const a=grain(i,0,45),b=grain(i,0,62),u=i/amount
    if(pan)o.position.set(.033+.146*a,.014+.049*u*(1-.5*Math.abs(2*a-1)),.218*(b-.5))
    else{
      const r=.167*Math.sqrt(a)
      o.position.set(r*cos(b*PI*2),.016+.125*u*(1-.4*a),r*sin(b*PI*2))
    }
    o.rotation.set(3.43*i,1.77*i,.74*i)
    const s=.008+.014*grain(i,0,94)
    o.scale.set(s,s*.53,s*1.1)
    o.updateMatrix();m.setMatrixAt(i,o.matrix)
  }
}
function bucket(worker:number,root:T.Group){
  const k=new SiteKit(),plastic=k.material('Builder’s tub',0x2e3332,.8),edge=k.material('Safety rim',0xdb7924,.73)
  const bin=bins[worker]
  k.root.name='Rubble tub · '+worker
  k.root.position.set(bin.x,0,bin.z)
  const skin=new T.CylinderGeometry(.238,.181,.324,40,1,true)
  plastic.side=T.DoubleSide
  k.add(skin.translate(0,.162,0),plastic)
  k.rod(plastic,[0,0,0],[0,.011,0],.184,36)
  for(const [y,r] of [[.014,.186],[.279,.232],[.31,.24],[.323,.24]]){
    k.add(new T.TorusGeometry(r,.009,8,40).rotateX(PI/2).translate(0,y,0),y>.3?edge:plastic)
  }
  for(const s of [-1,1]){
    k.block(plastic,[s*.263,.31,0],[.073,.022,.148],.009)
    k.rod(edge,[s*.289,.318,-.072],[s*.289,.318,.072],.013,14)
  }
  k.flush()
  const heap=rubble(225,worker)
  heap.name='Discarded rubble · '+worker
  fill(heap,225,false);k.root.add(heap);root.add(k.root)
  return (t:number)=>{
    const trips=shifts[worker].trips
    heap.count=Math.round(225*trips.reduce((n,d)=>n+smoothstep(t,d.at+1.13,d.at+1.73),0)/trips.length)
  }
}

export function cleaningKit(root:T.Group,worker:number){
  const {trips,stop,start}=shifts[worker],updateBin=bucket(worker,root)
  const base=new T.Group(),tray=new SiteKit(),brush=new SiteKit(),stick=new SiteKit(),stem=new SiteKit()
  const wood=brush.material('Beech',0xbc8b49,.69),rubber=brush.material('Brush fibres',0x31271f,.89)
  const steel=tray.material('Galvanised steel',0x919b9c,.45,1,undefined,undefined,1,.54)
  const blue=tray.material('Dustpan enamel',0x277080,.48)
  const black=tray.material('Dustpan grip',0x222525,.75)
  const pan=tray.root,head=brush.root,shaft=stick.root,pole=stem.root
  base.name='Cleanup kit · '+worker
  pan.name='Dustpan · '+worker
  pole.name='Dustpan handle · '+worker
  head.name='Broom · '+worker
  tray.block(blue,[.111,.005,0],[.222,.009,.276],.003)
  tray.block(blue,[0,.044,0],[.009,.088,.276],.003)
  tray.block(steel,[.213,.004,0],[.034,.004,.276],.001,[0,0,-.116])
  for(const s of [-1,1]){
    tray.block(blue,[.085,.042,s*.134],[.17,.08,.008],.003)
    tray.block(blue,[.171,.028,s*.134],[.076,.039,.008],.003,[0,0,-.48])
    tray.rod(steel,[0,.043,s*.13],[0,.043,s*.146],.009,10)
  }
  // A pivoting tray hangs from the long handle. At the bin the tray
  // rotates around its two pins without swinging the pole through a glove.
  stem.rod(steel,[0,0,-.142],[0,0,.142],.009,14)
  stem.rod(steel,[0,0,0],[0,.96,0],.012,16)
  stem.rod(black,[0,.738,0],[0,.946,0],.018,16)
  for(const y of [.72,.931])stem.rod(blue,[0,y,0],[0,y+.024,0],.021,16)
  stem.rod(blue,[0,.052,0],[0,.103,0],.017,16)
  brush.block(wood,[0,.064,0],[.074,.029,.272],.004)
  for(let i=0;i<20;i++)for(let j=0;j<3;j++)
    brush.block(rubber,[(j-1)*.021,.025,(i-9.5)*.0134],[.019,.05,.011],0,[0,0,.08*(j-1)],.65+.55*grain(i,j,10))
  stick.rod(wood,[0,0,0],[0,1.34,0],.0145,14)
  stick.rod(black,[0,1.316,0],[0,1.35,0],.0155,14)
  stick.rod(steel,[0,0,0],[0,.07,0],.0175,12)
  for(const kit of [tray,brush,stick,stem]){kit.flush();base.add(kit.root)}
  const load=rubble(96,worker+14),part=new T.Object3D(),matrix=new T.Matrix4()
  load.name='Pan contents · '+worker
  fill(load,96,true)
  const rest=load.instanceMatrix.array.slice()
  base.add(load);root.add(base)
  function pour(q:number,count:number){
    let n=0
    // Loose chips slide towards the lip. Once free they keep their
    // velocity instead of rotating with the pan on the return stroke.
    for(let i=0;i<count;i++){
      matrix.fromArray(rest,i*16);matrix.decompose(part.position,part.quaternion,part.scale)
      const release=.315+.038*grain(i,2,37),age=(q-release)*2.52
      const x=part.position.x,edge=Math.sqrt(2*(.22-x)/7.8)
      if(age<=edge){
        if(age>0)part.position.x+=3.9*age*age
        part.position.applyQuaternion(pan.quaternion).add(pan.position)
        part.quaternion.premultiply(pan.quaternion)
      }else{
        const dt=age-edge,angle=1.73*smoothstep(release+edge/2.52,.253,.479)
        const y=part.position.y-.043
        part.position.x=-.303+.22*cos(angle)+y*sin(angle)+.28*dt*cos(angle)
        part.position.z-=.574
        part.position.y=.648-.22*sin(angle)+y*cos(angle)-dt*(7.8*edge*sin(angle)+4.905*dt)
        if(part.position.y<.05)continue
        part.rotation.set(i,dt*17,dt*21+i)
      }
      part.updateMatrix();load.setMatrixAt(n++,part.matrix)
    }
    load.count=n
    if(n)load.instanceMatrix.needsUpdate=true
  }
  function grasp(object:T.Group,y:number,r:number):Grip{
    const p=object.localToWorld(new V(0,y,0)),q=object.getWorldQuaternion(new T.Quaternion())
    return {p,q,thickness:r,pose:'auxiliary'}
  }
  function seek(t:number,f?:Frame){
    updateBin(t)
    base.visible=t>=start
    if(!base.visible)return
    const a=panState(worker,t)
    const {planted,approach,raise,empty,park,spread}=a
    const body=t>=stop?trips.at(-1)!.spot:f!.body
    base.position.set(body.x,0,body.z);base.rotation.y=body.yaw
    // At rest the kit is deposited beside the bin. All other transfers
    // happen with the pole in the left hand and broom in the right.
    const tipX=lerp(-.295,panX,planted)-.008*raise
    const tipY=lerp(.179,0,planted)+.225*approach+.201*raise
    const tipZ=lerp(-.328,panZ,planted)-.246*raise
    const hinge=new V(lerp(tipX,-.303,spread),.043+lerp(tipY,.128,park),lerp(tipZ,-.575,spread))
    pan.rotation.z=-1.73*empty
    pan.position.copy(hinge).sub(new V(0,.043,0).applyQuaternion(pan.quaternion))
    pole.position.copy(hinge)
    const axis=new V(.064*(1-park),.832,(-.273-hinge.z)*(1-park))
    pole.quaternion.setFromUnitVectors(up,axis.normalize())
    head.position.set(lerp(lerp(.255,a.x,planted),.168,spread),lerp(.136+.247*approach,a.lift,planted)*(1-park),
      lerp(lerp(-.306,a.z,planted),-.552,spread))
    head.rotation.y=(1-planted)*.18
    shaft.position.copy(head.position).add(new V(0,.061,0))
    const target=new V(.224-.394*park,1.184,-.263-.29*park)
    shaft.quaternion.setFromUnitVectors(up,target.sub(shaft.position).normalize())
    pour(a.q,Math.round(clamp(a.contents*31,0,96)))
    base.updateMatrixWorld(true)
    if(t<stop)return [grasp(shaft,1.005,.0145),grasp(pole,.837,.018)]
  }
  return {pan,seek}
}
