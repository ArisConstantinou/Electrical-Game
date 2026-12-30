import * as T from 'three'
import R from '@dimforge/rapier3d-compat'
import {gravity} from '../physics'
import {releasePose,type Trip} from './collection'

const {sin,cos,PI}=Math
const hz=90,dt=1/hz
const V=T.Vector3,Q=T.Quaternion
const up=new V(0,1,0)
type Toss={path:number[],impact:number}

// The empty steel tray and its rolled edge are the actual collision
// surface. Solve the throws in tray space once, retaining earlier bricks
// as supports. Replaying a throw never adds or removes a rigid body.
export function landings(trips:Trip[],tray:T.BufferGeometry){
  const sim=new R.World({x:0,y:-gravity,z:0})
  sim.timestep=dt
  sim.numSolverIterations=6
  sim.integrationParameters.maxCcdSubsteps=4
  sim.integrationParameters.allowedLinearError=.00025
  const flights:Toss[]=[],live:{body:R.RigidBody,a:Trip}[]=[]
  const order=trips.slice().sort((a,b)=>a.release-b.release)
  let t=order[0].release,i=0
  try{
    sim.createCollider(R.ColliderDesc.trimesh(new Float32Array(tray.attributes.position.array),
      new Uint32Array(tray.index!.array)).setFriction(.87).setRestitution(.04))
    while(i<order.length||live.length){
      if(!live.length)t=order[i].release
      if(i<order.length&&order[i].release<=t){
        const a=order[i++],r=a.size
        // Each release uses the parked pose of this stop. Settled pieces
        // remain in the tray frame when the handles lift and the tyre turns.
        const origin=new V(a.cart.x,0,a.cart.z)
        const local=new Q().setFromAxisAngle(up,-PI-a.cart.yaw)
        const start=a.launch.clone().sub(origin).applyQuaternion(local)
        const q=releasePose(a).premultiply(local)
        // Vary the landing around the centre of the well. Aim for a
        // low arc, with its apex just beyond the opening fingers.
        const target=new V(.126*sin(i*2.4),.462+.0026*i,.201*cos(i*2.4))
        const air=.46,velocity=target.sub(start).divideScalar(air)
        velocity.y+=gravity*air/2
        const body=sim.createRigidBody(R.RigidBodyDesc.dynamic()
          .setTranslation(start.x,start.y,start.z).setRotation(q)
          .setLinvel(velocity.x,velocity.y,velocity.z)
          .setAngvel(new V(2.9*sin(i),2.7*cos(i*2.41),1.3*sin(3.83*i)))
          .setAngularDamping(.47).setCcdEnabled(true))
        sim.createCollider(R.ColliderDesc.cuboid(r.x*.483,r.y*.483,r.z*.49)
          .setMass(r.x*r.y*r.z*1350).setFriction(.78).setRestitution(.115),body)
        live.push({a,body})
        flights[a.index]={path:[],impact:Infinity}
      }
      for(let j=live.length-1;j>=0;j--){
        const {a,body}=live[j],shot=flights[a.index],p=body.translation(),r=body.rotation()
        const age=shot.path.length/7*dt
        shot.path.push(p.x,p.y,p.z,r.x,r.y,r.z,r.w)
        if(age>.32&&shot.impact===Infinity&&body.linvel().y>-.94){
          shot.impact=a.release+age
          body.setLinearDamping(6)
          body.setAngularDamping(5)
        }
        if(age>1.65||age>.64&&body.linvel().y>-.015&&body.linvel().y<.015&&
           new V().copy(body.linvel()).lengthSq()<.00012&&new V().copy(body.angvel()).lengthSq()<.009){
          body.setBodyType(R.RigidBodyType.Fixed,false)
          live.splice(j,1)
        }
      }
      sim.step()
      t+=dt
    }
    return flights
  }finally{sim.free()}
}

const p2=new V(),q2=new Q()
export function thrown(shot:Toss,age:number,world:T.Matrix4,p:T.Vector3,q:T.Quaternion){
  const {path}=shot,u=Math.min(age*hz,path.length/7-1),k=Math.floor(u),j=k*7,l=Math.min(j+7,path.length-7)
  p.fromArray(path,j).lerp(p2.fromArray(path,l),u-k).applyMatrix4(world)
  q.fromArray(path,j+3).slerp(q2.fromArray(path,l+3),u-k).premultiply(q2.setFromRotationMatrix(world))
}
