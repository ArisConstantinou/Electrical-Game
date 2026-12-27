import * as T from 'three'
import {dbModel} from './db-model'
import {dbStencil,DBPreview} from './db-stencil'
import {dbBottom,dbHalf,dbOpening,dbPipe,dbPorts,dbRoom,dbSurvey,inDB,newSurvey,dbWidth,inletDepth,pipeSetback,
  type DBPosition,type DBSite,type DBSurvey} from './db-spec'
import {panelBed,panelSaddle} from './mortar'
import {finishPlaced,loosePipe} from './installation'
import {sprayCapacity,type SprayPaint} from './spray'
import type {Work} from './work'
import {disposeGroup,type Aim,type Wall} from './world'
import type {SprayJob} from './spray-orders'
import {occupiedByFixture} from './house/renovation'

type Progress={run:number,color:number,placed:boolean,bed:number,level:number,pipes:number,prepared:number}
export type SavedDB=DBPosition&Progress&{wall:number,ties?:number}
export type Cabinet=DBSite&Progress&{
  ties:number,survey:DBSurvey,root:T.Group,flying:boolean,settle:number,lift?:T.Mesh
}
export type DBStep={stage:number,x:number,y:number,required?:number,label:string}
const sides=[[-dbHalf,0,Math.PI/2],[dbHalf,0,-Math.PI/2],[0,dbBottom,0],[0,-dbBottom,Math.PI]]
const offset=(d:DBPosition,x:number)=>d.x+(d.back?-x:x)
const spaced=(d:Cabinet,x:number,y:number,back:boolean,pad:number)=>inDB(d,x,y,back,pad)
const initialAngle=.011

function attach(d:Cabinet){
  const m=dbModel()
  d.root.add(m)
  d.root.rotation.z=(1-d.level)*initialAngle
  d.placed=true
}
function bedSection(d:Cabinet,i:number){
  const [x,y,a]=sides[i],cos=Math.cos(a),sin=Math.sin(a)
  const read=(u:number,v:number)=>d.wall.body.contactDepth(offset(d,x+cos*u-sin*v),d.y+y+sin*u+cos*v,d.back)
  const mesh=panelBed(2*(i<2?dbBottom:dbHalf),127*d.run+41*i,read,i===3?dbPorts:[],inletDepth)
  mesh.position.set(x,y,0);mesh.rotation.z=a
  d.root.add(mesh)
  return mesh
}
// Leave the two bends clear and distribute the mortar along the straight run.
export const tieCount=(d:DBPosition)=>Math.max(1,Math.ceil((d.y-dbBottom-.36)/.53))
const tieHeight=(d:DBPosition,i:number)=>.14+(d.y-dbBottom-.36)*(1-(i+.5)/tieCount(d))
function addTie(d:Cabinet,index:number){
  const y=tieHeight(d,index)
  const read=(u:number,v:number)=>d.wall.body.contactDepth(offset(d,u),y+v,d.back)
  const mesh=panelSaddle(dbWidth,137*d.run+23*index,read,dbPorts,v=>pipeSetback(d.y-dbBottom-y-v))
  mesh.position.y=y-d.y
  d.root.add(mesh)
  return mesh
}
function addFeed(d:Cabinet,index:number,work:Work){
  const pipe=loosePipe(dbPipe(d,index),false,true)
  pipe.name='DB-01 · lower entry '+(index+1)
  finishPlaced(pipe,work.world)
  d.root.add(pipe)
}

