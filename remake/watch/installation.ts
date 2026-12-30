import * as T from 'three'
import {points,runs,cutSample,bore,drilling,onWall,type Point,type Blow} from './ring'
import {chasing,fittings,conduits,stockPlan,joint} from './sequence'
import {assembleReturn} from './spigot'
import {clean} from './handling'
import {swept} from './cleanup'
import {lightingTails} from './lighting'
import {wallWork} from './wall-work'
import {detachClay,looseBricks} from './brick-pieces'
import {pipeRack} from './rack'
import {prepareReplay} from '../impact'
import {dbStencil} from '../db-stencil'
import {boxStencil,SprayPaint,sprayCapacity,type Stroke} from '../spray'
import {dbModel} from '../db-model'
import {makeBed,unpackBed} from './bed'
import {install,loosePipe} from '../installation'
import {floorMeshPath} from '../floor-route'
import {grain} from '../fracture'
import {disposeGroup,type Wall,type World} from '../world'

const {smoothstep}=T.MathUtils
const ports=(p:Point)=>p.entries.map(x=>'B'+Math.round(x*1000))
const outlet=(p:Point)=>({wall:p.w.id,x:p.x,y:p.y,gang:p.gang})
const wallOf=(world:World,p:Point)=>world.walls.find(w=>w.spec.id===p.w.id)!

function stencil(p:Point,wall:Wall,beats:Blow[],release?:(x:number,y:number)=>number|undefined){
  const local=new T.Vector3(p.x,p.y,0),run=p.id+1
  const ink=p.lamp?0x63e1cb:p.control?0xff5d24:p.id?0xffba12:0x00d5ff
  const strokes:Stroke[]=p.id?boxStencil(wall,p.back,p.x,p.y,p.gang,ink,run):
    dbStencil({wall,local,world:p.centre,back:false,distance:0},ink,run)
  for(const u of p.entries){
    const x=p.x+p.side*u
    for(let i=0;i<=Math.ceil((p.y-p.h)/.006);i++){
      const y=Math.max(.002,p.y-p.h-i*.006)
      const d=p.back?wall.body.contactDepth(x,y,true)-p.w.depth:wall.frontAt?.(x,y)||-wall.body.contactDepth(x,y,false)
      if(Number.isFinite(d))strokes.push({id:p.w.id,x,y,z:d+p.side*.004,r:.0085,color:ink,run,back:p.back})
    }
  }
  if(p.back)for(let i=0;i<36;i++){
    const a=2*Math.PI*i/36,x=bore.x+.022*Math.cos(a),y=bore.y+.022*Math.sin(a)
    const z=wall.frontAt?.(x,y)||-wall.body.contactDepth(x,y,false)
    if(Number.isFinite(z))strokes.push({id:p.w.id,x,y,z:z+.004,r:.0065,color:ink,run,back:false})
  }
  // Descending impact time leaves a prefix of visible dots. Scrubbing
  // restores the exact dab positions, including those on uneven mortar.
  const sorted=strokes.map(s=>({s,at:p.back&&!s.back?drilling[0].at:release?.(s.x,s.y)??cutSample(p,beats,s.x,s.y)?.at??beats.at(-1)!.at}))
    .sort((a,b)=>b.at-a.at)
  const root=new T.Group(),batches:T.InstancedMesh[]=[]
  root.name=p.name+' · case & '+p.entries.length+' sprayed drops'
  for(let i=0;i<sorted.length;i+=sprayCapacity){
    const paint=new SprayPaint(),batch=sorted.slice(i,i+sprayCapacity)
    for(const {s} of batch)paint.add(s,wall)
    const mesh=paint.root.children[0] as T.InstancedMesh
    if(!mesh||mesh.count!==batch.length)throw Error('Missing stencil '+p.name)
    batches.push(mesh)
    root.add(paint.root)
  }
  let n=sorted.length
  const seek=(t:number)=>{
    while(n&&sorted[n-1].at<=t)n--
    while(n<sorted.length&&sorted[n].at>t)n++
    for(const [i,mesh] of batches.entries()){
      mesh.count=Math.max(0,Math.min(sprayCapacity,n-i*sprayCapacity))
      mesh.visible=!!mesh.count
    }
    return n
  }
  return {root,seek}
}

