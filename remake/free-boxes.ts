import {Vector3,type Group} from 'three'
import {BoxPreview} from './box-preview'
import {finishPlaced,install} from './installation'
import {bedding} from './mortar'
import {Film} from './slurry'
import {disposeGroup,type Aim,type Wall} from './world'
import {widthOf} from './plan'
import {covers,halfWidth,joined,jointGap,sideBit,type Box} from './ports'
import {occupiedByFixture} from './house/renovation'
import type {XY} from './tracing'
import type {Work} from './work'

type SavedBox=Omit<Box,'wall'>&{wall:number,film?:number[]}
type Bed={box:Box,mesh:ReturnType<typeof bedding>,ports:string,film?:Film,flying:boolean,age:number,refit?:string[]}
type FitCheck={error:string,problem?:XY,fraction:number}
const fail=(error:string,problem?:XY,fraction=0):FitCheck=>({error,problem,fraction})

// The fitted case is 35 mm deep with a 3 mm allowance behind it. Probe
// the whole outline and back, including the small radiused corners.
function room(b:Box,finished:boolean,crew:boolean):FitCheck{
  const {wall:w,back}=b,h=halfWidth(b)+.002
  if(Math.abs(b.x)+h>w.spec.width/2||b.y<.039||b.y+.039>w.spec.height)return fail('Keep the box inside the wall')
  const nx=Math.ceil(2*h/.003),ny=26
  let total=0,clear=0,problem:XY|undefined,closest=Infinity,reason=''
  for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++){
    const u=(2*i/nx-1)*h,v=(2*j/ny-1)*.039
    if(Math.hypot(Math.max(0,Math.abs(u)-h+.007),Math.max(0,Math.abs(v)-.032))>.00701)continue
    const x=b.x+u,y=b.y+v
    if(!back&&finished&&w.spec.id===1&&occupiedByFixture(x,y))return fail('Existing installation',crew?undefined:{x,y})
    const grout=!back&&w.frontAt?.(x,y)
    const d=grout?0:w.body.contactDepth(x,y,back)
    total++
    if(d>=.038&&d<w.spec.depth-.0001){clear++;continue}
    if(crew&&(!Number.isFinite(d)||d>=w.spec.depth-.0001))return fail('No backing')
    const score=u*u+v*v
    if(score>=closest)continue
    closest=score;problem={x,y}
    reason=grout?'Chip away the render':!Number.isFinite(d)||d>=w.spec.depth-.0001?'No backing':'Chisel to 38 mm'
  }
  return problem?fail(reason+' · '+Math.floor(100*clear/total)+'% clear',problem,clear/total):{error:'',fraction:1}
}

