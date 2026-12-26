import type {Group} from 'three'
import {BoxPreview} from './box-preview'
import {install} from './installation'
import {disposeGroup,type Aim,type Wall} from './world'
import {widthOf} from './plan'
import {covers,halfWidth,type Box} from './ports'
import {occupiedByFixture} from './house/renovation'
import type {XY} from './tracing'
import type {Work} from './work'

type SavedBox=Omit<Box,'wall'>&{wall:number}
type FitCheck={error:string,problem?:XY,fraction:number}
const fail=(error:string,problem?:XY,fraction=0):FitCheck=>({error,problem,fraction})

// The fitted case is 35 mm deep with a 3 mm allowance behind it. Probe
// the whole outline and back, including the small radiused corners.
function room(b:Box,finished:boolean):FitCheck{
  const {wall:w,back}=b,h=halfWidth(b)+.002
  if(Math.abs(b.x)+h>w.spec.width/2||b.y<.039||b.y+.039>w.spec.height)return fail('Keep the box inside the wall')
  const nx=Math.ceil(2*h/.003),ny=26
  let total=0,clear=0,problem:XY|undefined,closest=Infinity,reason=''
  for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++){
    const u=(2*i/nx-1)*h,v=(2*j/ny-1)*.039
    if(Math.hypot(Math.max(0,Math.abs(u)-h+.007),Math.max(0,Math.abs(v)-.032))>.00701)continue
    const x=b.x+u,y=b.y+v
    if(!back&&finished&&w.spec.id===1&&occupiedByFixture(x,y))return fail('Existing installation',{x,y})
    const grout=!back&&w.frontAt?.(x,y)
    const d=grout?0:w.body.contactDepth(x,y,back)
    total++
    if(d>=.038&&d<w.spec.depth-.0001){clear++;continue}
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
  private outline=new BoxPreview()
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
  private draft(hit:Aim):Box{
    const {x,y}=hit.local
    return {wall:hit.wall,back:hit.back,id:this.next,x,y,gang:this.gang}
  }
  private check(b:Box){
    const h=halfWidth(b),{work}=this
    if(this.items.some(a=>a.wall===b.wall&&a.back===b.back&&Math.abs(a.x-b.x)<halfWidth(a)+h+.004&&Math.abs(a.y-b.y)<.078))
      return fail('Another box occupies this recess')
    if(!b.back){
      for(const [i,o] of work.outlets.entries()){
        if(o.wall!==b.wall.spec.id)continue
        if(work.jobs[i].placed&&Math.abs(o.x-b.x)<h+widthOf(o)/2+.008&&Math.abs(o.y-b.y)<.082)return fail('Work order box here')
        if(work.jobs[i].pipe&&work.paths[i].some(p=>covers(b,p,.012)))return fail('Installed conduit here')
      }
    }
    const fixing=work.fixings.serialize().find(m=>m.wall===b.wall.spec.id&&(m.z< -b.wall.spec.depth/2)===b.back&&covers(b,m,.009))
    if(fixing)return fail('Wall fixing in the way',fixing)
    return room(b,!!work.world.plan.finished)
  }
  // The preview and commit sample the same physical face and box footprint.
  show(hit:Aim|null){
    this.over=hit?this.near(hit):undefined
    this.fraction=0;this.feedback=''
    if(!hit||this.over){
      if(this.over){
        const ports=this.work.pvc.used(this.over.id)
        this.feedback=this.over.gang+'G · '+(ports.length?ports.length+' connected · L for PVC':'Click to lift')
        this.fraction=1
      }
      this.outline.update(null,this.gang,false)
      return
    }
    const b=this.draft(hit),fit=this.check(b)
    const collision=fit.error?'':this.work.pvc.boxConflict(b)
    this.feedback=fit.error||collision||(this.work.pvc.endsAt(b).length?'Click to fit and connect PVC':'Click to fit · '+b.gang+'G')
    this.fraction=collision?0:fit.fraction
    this.outline.update(hit,b.gang,!fit.error&&!collision,fit.problem)
  }
  private rebuild(b:Box){
    const old=this.art.get(b.id)
    if(old)disposeGroup(old)
    const group=install({wall:b.wall.spec.id,x:b.x,y:b.y,gang:b.gang},{
      ports:this.work.pvc.used(b.id),placed:true,angle:0,mortar:0,wet:0,pipe:false,bent:false,cut:false,secured:false
    },b.wall.spec)
    if(b.back){group.rotation.y=Math.PI;group.position.z=-b.wall.spec.depth}
    b.wall.objects.add(group)
    this.art.set(b.id,group)
    const w=b.wall
    w.boxDepth=(x,y,back)=>this.items.some(a=>a.wall===w&&a.back===back&&covers(a,{x,y},.001))?-.003:Infinity
    b.wall.root.updateMatrixWorld(true)
  }
  refresh(ids:Set<number>){
    for(const b of this.items)if(ids.has(b.id))this.rebuild(b)
  }
  place(hit:Aim){
    const b=this.draft(hit),fit=this.check(b)
    if(fit.error)return fit.error
    const issue=this.work.pvc.boxConflict(b)
    if(issue)return issue
    const result=this.work.pvc.refit(b)
    if(result.error)return result.error
    this.next++;this.items.push(b);this.rebuild(b)
    this.show(hit)
    return b.gang+'G box seated · '+(result.count?result.count+' PVC connected':'L to connect PVC')
  }
  remove(hit:Aim){
    const b=this.near(hit)
    if(!b)return 'Aim at a fitted box'
    if(this.work.pvc.used(b.id).length)return 'Lift connected PVC first · L then R'
    this.work.pvc.forget(b)
    disposeGroup(this.art.get(b.id)!)
    this.items.splice(this.items.indexOf(b),1);this.art.delete(b.id)
    if(!this.items.some(a=>a.wall===b.wall))b.wall.boxDepth=undefined
    this.show(hit)
    return 'Box lifted · recess preserved'
  }
  save():SavedBox[]{return this.items.map(({wall,...b})=>({...b,wall:wall.spec.id}))}
  restore(saved:SavedBox[]=[]){
    this.show(null)
    for(const group of this.art.values())if(group.parent)disposeGroup(group)
    for(const b of this.items)b.wall.boxDepth=undefined
    this.art.clear();this.items=[];this.next=1
    if(!Array.isArray(saved))return
    for(const data of saved){
      const wall=this.work.world.walls.find(w=>w.spec.id===data?.wall)
      if(!wall||!Number.isSafeInteger(data.id)||data.id<1||this.art.has(data.id)||typeof data.back!=='boolean'||
         ![1,2].includes(data.gang)||!Number.isFinite(data.x)||!Number.isFinite(data.y))continue
      const b={...data,wall}
      if(this.check(b).error)continue
      this.items.push(b);this.next=Math.max(this.next,b.id+1);this.rebuild(b)
    }
  }
}