const site=(p:Point)=>({id:p.id,outlet:outlet(p),ports:ports(p)})
function fixture(p:Point,wall:Wall,root:T.Group,preview:ReturnType<typeof prepareReplay>){
  const f=fittings[p.id]
  const box=p.id?install(outlet(p),{placed:true,angle:0,ports:ports(p),mortar:0,wet:0,pipe:false,bent:false,cut:false,secured:false},wall.spec):dbModel()
  box.position.copy(p.centre)
  root.add(box)
  let bed:T.Object3D|undefined
  return (t:number)=>{
    if(!bed&&t>=f.bed){
      const packed=preview.take(p.id)
      bed=packed?unpackBed(packed):makeBed(site(p),(x,y)=>
        Math.min(wall.spec.depth,wall.body.contactDepth(p.back?2*p.x-x:x,y,p.back)))
      bed.position.copy(p.centre);bed.rotation.y=p.yaw;root.add(bed)
    }
    if(bed){
      bed.visible=t>=f.bed
      const spread=smoothstep(t,f.bed,f.bed+.47)
      bed.scale.set(1,.82+.18*spread,.14+.86*spread)
    }
    box.visible=t>=f.fit
    if(box.visible){
      const error=1-smoothstep(t,f.fit+.53,f.level)
      box.position.copy(p.world(0,p.y,p.seat+.009*error))
      box.rotation.set(0,p.yaw,(p.id?.045:.011)*error,'YXZ')
    }
  }
}
function pipe(i:number,root:T.Group){
  const r=runs[i],motion=conduits[i]
  const assembly=i===joint.id?assembleReturn():undefined
  const tube=assembly?.root??loosePipe(floorMeshPath(r.path),false,true,undefined,stockPlan.plans[i])
  tube.name='20 mm · '+r.a.name+' → '+r.b.name
  root.add(tube)
  return (t:number)=>{
    tube.visible=t>=motion.seat
    if(tube.visible)assembly?.seek(t)
  }
}

// A fixed population of chips follows individual strikes, including the
// bounce on the slab. No particle integration or random state to rewind.
function fragments(root:T.Group){
  const pier=points[16].w
  const inside={...points[16],id:17,side:1,x:bore.x,world:(u:number,v:number,d=0)=>onWall(pier,bore.x+u,v,d)}
  // Debris leaves the blade, along each downward pass in the DB opening.
  const events=[...chasing.flatMap((a,i)=>a.beats!.map(b=>({...b,p:points[i]}))),
    ...drilling.map(b=>({...b,p:inside,stroke:undefined}))].sort((a,b)=>a.at-b.at)
  const g=new T.IcosahedronGeometry(1,0)
  const mat=new T.MeshStandardMaterial({roughness:.93,flatShading:true})
  const count=(e:typeof events[number])=>e.stroke?2:3
  const chips=new T.InstancedMesh(g,mat,events.reduce((n,e)=>n+count(e),0))
  chips.name='Hammer · loose clay & joints'
  chips.frustumCulled=false;chips.receiveShadow=true
  chips.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const transform=new T.Object3D(),color=new T.Color()
  let index=0
  const pieces=events.flatMap((event,i)=>Array.from({length:count(event)},(_,j)=>{
    const random=(k:number)=>grain(i,j,137+k)
    chips.setColorAt(index++,color.setHex([0x93492e,0x793c2c,0xbd6c47,0xaba194][Math.floor(random(1)*4)]))
    const y=event.y,v=.2+random(2)*.72,land=(v+Math.sqrt(v*v+19.62*y))/9.81
    const side=(random(3)-.5)*.49,speed=.12+.54*random(4)
    const x=event.x-event.p.x+(event.stroke?.018*(random(7)-.5):0)
    const at=event.p.world((x+side*(land+.12))*event.p.side,0,.017+speed*(land+.12))
    const {touch,clear,pan}=swept(event.p.id,at.x,at.z)
    const size=.003+random(5)*(event.stroke&&j===0?.016:.010)
    return {event,x,v,land,side,speed,touch,clear,pan,size,spin:random(6)*18}
  }))
  root.add(chips)
  const lastLanding=events.at(-1)!.at+1.2
  const firstPickup=pieces.reduce((at,p)=>Math.min(at,p.touch),clean)
  let last=0,settled=0
  return (t:number)=>{
    if(t>=clean){chips.count=0;last=t;return}
    const sweeping=t>=firstPickup
    if(t<last||sweeping)settled=0
    if(t>lastLanding&&last>lastLanding&&last<t&&!sweeping){last=t;return}
    last=t
    let i=settled
    for(;i<pieces.length;i++){
      const {event:e,x,v,land,side,speed,size,spin,touch,clear,pan}=pieces[i]
      const delta=t-e.at
      if(delta<0)break
      const dt=Math.min(land+.12,delta),bounce=Math.max(0,dt-land)
      const h=dt<land?e.y+v*dt-4.905*dt*dt:4.905*bounce*(.12-bounce)
      transform.position.copy(e.p.world((x+side*dt)*e.p.side,h+size*.45,.017+speed*dt))
      transform.rotation.set(dt*spin,spin*.8,dt*spin*.7)
      const gathered=smoothstep(t,touch,clear)
      if(gathered)transform.position.lerp(pan,gathered)
      transform.scale.set(size,size*.47,size*.74).multiplyScalar(1-smoothstep(gathered,.8,1))
      transform.updateMatrix()
      chips.setMatrixAt(i,transform.matrix)
      if(delta>=land+.12&&settled===i)settled++
    }
    chips.count=i
    chips.instanceMatrix.needsUpdate=true
  }
}

