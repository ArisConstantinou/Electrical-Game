import * as T from 'three'
import {cartModel} from '../wet-load'
import {barrowAt} from './barrow-round'
import {cargo} from './cargo'
import {pouringMortar} from './pour'
import {buildReferenceToolModel} from '../../src/player/ReferenceToolModels'
import {release} from '../site-kit'
import type {Grip} from '../tools'
import type {World} from '../world'
import {datum} from './ring'
import {rollingMixer} from './mixer'
import {benchTools} from './tools'
import {cleanup,moveLevel,moveStock,parked,stageStock,laserStart,handwheel} from './handling'
import {swept} from './cleanup'
import {cleaningKit} from './dustpan'
import {hub,laserAt,tripod,trolley,motorStart,motorEnd,type Frame} from './sequence'

const V=T.Vector3,Q=T.Quaternion,up=new V(0,1,0)
const {PI,cos,sin}=Math
const {smoothstep}=T.MathUtils
const grip=(p:T.Vector3,axis:T.Vector3,thickness=.021):Grip=>
  ({p,q:new Q().setFromUnitVectors(up,axis.normalize()),pose:'auxiliary',thickness})

function barrow(root:T.Group){
  const model=cartModel(),load=cargo(model.mortar)
  const base=new T.Group(),axle=new T.Group()
  const wheel=model.group.getObjectByName('single-pneumatic-wheel')!
  const rest=wheel.quaternion.clone()
  axle.position.set(0,.202,.58)
  model.group.position.copy(axle.position).negate()
  axle.add(model.group);base.add(axle);root.add(base)
  const seek=(t:number,time:number)=>{
    const r=barrowAt(time)
    base.visible=t>=3
    base.position.set(r.x,0,r.z)
    base.rotation.y=r.yaw+PI
    axle.rotation.x=r.lift*.116
    wheel.quaternion.copy(rest).multiply(new Q().setFromAxisAngle(up,-r.distance/.202+axle.rotation.x))
    load(t)
    base.updateMatrixWorld(true)
    const handles=[1,-1].map(s=>grip(model.group.localToWorld(new V(-.30*s,.682,-.934)),
      new V(s*.019,-.092,.20).transformDirection(model.group.matrixWorld),.022))
    // The tray is level throughout the pour. Read its rising centre directly.
    return {handles,surface:model.mortar.visible?model.mortar.geometry.attributes.position.getY(0):.44}
  }
  return {seek,tray:model.group,paste:model.mortar.material as T.MeshStandardMaterial}
}

// Support the free glove on the rolled rim. Intersect the actual
// superellipse of the tray in its parked frame, including the front taper.
function brace(f:Frame){
  const a=f.body.yaw,c=cos(a),s=sin(a),cart=trolley(parked)
  function rim(u:number){
    let lo=0,hi=.52
    for(let i=0;i<14;i++){
      const d=(lo+hi)*.5,x=c*u+s*d,z=-s*u+c*d
      if(Math.abs(x/(.361*(1+.09*z/.493)))**(1/.60)+Math.abs(z/.493)**(1/.60)<1)lo=d
      else hi=d
    }
    const z=-s*u+c*lo
    return new V(cart.x+c*u+s*lo,.713-.05*z,cart.z+z)
  }
  return [grip(rim(-.173),rim(-.163).sub(rim(-.183)),.011)]
}

