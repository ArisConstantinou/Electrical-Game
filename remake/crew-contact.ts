import {Matrix4,Vector3,type Object3D} from 'three'
import {contactTolerance} from './contact'
import {forecastEdge,redirectImpact} from './impact'
import type {Aim} from './world'

// Sample the actual SDS child, including the slide, indexed roll and width.
// Each apprentice has an independent set of scratch vectors. The wall can
// change between the approach, the displayed impact frame and damage.
export class CrewContact {
  private toWall=new Matrix4()
  private sample=new Vector3()
  private surface=new Vector3()
  private shift=new Vector3()
  private follow=new Vector3()
  private render=false
  private blade:Object3D
  private point:Object3D

  constructor(private hammer:Object3D){
    this.blade=hammer.getObjectByName('Flared cutting edge')!
    this.point=hammer.getObjectByName('Point chisel')!
  }

  // A fracture can expose a deeper rib before the next order is picked.
  // Let the hands follow it during recovery, within one short feed stroke.
  // A through-hole provides no bearing surface and cannot trigger a hit.
  afterImpact(hit:Aim){
    const {wall,back,local:p}=hit
    const cover=back?0:wall.frontAt?.(p.x,p.y)??0
    const depth=cover>0?-cover:wall.body.contactDepth(p.x,p.y,back)
    const start=back?wall.spec.depth+p.z:-p.z
    const end=Math.min(start+.045,Number.isFinite(depth)?depth:start)
    return this.follow.set(p.x,p.y,back?end-wall.spec.depth:-end).applyMatrix4(wall.root.matrixWorld)
  }

  private gap({wall,back}:Aim){
    const edge=this.point.visible?this.point:this.blade
    if(!this.hammer.parent||!this.hammer.visible||!edge.visible||!edge.parent?.visible)return Infinity
    edge.updateWorldMatrix(true,false)
    this.toWall.copy(wall.root.matrixWorld).invert().multiply(edge.matrixWorld)
    let nearest=Infinity
    // Visit the centre first so equal-height cuts stay on the mark.
    for(let i=0,n=this.point.visible?0:12;i<=n;i++){
      const offset=(i%2?1:-1)*Math.ceil(i/2)*.025/6
      const p=this.sample.set(offset,0,0).applyMatrix4(this.toWall)
      if(Math.abs(p.x)>wall.spec.width/2||p.y<0||p.y>wall.spec.height)continue
      const cover=back?0:wall.frontAt?.(p.x,p.y)??0
      const d=cover>0?-cover:wall.body.contactDepth(p.x,p.y,back)
      if(!Number.isFinite(d)||d>=wall.spec.depth)continue
      const z=back?d-wall.spec.depth:-d
      const gap=back?z-p.z:p.z-z
      if(gap<nearest-1e-8){
        nearest=gap
        this.surface.set(p.x,p.y,z)
        this.render=cover>0
      }
    }
    return nearest
  }

  // Move the entire tool before solving either wrist. A high edge can stop
  // the feed, but a newly opened void must never pull the tool forward.
  seat(hit:Aim,inv:Matrix4,clearance:number){
    const gap=this.gap(hit)
    if(!this.point.visible&&!this.render&&Number.isFinite(gap))forecastEdge(hit.local,this.surface)
    if(gap>=clearance)return
    this.shift.set(0,0,hit.back?-1:1).transformDirection(hit.wall.root.matrixWorld).transformDirection(inv)
    this.hammer.position.addScaledVector(this.shift,clearance-gap)
  }

  strike(hit:Aim):Aim|null{
    const gap=this.gap(hit)
    if(gap<-.0001||gap>contactTolerance)return null
    // The displayed cutting edge determines the blow, including raised
    // corners. Carry over candidate meshes, never the predicted position.
    if(this.surface.distanceToSquared(hit.local)<1e-14&&this.render===!!hit.render)return hit
    const local=this.surface.clone()
    if(!this.render)redirectImpact(hit.local,local)
    const world=local.clone().applyMatrix4(hit.wall.root.matrixWorld)
    return {...hit,local,world,render:this.render}
  }
}
