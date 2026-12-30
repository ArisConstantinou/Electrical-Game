import * as T from 'three'
import {cutList,cutMessage} from './pvc-stock'
import { World, Aim, disposeGroup } from './world'
import { clamp, Outlet, widthOf } from './plan'
import { Fit, finishPlaced, install, saddles } from './installation'
import {bedding} from './mortar'
import {Film,Throws} from './slurry'
import type {Strike} from './fracture'
import {HammerContact} from './contact'
import {redirectImpact} from './impact'
import {Fixings} from './fixings'
import {FreePVC} from './free-pvc'
import {Distribution,type Cabinet} from './distribution'
import {dbBottom,dbRequired} from './db-spec'
import {FreeBoxes} from './free-boxes'
import {BoxPreview} from './box-preview'
import {SprayPaint,type Stroke} from './spray'
import { pipeZ, route, surveyGrid, readSurvey, distanceToRun, supportSpans } from './route'
export const tools=[
  ['spring','Spring','Bend and seat PVC'],['cutter','Cutter','Cut conduit to length'],['spray','Spray','Mark a surface'],
  ['hammer','Hammer','Break masonry anywhere in reach'],['box','Box','R · 1G / 2G · align beside a box to join'],['level','Level','Correct the angle'],
  ['trowel','Trowel','Hold and release in green'],['hose','Hose','Spray surfaces and crew'],['tape','Measure','Select two points'],
  ['drill','Drill','Bore a pilot hole'],['driver','Driver','Secure a wall fixing'],['shovel','Shovel','Dig soil, aim a throw or load the mixer'],
  ['grinder','Grinder','Cut a narrow chase'],['pvc','PVC','3 m stock · fit PVC to your chase'],
  ['mason','Mason','Brick hammer · R flips the chisel and square face']
]
export const keys=['1','2','3','4','5','6','7','8','9','0','V','B','G','L','O']
export type Job=Fit & {marked:boolean,levelled:boolean}
export const emptyJob=():Job=>({marked:false,placed:false,angle:0,mortar:0,wet:0,pipe:false,bent:false,cut:false,secured:false,levelled:false})
export type {Stroke}
export function completion(job:Job,fit:number,chase:number){
  if(fit<1)return fit
  if(chase<1)return 1+chase
  if(!job.placed)return 2
  if(job.mortar<1)return 3+job.mortar
  if(!job.levelled)return 4
  return job.secured?9:job.pipe?8:job.bent?7:job.cut?6:5
}
export const steps=[
  ['hammer','Open the recess','Break any brick. H shows the plan. T aims once.'],
  ['hammer','Chisel the PVC chase','Move the bit along the route. H toggles guides.'],
  ['box','Dry-fit the box','Move closer. Press the box into the opening.'],
  ['trowel','Pack the edges','Hold, then release in green. Fill all four sides.'],
  ['level','Level the box','Hold the level until the bubble settles.'],
  ['cutter','Cut the conduit','Use the cutter beside the knockout.'],
  ['spring','Form the bend','Hold to match the bend to the channel.'],
  ['spring','Seat PVC in the chase','Release and press again to insert the pipe.'],
  ['trowel','Bed the conduit','Aim up the chase. Apply mortar over the recessed run.'],
  ['','Ready for inspection','All fittings installed.']
]
export function sampleOpening(o:Outlet,depth:(x:number,y:number)=>number){
  const half=widthOf(o)/2+.002,hy=.039
  const nx=Math.ceil(2*half/.0045),ny=Math.ceil(2*hy/.0045)
  let n=0,clear=0,min=Infinity
  let next={x:o.x,y:o.y},best=Infinity
  for(let i=0;i<=nx;i++)for(let j=0;j<=ny;j++){
    const dx=(2*i/nx-1)*half,dy=(2*j/ny-1)*hy
    const d=depth(o.x+dx,o.y+dy)
    min=Math.min(min,d);n++
    if(d>=.038)clear++
    else{
      const score=dx*dx+dy*dy
      if(score<best){best=score;next={x:o.x+dx,y:o.y+dy}}
    }
  }
  return {fraction:clear/n,min,next}
}
function line(points:T.Vector3[],color:number,opacity=1){
  const l=new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color,transparent:true,opacity,depthWrite:false}))
  l.raycast=()=>{};return l
}
const v=(x:number,y:number,z=0)=>new T.Vector3(x,y,z)
export class Work{
  jobs:Job[]=[];art:T.Group[]=[];guides=new T.Group()
  private markings=new SprayPaint()
  // The planner draws on its own overlay. Auto-assignment, saves and live
  // work only see committed paint, even if an existing job finishes nearby.
  draftPen?:SprayPaint
  private get pen(){return this.draftPen??this.markings}
  allocateSprayRun(){return this.markings.allocateRun()}
  get marks(){return this.markings.root}
  get paint():Stroke[]{return this.markings.paint}
  get markRevision(){return this.markings.revision}
  sprayMode:0|1|2|3=0
  private sprayOutline=new BoxPreview()
  releasedSprays(){return this.markings.takeReleased()}
  reserveSprayRun(id:number){this.markings.reserve(id)}
  clearSprayRun(id:number){this.markings.clearRun(id)}
  private opening:ReturnType<typeof sampleOpening>[]=[]
  fixings=new Fixings()
  boxes=new FreeBoxes(this)
  pvc=new FreePVC(this)
  db=new Distribution(this)
  get dbTarget(){
    if(!this.contact||!this.db.items.length)return
    const d=this.db.at(this.contact,.024)
    if(d&&(this.contact.local.y>=d.y-dbBottom-(d.placed?.33:.035)||
      this.tool==='trowel'&&d.pipes===6&&!this.db.complete(d)))return d
  }
  private ordered=false
  private customSize=false
  get freeBox(){return this.tool==='box'&&this.aimed<0&&!this.dbTarget}
  get boxGang(){return this.freeBox?this.boxes.over?.gang??this.boxes.gang:this.outlets[this.aimed>=0?this.aimed:this.selected].gang}
  changeBox(){
    const gang=this.boxGang===1?2:1
    this.ordered=false;this.customSize=true;this.aimed=-1;this.boxes.gang=gang
    return gang+'G · click inside your recess'
  }
  get freePipe(){
    return this.tool==='pvc'||(this.tool==='spring'&&(this.aimed<0||!!this.pvc.start))
  }
  throws=new Throws()
  strikeTime=-1
  poll=false
  // At 60 Hz the head meets the wall on frame 14. Hold that frame until
  // both the glove clearance pass and gameplay have sampled the same tip.
  swing(dt:number,pressed:boolean){
    if(this.strikeTime===.225)this.strikeTime+=dt
    else if(this.strikeTime>=0){
      const next=this.strikeTime+dt
      this.strikeTime=this.strikeTime<.225&&next>=.225?.225:next>=.49?-1:next
    }
    // A quick click during the equip animation still lands after it.
    if(this.strikeTime<0&&pressed&&this.cooldown<=.225)this.strikeTime=0
  }
  hammer=new HammerContact()
  beds=new Map<number,Film>()
  supports=new Map<number,Film[]>()
  private pouring=-1
  private toss:(()=>void)|null=null
  flick=-1
  windup=0
  get loaded(){return this.world.station.servings>0&&(!this.casting||!!this.toss)}
  // Sample the blade after IK, at the apex of the upward wrist snap.
  afterPose(){
    if(!this.toss||this.flick<.145)return
    const release=this.toss
    this.toss=null
    release()
  }
  private washDelay=0
  paths:T.Vector3[][]=[];runs:ReturnType<typeof readSurvey>[]=[]
  private grids:{coarse:ReturnType<typeof surveyGrid>,fine?:ReturnType<typeof surveyGrid>}[]=[]
  private tape:T.Vector3|null=null; private ruler=new T.Group()
  private measured=''
  selected=0;removed=0;guided=false;blade=.05;roll=0;tilt=0;pointed=false
  spray=0xf75722; pulse=0;charge=0;held=0;cooldown=0;repeat=0;working=false;tool='hammer'
  atStation=false;holdStopped=false;
  cutPipe=false
  bendPipe=0
  private drilling?:{wall:Aim['wall'],back:boolean,x:number,y:number,time:number}
  contact:Aim|null=null; reach='';fit=0;aimed=-1
  constructor(public world:World,public report:(msg:string)=>void,public fx:(s:string)=>void){
    world.scene.add(this.guides,this.marks,this.ruler,this.throws.root)
    this.reset()
  }
  get outlets(){return this.world.plan.outlets}
  get active(){return this.jobs[this.selected]}
  progress(i:number){return completion(this.jobs[i],this.opening[i].fraction,this.runs[i].fraction)}
  get stage(){
    if(this.pouring===this.selected&&!this.active.pipe)return 3
    return Math.floor(this.progress(this.selected))
  }
  get total(){return this.jobs.reduce((n,_,i)=>n+this.progress(i),0)/(9*this.jobs.length)}
  get done(){return this.jobs.every((j,i)=>j.cut&&j.pipe&&j.bent&&this.progress(i)===9)}
  wall(o:Outlet){return this.world.walls.find(w=>w.spec.id===o.wall)!}
  reset(jobs?:Job[],strokes:Stroke[]=[],removed=0,films?:(number[]|null)[]){
    this.contact=null;this.aimed=-1;this.ordered=this.customSize=false;this.db.restore();this.boxes.restore();this.pvc.restore([],true)
    this.toss=null;this.flick=-1;this.throws.clear();this.throws.contacts=this.world.physics?.frame();this.crewPours.clear();this.beds.clear();this.supports.clear();this.pouring=-1
    this.forecast=undefined;this.forecastAge=0
    this.cancel();this.repeat=0;this.selected=0;this.removed=removed
    this.jobs=jobs?structuredClone(jobs):this.outlets.map(emptyJob)
    this.art=[]
    for(const g of [this.guides,this.ruler])while(g.children.length)disposeGroup(g.children[0])
    this.tape=null;this.measured='';this.opening=[]
    this.paths=this.outlets.map(o=>route(o,this.wall(o).spec));this.runs=[]
    this.grids=this.paths.map(path=>({coarse:surveyGrid(path)}))
    this.outlets.forEach((_,i)=>{
      this.inspect(i)
      const j=this.jobs[i]
      if(j.pipe&&this.runs[i].fraction<1){
        j.pipe=j.secured=false
        this.report('Clear the last high spot before reseating the PVC')
      }
      this.refresh(i)
      if(j.mortar>0)this.bed(i,films?.[i]??undefined)
      if(j.secured&&this.dabs(i).length!==3)j.pipe=j.secured=false
    })
    this.markings.restore(strokes,this.world.walls)
    this.sprayMode=0;this.sprayOutline.update(null,1,false)
    this.advance();this.drawGuide()
  }
  inspect(i:number){
    const o=this.outlets[i],w=this.wall(o)
    const read=(x:number,y:number)=>w.body.surveyDepth?.(x,y)??w.body.depthAt(x,y)
    this.opening[i]=sampleOpening(o,read)
    const grids=this.grids[i]
    const scan=(grid:ReturnType<typeof surveyGrid>)=>readSurvey(grid,read,w.body.surveyPath?.(grid.points))
    const test=scan(grids.coarse)
    this.runs[i]=test.fraction===1?scan(grids.fine??=surveyGrid(this.paths[i],true)):test
  }
  refresh(i:number){
    const o=this.outlets[i],w=this.wall(o)
    if(this.art[i])disposeGroup(this.art[i])
    this.art[i]=install(o,{...this.jobs[i],ports:this.pvc.used(-i-1)},w.spec,w)
    finishPlaced(this.art[i],this.world)
    w.objects.add(this.art[i]);w.root.updateMatrixWorld(true)
  }
  private bed(i:number,record?:number[]){
    let film=this.beds.get(i)
    if(!film){
      const o=this.outlets[i],w=this.wall(o),j=this.jobs[i]
      const read=(x:number,y:number)=>w.body.depthAt(x,y)
      const mesh=bedding(o,read)
      mesh.position.set(o.x,o.y,0)
      mesh.rotation.z=j.angle
      w.objects.add(mesh)
      film=new Film(mesh,(x,y)=>read(x+o.x,y+o.y),j.mortar,record)
      this.beds.set(i,film)
    }
    return film
  }
  private dabs(i:number){
    const old=this.supports.get(i)
    if(old)return old
    const o=this.outlets[i],w=this.wall(o)
    const spans=supportSpans(this.paths[i],(x,y)=>w.body.depthAt(x,y),w.spec.depth)
    if(spans.some(s=>!s.back&&s.sides.every(x=>!x)))return []
    const films=saddles(o,w.spec,spans.map(s=>s.sides)).map(mesh=>{
      mesh.position.set(o.x,o.y,0)
      w.objects.add(mesh)
      return new Film(mesh,(x,y)=>{
        const d=distanceToRun({x:x+o.x,y:y+o.y},this.paths[i])
        if(d<=.01)return .0185-Math.sqrt(.0001-d*d)
        return Math.min(.026,w.body.depthAt(o.x+x,o.y+y))
      },this.jobs[i].secured?1:0)
    })
    this.supports.set(i,films)
    return films
  }
  private crewPours=new Set<number>()
  get casting(){return this.pouring>=0}
  get settling(){return !!this.world.cart?.busy||!!this.world.digging?.busy||!!this.world.digging?.climbing||!!this.toss||this.db.settling||this.casting||this.crewPours.size>0||this.boxes.settling||this.pvc.settling}
  applying(i:number){return this.pouring===i||this.crewPours.has(i)}
  openingTarget(i:number){return this.opening[i].next}
  private pour(i:number,hit:Aim,cast:number,source?:()=>T.Vector3){
    const o=this.outlets[i],j=this.jobs[i],w=this.wall(o)
    if(this.applying(i)||!source&&this.casting||j.secured||j.mortar>=1&&!j.pipe)return
    if(!j.placed){this.report('Fit the back box first');return}
    if(this.opening[i].fraction<1||this.runs[i].fraction<1){this.report('Clear the recess and chase first');return}
    if(hit.distance>.85&&Math.abs(cast-.5)>.15){this.report('Cast missed · release in green');return}
    if(this.world.station.servings<=(source&&this.toss?1:0)){this.report('Pail empty · shovel sand at the mixer behind you');return}
    if(j.pipe&&distanceToRun(hit.local,this.paths[i])>.085){this.report('Aim at the recessed pipe');return}
    const films=j.pipe?this.dabs(i):[this.bed(i)]
    if(!films.length){this.report('Chase has no backing or side support');return}
    const normal=new T.Vector3(0,0,1).transformDirection(w.root.matrixWorld)
    const power=clamp(1-1.6*Math.abs(cast-.5),.2,1)
    const release=()=>{
      const from=source?source():this.world.rig.tipWorld(new T.Vector3())
      this.world.station.servings--
      for(const [k,film] of films.entries()){
        const point=j.pipe?this.paths[i][Math.round((this.paths[i].length-1)*[.24,.54,.86][k])]:hit.local
        const rel=v(point.x-o.x,point.y-o.y).applyAxisAngle(v(0,0,1),-j.angle)
        const target=film.aim(rel.x,rel.y)
        const to=film.mesh.localToWorld(target.clone())
        this.throws.launch(from,to,power,.018*k,()=>{
          this.fx('trowel')
          this.throws.splash(to,normal,j.pipe?5:12,power)
          film.deposit(target.x,target.y,j.pipe?1:cast>=.42&&cast<=.58?.5:.25,power,j.wet)
        })
      }
    }
    if(source){
      this.crewPours.add(i);release()
    }else{
      this.pouring=i;this.windup=cast;this.flick=0;this.toss=release
    }
  }
  private flow(dt:number){
    if(this.flick>=0){
      const t=this.flick+dt
      this.flick=t>.56?-1:this.toss&&t>=.145?.145:t
    }
    this.throws.tick(dt)
    this.boxes.tickCrew(dt)
    this.db.tick(dt)
    this.washDelay-=dt
    for(const [i,bed] of this.beds){
      const j=this.jobs[i]
      bed.mesh.rotation.z=j.angle
      bed.tick(dt)
      j.mortar=bed.fraction<1e-6?0:bed.fraction
    }
    for(const films of this.supports.values())for(const f of films)f.tick(dt)
    if(this.throws.busy)return
    for(const i of this.crewPours)this.settle(i,true)
    if(this.casting&&!this.toss)this.settle(this.pouring,false)
  }
  private settle(i:number,crew:boolean){
    const j=this.jobs[i]
    const films=j.pipe?this.supports.get(i)!:[this.beds.get(i)!]
    if(films.some(f=>f.applying))return
    if(crew)this.crewPours.delete(i)
    else this.pouring=-1
    if(j.pipe){
      j.secured=films.every(f=>f.fraction===1)
      if(j.secured){this.report(crew?'Apprentice finished point '+(i+1):'Conduit bedded in the chase');this.advance()}
    }else if(!crew)this.report('Mortar support · '+Math.round(j.mortar*100)+'%')
    this.drawGuide()
  }
  advance(){
    if(!this.active?.secured)return
    const i=this.jobs.findIndex(j=>!j.secured)
    if(i>=0)this.selected=i
  }
  toggleGuide(){
    this.guided=!this.guided;this.ordered=this.customSize=false
    this.guides.visible=this.guided
    this.drawGuide()
  }
  drawGuide(){
    const g=this.guides
    while(g.children.length)disposeGroup(g.children[0])
    if(this.done||!this.guided)return
    const o=this.outlets[this.selected],w=this.wall(o),j=this.active
    g.position.copy(w.root.position);g.rotation.copy(w.root.rotation)
    const drill=j.pipe
    const run=this.runs[this.selected],guide=this.stage===1
    const x=o.x+(drill?.014:0),y=o.y+(drill?.13:0)
    if(!j.pipe)for(const edge of run.edge)g.add(line(edge,guide?0xffdc50:0xfff0cc,guide?.90:.45))
    const sx=drill?.023:widthOf(o)/2+.015,sy=drill?.023:.05
    const color=this.stage===0?0xffea88:0x9cffe8
    for(const a of [-1,1])for(const b of [-1,1]){
      g.add(line([v(x+sx*a,y+sy*b*.4,.043),v(x+sx*a,y+sy*b,.043),v(x+sx*a*.42,y+sy*b,.043)],color))
    }
    const p=guide?run.next:this.opening[this.selected].next
    const ring=new T.Mesh(new T.RingGeometry(.007,.010,32),new T.MeshBasicMaterial({color,side:T.DoubleSide,depthWrite:false}))
    ring.position.set(this.stage<2?p.x:x,this.stage<2?p.y:y,.028);ring.raycast=()=>{}
    g.add(ring)
  }
  focus(i=this.selected){
    const o=this.outlets[i],w=this.wall(o)
    // Only the explicit T / work-order command may reorient the view.
    this.ordered=true;this.customSize=false
    const tip=this.opening[i].next
    const target=w.root.localToWorld(this.stage===0?v(tip.x,tip.y,-w.body.depthAt(tip.x,tip.y)):
      this.stage===1?this.runs[i].next.clone():v(o.x+(this.stage===8?.014:0),o.y+(this.stage===8?.13:0)))
    const delta=target.sub(this.world.camera.position)
    this.world.player.yaw=Math.atan2(-delta.x,-delta.z)
    this.world.player.pitch=Math.atan2(delta.y,Math.hypot(delta.x,delta.z))
  }
  equip(tool:string){
    if(this.tool==='shovel')this.world.digging?.cancel()
    if(this.toss&&tool!=='trowel'){this.toss=null;this.pouring=-1;this.flick=-1}
    if(tool!=='box'){this.boxes.show(null);this.customSize=false}
    if(tool!=='pvc'&&this.pvc.mode!=='wall'){
      if(this.pvc.start)this.pvc.adjust(null)
      this.pvc.mode='wall'
    }
    this.strikeTime=-1;this.cancel();this.contact=null;this.aimed=-1;this.pulse=0;this.tool=tool;this.cooldown=.115;this.fx('equip')
    if(tool!=='tape'){this.tape=null;this.measured='';while(this.ruler.children.length)disposeGroup(this.ruler.children[0])}
  }
  cancel(){this.db.preview.hide();this.drilling=undefined;this.sprayOutline.update(null,1,false);this.atStation=this.holdStopped=false;this.held=this.charge=this.bendPipe=0;if(this.tool!=='hammer')this.repeat=0;this.working=false;this.pen.end()}
  addMark(stroke:Stroke){
    const wall=this.world.walls.find(w=>w.spec.id===stroke.id)
    if(wall)this.markings.add(stroke,wall)
  }
  mark(hit:Aim){this.pen.mark(hit,this.spray)}
  private forecast?:Aim
  private forecastAge=0
  private entrySide({wall,local,render}:Aim){
    if(render)return 0
    const eye=wall.root.worldToLocal(this.world.camera.position.clone())
    const side=Math.sign(eye.x),gap=side*eye.x-wall.spec.width/2
    if(gap<=0||side*(eye.x-local.x)<=0)return 0
    const z=eye.z+(local.z-eye.z)*gap/(side*(eye.x-local.x))
    return z<0&&z> -wall.spec.depth?side:0
  }
  strikeProfile(hit:Aim,crewRadius?:number):Strike|undefined{
    const {back,wall}=hit
    if(crewRadius!==undefined){
      if(wall.spec.depth>.101&&wall.spec.depth<.399)return
      return {head:crewRadius<.03?'point':'flat',angle:0,back}
    }
    const hand=this.tool==='mason'
    if(!hand&&this.tool!=='hammer')return
    const roll=hand?0:this.roll
    const edge=v(Math.cos(roll),Math.sin(roll),0)
    if(!hand)edge.applyQuaternion(this.hammer.rotation)
    edge.transformDirection(this.world.camera.matrixWorld).transformDirection(wall.root.matrixWorld.clone().invert())
    const side=this.entrySide(hit)
    return {head:hand?this.poll?'poll':'peen':this.pointed?'point':'flat',angle:Math.atan2(edge.y,side?edge.z:edge.x),back,side}
  }
  private bladeDirection(hit:Aim){
    if(this.pointed||this.blade<.025)return
    return v(0,0,-1).applyQuaternion(this.hammer.rotation).transformDirection(this.world.camera.matrixWorld)
      .transformDirection(hit.wall.root.matrixWorld.clone().invert())
  }
  // The reticle can see the next web while the head still touches the
  // near lip. Test the resolved edge in the wall frame, after hand clearance.
  private rimContact(hit:Aim):Aim|null{
    const {wall,back}=hit
    const side=this.entrySide(hit)
    const tip=this.world.rig.tipWorld(new T.Vector3())
    const camera=this.world.camera
    const head=camera.quaternion.clone()
    if(camera.rotation.x>0)head.multiply(new T.Quaternion().setFromAxisAngle(v(1,0,0),-camera.rotation.x))
    const p=new T.Vector3()
    let best=.015,contact:Aim|null=null
    // Sample sections of the forging behind the cutting edge too. The
    // shoulder can catch on a lip while the centre points into a void.
    const sections=this.poll?[[0,-15,15,15],[3,-17.5,17.5,17],[16,-17.5,17.5,17],[39,-14.5,17.5,14]]:
      [[0,-1.5,2,17],[4,-.5,5.5,17],[17,6.5,17.5,16],[43,9.5,25.5,15]]
    for(const [recess,lo,hi,radius] of sections)for(let row=0;row<=4;row++){
      for(let i=-4;i<=4;i++){
        const height=lo+(hi-lo)*row/4
        p.set(i*radius/4,height,recess).multiplyScalar(.001).applyQuaternion(head).add(tip)
        wall.root.worldToLocal(p)
        if(side){
          const d=wall.body.field.endDepth(side,p.y,p.z)
          const x=side*(wall.spec.width/2-d),gap=Math.abs(x-p.x)
          if(gap<best){
            best=gap
            const local=p.clone().setX(x),world=wall.root.localToWorld(local.clone())
            contact={wall,local,world,back,distance:world.distanceTo(camera.position)}
          }
          continue
        }
        if(Math.abs(p.x)>wall.spec.width/2||p.y<0||p.y>wall.spec.height)continue
        const coat=back?0:wall.frontAt?.(p.x,p.y)??0
        const d=coat>0?-coat:wall.body.contactDepth(p.x,p.y,back)
        const z=back?d-wall.spec.depth:-d,gap=Math.abs(z-p.z)
        if(!(gap<best))continue
        best=gap
        const local=p.clone().setZ(z),world=wall.root.localToWorld(local.clone())
        contact={wall,local,world,back,render:coat>0,distance:world.distanceTo(camera.position)}
      }
    }
    return contact
  }
  private anticipateStrike(dt:number){
    this.forecastAge+=dt
    const contact=this.hammer.strike,previous=this.forecast
    if(!contact||contact.render||this.forecastAge<.07)return
    if(previous&&contact.wall===previous.wall&&contact.local.distanceToSquared(previous.local)<.001**2)return
    this.forecast=contact
    this.forecastAge=0
    // Slots 0–2 belong to the crew. Only a settled, actual blade contact
    // may plan a patch. Live damage and tile-by-tile verification still win.
    contact.wall.body.prepareStrike(3,contact.local,this.impactRadius,1,this.bladeDirection(contact),this.strikeProfile(contact))
  }
  get impactRadius(){
    return this.tool==='mason'?(this.poll?.042:.027):this.tool==='grinder'?.012:this.pointed?.014:this.blade*.76
  }
  private rimHit?:Aim|null
  get impactTarget(){
    if(this.tool==='hammer')return this.hammer.strike??this.contact
    if(this.tool==='mason')return this.rimHit===undefined?this.contact:this.rimHit
    return null
  }
  private fittingObstruction(hit:Aim){
    const hand=this.tool==='mason',demo=this.tool==='hammer'
    if(this.db.protectedAt(hit.wall,hit.local.x,hit.local.y,hit.back,hand?.044:demo?.04:.012))return 'DB-01 · Fitting in the way'
    if(this.boxes.near(hit,hand?.045:demo?.024:.012))return 'Box here · 5 to lift'
    if(this.pvc.near(hit,hand||demo?.065:.032))return 'PVC here · L then R to lift'
  }
  private installedAt(hit:Aim){
    const i=this.aimed,j=this.jobs[i],o=this.outlets[i]
    if(j?.placed&&Math.abs(hit.local.x-o.x)<widthOf(o)*.5+.02&&Math.abs(hit.local.y-o.y)<.058)return 'Remove the box first'
    if(j?.pipe&&distanceToRun(hit.local,this.paths[i])<.069)return 'PVC in this channel'
  }
  canStrike(hit:Aim){
    return !this.reach&&(this.tool==='mason'||this.hammer.strike===hit)&&
      !this.crewPours.has(this.aimed)&&!this.fittingObstruction(hit)&&!this.installedAt(hit)
  }
  cut(hit:Aim,crew=false,crewRadius=.038){
    const {wall,local:p}=hit
    const r=crew?crewRadius:this.impactRadius
    if(this.db.protectedAt(wall,p.x,p.y,hit.back,r))return
    const before=this.stage
    let d=0
    if(hit.render){
      if(!this.world.coat.chip(wall.spec.id,p.x,p.y,r))return
      d=Math.PI*r*r*clamp(p.z,.004,.03)
      wall.body.flake(p,r,d)
    }else{
      const hammer=!crew&&this.tool==='hammer'
      const direction=hammer?this.bladeDirection(hit):undefined
      if(hammer&&this.forecast){
        if(this.forecast.wall===wall&&this.forecast.local.distanceToSquared(p)<.002**2)
          redirectImpact(this.forecast.local,p)
        this.forecast=undefined
      }
      const profile=this.strikeProfile(hit,crew?crewRadius:undefined)
      d=wall.body.hit(p,r,!crew&&this.tool==='mason'?(this.poll?1.52:1.93):!crew&&this.tool==='grinder'?.52:1,direction,profile)
      if(!d)return
      if(!wall.overhead&&(!profile?.side||p.z> -r)&&(!hit.back||wall.body.depthAt(p.x,p.y)>.16))this.world.coat.chip(wall.spec.id,p.x,p.y,r)
    }
    this.removed+=d
    this.markings.cut(hit,r)
    let guideChanged=false
    for(const [i,o] of this.outlets.entries()){
      if(o.wall!==wall.spec.id)continue
      const radius=r+.057
      if(Math.hypot(o.x-p.x,o.y-p.y)>radius+widthOf(o)/2&&distanceToRun(p,this.paths[i])>radius)continue
      this.inspect(i)
      if(i===this.selected)guideChanged=true
    }
    if(crew){if(guideChanged&&this.guided)this.drawGuide();return true}
    if(before<2&&this.stage===2)this.report('Recess and chase clear · fit the box')
    else if(before===0&&this.stage===1)this.report('Box clear · chisel the pipe route')
    this.drawGuide()
    return true
  }
  sense(hit:Aim|null,dt=1/60,held=false){
    this.rimHit=undefined
    if(this.tool==='hammer'){
      hit=this.hammer.solve(this.world.camera,this.world.masonry??this.world.walls,hit,dt,held,this.blade,this.pointed,this.roll,this.tilt,this.world.barrier)
      this.anticipateStrike(dt)
    }else this.forecast=undefined
    // Keep an elevated hit from creating a floor-plan fitting or a
    // spray job at its local (near-zero) Y. Cutting uses normal contacts.
    if(hit?.wall.overhead&&!['hammer','mason','grinder','tape','hose'].includes(this.tool))hit=null
    this.contact=hit;this.aimed=-1;this.fit=this.opening[this.selected].fraction
    const t=this.tool
    if(t==='shovel'&&this.world.digging){
      if(this.world.cart?.busy||this.world.cart?.carrying){this.world.digging.hide();this.reach=this.world.cart.hint;return}
      this.reach=this.world.digging.aim(this.world.ray.ray,hit?.distance??this.world.barrier?.distance??Infinity)
      return
    }
    if(t==='box'&&!hit)this.boxes.show(null)
    if(!hit&&t==='hammer'&&this.world.barrier){this.reach='Solid surface · '+Math.round(100*this.world.barrier.distance)+' cm';return}
    if(!hit){this.reach=t==='hose'?'':t==='shovel'?'Aim at the sand stock':'Aim at masonry';return}
    const {wall,local:p}=hit
    let d=hit.distance
    if(t==='box'){
      const eye=wall.root.worldToLocal(this.world.camera.position.clone())
      const factor=(eye.z+(hit.back?wall.spec.depth:0))/(eye.z-p.z)
      if(Number.isFinite(factor)&&factor>0){
        p.lerpVectors(eye,p.clone(),factor)
        d*=factor;hit.distance=d;hit.world=wall.root.localToWorld(p.clone())
      }
      this.reach=d<.16?'Step back':d>1.3?'Move closer':''
      // Work orders opt in only at their marked centres. Merely looking
      // near a point must never redirect an unmarked fitting.
      if(!hit.back&&!this.boxes.near(hit)){
        for(const [i,o] of this.outlets.entries()){
          if(o.wall!==wall.spec.id)continue
          const inCase=Math.abs(p.x-o.x)<widthOf(o)/2&&Math.abs(p.y-o.y)<.037
          if((this.jobs[i].placed&&inCase)||(!this.customSize&&(this.guided||this.ordered)&&Math.hypot(p.x-o.x,p.y-o.y)<.014)){
            this.aimed=i;break
          }
        }
      }
      if(this.aimed<0)this.ordered=false
      this.boxes.show(!this.reach&&this.aimed<0&&!this.dbTarget?hit:null)
      return
    }
    // Select the pipe centre at the sightline intersection. A deep chamber
    // or an oblique view must not move the endpoint to the back of a web.
    if(t==='pvc'||t==='spring'&&(hit.back||!!this.pvc.start||!this.outlets.some((o,i)=>o.wall===wall.spec.id&&this.jobs[i].levelled&&Math.hypot(p.x-o.x,p.y-o.y)<.19))){
      const eye=wall.root.worldToLocal(this.world.camera.position.clone())
      const target=hit.back?-wall.spec.depth-pipeZ:pipeZ
      const factor=(eye.z-target)/(eye.z-p.z)
      if(Number.isFinite(factor)&&factor>0){
        p.lerpVectors(eye,p.clone(),factor)
        d*=factor;hit.distance=d;hit.world=wall.root.localToWorld(p.clone())
      }
      this.reach=d<.16?'Step back':d>1.3?'Move closer':''
      return
    }
    // A casing is presented to the mouth of a recess, not to the deepest web.
    if(!hit.back&&['cutter','level','spring','trowel'].includes(t)){
      const relative=wall.root.worldToLocal(this.world.camera.position.clone())
      const factor=relative.z/(relative.z-p.z)
      if(p.z<0&&factor>0&&factor<=1){
        d*=factor;p.lerpVectors(relative,p.clone(),factor)
        hit.distance=d;hit.world=wall.root.localToWorld(p.clone())
      }
    }
    if(this.dbTarget&&['cutter','level','spring','trowel'].includes(t)){
      this.reach=d<.16?'Step back':d>(t==='trowel'?1.8:1.3)?'Move closer':''
      return
    }
    let best=.19
    if(!hit.back)for(const [i,o] of this.outlets.entries()){
      if(o.wall!==wall.spec.id)continue
      const run=distanceToRun(p,this.paths[i])
      const err=Math.min(Math.hypot(p.x-o.x,p.y-o.y),t==='hammer'||t==='grinder'||this.jobs[i].pipe?run:Infinity)
      if(err<best){best=err;this.aimed=i}
    }
    const [near,far]=t==='mason'?[.25,.84]:t==='hammer'?[.18,this.hammer.reach]:t==='grinder'?[.42,.84]:t==='spray'?[.12,2.4]:t==='tape'?[0,7]:t==='hose'?[.18,4.2]:['drill','driver'].includes(t)?[.42,.86]:t==='trowel'?[.22,1.8]:[.22,.675]
    this.reach=d<near?'Step back':d>far?'Move closer':!['mason','hammer','tape','grinder','hose','spray','drill','driver'].includes(t)&&this.aimed<0?'Aim inside the guide':''
    if(!this.reach&&this.aimed>=0&&best>((t==='driver'||t==='drill')?.052:.114)&&!['mason','spray','hammer','hose','tape','grinder','drill','driver'].includes(t))this.reach='Aim inside the guide'
  }
  readout(){
    if(this.tool==='shovel'&&this.world.digging)return this.world.digging.hint
    const a=this.contact
    if(this.casting)return this.toss||this.throws.busy?'Casting mortar':'Mortar settling · '+Math.round(this.jobs[this.pouring].mortar*100)+'%'
    if(!a)return this.tool==='tape'&&this.measured?this.measured:this.world.barrier?this.reach:''
    if(this.tool==='tape'&&this.measured)return this.measured
    if(this.reach)return this.reach+' · '+a.distance.toFixed(2)+' m'
    if(this.tool==='spray'&&this.sprayMode===3)return this.db.issue(a)||'DB-01 · 11 cm deep · 6 lower entries'
    const panel=this.dbTarget
    if(panel&&['box','cutter','level','spring','trowel','pvc'].includes(this.tool)){
      const step=this.db.step(panel)
      if(typeof step==='string')return step
      if(!step)return 'DB-01 · 6 / 6 PVC fitted'
      return step.stage===4?'DB-01 · '+(this.db.angle(panel)*180/Math.PI).toFixed(1)+'° · Hold to level':step.label
    }
    if(this.freeBox)return this.boxes.feedback
    if(this.freePipe)return this.pvc.readout(a)
    if((this.tool==='hammer'||this.tool==='mason'||this.tool==='grinder')&&this.boxes.near(a,this.tool==='mason'?.045:this.tool==='hammer'?.024:.012))return 'Box here · 5 to lift'
    if((this.tool==='hammer'||this.tool==='mason'||this.tool==='grinder')&&this.pvc.near(a,this.tool==='mason'||this.tool==='hammer'?.065:.032))return 'PVC here · L then R to lift'
    if(this.tool==='hammer'&&this.hammer.blocked&&!this.hammer.feeding&&this.held>.28)return 'Shaft obstructed · adjust angle'
    if(this.tool==='hammer'||this.tool==='mason'||this.tool==='grinder'){
      if(a.render)return 'Rough render'
      // A side contact can be much deeper than the first skin at x,y.
      const depth=(this.tool==='mason'||this.tool==='hammer')&&this.entrySide(a)?a.wall.spec.width/2-Math.abs(a.local.x):this.tool==='hammer'&&this.hammer.strike===a
        ?a.back?a.wall.spec.depth+a.local.z:-a.local.z
        :a.wall.body.contactDepth(a.local.x,a.local.y,a.back)
      const d=Math.max(0,Math.round(depth*1000))
      if(!Number.isFinite(d))return 'No backing'
      const db=this.db.at(a)
      if(db)return db.placed?'DB-01 · Installed':d+' / '+Math.round(1000*dbRequired(db.y-dbBottom-a.local.y))+' mm · DB-01'
      if(this.guided&&this.stage===1&&this.aimed===this.selected)return d+' mm deep · '+Math.floor(100*this.runs[this.selected].fraction)+'% of chase clear'
      return d+' mm deep'+(this.guided&&this.aimed>=0?'   /   '+Math.floor(100*this.opening[this.aimed].fraction)+'% clear':'')
    }
    if(this.tool==='level'&&this.aimed>=0)return (this.jobs[this.aimed].angle*180/Math.PI).toFixed(1)+'°'
    return Math.round(a.distance*100)+' cm'
  }
  private fitPanel(d:Cabinet,dt:number,pressed:boolean,released:boolean,cast:number){
    if(this.casting||this.toss)return
    const step=this.db.step(d)
    if(!step||typeof step==='string'||this.tool!==steps[step.stage][0]&&!(step.stage===7&&this.tool==='pvc')){
      if(pressed)this.report(typeof step==='string'?step:step?.label??'DB-01 complete')
      return
    }
    const {stage}=step
    if(stage===0)return
    const use=()=>{
      const issue=this.db.apply(d,stage,()=>this.world.rig.tipWorld(new T.Vector3()),dt)
      if(issue)this.report(issue)
      else if(stage!==4||d.level===1){
        this.pulse=1
        const next=this.db.step(d)
        if(typeof next!=='string')this.report(next?.label??'DB-01 complete · 6 PVC entries')
      }
    }
    this.working=true
    if(stage===3||stage===8){
      if(!released)return
      if(!this.loaded){this.report('Mix mortar and refill the pail');return}
      if((this.contact?.distance??0)>.85&&Math.abs(cast-.5)>.15){this.report('Release in green');return}
      this.flick=0;this.windup=cast;this.toss=use
      return
    }
    if(stage===6){
      this.bendPipe=clamp(this.held/.44,0,1)
      if(this.held<.44)return
      this.holdStopped=true
    }else if(!pressed&&stage!==4)return
    if(stage===5)this.cutPipe=true
    use()
  }
  advanceMaterials(dt:number,showPreview=false){
    this.flow(dt)
    this.pvc.tick(dt,showPreview)
  }
  update(dt:number,down:boolean,pressed:boolean,released:boolean,canTouch=true){
    this.advanceMaterials(dt,this.freePipe||this.tool==='hammer'||this.tool==='mason'||this.tool==='grinder')
    this.guides.visible=this.guided&&!this.freePipe&&!this.freeBox
    this.cooldown=Math.max(0,this.cooldown-dt);this.pulse=Math.max(0,this.pulse-dt*8)
    this.cutPipe=false
    // Holding use away from a fitting must not pre-charge the next bend.
    if(this.tool==='spring'&&(!this.bendPipe||!this.dbTarget&&this.aimed!==this.selected))this.held=0
    this.bendPipe=0
    this.working=false
    // Time on a fixing belongs to one physical contact. A spinning motor
    // cannot bank progress in the air or while sweeping past a protected box.
    const priorBore=this.drilling
    this.drilling=undefined
    const t=this.tool
    this.repeat=Math.max(0,this.repeat-dt)
    if(down||pressed)this.held+=dt
    if(t==='trowel'&&down&&!this.atStation&&!this.casting)this.charge=clamp(this.held/1.12,0,1)
    const cast=this.charge
    // A quick tap may arrive as a press and a release in one frame.
    const stationRelease=released&&this.atStation&&!pressed
    if(t==='spray'&&this.sprayMode){
      const target=this.reach?null:this.contact
      if(this.sprayMode===3)this.db.preview.show(target??undefined,!!target&&!this.db.issue(target))
      else this.sprayOutline.update(target,this.sprayMode,!!target&&!this.boxes.near(target,.04))
    }
    if(t==='spray'&&(pressed||!down||!this.contact||this.reach))this.pen.end()
    if(released)this.cancel()
    // Keep the formed pipe on the spring only until the player withdraws it.
    if(t==='spring'&&down&&this.holdStopped)this.bendPipe=1
    if(stationRelease||this.world.cart?.busy)return
    if(pressed&&!this.cooldown&&(t==='shovel'||t==='trowel')&&this.world.cart?.use(t)){
      this.atStation=!released;this.pulse=1;this.working=true
      return
    }
    if(t==='shovel'&&this.world.digging){
      const dig=this.world.digging
      if(pressed&&!dig.busy&&!this.cooldown){
        const mixer=dig.loaded?null:this.world.station.act(t,this.world.ray.ray)
        if(mixer){
          this.atStation=!released;this.pulse=1;this.fx(t);this.report(mixer)
        }else{
          const message=dig.use()
          if(message)this.report(message)
        }
      }
      this.working=this.atStation&&down
      return
    }
    if(pressed&&['trowel','shovel','hose'].includes(t)&&(t!=='hose'||this.world.waterTargets?.atStation!==false)){
      const message=this.world.station.act(t,this.world.ray.ray)
      if(message){
        this.atStation=!released;this.pulse=1;this.fx(t);this.report(message)
        this.working=down;return
      }
    }
    if(this.atStation){this.working=down;return}
    if(t==='mason'){
      if(this.strikeTime!==.225)return
      pressed=true
    }
    if(this.holdStopped||this.cooldown>0||(!(down||pressed)&&!(t==='trowel'&&released)))return
    let hit=this.contact
    if(t==='mason'&&hit&&!this.reach&&!canTouch){
      hit=this.rimHit=this.rimContact(hit)
      if(!hit){this.report('Head obstructed · widen the edges');return}
      canTouch=true
    }
    if(!hit||this.reach||!canTouch){
      if(pressed&&this.reach&&!['hammer','drill','driver','grinder'].includes(t))this.report(this.reach)
      return
    }
    const db=this.dbTarget
    if(db&&['box','cutter','level','spring','trowel','pvc'].includes(t)){
      this.fitPanel(db,dt,pressed,released,cast)
      return
    }
    if(['mason','hammer','grinder','drill','driver'].includes(t)){
      const obstruction=this.fittingObstruction(hit)
      if(obstruction){if(pressed)this.report(obstruction);return}
    }
    if(this.freeBox){
      if(pressed&&!this.casting){
        const prior=this.boxes.items.length
        this.report(this.boxes.near(hit)?this.boxes.remove(hit):this.boxes.place(hit))
        if(this.boxes.items.length!==prior){this.working=true;this.pulse=1;this.fx('box')}
      }
      return
    }
    if(this.freePipe){
      if(pressed&&!this.casting){
        const prior=this.pvc.pipes.length
        this.report(this.pvc.place(hit))
        if(this.pvc.pipes.length>prior){this.working=true;this.pulse=1;this.fx('spring')}
        else if(this.pvc.start)this.fx('tape')
      }
      return
    }
    const i=this.aimed,j=this.jobs[i],o=this.outlets[i]
    if(j&&this.crewPours.has(i)){if(pressed)this.report('Mortar settling');return}
    if(j&&!j.secured&&this.selected!==i){this.selected=i;this.drawGuide()}
    if(t==='hammer'||t==='mason'||t==='grinder'){
      if(t==='hammer'&&this.hammer.strike!==hit)return
      const installed=this.installedAt(hit)
      if(installed){this.report(installed);return}
    }
    this.working=true
    if(this.repeat>0)return
    if(t==='hammer'||t==='mason'||t==='grinder'){
      if(this.held<.085&&!pressed)return
      if(t==='mason')this.fx('mason')
      this.repeat=t==='hammer'?.18:.065
      if(this.cut(hit)){this.pulse=1;this.fx('crumble')}
      else if(t==='hammer')this.pulse=.34
      return
    }
    if(t==='spray'){
      if(this.sprayMode){
        if(!pressed)return
        const gang=this.sprayMode
        if(gang===3){
          const error=this.db.mark(hit,this.markings,this.spray)
          if(error){this.report(error);return}
          this.sprayMode=0;this.db.preview.hide()
          this.report('DB-01 marked · 11 cm · Assign in Crew or use Hammer')
          this.holdStopped=down&&!released
          return
        }
        if(this.db.occupies(hit.wall,hit.local.x,hit.local.y,hit.back,.09)){this.report('Keep the box clear of the DB');return}
        if(this.boxes.near(hit,.04)){this.report('A box is already here');return}
        if(!this.markings.stamp(hit,gang,this.spray)){this.report('Keep the box inside the wall');return}
        this.report(gang+'G marked · Draw a line to the box')
        this.sprayMode=0;this.sprayOutline.update(null,1,false)
        this.holdStopped=down&&!released
        return
      }
      this.mark(hit)
      if(j)j.marked=true
      this.repeat=.024;return
    }
    if(t==='hose'){
      if(j&&!hit.back){
        j.wet=Math.min(1,j.wet+dt*1.1)
        if(j.wet>=1&&j.mortar>0&&!j.pipe&&!this.casting){
          const bed=this.bed(i)
          const local=bed.mesh.worldToLocal(hit.world.clone())
          bed.rinse(local.x,local.y,dt)
          if(this.washDelay<=0){
            this.throws.splash(bed.mesh.localToWorld(bed.aim(local.x,local.y)),v(0,0,1).transformDirection(hit.wall.root.matrixWorld),3,.25)
            this.washDelay=.055
          }
          if(j.levelled){j.levelled=false;this.drawGuide()}
        }
      }
      return
    }
    if(t==='tape'&&pressed){
      if(this.tape){
        const d=hit.world.distanceTo(this.tape)
        this.measured=(d*1000).toFixed(0)+' mm'
        this.ruler.add(line([this.tape,hit.world.clone().lerp(this.world.camera.position,.003)],0xffdb48))
        this.tape=null
      }else{
        while(this.ruler.children.length)disposeGroup(this.ruler.children[0])
        this.tape=hit.world.clone().lerp(this.world.camera.position,.003)
        this.measured='Select the other end'
      }
      this.fx('tape');return
    }
    if(t==='drill'||t==='driver'){
      if(j&&(Math.hypot(hit.local.x-o.x,hit.local.y-o.y)<.107||distanceToRun(hit.local,this.paths[i])<.055)){
        this.working=false
        if(pressed)this.report('Keep fixings clear of the box and conduit')
        return
      }
      const {x,y}=hit.local
      const bore=this.drilling=priorBore&&priorBore.wall===hit.wall&&priorBore.back===hit.back&&
        Math.hypot(x-priorBore.x,y-priorBore.y)<.012?priorBore:{wall:hit.wall,back:hit.back,x,y,time:0}
      bore.time+=dt
      if(bore.time<.38)return
      this.holdStopped=true
      this.report(this.fixings.act(t,hit.wall,hit.local))
      this.pulse=1;return
    }
    if(!j||this.casting)return
    this.installAt(i,hit,t,dt,pressed,released,this.held,cast)
  }
  // Both operators use the same fitting checks, geometry and material ledger.
  installAt(i:number,hit:Aim,t:string,dt:number,pressed:boolean,released:boolean,held:number,cast:number,source?:()=>T.Vector3){
    const j=this.jobs[i],o=this.outlets[i]
    const before=Math.floor(this.progress(i))
    if(this.applying(i))return
    if(t==='box'&&pressed){
      if(j.mortar>0&&!j.pipe){this.report('Rinse the bedding away first');return}
      if(j.placed){
        if(j.pipe||this.pvc.used(-i-1).length||this.pvc.reserved?.(-i-1).length){this.report('Conduit already connected');return}
        const bed=this.beds.get(i)
        if(bed){disposeGroup(bed.mesh);this.beds.delete(i)}
        j.placed=false;j.levelled=false
      }else if(this.boxes.touches(hit.wall,o,widthOf(o)/2)){this.report('Lift the other box first');return}
      else if(this.pvc.boxBlocked(hit.wall,o.x,o.y,widthOf(o))){this.report('Lift the loose pipe first');return}
      else if(this.opening[i].fraction<1){this.report('Blocked · '+Math.floor(this.opening[i].fraction*100)+'% clear');return}
      else if(this.runs[i].fraction<1){this.report('Clear the PVC route first');return}
      else{j.placed=true;j.angle=(i%2?-1:1)*.059}
    }else if(t==='trowel'&&released){
      this.pour(i,hit,cast,source);return
    }else if(t==='level'&&j.placed&&j.mortar>=1&&!j.levelled){
      j.angle=Math.sign(j.angle)*Math.max(0,Math.abs(j.angle)-dt*.095)
      if(Math.abs(j.angle)<.003){j.angle=0;j.levelled=true}
      else{for(const child of this.art[i].children)child.rotation.z=j.angle;return}
    }else if(t==='cutter'&&j.levelled&&!j.cut&&pressed){
      if(this.runs[i].fraction<1){this.report('Incomplete chase');return}
      j.cut=true
      if(!source)this.cutPipe=true
      if(this.pvc.takeBend(this.paths[i]))j.bent=true
      if(!source)this.report(j.bent?'PVC cut · Prepared bend fitted':'PVC cut · '+cutMessage(cutList(this.paths[i])))
    }else if(t==='spring'&&j.levelled&&j.cut&&!j.bent&&!j.pipe){
      if(!source)this.bendPipe=clamp(held/.44,0,1)
      if(held<=.44)return
      j.bent=true
      if(!source){
        this.holdStopped=true
        this.report('Bend formed · release to withdraw spring')
      }
    }else if(t==='spring'&&j.levelled&&j.bent&&!j.pipe&&pressed){
      this.inspect(i)
      if(this.runs[i].fraction<1){this.report('PVC blocked by masonry');return}
      if(this.boxes.clashes(hit.wall,this.paths[i])){this.report('Box in the chase');return}
      if(this.pvc.clashes(hit.wall,this.paths[i])){this.report('Another pipe occupies this chase');return}
      if(this.dabs(i).length!==3){this.report('Missing support · choose a backed chase');return}
      j.pipe=true;if(!source)this.report('20 mm PVC seated below the face')
    }
    else{if(pressed&&steps[before][0]!==t&&t!=='trowel')this.report(steps[before][1]);return}
    if(t!=='level'||j.levelled){
      // The player's shears sound when the blade passes through the pipe.
      if(t!=='cutter'||source)this.fx(t)
      if(!source)this.pulse=1
    }
    this.refresh(i);this.advance();this.drawGuide()
  }
}
