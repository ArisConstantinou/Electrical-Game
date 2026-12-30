import * as T from 'three'
import {SiteKit} from '../site-kit'
import {makeStepFrame} from '../step-frame'
import type {Grip} from '../tools'
import {points,finishPlane,bore,boreDepth,boreFace,type Point} from './ring'
import {cableGear} from './cable-gear'
import {levelSpan,joint,type Frame} from './sequence'

const V=T.Vector3,up=new V(0,1,0),{smoothstep}=T.MathUtils
const {PI,sin,cos}=Math
function grip(frame:T.Group,p:T.Vector3,axis:T.Vector3,r:number):Grip{
  return {p:frame.localToWorld(p),q:new T.Quaternion().setFromUnitVectors(up,axis.transformDirection(frame.matrixWorld)),pose:'auxiliary',thickness:r}
}
function materials(k:SiteKit){
  const m=(n:string,c:number,rough:number,metal=0)=>k.material(n,c,rough,1,undefined,undefined,1,metal)
  return {aluminium:m('Ground aluminium',0xa3a8a4,.41,.64),steel:m('Dark tooling steel',0x474947,.37,.57),
    rubber:m('Soft grip',0x202426,.85),yellow:m('Anodised yellow',0xe8a623,.42,.18),red:m('Red moulded grips',0xb8311e,.62)}
}

