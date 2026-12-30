import * as T from 'three'
import R from '@dimforge/rapier3d-compat'
import {gravity} from '../physics'
import {brickCourseHeight,grain,type Bond} from '../fracture'
import {flake} from '../flake'
import {contactShadow,fragments} from '../rubble'
import {chasing} from './sequence'
import {planCollection,collectFrame,collecting,type CollectionFrame} from './collection'
import {landings,thrown} from './tray-land'
import type {Point} from './ring'

const V=T.Vector3,Q=T.Quaternion,M=T.Matrix4
const {PI,sin}=Math
const {smoothstep}=T.MathUtils
const up=new V(0,1,0)
type Cut=[number,number]
type Break={site:Point,at:number,shape:ReturnType<typeof flake>}

// Match the mineral coordinates and fired colour of the parent wall.
function surface(shape:Break['shape'],wall:Bond,site:Point){
  const {geometry:g,center}=shape,{position:p,normal,color}=g.attributes
  const uv=new T.BufferAttribute(new Float32Array(p.count*2),2)
  const pitch=brickCourseHeight(wall.height)
  const row=Math.floor(center.y/pitch),i=(center.x+wall.width/2)/wall.dx
  const block=Math.floor((i+25*(row&1))/50)
  const seed=wall.seed+(site.back?122:0)
  const sample=(n:number)=>grain(block,row,seed+n)
  const shade=.91+.16*grain(block,row,wall.seed)
  const tile=Math.floor(4*sample(11))
  for(let n=0;n<p.count;n++){
    const x=p.getX(n)+center.x,y=p.getY(n)+center.y,z=p.getZ(n)+center.z
    const depth=site.back?wall.depth+z:-z
    const face=depth<.002&&normal.getZ(n)*site.side>.82
    let u:number,v:number,r:number
    if(face){
      u=.04+.92*T.MathUtils.clamp((i+25*(row&1)-50*block+(x-center.x)/wall.dx)/50,0,1)
      v=.06+.88*T.MathUtils.clamp(y/pitch-row,0,1)
      r=shade*(.69+.17*color.getX(n))
      color.setXYZ(n,r,r,r)
    }else{
      const side=Math.abs(normal.getX(n))>.66
      u=.28+sample(42)*.36+(side?z:x-center.x)*1.95
      v=.27+sample(46)*.26+(Math.abs(normal.getY(n))>.62?depth:y-center.y)*1.7
      r=(.32+.92*color.getX(n))*(.88+.20*sample(72))*(.58+.42*Math.exp(-depth*55))
      color.setXYZ(n,r,r*.91,r*.84)
    }
    uv.setXY(n,((tile&3)+u)/4,((tile>>2)+v)/4)
  }
  g.setAttribute('uv',uv)
}

// Recover real clay, including the skin and cross webs. A fragment may
// span several adjacent hits, but never a bed joint or a hammer return.
export function detachClay(wall:Bond,cuts:Map<number,Cut[]>,sites:Point[],releaseAt=new Map<number,number>()){
  const pieces:Break[]=[]
  const pitch=brickCourseHeight(wall.height)
  for(const site of sites){
    const hits=chasing[site.id].beats!,times=new Map<number,number>()
    const clusters=new Map<string,number[]>(),rowByHit=new Map(hits.map(b=>[b.at,b]))
    for(const [at,columns] of cuts){
      const b=rowByHit.get(at)
      if(!b)continue
      for(const [index,mask] of columns){
        const i=index%wall.nx,j=Math.floor(index/wall.nx)
        if(wall.mortar(i,j))continue
        const x=(i+.5)*wall.dx-wall.width/2-site.x,y=(j+.5)*wall.dy
        const row=Math.floor(y/pitch),u=y-row*pitch
        const seam=.039*sin(row*24)+u*(grain(row,1,732)-.5)*1.25+.008*grain(i,j,74)
        const split=Math.floor((x+seam)/(.081+.052*grain(row,site.id,812)))
        // A diagonal crack takes off one corner of the exposed face.
        const slope=grain(row,split,39)>.5?1:-1
        const part=(x+seam)/(.081+.052*grain(row,site.id,812))-split
        if((slope>0?u:pitch-u)<.086*Math.max(0,part-grain(row,split,146)*.67))continue
        const key=row+'/'+(b.stroke?b.stroke.section+'/'+b.stroke.lane:Math.floor((at-hits[0].at)/.78)+'/'+(y<.113?split:0))
        let keys=clusters.get(key)
        if(!keys)clusters.set(key,keys=[])
        times.set(index,at)
        // The small stuff comes from the broken back edge and the
        // mortar. Keep enough of a rib to see right through the bore.
        const layers=site.id?5:row%4===1||row===13?9:row%3===2?4:2
        let bits=wall.solid(i,j)&~mask&(site.back?(-1<<(wall.nz-layers)):(1<<layers)-1)
        while(bits){
          const k=31-Math.clz32(bits&-bits)
          keys.push(index*32+k)
          bits&=bits-1
        }
      }
    }
    const candidates=new Map<number,{cells:number[],at:number,score:number}>()
    for(const detached of clusters.values()){
      if(detached.length<105)continue
      for(const {cells} of fragments(wall,{detached,crushed:[]},.04)){
        if(cells.length<105)continue
        // A downstroke prises out a whole cheek when it hits the top
        // edge. It must leave the opening below the blade, not fall
        // through a shaft which has already reached its bottom edge.
        let at=site.id?0:Infinity
        for(const cell of cells){
          const hit=times.get(cell>>>5)!
          at=site.id?Math.max(at,hit):Math.min(at,hit)
        }
        const row=Math.floor(Math.floor((cells[0]>>>5)/wall.nx)*wall.dy/pitch)
        const score=Math.min(1100,cells.length)*(.65+.55*grain(row,cells[0],654))*(row===0?.34:1)
        if(score>(candidates.get(row)?.score??0))candidates.set(row,{cells,at,score})
      }
    }
    const selected=[...candidates.values()].sort((a,b)=>b.score-a.score).slice(0,site.id?2:16)
    for(const {cells,at} of selected){
      const shape=flake(wall,cells,false)
      surface(shape,wall,site)
      pieces.push({site,at,shape})
      // Detach the same columns that formed the loose piece.
      for(const cell of cells)releaseAt.set(cell>>>5,at)
    }
  }
  for(const [t,columns] of cuts){
    let n=0
    for(const col of columns){
      const at=releaseAt.get(col[0])
      if(at!==undefined&&at!==t)cuts.get(at)!.push(col)
      else columns[n++]=col
    }
    columns.length=n
  }
  return pieces
}