// The player and apprentices operate on one physical installation. Paint is
// expendable. The measured position and state survive removal of the last dab.
export class Distribution{
  readonly items:Cabinet[]=[]
  readonly preview=new DBPreview()
  constructor(private work:Work){}
  find(run:number){return this.items.find(d=>d.run===run)}
  at(hit:Aim,margin=0){
    return this.items.find(d=>d.wall===hit.wall&&spaced(d,hit.local.x,hit.local.y,hit.back,margin))
  }
  occupies(wall:Wall,x:number,y:number,back:boolean,margin=0){
    return this.items.some(d=>d.wall===wall&&spaced(d,x,y,back,margin))
  }
  protectedAt(wall:Wall,x:number,y:number,back:boolean,pad=0){
    return this.items.some(d=>d.placed&&d.wall===wall&&d.back===back&&(
      Math.abs(x-d.x)<dbHalf+pad&&Math.abs(y-d.y)<dbBottom+pad||
      y<d.y-dbBottom&&dbPorts.some((u,k)=>(k<d.pipes||y>d.y-dbBottom-.04)&&Math.abs(x-offset(d,u))<.015+pad)))
  }
  get settling(){return this.items.some(d=>d.flying||d.settle>0)}
  tick(dt:number){
    for(const d of this.items)if(d.lift&&d.settle>0){
      d.settle=Math.max(0,d.settle-dt)
      const spread=1-T.MathUtils.smoothstep(d.settle,0,.49)
      d.lift.scale.x=.12+.88*spread
      if(!d.settle)d.lift=undefined
    }
  }
  save():SavedDB[]{
    return this.items.map(({run,wall,x,y,back,color,placed,bed,level,pipes,prepared,ties})=>
      ({run,wall:wall.spec.id,x,y,back,color,placed,bed,level,pipes,prepared,ties}))
  }
  eraseMark(run:number){
    const d=this.find(run)
    if(!d||d.placed)return false
    this.work.clearSprayRun(run)
    this.items.splice(this.items.indexOf(d),1)
    if(!this.items.some(c=>c.wall===d.wall))d.wall.dbDepth=undefined
    disposeGroup(d.root)
    return true
  }
  private create(wall:Wall,s:SavedDB){
    const root=new T.Group()
    root.name='DB-01 · '+s.run
    root.position.set(s.x,s.y,s.back?-wall.spec.depth:0)
    root.rotation.y=s.back?Math.PI:0
    wall.objects.add(root)
    const d:Cabinet={...s,ties:s.ties??(s.pipes===dbPorts.length?tieCount(s):0),root,wall,survey:newSurvey(),flying:false,settle:0}
    this.items.push(d)
    if(d.placed){
      attach(d)
      for(let i=0;i<d.bed;i++)bedSection(d,i)
      for(let i=0;i<d.pipes;i++)addFeed(d,i,this.work)
      for(let i=0;i<d.ties;i++)addTie(d,i)
    }
    wall.dbDepth=(x,y,b)=>this.protectedAt(wall,x,y,b,.001)?0:Infinity
    this.work.reserveSprayRun(s.run)
    return d
  }
  restore(data:SavedDB[]=[]){
    this.preview.hide()
    for(const d of this.items){
      d.wall.dbDepth=undefined
      if(d.root.parent)disposeGroup(d.root)
    }
    this.items.length=0
    for(const s of Array.isArray(data)?data:[]){
      const wall=this.work.world.walls.find(w=>w.spec.id===s?.wall)
      if(!wall||![s.x,s.y,s.color,s.level].every(Number.isFinite)||typeof s.placed!=='boolean'||typeof s.back!=='boolean'||
        !Number.isSafeInteger(s.run)||s.run<=0||this.find(s.run)||dbRoom(wall,s.x,s.y)||
        ![s.pipes,s.bed,s.prepared].every(n=>Number.isSafeInteger(n)&&n>=0)||
        s.bed>4||s.level<0||s.level>1||s.pipes>dbPorts.length||s.prepared>2||s.pipes===dbPorts.length&&s.prepared||
        s.ties!==undefined&&(!Number.isInteger(s.ties)||s.ties<0||s.ties>tieCount(s)||s.ties&&s.pipes!==dbPorts.length)||s.bed&&!s.placed||
        s.level&&s.bed!==4||(s.pipes||s.prepared)&&s.level!==1||
        this.occupies(wall,s.x,s.y,s.back,dbHalf))continue
      this.create(wall,s)
    }
  }
  issue(hit:Aim){
    const {wall,back,local:{x,y}}=hit,w=this.work
    const issue=dbRoom(wall,x,y)
    if(issue)return issue
    const test=(u:number,v:number,pad:number)=>inDB({x,y,back},u,v,back,pad)
    if(this.items.some(d=>d.wall===wall&&Math.abs(d.x-x)<dbHalf*2+.09))return 'Move clear of the other DB'
    if(w.boxes.items.some(b=>b.wall===wall&&test(b.x,b.y,.112)))return 'Box in the way'
    if(w.pvc.wallPaths(wall,back).some(path=>path.some(p=>test(p.x,p.y,.055))))return 'PVC in the way'
    if(w.fixings.serialize().some(f=>f.wall===wall.spec.id&&test(f.x,f.y,.05)))return 'Fixing in the way'
    if(w.paint.some(m=>m.id===wall.spec.id&&!!m.back===back&&test(m.x,m.y,.052)))return 'Clear earlier spray marks first'
    for(const [i,o] of w.outlets.entries()){
      if(o.wall!==wall.spec.id)continue
      if(w.jobs[i].placed&&test(o.x,o.y,.105)||w.jobs[i].pipe&&w.paths[i].some(p=>test(p.x,p.y,.05)))return 'Clear existing fittings'
    }
    if(!back&&w.world.plan.finished&&wall.spec.id===1)
      for(let u=-dbHalf;u<=dbHalf;u+=.02)for(let v=0;v<=y+dbBottom;v+=.02)
        if(occupiedByFixture(x+u,v))return 'Move clear of the existing installation'
    return ''
  }
  mark(hit:Aim,paint:SprayPaint,color:number){
    const issue=this.issue(hit)
    if(issue)return issue
    const run=paint.allocateRun(),marks=dbStencil(hit,color,run)
    if(!marks.length)return 'Mark a solid part of the wall'
    if(marks.length+paint.paint.length>sprayCapacity)return 'Finish earlier spray marks first'
    const {wall,back,local:{x,y}}=hit
    this.create(wall,{wall:wall.spec.id,run,x,y,back,color,placed:false,bed:0,level:0,pipes:0,prepared:0,ties:0})
    for(const dab of marks)paint.add(dab,wall)
    paint.commitRun(run)
    return ''
  }
  job(d:Cabinet):SprayJob{
    return {id:d.run,db:true,wall:d.wall.spec.id,back:d.back,color:d.color,owner:-1,points:[d.x,d.y],cursor:0}
  }
  complete(d:Cabinet){return d.pipes===dbPorts.length&&d.ties===tieCount(d)}
  progress(run:number){
    const d=this.find(run)
    if(!d)return 0
    if(!d.placed)return .60*d.survey.progress
    return .64+.02*d.bed+.04*d.level+.03*(d.pipes+d.prepared/3)+.06*d.ties/tieCount(d)
  }
  angle(d:Cabinet){return (1-d.level)*initialAngle}
  step(d:Cabinet):DBStep|string|undefined{
    const {x,y}=d
    if(!d.placed){
      const need=dbSurvey(d,d.survey)
      if(typeof need==='string')return need
      if(need)return {stage:0,...need,label:need.required>=dbOpening?'Chisel DB · 11 cm':'Open full-width lower chase'}
      return {x,y,stage:2,label:'Fit recessed DB-01'}
    }
    if(d.flying||d.settle)return 'Mortar settling'
    if(d.bed<4){
      const [u,v]=sides[d.bed]
      return {stage:3,x:offset(d,u),y:y+v,label:'Bed DB · '+(d.bed+1)+' / 4'}
    }
    if(d.level<1)return {x,y,stage:4,label:'Level DB-01'}
    if(this.complete(d))return
    if(d.pipes===dbPorts.length)return {stage:8,x,y:tieHeight(d,d.ties),label:'Secure PVC with mortar · '+(d.ties+1)+' / '+tieCount(d)}
    const stage=5+d.prepared
    return {stage,x:offset(d,dbPorts[d.pipes]),y:y-dbBottom-(stage===7?.19:.075),
      label:['Cut PVC','Bend PVC','Seat PVC in adapter'][d.prepared]+' · '+(d.pipes+1)+' / 6'}
  }
  apply(d:Cabinet,stage:number,source:()=>T.Vector3,dt=0){
    const w=this.work,next=this.step(d)
    if(typeof next==='string')return next
    if(!next||next.stage!==stage)return ''
    if(stage===2){
      attach(d);w.fx('box')
    }else if(stage===3||stage===8){
      if(w.world.station.servings<=(w.casting&&w.loaded?1:0))return 'Mix mortar and refill the pail'
      const target=d.root.localToWorld(stage===8?new T.Vector3(0,next.y-d.y,-.014):
        new T.Vector3(sides[d.bed][0]*1.04,sides[d.bed][1]*1.08,-.004))
      const face=new T.Vector3(0,0,1).transformDirection(d.root.matrixWorld)
      w.world.station.servings--
      d.flying=true
      w.throws.launch(source().clone(),target,1,0,()=>{
        if(!this.items.includes(d))return
        d.flying=false;d.settle=.49
        d.lift=stage===8?addTie(d,d.ties++):bedSection(d,d.bed++)
        if(this.complete(d))w.clearSprayRun(d.run)
        d.lift.scale.x=.12
        w.throws.splash(target,face,12,1);w.fx('trowel')
      })
    }else if(stage===4){
      d.level=Math.min(1,d.level+dt/.82)
      d.root.rotation.z=this.angle(d)
      if(d.level===1)w.fx('level')
    }else if(stage===5||stage===6){
      d.prepared++
      w.fx(stage===5?'cutter':'spring')
    }else if(stage===7){
      addFeed(d,d.pipes++,w)
      d.prepared=0
      w.fx('spring')
    }
    return ''
  }
}