function longLevel(){
  const k=new SiteKit(),{aluminium,rubber,yellow}=materials(k)
  const liquid=k.material('Spirit vial',0xbadc36,.22),bubble=k.material('Vial bubble',0xf3ffd0,.24)
  const ends=new T.Group(),beam=new T.Group(),model=new T.Group()
  model.name='Long level · ground faces and three vials'
  const rail=new SiteKit()
  rail.block(yellow,[0,0,0],[1,.051,.021],.002)
  for(const side of [-1,1]){
    rail.block(aluminium,[0,side*.025,0],[1,.003,.026],.0009)
    rail.block(rubber,[0,side*.016,.0109],[1,.0013,.0009])
  }
  rail.flush();beam.add(rail.root)
  const caps=[-1,1].map(side=>{
    const cap=new SiteKit()
    cap.block(rubber,[0,0,0],[.022,.056,.029],.0032)
    for(let i=0;i<3;i++)cap.block(aluminium,[side*.004,i*.007-.007,.0145],[.009,.002,.001])
    cap.flush();ends.add(cap.root)
    return cap.root
  })
  const vials=[-1,0,1].map(side=>{
    const frame=new SiteKit()
    frame.block(rubber,[0,0,.011],[.079,.041,.009],.004)
    frame.block(aluminium,[0,0,.016],[.064,.026,.004],.002)
    frame.rod(liquid,[-.030,0,.019],[.030,0,.019],.0084,18)
    for(const s of [-1,1]){
      frame.rod(rubber,[s*.011,0,.019],[s*.012,0,.019],.00875,18)
      frame.rod(rubber,[s*.018,0,.019],[s*.0188,0,.019],.00875,18)
    }
    const bead=new T.Mesh(new T.SphereGeometry(.006,14,9),bubble)
    bead.geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(bead.geometry.getAttribute('position').count*3).fill(1),3))
    bead.position.set(0,.001,.024)
    frame.root.add(bead)
    frame.flush()
    if(side)frame.root.rotation.z=side*PI/2
    beam.add(frame.root)
    return {frame:frame.root,bead,side}
  })
  for(const s of [-1,1]){
    const x=.143*s
    for(const y of [-.018,.018])k.rod(aluminium,[x,y,.011],[x,y,.048],.008)
    k.rod(rubber,[x-.057,0,.055],[x+.057,0,.055],.014,16)
    for(const dx of [-.051,.051])k.rod(yellow,[x+dx-.002,0,.055],[x+dx+.002,0,.055],.0146,16)
  }
  k.flush();beam.add(ends);model.add(beam,k.root)
  return {model,pose(p:Point,q:number){
    const {length,offset}=levelSpan(p)
    rail.root.scale.x=length;beam.position.x=offset
    caps.forEach((c,i)=>c.position.x=(i-.5)*length)
    const touch=smoothstep(q,0,.37)*(1-smoothstep(q,.81,1))
    const roll=(p.id?.045:.011)*(1-smoothstep(q,0,.75))
    for(const {side,frame,bead} of vials){
      frame.position.x=side*length*.404
      bead.position.x=side?0:-.01*roll/.045
    }
    model.position.copy(p.world(0,p.y-(p.id?.003:.079)+.052*(1-touch),finishPlane+.0133+.162*(1-touch)))
    model.rotation.set(0,p.yaw,roll,'YXZ')
    model.updateMatrixWorld(true)
    return [1,-1].map(s=>grip(model,new V(s*.143,0,.055),new V(s,0,0),.014))
  }}
}
// Offset gearbox keeps the barrel at slab height while both gloves
// stay above the floor. The flutes, advancing tip and the cut share a clock.
function lowDrill(){
  const k=new SiteKit(),{steel,red,rubber,aluminium}=materials(k)
  const model=k.root
  model.name='P1 · low bore drill'
  k.block(rubber,[0,.137,-.523],[.099,.123,.212],.022)
  k.block(red,[0,.155,-.49],[.106,.102,.164],.020)
  k.block(steel,[0,.095,-.422],[.086,.164,.083],.018)
  k.block(aluminium,[0,.082,-.403],[.072,.141,.073],.013)
  k.block(red,[0,.187,-.625],[.067,.056,.152],.014)
  k.block(rubber,[0,.112,-.678],[.046,.151,.044],.013,[.12,0,0])
  k.block(red,[0,.045,-.646],[.062,.045,.112],.011)
  k.block(rubber,[0,.019,-.646],[.092,.056,.14],.009)
  k.block(steel,[0,.129,-.65],[.029,.041,.018],.005)
  for(const s of [-1,1]){
    for(let i=0;i<6;i++)k.block(rubber,[s*.053,.157,-.532+i*.013],[.003,.054,.006],.001,[.22,0,0])
    for(const y of [.052,.134])k.rod(steel,[s*.034,y,-.395],[s*.04,y,-.395],.005,6)
  }
  k.rod(steel,[0,.16,-.465],[.123,.16,-.465],.015,12)
  k.rod(rubber,[.079,.16,-.465],[.205,.16,-.465],.020,16)
  k.rod(red,[.063,.16,-.465],[.077,.16,-.465],.028,16)
  k.rod(steel,[0,0,-.453],[0,0,-.323],.020,20)
  for(let i=0;i<5;i++)k.rod(rubber,[0,0,-.37+i*.009],[0,0,-.364+i*.009],.022,20)
  k.flush()
  const shaft=new SiteKit()
  shaft.root.name='P1 · rotating masonry bit'
  shaft.rod(steel,[0,0,-.33],[0,0,-.008],.011,18)
  shaft.rod(aluminium,[0,0,-.032],[0,0,0],.022,16)
  for(const s of [-1,1]){
    const path=Array.from({length:104},(_,i)=>{
      const a=i/103
      return new V(s*.013*cos(7*PI*a),s*.013*sin(7*PI*a),-.317+.297*a)
    })
    shaft.add(new T.TubeGeometry(new T.CatmullRomCurve3(path),110,.005,6),aluminium)
    shaft.block(steel,[.016*s,0,0],[.021,.009,.012],.002)
  }
  shaft.flush();model.add(shaft.root)
  return {model,pose(t:number){
    const plunge=smoothstep(t,bore.at,bore.feed),out=smoothstep(t,bore.through,bore.end)
    const advance=boreDepth(t)*(1-out)-.066*(1-plunge+out)
    model.position.copy(boreFace)
    model.position.z+=advance
    model.position.y+=.151*(1-plunge+out)
    shaft.root.rotation.z=34*(t-bore.feed)
    model.updateMatrixWorld(true)
    return [grip(model,new V(0,.117,-.678),new V(0,1,.12),.022),
      grip(model,new V(.134,.16,-.465),new V(1,0,0),.020)]
  }}
}
function nippers(){
  const body=new SiteKit(),{steel,rubber,red,aluminium}=materials(body)
  body.root.name='Rebar tying pliers · end cutting jaws'
  body.rod(steel,[0,-.011,.041],[0,.011,.041],.015,18)
  body.rod(aluminium,[0,-.012,.041],[0,.012,.041],.0068,12)
  const handles=[1,-1].map(s=>{
    const branch=new SiteKit()
    branch.rod(steel,[0,0,0],[s*.032,0,.094],.008,12)
    branch.rod(red,[s*.032,0,.089],[s*.055,0,.221],.012,16)
    branch.rod(rubber,[s*.033,0,.107],[s*.054,0,.197],.0127,16)
    branch.rod(steel,[0,0,0],[-s*.016,0,-.021],.011,12)
    branch.rod(steel,[-s*.016,0,-.021],[-s*.0054,0,-.04],.011,12,.0068)
    branch.block(aluminium,[-s*.006,0,-.039],[.009,.019,.005],.001)
    branch.root.position.set(0,s*.004,.041)
    branch.flush();body.root.add(branch.root)
    return {s,g:branch.root}
  })
  body.flush()
  return {model:body.root,pose(f:Frame,p:Point){
    const q=f.phase!,twist=smoothstep(q,.39,.78)
    const depth=.16*(1-smoothstep(q,.02,.28)+smoothstep(q,.83,1))
    body.root.position.copy(f.focus!).addScaledVector(new V(sin(p.yaw),0,cos(p.yaw)),depth+(p.id?.002:-.0065))
    body.root.rotation.set(-.55*(1-smoothstep(f.focus!.y,.38,.99)),p.yaw,.59*sin(4*PI*twist),'YXZ')
    const squeeze=smoothstep(q,.22,.38)-smoothstep(q,.79,.9)
    return handles.map(({s,g})=>{
      g.rotation.y=s*(.12-.104*squeeze)
      return grip(g,new V(s*.045,0,.157),new V(.17*s,0,1),.0127)
    })
  }}
}