export class FreeBoxes{
  items:Box[]=[]
  gang:1|2=1
  private next=1
  private art=new Map<number,Group>()
  private beds=new Map<number,Bed>()
  private outline=new BoxPreview()
  prepareOutline(){return this.outline.prepare()}
  feedback=''
  fraction=0
  over?:Box
  constructor(private work:Work){}
  near(hit:Aim,pad=0){
    return this.items.find(b=>b.wall===hit.wall&&b.back===hit.back&&covers(b,hit.local,pad))
  }
  clashes(wall:Wall,path:XY[]){
    return this.items.some(b=>b.wall===wall&&!b.back&&path.some(p=>covers(b,p,.012)))
  }
  touches(wall:Wall,p:XY,h:number){
    return this.items.some(b=>b.wall===wall&&!b.back&&Math.abs(p.x-b.x)<h+halfWidth(b)+.004&&Math.abs(p.y-b.y)<.078)
  }
  private draft(hit:Aim,gang=this.gang,snap=false):Box{
    const {x,y}=hit.local
    const b:Box={wall:hit.wall,back:hit.back,id:this.next,x,y,gang}
    if(!snap)return b
    let best=.024
    for(const a of this.items){
      if(a.wall!==b.wall||a.back!==b.back||a.angle)continue
      const centre=a.x+Math.sign(x-a.x)*(halfWidth(a)+halfWidth(b)+jointGap)
      const error=Math.hypot(x-centre,y-a.y)
      if(error<best){best=error;b.x=centre;b.y=a.y}
    }
    return b
  }
  // Derived on placement, removal and restore. Never trust a saved port mask.
  private couple(b:Box){
    let mask=0
    for(const a of this.items)if(joined(a,b))mask|=sideBit(b,a.x-b.x)
    b.coupled=mask||undefined
  }
  private fitCouplers(b:Box):FitCheck|undefined{
    const pvc=this.work.pvc
    for(const a of this.items){
      if(a.wall!==b.wall||a.back!==b.back||Math.abs(a.y-b.y)>.074)continue
      const gap=Math.abs(a.x-b.x)-halfWidth(a)-halfWidth(b)
      if(gap>=.028)continue
      if(!joined(a,b)||a.angle||b.angle)return fail('Align the side sockets or leave 28 mm')
      const side=sideBit(a,b.x-a.x)===2?'R':'L'
      if([...pvc.used(a.id),...(pvc.reserved?.(a.id)??[])].some(port=>port.startsWith(side)))
        return fail('Side socket already in use')
      const sign=Math.sign(b.x-a.x)
      for(const dy of [-.017,.017])for(let i=1;i<8;i++)for(const v of [-.008,0,.008]){
        const x=a.x+sign*(halfWidth(a)+i*.002),y=b.y+dy+v
        if(!b.back&&b.wall.frontAt?.(x,y)||b.wall.body.contactDepth(x,y,b.back)<.030)
          return fail('Clear both side sockets',{x,y})
      }
    }
    this.couple(b)
  }
  private check(b:Box,crew=false){
    const h=halfWidth(b),{work}=this
    if(work.db?.occupies(b.wall,b.x,b.y,b.back,h+.015))return fail('DB-01 in the way')
    if(this.items.some(a=>a.wall===b.wall&&a.back===b.back&&Math.abs(a.x-b.x)<halfWidth(a)+h+.004&&Math.abs(a.y-b.y)<.078))
      return fail('Another box occupies this recess')
    const blocked=this.fitCouplers(b)
    if(blocked)return blocked
    if(!b.back){
      for(const [i,o] of work.outlets.entries()){
        if(o.wall!==b.wall.spec.id)continue
        if(work.jobs[i].placed&&Math.abs(o.x-b.x)<h+widthOf(o)/2+.008&&Math.abs(o.y-b.y)<.082)return fail('Work order box here')
        if(work.jobs[i].pipe&&work.paths[i].some(p=>covers(b,p,.012)))return fail('Installed conduit here')
      }
    }
    const fixing=work.fixings.serialize().find(m=>m.wall===b.wall.spec.id&&(m.z< -b.wall.spec.depth/2)===b.back&&covers(b,m,.009))
    if(fixing)return fail('Wall fixing in the way',crew?undefined:fixing)
    return room(b,!!work.world.plan.finished,crew)
  }
  // The preview and commit sample the same physical face and box footprint.
  show(hit:Aim|null){
    this.over=hit?this.near(hit):undefined
    this.fraction=0;this.feedback=''
    if(!hit||this.over){
      if(this.over){
        const ports=this.work.pvc.used(this.over.id)
        this.feedback=this.over.gang+'G · '+(this.over.coupled?'Joined · ':'')+(ports.length?ports.length+' connected · L for PVC':'Click to lift')
        this.fraction=1
      }
      this.outline.update(null,this.gang,false)
      return
    }
    const b=this.draft(hit,this.gang,true),fit=this.check(b)
    const collision=fit.error?'':this.work.pvc.boxConflict(b)
    this.feedback=fit.error||collision||(b.coupled?'Join '+b.gang+'G · 20 / 16 mm':this.work.pvc.endsAt(b).length?'Click to fit and connect PVC':'Click to fit · '+b.gang+'G')
    this.fraction=collision?0:fit.fraction
    this.outline.update({...hit,local:new Vector3(b.x,b.y,hit.local.z)},b.gang,!fit.error&&!collision,fit.problem)
  }
  private rebuild(b:Box){
    const old=this.art.get(b.id)
    if(old)disposeGroup(old)
    const ports=this.work.pvc.used(b.id)
    const group=install({wall:b.wall.spec.id,x:b.x,y:b.y,gang:b.gang},{
      ports,placed:true,angle:b.angle??0,mortar:b.mortar??0,wet:0,pipe:false,bent:false,cut:false,secured:false
    },b.wall.spec)
    if(b.back){group.rotation.y=Math.PI;group.position.z=-b.wall.spec.depth}
    finishPlaced(group,this.work.world)
    b.wall.objects.add(group)
    this.art.set(b.id,group)
    const bed=this.beds.get(b.id)
    if(bed){
      if(this.crewApplying(b.id))bed.refit=bed.ports===ports.join(',')?undefined:ports
      else if(bed.ports!==ports.join(','))this.makeBed(b,ports)
    }
    const w=b.wall
    w.boxDepth=(x,y,back)=>this.items.some(a=>a.wall===w&&a.back===back&&covers(a,{x,y},.001))?-.003:Infinity
    b.wall.root.updateMatrixWorld(true)
  }
  refresh(ids:Set<number>){
    for(const b of this.items)if(ids.has(b.id))this.rebuild(b)
  }
  // Only yield a hammer target for material that can actually be removed.
  // A through-hole or an installed fitting needs a different intervention.
  inspectCrew(hit:Aim,gang:1|2):FitCheck{
    const b=this.draft(hit,gang),issue=this.work.pvc.boxConflict(b)
    if(issue)return fail(issue)
    return this.check(b,true)
  }
  private fitBox(b:Box):{box?:Box,error:string,count?:number}{
    const fit=this.check(b)
    if(fit.error)return {error:fit.error}
    const issue=this.work.pvc.boxConflict(b)
    if(issue)return {error:issue}
    const result=this.work.pvc.refit(b)
    if(result.error)return {error:result.error}
    this.next++;this.items.push(b);this.rebuild(b)
    for(const a of this.items)if(joined(a,b))this.couple(a)
    return {box:b,error:'',count:result.count}
  }
  place(hit:Aim){
    const b=this.draft(hit,this.gang,true),result=this.fitBox(b)
    if(result.error)return result.error
    this.show(hit)
    if(b.coupled)return b.gang+'G joined · 20 / 16 mm'
    return b.gang+'G box seated · '+(result.count?result.count+' PVC connected':'L to connect PVC')
  }
  seatCrew(hit:Aim,gang:1|2,joined=false){
    const b=this.draft(hit,gang)
    b.angle=joined?0:b.id%2?.059:-.059;b.mortar=0;b.levelled=false
    return this.fitBox(b)
  }
  private makeBed(b:Box,ports:string[],record?:number[]){
    const old=this.beds.get(b.id)
    if(old)disposeGroup(old.mesh)
    const {wall:w,x,y,back}=b
    // Sample the face in the box frame. Its local +X points towards the
    // wall's -X on the back, as on the case moulding and the PVC ports.
    const read=(u:number,v:number)=>{
      const a=back?2*x-u:u
      if(!back&&w.frontAt?.(a,v))return 0
      return Math.min(w.spec.depth,w.body.contactDepth(a,v,back))
    }
    const mesh=bedding({wall:w.spec.id,x,y,gang:b.gang},read,ports,b.coupled)
    mesh.position.set(x,y,back?-w.spec.depth:0)
    mesh.rotation.set(0,back?Math.PI:0,b.angle??0)
    w.objects.add(mesh)
    const film=b.mortar===1?undefined:new Film(mesh,(u,v)=>read(x+u,y+v),b.mortar??0,record)
    const bed:Bed={box:b,mesh,ports:ports.join(','),film,flying:false,age:0}
    this.beds.set(b.id,bed)
    return bed
  }
  crewApplying(id:number){
    const bed=this.beds.get(id)
    return !!(bed?.flying||bed?.film?.applying)
  }
  get settling(){
    for(const bed of this.beds.values())if(bed.flying||bed.film?.applying)return true
    return false
  }
  bedCrew(id:number,from:Vector3){
    const b=this.items.find(a=>a.id===id),w=this.work
    if(!b||b.mortar===1||this.crewApplying(id)||w.world.station.servings<=(w.casting&&w.loaded?1:0))return false
    const bed=this.beds.get(id)??this.makeBed(b,w.pvc.used(id))
    const film=bed.film
    if(!film)return false
    const p=film.aim(((b.mortar??0)<.5?-1:1)*(halfWidth(b)+.01),0)
    const to=bed.mesh.localToWorld(p.clone())
    const normal=new Vector3(0,0,1).transformDirection(bed.mesh.matrixWorld)
    w.world.station.servings--
    bed.flying=true
    w.throws.launch(from.clone(),to,1,0,()=>{
      if(this.beds.get(id)!==bed)return
      bed.flying=false;bed.age=0
      w.fx('trowel')
      w.throws.splash(to,normal,12,1)
      film.deposit(p.x,p.y,.5,1,0)
    })
    return true
  }
  tickCrew(dt:number){
    for(const bed of this.beds.values()){
      const film=bed.film
      if(!film)continue
      film.tick(dt)
      // Round the settled half-load to account for quantised film snapshots.
      bed.box.mortar=Math.abs(film.fraction-.5)<.0001?.5:film.fraction
      bed.age+=dt
      if(bed.refit&&!bed.flying&&!film.applying)this.makeBed(bed.box,bed.refit)
      // Fully cured geometry no longer needs the simulation buffers.
      if(film.fraction===1&&!film.moving&&bed.age>14)bed.film=undefined
    }
  }
  levelCrew(id:number,dt:number){
    const b=this.items.find(a=>a.id===id)
    if(!b||b.mortar!==1||this.crewApplying(id))return false
    if(b.levelled)return true
    const previous=b.angle??0
    b.angle=Math.sign(previous)*Math.max(0,Math.abs(previous)-dt*.095)
    if(Math.abs(b.angle)<.003){b.angle=0;b.levelled=true}
    for(const child of this.art.get(id)!.children)child.rotation.z=b.angle
    const bed=this.beds.get(id)
    if(bed)bed.mesh.rotation.z=b.angle
    return !!b.levelled
  }
  remove(hit:Aim){
    const b=this.near(hit)
    if(!b)return 'Aim at a fitted box'
    if(this.crewApplying(b.id))return 'Wait for the mortar to settle'
    if(this.work.pvc.reserved?.(b.id).length)return 'Recall the apprentice before lifting this box'
    if(this.work.pvc.used(b.id).length)return 'Lift connected PVC first · L then R'
    this.work.pvc.forget(b)
    disposeGroup(this.art.get(b.id)!)
    const bed=this.beds.get(b.id)
    if(bed){disposeGroup(bed.mesh);this.beds.delete(b.id)}
    this.items.splice(this.items.indexOf(b),1);this.art.delete(b.id)
    for(const a of this.items)if(joined(a,b))this.couple(a)
    if(!this.items.some(a=>a.wall===b.wall))b.wall.boxDepth=undefined
    this.show(hit)
    return 'Box lifted · recess preserved'
  }
  save():SavedBox[]{
    return this.items.map(({wall,coupled:_,...b})=>{
      const film=b.mortar&&b.mortar<1?this.beds.get(b.id)?.film?.save():undefined
      return {...b,wall:wall.spec.id,...(film?{film}:{})}
    })
  }
  restore(saved:SavedBox[]=[]){
    this.show(null)
    for(const group of this.art.values())if(group.parent)disposeGroup(group)
    for(const bed of this.beds.values())if(bed.mesh.parent)disposeGroup(bed.mesh)
    this.beds.clear()
    for(const b of this.items)b.wall.boxDepth=undefined
    this.art.clear();this.items=[];this.next=1
    if(!Array.isArray(saved))return
    const beds:{box:Box,record?:number[]}[]=[]
    for(const data of saved){
      const wall=this.work.world.walls.find(w=>w.spec.id===data?.wall)
      if(!wall||!Number.isSafeInteger(data.id)||data.id<1||this.art.has(data.id)||typeof data.back!=='boolean'||
         ![1,2].includes(data.gang)||!Number.isFinite(data.x)||!Number.isFinite(data.y))continue
      const {film,...rest}=data
      const b={...rest,wall}
      if(b.angle!==undefined&&(!Number.isFinite(b.angle)||Math.abs(b.angle)>.06))continue
      if(b.mortar!==undefined&&(!Number.isFinite(b.mortar)||b.mortar<0||b.mortar>1))continue
      if(this.check(b).error)continue
      this.items.push(b);for(const a of this.items)if(joined(a,b))this.couple(a)
      this.next=Math.max(this.next,b.id+1);this.rebuild(b)
      if(b.mortar)beds.push({box:b,record:Array.isArray(film)&&film.every(Number.isFinite)?film:undefined})
    }
    for(const {box,record} of beds)this.makeBed(box,this.work.pvc.used(box.id),record)
  }
}