// The stock and mixer can leave through different doors. Spilled material
// stays where it landed. Each little mound is a triangle fan. Order the
// fans by the broom's arrival so even a backward seek is a draw-range edit.
function looseMix(spill:T.Mesh,drum:T.Object3D){
  const g=spill.geometry,index=g.getIndex()!,pos=g.attributes.position
  const indices=index.array.slice(),range={...g.drawRange}
  const visible=spill.visible
  const dx=hub.x-drum.position.x,dz=hub.z-drum.position.z
  const fixed=pos.array.slice()
  const mounds=new Map<number,ReturnType<typeof swept>&{indices:Set<number>}>()
  const tris:{i:number,at:number}[]=[]
  for(let i=0;i<index.count;i+=3){
    const j=indices[i]
    let m=mounds.get(j)
    if(!m){
      m={...swept(-1,pos.getX(j)+dx,pos.getZ(j)+dz),indices:new Set<number>()}
      mounds.set(j,m)
      m.pan.sub(new V(pos.getX(j)+dx,0,pos.getZ(j)+dz))
    }
    for(let k=0;k<3;k++)m.indices.add(indices[i+k])
    tris.push({i,at:m.clear})
  }
  const motion=Array.from(mounds.values(),m=>({...m,indices:[...m.indices]}))
  const first=Math.min(...motion.map(m=>m.touch)),last=Math.max(...motion.map(m=>m.clear))
  tris.sort((a,b)=>a.at-b.at)
  for(const [k,{i}] of tris.entries())index.array.set(indices.subarray(i,i+3),k*3)
  index.needsUpdate=true
  let cleared=0,moved=false
  function reset(){
    if(!moved)return
    pos.array.set(fixed);pos.needsUpdate=true;moved=false
  }
  return {
    seek(t:number){
      if(t<first||t>last)reset()
      else{
        // Move each fan as a single mound, then retire it behind the lip.
        // Read from the dry floor every time so a seek cannot accumulate drift.
        for(const m of motion){
          if(t>=m.clear)continue
          const u=smoothstep(t,m.touch,m.clear),v=smoothstep(u,.7,1)
          for(const j of m.indices)pos.setXYZ(j,fixed[j*3]+m.pan.x*u,
            fixed[j*3+1]+m.pan.y*v,fixed[j*3+2]+m.pan.z*u)
        }
        pos.needsUpdate=true;moved=true
      }
      while(cleared<tris.length&&tris[cleared].at<=t)cleared++
      while(cleared&&tris[cleared-1].at>t)cleared--
      g.setDrawRange(cleared*3,index.count-cleared*3)
      spill.visible=cleared<tris.length
    },
    restore(){
      reset();index.array.set(indices);index.needsUpdate=true
      g.setDrawRange(range.start,range.count)
      spill.visible=visible
    }
  }
}

function mixer(world:World,root:T.Group,material:T.Material){
  const station=world.station,parts=station.trackedCasters,original=station.save(),base=parts.position.clone()
  const drum=parts.getObjectByName('Powered drum')!,pail=parts.getObjectByName('Mortar pail')!
  const charge=parts.getObjectByName('Mixer · charge')!,rot=drum.rotation.clone()
  const savedPail=pail.visible,savedCharge=charge.visible,savedVisible=parts.visible
  const heap=parts.getObjectByName('Sand · shovel furrow')!,bags=parts.getObjectByName('Cement · folded ends')!
  const spill=looseMix(parts.getObjectByName('Mixer · spilled sand and dry mortar') as T.Mesh,drum)
  const shade=parts.getObjectByName('Ambient contact · slab')!
  const originalHeap=heap.position.clone(),originalBags=bags.position.clone()
  const originalShade=shade.visible
  const cart=platform(root),gear=rollingMixer(parts,drum,charge)
  const transfer=pouringMortar(root,material)
  pail.visible=false
  shade.visible=false
  let last=-1
  return {
    seek(t:number,surface:number){
      parts.visible=t>=3
      parts.position.set(hub.x-drum.position.x,0,hub.z-drum.position.z)
      const bar=moveStock(t)
      for(const [object,d] of [[heap,-.229],[bags,.239]] as const){
        object.rotation.y=bar.yaw-PI
        object.position.set(bar.x-parts.position.x-d*sin(bar.yaw),.073,bar.z-parts.position.z-d*cos(bar.yaw))
      }
      spill.seek(t)
      const drive=handwheel(t),on=t>=motorStart&&t<motorEnd,ready=t>=motorEnd&&drive.discharged<1
      const stage=t<3.96?0:t<6.4?1:t<8.72?2:t<10.99?3:t<motorStart?4:on?5:ready?6:7
      if(stage!==last){
        station.restore({...original,dry:stage>=2&&stage<=4,cemented:stage===4,workerLoad:stage===1||stage===3,
          running:on,remaining:on?motorEnd-t:0,ready,mixed:stage===7,servings:0})
        last=stage
      }else if(on){
        // The motor phase is absolute. Reversing never integrates a
        // negative time step into the live mixer.
        const state=station.save(),remaining=motorEnd-t
        if(remaining>state.remaining)station.restore({...state,remaining})
        else station.update(state.remaining-remaining)
      }
      drum.rotation.x=rot.x+drive.tip
      if(!on)drum.rotation.y=t<motorStart?0:3.58*2.35
      charge.visible=t>=6.35&&drive.discharged<1
      const angle=drum.rotation.x
      const lip=new V(0,.319,-.195).applyAxisAngle(new V(1,0,0),angle).add(hub)
      if(ready)station.pourSurface(angle,lip.y-hub.y,drive.discharged)
      transfer(t,lip,surface)
      parts.updateMatrixWorld(true)
      return {stock:cart(t,bar),drum:gear.seek(t)}
    },
    restore(){
      gear.restore()
      heap.position.copy(originalHeap);bags.position.copy(originalBags)
      heap.rotation.y=bags.rotation.y=0
      shade.visible=originalShade;spill.restore();parts.visible=savedVisible
      parts.position.copy(base);station.restore(original);drum.rotation.copy(rot)
      pail.visible=savedPail;charge.visible=savedCharge;parts.updateMatrixWorld(true)
    }
  }
}