export function benchTools(root:T.Group){
  const rule=longLevel(),drill=lowDrill(),binder=nippers(),ladder=makeStepFrame()
  root.add(rule.model,binder.model,drill.model,ladder.root)
  let spread=1
  const cables=cableGear(root)
  return (time:number,f?:Frame)=>{
    rule.model.visible=f?.action==='level'
    binder.model.visible=f?.action==='tie'
    drill.model.visible=f?.action==='drill'
    ladder.root.visible=!!f?.pad
    const cableHands=cables(f)
    if(!f)return
    if(f.pad){
      const {x,z,yaw}=f.pad
      const amount=f.action==='ascend'||f.action==='descend'?smoothstep(f.phase!,0,.128):1
      if(amount!==spread){ladder.open(amount);spread=amount}
      // Centre the sole on the deck. The toe reaches farther than the heel.
      ladder.root.position.set(x-.094*sin(yaw),0,z-.094*cos(yaw));ladder.root.rotation.y=yaw
      ladder.groundFeet()
    }
    const p=points[f.subject!]
    if(drill.model.visible)return drill.pose(time)
    if(rule.model.visible)return rule.pose(p,f.phase!)
    if(binder.model.visible)return binder.pose(f,p)
    if(f.action==='join'){
      const {gap,lift}=joint.position(time)
      // Touch the sides first, closing the fingers underneath on lift.
      const centre=f.focus!.clone().addScaledVector(up,Math.max(0,.024-lift))
      return [1,-1].map(s=>({
        p:centre.clone().addScaledVector(joint.axis,s*(.153+gap*.5)),
        q:new T.Quaternion().setFromUnitVectors(up,joint.axis),pose:'auxiliary',thickness:.010
      } as Grip))
    }
    return cableHands
  }
}