export function buildInstallation(world:World,root:T.Group,tray:T.Group){
  const releases=new Map<Wall,(x:number,y:number)=>number|undefined>()
  const affected=[...new Set(points.map(p=>wallOf(world,p)))]
  const preview=prepareReplay(),pieces:ReturnType<typeof detachClay>=[]
  const seekWall=affected.flatMap(wall=>{
    const row=points.filter(p=>p.w.id===wall.spec.id)
    // Break out the skirting across each lane, including the bell mouths.
    const blows=row.flatMap(p=>chasing[p.id].beats!.flatMap(b=>{
      if(!b.stroke)return [{...b,r:b.y<.14?.062:.018}]
      if(b.y>.23)return []
      const side=b.stroke.lane-1
      return [-.054,0,.054,...(side&&b.y<.12?[.106*side,.152*side]:[])].map(dx=>({...b,x:b.x+dx,r:.042}))
    }))
      .sort((a,b)=>a.at-b.at)
    const back=row[0].back
    const plaster=world.coat.timedChase(wall.spec.id,back?drilling:blows)
    const brick=wall.body.timedChase(preview,back?[]:row.map(site),{back,left:Math.min(...row.map(p=>p.x-p.half-.145)),right:Math.max(...row.map(p=>p.x+p.half+.145)),top:Math.max(...row.map(p=>p.y+p.h+.03))},
      (x,y)=>{
        for(const p of row)if(Math.abs(x-p.x)<p.half+.145){
          const sample=cutSample(p,chasing[p.id].beats!,x,y)
          if(sample)return sample
        }
      },(field,cuts)=>{
        // Paint on a detached face leaves with it, even where an
        // intact block has broken free ahead of the descending bit.
        const times=new Map<number,number>()
        pieces.push(...detachClay(field,cuts,row,times))
        releases.set(wall,(x,y)=>times.get(Math.floor(y/field.dy)*field.nx+Math.floor((x+field.width/2)/field.dx)))
      })
    return [plaster,brick]
  })
  const stencils=points.map(p=>{
    const wall=wallOf(world,p)
    return stencil(p,wall,chasing[p.id].beats!,releases.get(wall))
  })
  for(const s of stencils)root.add(s.root)
  preview.complete()
  const cases=points.map(p=>fixture(p,wallOf(world,p),root,preview)),pipes=runs.map(r=>pipe(r.id,root))
  const debris=fragments(root),bricks=looseBricks(root,pieces,affected[0].body.materials[0].map,tray)
  const wires=lightingTails(root),work=wallWork(root),rack=pipeRack(root)
  const crumbs=world.coat.kit.root.children.filter(o=>o.visible&&['Fallen tile fragments','Mortar crumbs'].includes(o.name))
  return {
    bricks,
    seek(t:number){
      for(const seek of seekWall)seek(t)
      for(const show of cases)show(t)
      for(const show of pipes)show(t)
      debris(t)
      work(t);wires(t);rack(t)
      for(const o of crumbs)o.visible=t<clean
      return stencils.map(s=>s.seek(t))
    },
    restore(){
      for(const seek of seekWall)seek(-1)
      bricks.dispose();preview.dispose()
      for(const o of crumbs)o.visible=true
      root.traverse(o=>{if(o instanceof T.InstancedMesh)o.dispose()})
      disposeGroup(root)
    }
  }
}