function level(world:World,root:T.Group){
  const stand=new T.Group(),mount=new T.Group(),head=buildReferenceToolModel('laser')
  stand.name='Survey tripod · 50 cm'
  head.position.set(-.116,0,-.052)
  head.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.renderOrder=0}})
  mount.add(head)
  const lens=head.getObjectByName('Horizontal laser lens') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
  const steel=new T.MeshStandardMaterial({color:0xb8c3c6,metalness:.65,roughness:.36})
  const rubber=new T.MeshStandardMaterial({color:0x1b2020,roughness:.84})
  const yellow=new T.MeshStandardMaterial({color:0xe9a824,roughness:.55})
  function strut(parent:T.Group,a:T.Vector3,b:T.Vector3,r:number,m:T.Material){
    const d=b.clone().sub(a),bar=new T.Mesh(new T.CylinderGeometry(r,r,d.length(),14),m)
    bar.position.lerpVectors(a,b,.5)
    bar.quaternion.setFromUnitVectors(up,d.normalize())
    bar.castShadow=bar.receiveShadow=true;parent.add(bar)
  }
  for(let i=0;i<3;i++){
    const a=2*PI*i/3
    const end=new V(.192*sin(a),.008,.192*cos(a)),start=new V(.029*sin(a),.258,.029*cos(a))
    const at=(u:number)=>start.clone().lerp(end,u)
    strut(stand,start,at(.59),.014,yellow)
    strut(stand,at(.59),end,.010,steel)
    strut(stand,at(.53),at(.63),.016,rubber)
    strut(stand,at(.924),end,.014,rubber)
    strut(stand,new V(0,.106,0),at(.53),.0038,steel)
  }
  const plumb=(y:number)=>new V(0,y,0)
  strut(stand,plumb(.074),plumb(.27),.017,rubber)
  strut(stand,plumb(.238),plumb(.268),.048,yellow)
  strut(mount,plumb(-.325),plumb(-.17),.012,steel)
  strut(mount,plumb(-.18),plumb(-.157),.058,rubber)
  // Two handles move with the laser carriage, below the optical plane.
  const handles=[1,-1].map(s=>{
    const x=.157*s
    for(const y of [-.137,-.003])strut(mount,new V(.052*s,y,.005),new V(x,y,.06),.008,steel)
    strut(mount,new V(x,-.143,.06),new V(x,0,.06),.011,steel)
    strut(mount,new V(x,-.128,.06),new V(x,-.012,.06),.018,rubber)
    for(const y of [-.128,-.012])strut(mount,new V(x,y-.004,.06),new V(x,y+.004,.06),.020,yellow)
    return new V(x,-.070,.06)
  })
  stand.add(mount);stand.position.copy(tripod);stand.rotation.y=PI/2;root.add(stand)
  const ray=new T.Group()
  ray.name='Horizontal laser · lower socket edges'
  const line=new T.MeshBasicMaterial({color:0x43ff68,toneMapped:false,depthWrite:false,transparent:true,opacity:.96})
  const halo=new T.MeshBasicMaterial({color:0x59ff6f,toneMapped:false,blending:T.AdditiveBlending,depthWrite:false,transparent:true,opacity:.24})
  for(const w of world.walls){
    if(w.spec.id===9||w.spec.id===10)continue
    for(const glow of [true,false]){
      const n=Math.ceil(w.spec.width/.012)
      const g=new T.PlaneGeometry(w.spec.width,glow?.016:.004, n,1)
      const positions=g.attributes.position
      for(let j=0;j<=n;j++){
        const x=positions.getX(j),d=w.frontAt?.(x,datum)||-w.body.contactDepth(x,datum,false)
        const z=Math.max(-.002,Number.isFinite(d)?d:0)+.004
        positions.setZ(j,z);positions.setZ(j+n+1,z)
      }
      const m=new T.Mesh(g,glow?halo:line)
      m.position.set(w.spec.x,datum,w.spec.z)
      m.rotation.y=w.spec.yaw;m.renderOrder=glow?3:4;ray.add(m)
    }
  }
  root.add(ray)
  return (t:number)=>{
    const lift=smoothstep(t,laserStart+.2,laserAt-.15)
    const pack=moveLevel(t)
    stand.position.set(pack.x,.41*pack.lift,pack.z)
    stand.visible=t>=laserStart
    mount.position.y=datum-.067*(1-lift)
    ray.visible=t>=laserAt&&t<cleanup
    lens.material.emissiveIntensity=ray.visible?3:0
    stand.updateMatrixWorld(true)
    const side=t>=cleanup-.4?-1:1
    return handles.map(p=>grip(mount.localToWorld(new V(p.x*side,p.y,p.z)),up.clone(),.018))
  }
}

