import * as T from 'three'
import { World, Aim, disposeGroup } from './world'
import { clamp, Outlet, widthOf } from './plan'
import { Fit, install, saddles } from './installation'
import {bedding} from './mortar'
import {Film,Throws} from './slurry'
import {HammerContact} from './contact'
import {Fixings} from './fixings'
import {FreePVC} from './free-pvc'
import {FreeBoxes} from './free-boxes'
import {BoxPreview} from './box-preview'
import {SprayPaint,type Stroke} from './spray'
import { pipeZ, route, surveyGrid, readSurvey, distanceToRun, supportSpans } from './route'
export const tools=[
  ['spring','Spring','Bend and seat PVC'],['cutter','Cutter','Cut conduit to length'],['spray','Spray','Mark a surface'],
  ['hammer','Hammer','Break masonry anywhere in reach'],['box','Box','Fit 1G or 2G in your own recess'],['level','Level','Correct the angle'],
  ['trowel','Trowel','Hold and release in green'],['hose','Hose','Dampen the clay'],['tape','Measure','Select two points'],
  ['drill','Drill','Bore a pilot hole'],['driver','Driver','Secure a wall fixing'],['shovel','Shovel','Move aggregate'],
  ['grinder','Grinder','Cut a narrow chase'],['pvc','PVC','Fit a pipe in your own chase']
]
export const keys=['1','2','3','4','5','6','7','8','9','0','V','B','G','L']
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
  get marks(){return this.markings.root}
  get paint():Stroke[]{return this.markings.paint}
  get markRevision(){return this.markings.revision}
  sprayMode:0|1|2=0
  private sprayOutline=new BoxPreview()
  releasedSprays(){return this.markings.takeReleased()}
  reserveSprayRun(id:number){this.markings.reserve(id)}
  clearSprayRun(id:number){this.markings.clearRun(id)}
  private opening:ReturnType<typeof sampleOpening>[]=[]
  fixings=new Fixings()
  boxes=new FreeBoxes(this)
  pvc=new FreePVC(this)
  private ordered=false
  private customSize=false
  get freeBox(){return this.tool==='box'&&this.aimed<0}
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
    this.contact=null;this.aimed=-1;this.ordered=this.customSize=false;this.boxes.restore();this.pvc.restore()
    this.toss=null;this.flick=-1;this.throws.clear();this.crewPours.clear();this.beds.clear();this.supports.clear();this.pouring=-1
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
    this.art[i]=install(o,this.jobs[i],w.spec)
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
  get settling(){return this.casting||this.crewPours.size>0||this.boxes.settling||this.pvc.settling}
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
    if(this.toss&&tool!=='trowel'){this.toss=null;this.pouring=-1;this.flick=-1}
    if(tool!=='box'){this.boxes.show(null);this.customSize=false}
    this.cancel();this.contact=null;this.aimed=-1;this.pulse=0;this.tool=tool;this.cooldown=.24;this.fx('equip')
    if(tool!=='tape'){this.tape=null;this.measured='';while(this.ruler.children.length)disposeGroup(this.ruler.children[0])}
  }
  cancel(){this.drilling=undefined;this.sprayOutline.update(null,1,false);this.atStation=this.holdStopped=false;this.held=this.charge=0;if(this.tool!=='hammer')this.repeat=0;this.working=false;this.markings.end()}
  addMark(stroke:Stroke){
    const wall=this.world.walls.find(w=>w.spec.id===stroke.id)
    if(wall)this.markings.add(stroke,wall)
  }
  mark(hit:Aim){this.markings.mark(hit,this.spray)}
  cut(hit:Aim,crew=false){
    const {wall,local:p}=hit
    const r=crew?.038:this.tool==='grinder'?.012:this.pointed?.014:this.blade*.76
    const before=this.stage
    let d=0
    if(hit.render){
      if(!this.world.coat.chip(wall.spec.id,p.x,p.y,r))return
      d=Math.PI*r*r*clamp(p.z,.004,.03)
      wall.body.flake(p,r,d)
    }else{
      const direction=!crew&&this.tool==='hammer'&&!this.pointed&&this.blade>=.025?
        v(0,0,-1).applyQuaternion(this.hammer.rotation).transformDirection(this.world.camera.matrixWorld)
          .transformDirection(wall.root.matrixWorld.clone().invert()):undefined
      d=wall.body.hit(p,r,!crew&&this.tool==='grinder'?.52:1,direction)
      if(!d)return
      if(!hit.back||wall.body.depthAt(p.x,p.y)>.16)this.world.coat.chip(wall.spec.id,p.x,p.y,r)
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
    if(this.tool==='hammer'){
      hit=this.hammer.solve(this.world.camera,this.world.walls,hit,dt,held,this.blade,this.pointed,this.roll,this.tilt,this.world.barrier)
    }
    this.contact=hit;this.aimed=-1;this.fit=this.opening[this.selected].fraction
    const t=this.tool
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
      this.boxes.show(!this.reach&&this.aimed<0?hit:null)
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
    if(!hit.back&&['cutter','level','spring','trowel','hose'].includes(t)){
      const relative=wall.root.worldToLocal(this.world.camera.position.clone())
      const factor=relative.z/(relative.z-p.z)
      if(p.z<0&&factor>0&&factor<=1){
        d*=factor;p.lerpVectors(relative,p.clone(),factor)
        hit.distance=d;hit.world=wall.root.localToWorld(p.clone())
      }
    }
    let best=.19
    if(!hit.back)for(const [i,o] of this.outlets.entries()){
      if(o.wall!==wall.spec.id)continue
      const run=distanceToRun(p,this.paths[i])
      const err=Math.min(Math.hypot(p.x-o.x,p.y-o.y),t==='hammer'||t==='grinder'||this.jobs[i].pipe?run:Infinity)
      if(err<best){best=err;this.aimed=i}
    }
    const [near,far]=t==='hammer'?[.18,1.29]:t==='grinder'?[.42,.84]:t==='spray'?[.12,2.4]:t==='tape'?[0,7]:t==='hose'?[.18,4.2]:['drill','driver'].includes(t)?[.42,.86]:t==='trowel'?[.22,1.8]:[.22,.675]
    this.reach=d<near?'Step back':d>far?'Move closer':!['hammer','tape','grinder','hose','spray','drill','driver'].includes(t)&&this.aimed<0?'Aim inside the guide':''
    if(!this.reach&&this.aimed>=0&&best>((t==='driver'||t==='drill')?.052:.114)&&!['spray','hammer','hose','tape','grinder','drill','driver'].includes(t))this.reach='Aim inside the guide'
  }
  readout(){
    const a=this.contact
    if(this.casting)return this.toss||this.throws.busy?'Casting mortar':'Mortar settling · '+Math.round(this.jobs[this.pouring].mortar*100)+'%'
    if(!a)return this.tool==='tape'&&this.measured?this.measured:this.world.barrier?this.reach:''
    if(this.tool==='tape'&&this.measured)return this.measured
    if(this.reach)return this.reach+' · '+a.distance.toFixed(2)+' m'
    if(this.freeBox)return this.boxes.feedback
    if(this.freePipe)return this.pvc.readout(a)
    if((this.tool==='hammer'||this.tool==='grinder')&&this.boxes.near(a,this.tool==='hammer'?.024:.012))return 'Box here · 5 to lift'
    if((this.tool==='hammer'||this.tool==='grinder')&&this.pvc.near(a,this.tool==='hammer'?.065:.032))return 'PVC here · L then R to lift'
    if(this.tool==='hammer'&&this.hammer.blocked&&this.held>.28)return 'Shaft obstructed · adjust angle'
    if(this.tool==='hammer'||this.tool==='grinder'){
      if(a.render)return 'Rough render'
      const d=Math.max(0,Math.round(a.wall.body.contactDepth(a.local.x,a.local.y,a.back)*1000))
      if(!Number.isFinite(d))return 'No backing'
      if(this.guided&&this.stage===1&&this.aimed===this.selected)return d+' mm deep · '+Math.floor(100*this.runs[this.selected].fraction)+'% of chase clear'
      return d+' mm deep'+(this.guided&&this.aimed>=0?'   /   '+Math.floor(100*this.opening[this.aimed].fraction)+'% clear':'')
    }
    if(this.tool==='level'&&this.aimed>=0)return (this.jobs[this.aimed].angle*180/Math.PI).toFixed(1)+'°'
    return Math.round(a.distance*100)+' cm'
  }
  update(dt:number,down:boolean,pressed:boolean,released:boolean,canTouch=true){
    this.flow(dt)
    this.pvc.tick(dt,this.freePipe||this.tool==='hammer'||this.tool==='grinder')
    this.guides.visible=this.guided&&!this.freePipe&&!this.freeBox
    this.cooldown=Math.max(0,this.cooldown-dt);this.pulse=Math.max(0,this.pulse-dt*8)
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
    const stationRelease=released&&this.atStation
    if(t==='spray'&&this.sprayMode){
      const target=this.reach?null:this.contact
      this.sprayOutline.update(target,this.sprayMode,!!target&&!this.boxes.near(target,.04))
    }
    if(t==='spray'&&(pressed||!down||!this.contact||this.reach))this.markings.end()
    if(released)this.cancel()
    if(stationRelease)return
    if(pressed&&['trowel','shovel','hose'].includes(t)){
      const message=this.world.station.act(t,this.world.ray.ray)
      if(message){
        this.atStation=true;this.pulse=1;this.fx(t);this.report(message)
      }
    }
    if(this.atStation){this.working=down;return}
    if(this.holdStopped||this.cooldown>0||(!(down||pressed)&&!(t==='trowel'&&released)))return
    const hit=this.contact
    if(!hit||this.reach||!canTouch){
      if(pressed&&this.reach&&!['hammer','drill','driver','grinder'].includes(t))this.report(this.reach)
      return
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
    if(['hammer','grinder','drill','driver'].includes(t)&&this.boxes.near(hit,t==='hammer'?.024:.012)){
      if(pressed)this.report('Box here · 5 to lift')
      return
    }
    if(['hammer','grinder','drill','driver'].includes(t)&&this.pvc.near(hit,t==='hammer'?.065:.032)){
      if(pressed)this.report('PVC here · L then R to lift')
      return
    }
    const i=this.aimed,j=this.jobs[i],o=this.outlets[i]
    if(j&&this.crewPours.has(i)){if(pressed)this.report('Mortar settling');return}
    if(j&&!j.secured&&this.selected!==i){this.selected=i;this.drawGuide()}
    if(t==='hammer'||t==='grinder'){
      if(t==='hammer'&&this.hammer.blocked)return
      if(j?.placed&&Math.abs(hit.local.x-o.x)<widthOf(o)*.5+.02&&Math.abs(hit.local.y-o.y)<.058){this.report('Remove the box first');return}
      if(j?.pipe&&distanceToRun(hit.local,this.paths[i])<.069){this.report('PVC in this channel');return}
    }
    this.working=true
    if(this.repeat>0)return
    if(t==='hammer'||t==='grinder'){
      if(this.held<.085&&!pressed)return
      this.repeat=t==='hammer'?.18:.065
      if(this.cut(hit)){this.pulse=1;this.fx('crumble')}
      else if(t==='hammer')this.pulse=.34
      return
    }
    if(t==='spray'){
      if(this.sprayMode){
        if(!pressed)return
        const gang=this.sprayMode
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
        if(j.pipe){this.report('Conduit already connected');return}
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
      const length=this.paths[i].slice(1).reduce((n,p,k)=>n+p.distanceTo(this.paths[i][k]),0)
      if(!source)this.report('PVC cut · '+Math.round(length*1000)+' mm')
    }else if(t==='spring'&&j.levelled&&j.cut&&!j.bent&&held>.44){
      j.bent=true;if(!source)this.holdStopped=true;if(!source)this.report('Bend formed · release to withdraw spring')
    }else if(t==='spring'&&j.levelled&&j.bent&&!j.pipe&&pressed){
      this.inspect(i)
      if(this.runs[i].fraction<1){this.report('PVC blocked by masonry');return}
      if(this.boxes.clashes(hit.wall,this.paths[i])){this.report('Box in the chase');return}
      if(this.pvc.clashes(hit.wall,this.paths[i])){this.report('Another pipe occupies this chase');return}
      if(this.dabs(i).length!==3){this.report('Missing support · choose a backed chase');return}
      j.pipe=true;if(!source)this.report('20 mm PVC seated below the face')
    }
    else{if(pressed&&steps[before][0]!==t&&t!=='trowel')this.report(steps[before][1]);return}
    if(t!=='level'||j.levelled){this.fx(t);if(!source)this.pulse=1}
    this.refresh(i);this.advance();this.drawGuide()
  }
}