const hz=120,dt=1/hz
const unit=new V(1,1,1)
type Flight=Break&{path:number[],size:T.Vector3,final:T.Vector3}

// Record the motion once. Each isolated bay uses the site's scale,
// gravity and per-piece box colliders. Later hits can move an earlier
// fragment. No physics state is inherited when the observer scrubs.
function drop(bay:Break[]){
  const sim=new R.World({x:0,y:-gravity,z:0})
  sim.timestep=dt
  sim.numSolverIterations=5
  sim.integrationParameters.maxCcdSubsteps=4
  sim.integrationParameters.allowedLinearError=.00025
  const slab=R.ColliderDesc.cuboid(3,.15,3).setTranslation(0,-.15,0).setFriction(.87)
  sim.createCollider(slab)
  sim.createCollider(R.ColliderDesc.cuboid(3,2,.15).setTranslation(0,2,-.15).setFriction(.74))
  const live:{body:R.RigidBody,flight:Flight}[]=[]
  const origin=bay[0].at
  let next=0
  try{
    for(let tick=0;tick<(bay.at(-1)!.at-origin+2)*hz;tick++){
      const now=origin+tick*dt
      while(next<bay.length&&bay[next].at<=now){
        const piece=bay[next++],{shape,site}=piece
        const random=(n:number)=>grain(next,site.id,138+n)
        const {center,geometry}=shape,size=geometry.boundingBox!.getSize(new V())
        const collider=R.ColliderDesc.cuboid(size.x*.485,size.y*.485,size.z*.5)
        collider.setMass(shape.volume*1700).setFriction(.72).setRestitution(.125)
        // Near the floor the shaft is steep. The lip pries the face
        // outwards, leaving the foot of the wall clear for the next pass.
        const pry=1-smoothstep(center.y,0,.58)
        const speed=(site.id?pry+.52:1.6*pry+.80)+.19*random(1)-.096*center.y
        const kick=site.id?.035+.16*pry+random(3)*.215:-1.6+1.83*pry+.5*(1-smoothstep(center.y,.08,.15))
        const body=sim.createRigidBody(R.RigidBodyDesc.dynamic()
          .setTranslation((center.x-site.x)*site.side,center.y,size.z*.5+.002)
          .setRotation(site.back?new Q().setFromAxisAngle(up,PI):new Q())
          .setLinvel((random(2)-.5)*.27,kick,speed)
          .setAngvel(new V(2.4+random(4)*3.2,(random(5)-.5)*5.5,(random(6)-.5)*5.8))
          .setAngularDamping(1.74).setCcdEnabled(true))
        sim.createCollider(collider,body)
        live.push({body,flight:{...piece,path:[],size,final:new V()}})
      }
      for(const {body,flight:f} of live){
        const p=body.translation(),r=body.rotation()
        // The soft bed of crushed brick absorbs most of the first
        // bounce. Keep a little spin and slide until it comes to rest.
        if(p.y<.087&&body.linearDamping()===0){
          body.setLinearDamping(19)
          body.setAngularDamping(6)
        }
        f.path.push(p.x,p.y,p.z,r.x,r.y,r.z,r.w)
      }
      sim.step()
    }
    return live.map(({flight:f})=>{
      const end=f.path.length-7
      f.final.copy(f.site.world(f.path[end],f.path[end+1],f.path[end+2]))
      return f
    })
  }finally{sim.free()}
}
export function falls(pieces:Break[]){
  const sites=new Set(pieces.map(p=>p.site))
  return [...sites].flatMap(p=>drop(pieces.filter(b=>b.site===p).sort((a,b)=>a.at-b.at)))
}