const metal=()=>new T.MeshStandardMaterial({color:0x50595a,metalness:.63,roughness:.48})
const handle=()=>new T.MeshStandardMaterial({color:0x242827,roughness:.89})
function rod(parent:T.Group,a:T.Vector3,b:T.Vector3,r:number,material:T.Material){
  const axis=b.clone().sub(a)
  const part=new T.Mesh(new T.CylinderGeometry(r,r,axis.length(),12),material)
  part.position.lerpVectors(a,b,.5)
  part.quaternion.setFromUnitVectors(up,axis.normalize())
  part.castShadow=part.receiveShadow=true;parent.add(part)
  return part
}
function block(parent:T.Group,w:number,h:number,d:number,mat:T.Material,x:number,y:number,z:number){
  const o=new T.Mesh(new T.BoxGeometry(w,h,d),mat)
  o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;parent.add(o)
  return o
}
const handles=(frame:T.Group,height:number,z:number,width:number)=>[1,-1].map(s=>
  grip(frame.localToWorld(new V(s*width,height,z)),new V(s,0,0).transformDirection(frame.matrixWorld)))
function platform(root:T.Group){
  const trolley=new T.Group(),push=new T.Group(),rubber=handle(),steel=metal()
  trolley.name='Materials · four caster platform'
  block(trolley,.802,.032,.984,steel,0,.057,0)
  const lip=new T.MeshStandardMaterial({color:0xe1a123,roughness:.61})
  for(const s of [-1,1]){
    block(trolley,.012,.06,.98,lip,s*.399,.098,0)
    block(trolley,.795,.057,.014,lip,0,.096,s*.485)
    for(const z of [-.40,.40])rod(trolley,new V(s*.321,.026,z),new V(s*.352,.026,z),.026,rubber)
    rod(push,new V(s*.318,0,0),new V(s*.318,.88,0),.014,steel)
  }
  rod(push,new V(-.334,.88,0),new V(.334,.88,0),.021,rubber)
  push.position.set(0,.08,.473);trolley.add(push)
  root.add(trolley)
  return (t:number,p:ReturnType<typeof moveStock>)=>{
    trolley.visible=t>=3
    trolley.position.set(p.x,0,p.z);trolley.rotation.y=p.yaw
    push.visible=t>=stageStock-.58
    push.scale.y=.1+.9*smoothstep(t,stageStock-.58,stageStock)
    trolley.updateMatrixWorld(true)
    return handles(push,.88,0,.227)
  }
}
export function equipment(world:World){
  const root=new T.Group()
  const cart=barrow(root),station=mixer(world,root,cart.paste),laser=level(world,root)
  const tools=[0,1,2].map(()=>benchTools(root))
  const brushes=[0,1,2].map(i=>cleaningKit(root,i))
  world.scene.add(root)
  return {
    tray:cart.tray,
    seek(t:number,crew:Frame[],time:number){
      const {handles,surface}=cart.seek(t,time),knobs=laser(t),kit=station.seek(t,surface)
      return brushes.map((brush,i)=>{
        const f=crew[i],broom=brush.seek(t,f),hands=tools[i](t,f)
        if(!f)return
        switch(f.action){
          case 'barrow':return handles
          case 'tripod':case 'laser':return knobs
          case 'collect':return brace(f)
          case 'stock':return kit.stock
          case 'pour':case 'drum':return kit.drum
          case 'setPan':case 'sweep':case 'pickup':case 'carryPan':case 'tipPan':return broom
          default:return hands
        }
      })
    },
    restore(){station.restore();root.removeFromParent();release(root)}
  }
}