const point=new V(),turn=new Q(),other=new Q(),next=new V(),pose=new M()
function falling(f:Omit<Flight,'shape'>,t:number){
  const u=Math.min((t-f.at)*hz,f.path.length/7-1),k=Math.floor(u),j=k*7,l=Math.min(j+7,f.path.length-7)
  const p=f.path
  point.fromArray(p,j).lerp(next.fromArray(p,l),u-k)
  turn.fromArray(p,j+3).slerp(other.fromArray(p,l+3),u-k)
  // Pull the broken face out of its own opening without spawning it
  // a half thickness in front of the brick.
  point.z-=f.size.z*(1-smoothstep(t,f.at,f.at+.075))
  const wall=other.setFromAxisAngle(up,f.site.yaw)
  point.applyQuaternion(wall).add(f.site.world(0,0))
  turn.premultiply(wall)
}

export function looseBricks(root:T.Group,pieces:Break[],map:T.Texture|null,tray:T.Group){
  const flights=falls(pieces),routes=planCollection(flights)
  const trips=routes.flatMap(r=>r.trips).sort((a,b)=>a.index-b.index)
  const steel=tray.getObjectByName('pressed-yellow-tray') as T.Mesh
  const shots=landings(trips,steel.geometry)
  const capacity=pieces.reduce((n,p)=>n+p.shape.geometry.attributes.position.count,0)
  const material=new T.MeshStandardMaterial({map,bumpMap:map,bumpScale:.00125,roughness:.96,vertexColors:true,flatShading:true})
  const batch=new T.BatchedMesh(flights.length,capacity,0,material)
  batch.name='Broken bricks · clay faces and webs'
  batch.sortObjects=batch.frustumCulled=false
  batch.castShadow=batch.receiveShadow=true
  batch.raycast=()=>{}
  const shade=new T.InstancedMesh(new T.PlaneGeometry().rotateX(-PI/2),contactShadow(),flights.length)
  shade.name='Contact · brick rubble'
  shade.frustumCulled=false
  shade.raycast=()=>{}
  root.add(batch,shade)
  // One instance per piece from the fracture to the loaded barrow.
  // Never send a large fragment to the pan with the swept aggregate.
  const motion=flights.map(({shape,...f},i)=>{
    const index=batch.addInstance(batch.addGeometry(shape.geometry))
    batch.setVisibleAt(index,false)
    shape.geometry.dispose()
    return {f,index,trip:trips[i],shot:shots[i]}
  })
  batch.userData.pieces=motion.map(({f,index,trip,shot})=>({
    site:f.site.id,index,at:f.at,size:f.size,worker:trip.worker,bay:trip.bay,grasp:trip.grasp,
    lift:trip.lift,release:trip.release,land:shot.impact
  }))
  const rest=Math.max(...motion.map(({f})=>f.at+f.path.length/(7*hz)))
  const firstLift=Math.min(...trips.map(a=>a.lift))
  let previous=-1
  return {
    collect(time:number){return collecting(time)?routes.map(r=>collectFrame(r,time)):undefined},
    total:motion.length,
    loaded:(time:number)=>shots.filter(s=>time>=s.impact).length,
    impact:(from:number,to:number)=>shots.some(s=>from<s.impact&&to>=s.impact),
    seek(t:number,time:number,crew?:CollectionFrame[]){
      // Skip uploads before pickup and after the axle comes to rest.
      const fixed=t>=175.4?2:t>=rest&&time<firstLift?1:0
      if(fixed&&fixed===previous)return
      previous=fixed
      let n=0
      for(const {f,index,trip,shot} of motion){
        batch.setVisibleAt(index,t>=f.at)
        if(t<f.at)continue
        if(time<trip.lift)falling(f,t)
        else if(time<trip.release){
          const held=crew![trip.worker].held!
          point.copy(held.p);turn.copy(held.q)
        }else thrown(shot,time-trip.release,tray.matrixWorld,point,turn)
        batch.setMatrixAt(index,pose.compose(point,turn,unit))
        if(time<trip.release&&point.y<.14){
          const d=1-smoothstep(point.y,.04,.14)
          const w=Math.min(f.size.x,.15),h=Math.min(f.size.y,.11)
          shade.setMatrixAt(n++,pose.makeScale((w+h*.72)*d,1,(h+w*.64)*d).setPosition(point.x,.0013,point.z))
        }
      }
      shade.count=n
      if(n)shade.instanceMatrix.needsUpdate=true
    },
    dispose(){
      batch.removeFromParent()
      batch.dispose()
      material.dispose()
    }
  }
}
