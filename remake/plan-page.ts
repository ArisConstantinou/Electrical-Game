import './plan-page.css'
import {cases,rowName,rowCount,validRow} from './box-row'
import {clipboardTabs} from './clipboard-tabs'
import {faceFrame,panelRect,pickFixing,pickWall,roomInk,roomLayout,sentBoxes,wallInk,type RoomLayout} from './plan-ink'
import {fixingError,maxFixingHeight,snapFixing,type PlanFixing} from './plan-layout'
import {transferPlan} from './plan-transfer'
import {inDB} from './db-spec'
import {socketRow,validFeed,type Feed} from './socket-routes'
import {accessError} from './plan-access'
import {faceDistance,WallHighlight,WallView} from './plan-view'
import type {CrewOrders} from './crew-orders'

type Actions={work:()=>void,crew:()=>void,close:(e:Event)=>void,issued:(e:Event,n:number)=>void}
type Draft={via?:Feed,points:PlanFixing[],wall:number,back:boolean,circuit:number,selected:number,gang:1|2}
type Drag={pointer:number,dx:number,dy:number,u:number,v:number,moved:boolean,before:Draft}
const button=(id:string,label:string,attrs='')=>'<button type="button" data-plan="'+id+'" '+attrs+'>'+label+'</button>'
const close='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M5 15 15 5"/></svg>'
const icon=(d:string)=>'<svg viewBox="0 0 24 20" aria-hidden="true"><path d="'+d+'"/></svg>'
const one=icon('M4 2h16v16H4z M8 10a4 4 0 1 1 8 0a4 4 0 1 1-8 0')
const two=icon('M1 3h22v14H1z M4 10a3 3 0 1 1 6 0a3 3 0 1 1-6 0 M14 10a3 3 0 1 1 6 0a3 3 0 1 1-6 0')
const adjust=(key:string,label:string)=>'<div class="fp-step">'+
  button(key+'-','−','aria-label="Decrease '+label+' by 1 cm"')+
  '<b data-read="'+key+'"></b>'+button(key+'+','+','aria-label="Increase '+label+' by 1 cm"')+'</div>'
const cm=(n:number)=>Math.round(n*100)
const start=(wall:number):Draft=>({points:[],wall,back:false,selected:-1,circuit:1,gang:1})

export class PlanPage {
  private draft:Draft
  private history:Draft[]=[]
  private map=false
  private hover?:number
  private layout?:RoomLayout
  private highlight=new WallHighlight()
  private view:WallView
  get inspection(){return this.view.active?this.view.lens():undefined}
  private message=''
  private canvas?:HTMLCanvasElement
  private resize=new ResizeObserver(()=>this.draw())
  private drag?:Drag
  private inspectRun?:number
  private lastProgress=''
  private ink=0
  get active(){return !!this.canvas}
  get plan(){return this.orders.work.world.plan}
  private get wall(){return this.plan.walls.find(w=>w.id===this.draft.wall)??this.plan.walls[0]}
  private get selected(){return this.inspectRun===undefined?this.draft.points.find(p=>p.id===this.draft.selected):undefined}
  private get here(){return this.draft.points.filter(p=>p.wall===this.wall.id&&!!p.back===this.draft.back)}
  private get traces(){return [...this.orders.finishedLines,...this.orders.sprayJobs].filter(j=>j.circuit!==undefined)}
  private lastPanels=''
  private get boards(){return this.orders.work.db.items.filter(d=>d.wall.spec.id===this.wall.id&&d.back===this.draft.back)}
  private panelStatus(){return this.boards.map(d=>[d.run,+d.placed,d.pipes,d.ties,Math.floor(this.orders.work.db.progress(d.run)*100)].join('/')).join(',')}
  private get sent(){return sentBoxes(this.traces,this.wall.id,this.draft.back,id=>this.orders.planComplete(id))}
  get dispatchedComplete(){return !this.orders.sprayJobs.some(j=>j.circuit!==undefined)}
  constructor(private root:HTMLElement,private orders:CrewOrders,private actions:Actions){
    this.draft=start(this.plan.walls[0].id)
    this.view=new WallView(orders.work.world,()=>this.viewWall(false),()=>{
      this.draft.back=!this.draft.back
      this.chooseWall(this.draft.wall)
      this.viewWall(true)
    })
    root.addEventListener('click',e=>{
      const b=(e.target as Element).closest<HTMLButtonElement>('button[data-plan]')
      if(this.active&&!this.drag&&b&&!b.disabled)this.act(b.dataset.plan!,e)
    })
  }
  save(){return structuredClone(this.draft)}
  reset(saved?:Draft){
    this.hide()
    this.draft=start(this.plan.walls[0].id)
    this.history=[]
    if(!saved||!Array.isArray(saved.points)||saved.points.length>36)return
    const hasWall=(id:number)=>this.plan.walls.some(w=>w.id===id)
    const validCircuit=(n:number)=>Number.isInteger(n)&&n>=1&&n<=6
    // An overlapping draft is editable. Reject malformed or foreign geometry.
    if(!validFeed(saved.via)||!hasWall(saved.wall)||!validCircuit(saved.circuit)||typeof saved.back!=='boolean'||![1,2].includes(saved.gang))return
    const ids=new Set<number>()
    for(const p of saved.points){
      if(!p||!validRow(p)||!validFeed(p.via)||!hasWall(p.wall)||!Number.isSafeInteger(p.id)||p.id<1||p.id>36||ids.has(p.id)||
        !validCircuit(p.circuit)||![1,2].includes(p.gang)||typeof p.back!=='boolean'||
        !Number.isFinite(p.x)||!Number.isFinite(p.y))return
      const {x,y}=snapFixing(this.plan.walls.find(w=>w.id===p.wall)!,p.x,p.y,p.via)
      if(Math.abs(x-p.x)>.0051||Math.abs(y-p.y)>.0051)return
      ids.add(p.id)
    }
    if(rowCount(saved.points)>36)return
    this.draft=structuredClone(saved)
    if(!this.here.some(p=>p.id===saved.selected))this.select(this.here.at(-1)?.id??-1)
  }
  state(){
    return {...this.save(),active:this.active,map:this.map,hover:this.hover,viewing:this.view.active,notice:this.message,inspectRun:this.inspectRun,
      routes:this.traces.map(j=>({run:j.id,wall:j.wall,circuit:j.circuit,back:j.back,paused:!!j.paused,
        ends:j.ends?.map(b=>b&&[b.x,b.y,b.gang]),complete:this.orders.planComplete(j.id)}))}
  }
  private getNode<T extends HTMLElement=HTMLElement>(s:string){return this.root.querySelector<T>(s)!}
  private action(id:string){return this.getNode<HTMLButtonElement>('[data-plan="'+id+'"]')}
  open(){
    const root=this.root
    this.map=false;this.message='';this.lastProgress=''
    root.classList.add('cp-plan')
    root.hidden=false
    root.setAttribute('aria-label','Room plan')
    root.innerHTML='<header><div class="cp-heading"><small data-room></small><h2>Wall plan</h2></div>'+
      clipboardTabs('plan')+button('close',close,'aria-label="Close clipboard"')+'</header>'+
      '<div class="cp-body fp-body"><div class="fp-top">'+
      '<select aria-label="Select wall" data-wall>'+this.plan.walls.map(w=>
      '<option value="'+w.id+'">Wall '+w.id+' · '+w.width.toFixed(2)+' m</option>').join('')+'</select>'+
      button('face','Front','aria-label="Switch wall face"')+button('map','Room map')+'</div>'+
      '<canvas tabindex="0" aria-label="Wall elevation. Tap to add a box, drag to move. Use arrow keys for centimetres."></canvas>'+
      '<div class="fp-add">'+button('1',one+'<span>+ 1G</span>')+button('2',two+'<span>+ 2G</span>')+
      button('stack','Stack','title="Add a box at the same horizontal position"')+
      '<select aria-label="Circuit" data-circuit><option value="panel" disabled hidden>DB-01</option>'+Array.from({length:6},(_,i)=>'<option value="'+(i+1)+'">Circuit '+(i+1)+'</option>').join('')+'</select></div>'+
      '<div class="fp-feed"><select data-join aria-label="Join boxes to the right" title="Join boxes to the selected fixing">'+
      '<option value="">Join</option><option value="1">Join 1G</option><option value="2">Join 2G</option>'+
      '<option value="pop">Detach last</option></select><select data-via aria-label="PVC route for circuit">'+
      '<option value="wall">Direct on wall</option><option value="over">From above</option><option value="floor">From floor</option></select>'+
      button('row','4 × 2G · 50 cm','title="Add four double sockets with their lower edge 50 cm above the floor"')+'</div>'+
      '<div class="fp-edit"><select aria-label="Select fixing by height" data-point></select>'+
      '<select aria-label="Box size" data-gang><option value="panel" disabled hidden>DB</option><option value="1">1G</option><option value="2">2G</option></select>'+
      adjust('x','distance from left')+adjust('y','height')+'</div>'+
      '<output role="status" data-info></output><p class="fp-tip">Select a line or number. Elevation opens the drawing.</p></div>'+
      '<footer>'+button('prev','Previous','aria-label="Previous wall"')+button('next','Next','aria-label="Next wall"')+
      button('undo','Undo')+button('remove','Remove')+button('view','View wall')+button('send','Spray & assign','class="cp-primary"')+'</footer>'
    this.getNode('[data-room]').textContent='03  /  '+this.plan.name
    this.getNode<HTMLSelectElement>('[data-wall]').onchange=e=>this.chooseWall(Number((e.target as HTMLSelectElement).value))
    this.getNode<HTMLSelectElement>('[data-point]').onchange=e=>{
      const value=(e.target as HTMLSelectElement).value
      if(value==='draft'){this.inspectRun=undefined;this.refresh()}
      else if(value.startsWith('sent-'))this.inspect(Number(value.slice(5)))
      else {this.select(Number(value));this.refresh()}
    }
    this.getNode<HTMLSelectElement>('[data-gang]').onchange=e=>{
      this.remember()
      this.draft.gang=(e.target as HTMLSelectElement).value==='2'?2:1
      if(this.selected)this.selected.gang=this.draft.gang
      this.refresh()
    }
    this.getNode<HTMLSelectElement>('[data-join]').onchange=e=>{
      const menu=e.target as HTMLSelectElement,value=menu.value,p=this.selected
      menu.value=''
      if(!p||!value)return
      this.remember()
      if(value==='pop'){
        p.attached?.pop()
        if(!p.attached?.length)delete p.attached
      }else (p.attached??=[]).push(value==='2'?2:1)
      this.refresh()
    }
    this.getNode<HTMLSelectElement>('[data-via]').onchange=e=>{
      const via=(e.target as HTMLSelectElement).value as Feed
      this.remember()
      this.draft.via=via
      for(const p of this.here)if(p.circuit===this.draft.circuit)p.via=via
      this.refresh()
    }
    this.getNode<HTMLSelectElement>('[data-circuit]').onchange=e=>{
      const circuit=Number((e.target as HTMLSelectElement).value)
      this.remember()
      this.draft.circuit=circuit
      this.draft.via=this.here.find(p=>p.circuit===circuit)?.via??this.draft.via
      if(this.selected){this.selected.circuit=circuit;this.selected.via=this.draft.via}
      this.refresh()
    }
    const canvas=this.canvas=this.getNode<HTMLCanvasElement>('canvas')
    canvas.onpointerdown=e=>this.down(e)
    canvas.onpointermove=e=>this.move(e)
    canvas.onpointerleave=()=>this.hoverWall()
    canvas.onpointerup=e=>this.end(e,false)
    canvas.onlostpointercapture=canvas.onpointercancel=e=>this.end(e,true)
    this.resize.observe(canvas)
    this.refresh()
    canvas.focus({preventScroll:true})
  }
  hide(){
    if(!this.active)return
    if(this.drag)this.draft=this.drag.before
    this.resize.disconnect()
    this.drag=undefined;this.inspectRun=undefined;this.canvas=undefined;this.map=false;this.message=''
    this.view.close()
    this.root.inert=false
    this.highlight.clear()
    this.hover=undefined;this.layout=undefined
    this.root.classList.remove('cp-plan','fp-map')
    this.root.hidden=true;this.root.replaceChildren()
  }
  private chooseWall(wall:number){
    this.draft.wall=wall
    this.hover=undefined
    // Selection stays on the map. Only the Elevation button (or Enter)
    // switches to the editable drawing, so a second tap cannot add a box.
    this.select(this.here.find(p=>p.id===this.draft.selected)?.id??this.here.at(-1)?.id??-1)
    this.refresh()
  }
  private cycle(step:number){
    const walls=this.plan.walls
    const index=walls.findIndex(w=>w.id===this.wall.id)
    this.chooseWall(walls[(index+step+walls.length)%walls.length].id)
  }
  private hoverWall(id?:number){
    if(!this.map||id===this.hover||this.view.active)return
    this.hover=id
    this.mapReadout()
    this.draw()
  }
  private mapReadout(){
    const w=this.plan.walls.find(w=>w.id===this.hover)??this.wall
    const hovering=this.hover!==undefined
    const world=this.orders.work.world
    this.highlight.show(world,w,hovering)
    this.canvas!.style.cursor=hovering?'pointer':'default'
    this.getNode('[data-info]').textContent=(hovering&&w.id!==this.draft.wall?'Hover':'Selected')+' · Wall '+w.id+
      ' · '+w.width.toFixed(2)+' × '+w.height.toFixed(2)+' m · '+Math.round(w.depth*100)+' cm · '+faceDistance(w,this.draft.back,world.player).toFixed(1)+' m away'
  }
  private liveInfo(){
    const work=this.orders.work,w=this.wall,back=this.draft.back
    const wall=work.world.walls.find(a=>a.spec.id===w.id)!
    let boxes=work.boxes.items.filter(b=>b.wall===wall&&b.back===back).length
    const boards=this.boards
    let paths=0,slab=boards.length>0||this.orders.sprayJobs.some(j=>j.floor&&j.wall===w.id&&j.back===back)
    for(const p of work.pvc.pipes){
      if(p.floor){
        if(!p.floor.legs.some(l=>l.wall===wall&&l.back===back))continue
        slab=true
      }else if(p.wall!==wall||p.back!==back)continue
      paths++
    }
    if(!back)work.outlets.forEach((o,i)=>{
      if(o.wall!==w.id)return
      if(work.jobs[i].placed)boxes++
      if(work.jobs[i].pipe)paths++
    })
    const label='Live · '+faceDistance(w,back,work.world.player).toFixed(1)+' m away · '+boxes+(boxes===1?' box':' boxes')+' · '+paths+(paths===1?' PVC run':' PVC runs')+
      boards.map(d=>' · DB-01 '+d.pipes+'/6').join('')
    return {label,slab}
  }
  private viewWall(open:boolean){
    this.hover=undefined
    this.highlight.clear()
    this.root.inert=open
    this.root.hidden=open
    if(open)this.view.open(this.wall,this.draft.back,this.here,this.liveInfo())
    else{
      this.view.close()
      this.refresh()
      this.canvas?.focus({preventScroll:true})
    }
  }
  private inspect(run:number){
    this.inspectRun=run
    this.message=''
    this.refresh()
  }
  private select(id:number){
    this.inspectRun=undefined
    this.draft.selected=id
    const p=this.selected
    if(p){this.draft.circuit=p.circuit;this.draft.gang=p.gang;this.draft.via=p.via??'wall'}
    this.message=''
  }
  private remember(old=this.save()){
    this.history.push(old)
    if(this.history.length>40)this.history.shift()
    this.message=''
  }
  private add(gang:1|2,x:number,y:number){
    const d=this.draft
    if(rowCount(d.points)>=36){this.message='Send this batch before adding more boxes.';this.refresh();return}
    let id=1
    while(d.points.some(p=>p.id===id))id++
    d.points.push({id,wall:d.wall,back:d.back,gang,circuit:d.circuit,via:d.via,...snapFixing(this.wall,x,y,d.via)})
    this.select(id)
    this.map=false
    this.refresh()
  }
  private place(gang:1|2,stack:boolean){
    const a=this.selected,wall=this.wall
    if(stack&&!a)return
    const installed=this.traces
    const clear=(x:number,y:number)=>!this.draft.points.some(p=>p.wall===wall.id&&cases(p,p.back).some(b=>Math.hypot(b.x-x,b.y-y)<.30-1e-8))&&
      !this.boards.some(d=>inDB(d,x,y,this.draft.back,.11))&&
      !installed.some(j=>j.wall===wall.id&&j.ends?.some(b=>b&&cases(b,j.back).some(q=>Math.hypot(q.x-x,q.y-y)<.30-1e-8)))
    const trySpot=(x:number,y:number)=>{
      const p=snapFixing(wall,x,y,this.draft.via)
      if(!clear(p.x,p.y))return false
      this.remember();this.add(gang,p.x,p.y);return true
    }
    if(stack&&a){
      for(const delta of [.40,-.40,.30,-.30])if(trySpot(a.x,a.y+delta))return
      for(let h=32;h<=cm(maxFixingHeight(wall));h++)if(trySpot(a.x,h/100))return
      this.message='No more space in this column. Move a box or start another column.'
    }else{
      const y=a?.y??.65
      if(a&&trySpot(a.x+(this.draft.back?-.65:.65),y))return
      for(const height of [y,1.05,1.45,1.85,2.25,maxFixingHeight(wall),.32]){
        for(const t of [-.16,.16,0,-.32,.32,-.44,.44])if(trySpot(t*wall.width,height))return
      }
      this.message='Tap a clear spot on the wall or select another wall.'
    }
    this.refresh()
  }
  private act(id:string,e:Event){
    const d=this.draft,p=this.selected
    switch(id){
      case 'work':this.actions.work();return
      case 'crew':this.actions.crew();return
      case 'close':this.actions.close(e);return
      case 'prev':case 'next':this.cycle(id==='next'?1:-1);return
      case 'view':this.viewWall(true);return
      case 'map':this.hover=undefined;this.map=!this.map;this.message='';break
      case 'face':d.back=!d.back;this.chooseWall(d.wall);return
      case '1':case '2':this.place(id==='1'?1:2,false);return
      case 'stack':this.place(d.gang,true);return
      case 'row':{
        const row=socketRow(this.wall,d.back,d.circuit,d.via==='over'?'over':'floor')
        if(!row.length){this.message='Choose a wall at least 3.02 m wide.';break}
        if(this.here.some(a=>a.circuit===d.circuit)){
          this.message='Choose an empty circuit for the row.';break
        }
        let id=1
        for(const a of row){
          while(d.points.some(p=>p.id===id))id++
          a.id=id++
        }
        const warning=fixingError(this.plan,[...d.points,...row])
        if(warning){this.message=warning;break}
        this.remember()
        d.points.push(...row)
        this.select(row[0].id)
        break
      }
      case 'undo':this.draft=this.history.pop()??d;this.inspectRun=undefined;this.map=false;this.message='';break
      case 'remove':
        if(!p)return
        this.remember();d.points=d.points.filter(a=>a!==p);this.select(this.here.at(-1)?.id??-1);break
      case 'send':{
        if(!d.points.length||this.drag)return
        const result=transferPlan(this.orders,d.points)
        if(result.error){this.message=result.error;break}
        const n=rowCount(d.points)
        this.history=[];d.points=[];d.selected=-1;d.circuit=d.circuit%6+1
        this.actions.issued(e,n)
        return
      }
      default:{
        if(!p)return
        const sign=id.endsWith('+')?1:-1
        const next=snapFixing(this.wall,p.x+(id[0]==='x'?(d.back?-1:1)*sign*.01:0),p.y+(id[0]==='y'?sign*.01:0),p.via)
        if(id[0]==='x')next.y=p.y
        else next.x=p.x
        if(next.x===p.x&&next.y===p.y)return
        this.remember()
        Object.assign(p,next)
      }
    }
    this.refresh()
  }
  key(e:KeyboardEvent){
    if(!this.canvas)return false
    if(this.drag)return true
    if(this.view.active){
      if(e.code==='Escape'||e.code==='KeyV'||e.code==='Tab'){
        if(!e.repeat)this.viewWall(false)
        return true
      }
      return false
    }
    if(e.target instanceof HTMLSelectElement){
      if(e.code!=='Enter')return false
      this.canvas.focus({preventScroll:true})
      return true
    }
    if(e.code==='KeyV'){if(!e.repeat)this.viewWall(true);return true}
    if(this.map){
      if(e.code==='ArrowLeft'||e.code==='ArrowRight'){
        this.cycle(e.code==='ArrowLeft'?-1:1)
        return true
      }
      if(e.code==='Enter'&&e.target===this.canvas){this.act('map',e);return true}
      return false
    }
    const action:Record<string,string>={ArrowLeft:'x-',ArrowRight:'x+',ArrowUp:'y+',ArrowDown:'y-',Delete:'remove',
      Digit1:'1',Digit2:'2',KeyS:'stack'}
    const id=action[e.code]
    if(!id||this.action(id).disabled)return false
    this.act(id,e);return true
  }
  private frame(){
    return faceFrame(this.wall,this.draft.back,this.canvas!.clientWidth,this.canvas!.clientHeight)
  }
  // Pointer capture keeps offsetX/Y in the unprojected paper plane even
  // during a drag off the tilted edge of the board.
  private down(e:PointerEvent){
    if(this.drag||e.button!==0||!e.isPrimary)return
    const c=this.canvas!,u=e.offsetX,v=e.offsetY
    if(this.map){
      const id=this.layout&&pickWall(this.layout,u,v,e.pointerType==='touch')
      if(id!==undefined)this.chooseWall(id)
      return
    }
    const frame=this.frame()
    const hit=pickFixing(frame,u,v,e.pointerType==='touch',this.here,this.sent)
    if(hit&&'run' in hit){
      this.inspect(hit.run)
      return
    }
    if(!hit)for(const d of this.boards){
      const box=panelRect(frame,d)
      if(Math.abs(u-box.x)<box.half+3&&v>=box.y-box.height-3&&v<=frame.floor+5){
        this.inspect(d.run);return
      }
    }
    const before=this.save(),q=frame.local(u,v)
    if(hit)this.select(hit.id)
    else{
      if(u<frame.left||u>frame.right||v<frame.top||v>frame.floor||rowCount(this.draft.points)>=36||accessError(this.plan,this.wall,this.draft.back))return
      this.add(this.draft.gang,this.align(q.x),q.y)
    }
    const p=this.selected!
    this.drag={pointer:e.pointerId,dx:p.x-q.x,dy:p.y-q.y,u,v,moved:false,before}
    if(!document.pointerLockElement)c.setPointerCapture(e.pointerId)
    this.refresh()
  }
  private align(x:number,skip?:number){
    let gap=.065
    const target=x
    for(const p of this.here){
      const d=Math.abs(p.x-target)
      if(p.id!==skip&&d<gap){gap=d;x=p.x}
    }
    return x
  }
  private move(e:PointerEvent){
    if(this.map){
      if(this.layout&&e.pointerType!=='touch'&&e.isPrimary)this.hoverWall(pickWall(this.layout,e.offsetX,e.offsetY))
      return
    }
    const d=this.drag,p=this.selected
    if(!d||d.pointer!==e.pointerId||!p)return
    // Selecting a slightly offset box must not snap it into a nearby column.
    if(!d.moved&&Math.hypot(e.offsetX-d.u,e.offsetY-d.v)<2)return
    d.moved=true
    const q=this.frame().local(e.offsetX,e.offsetY)
    const next=snapFixing(this.wall,this.align(q.x+d.dx,p.id),q.y+d.dy,p.via)
    if(next.x===p.x&&next.y===p.y)return
    Object.assign(p,next);this.message='';this.refresh(true)
  }
  private end(e:PointerEvent,cancel:boolean){
    if(this.drag?.pointer!==e.pointerId)return
    if(!cancel)this.move(e)
    const {before}=this.drag
    this.drag=undefined
    if(cancel)this.draft=before
    else if(JSON.stringify(before.points)!==JSON.stringify(this.draft.points))this.remember(before)
    this.refresh()
  }
  private draw(){
    const c=this.canvas
    if(!c||!c.clientWidth||!c.clientHeight)return
    const d=this.draft
    if(this.map){
      if(!this.layout||this.layout.width!==c.clientWidth||this.layout.height!==c.clientHeight)
        this.layout=roomLayout(this.plan,c.clientWidth,c.clientHeight)
      roomInk(c,this.layout,d.wall,this.hover,d.points,this.orders.work.world.player,d.back)
    }else wallInk(c,this.plan,this.wall,d.back,d.points,this.selected?.id??-1,this.traces,id=>this.orders.planComplete(id),this.inspectRun,this.boards)
    c.dataset.ink=String(++this.ink)
  }
  progress(){
    const traces=this.traces.filter(j=>j.floor?.kind!=='drops')
    if(!traces.length)return ''
    const finished=traces.filter(j=>this.orders.planComplete(j.id)).length
    const paused=traces.filter(j=>j.paused).length
    return finished+'/'+traces.length+' runs fitted'+(paused?' · '+paused+' paused':'')
  }
  update(){
    if(this.view.active)this.view.update(this.liveInfo())
    else if(this.active&&!this.drag&&(this.progress()!==this.lastProgress||this.panelStatus()!==this.lastPanels))this.refresh()
  }
  private refresh(moving=false){
    if(!this.canvas||this.view.active)return
    const d=this.draft,wall=this.wall,sent=this.sent
    const fixed=sent.find(b=>b.run===this.inspectRun)
    const boards=this.boards,panel=boards.find(d=>d.run===this.inspectRun)
    const locked=!!(panel||fixed)
    if(!locked)this.inspectRun=undefined
    const p=this.selected,read=fixed??p,location=panel??read
    const reserved=d.points.flatMap(a=>cases(a,a.back)).find(p=>this.orders.work.db.items.some(db=>p.wall===db.wall.spec.id&&inDB(db,p.x,p.y,!!p.back,p.gang===2?.091:.056)))
    const error=reserved?'Wall '+reserved.wall+' · Leave the DB-01 and its lower chase clear.':d.points.length?fixingError(this.plan,d.points):''
    const unavailable=this.map?'':accessError(this.plan,wall,d.back)
    if(!moving){
      this.getNode<HTMLSelectElement>('[data-wall]').value=String(d.wall)
      this.getNode<HTMLSelectElement>('[data-circuit]').value=panel?'panel':String(fixed?.circuit??d.circuit)
      const join=this.getNode<HTMLSelectElement>('[data-join]')
      join.disabled=!p||this.map||!!this.drag
      join.options[1].disabled=join.options[2].disabled=rowCount(d.points)>=36
      join.options[3].disabled=!p?.attached?.length
      const feed=this.getNode<HTMLSelectElement>('[data-via]')
      feed.value=panel?'floor':fixed?fixed.via:d.via??'wall'
      feed.disabled=locked||this.map||!!this.drag
      this.action('row').disabled=this.map||!!unavailable||rowCount(d.points)>32||!!this.drag
      const list=this.getNode<HTMLSelectElement>('[data-point]')
      const options=[...this.here,...sent].sort((a,b)=>b.y-a.y||a.x-b.x).map(a=>{
        const key='run' in a?'sent-'+a.run:a.id
        const name='run' in a?'C'+a.circuit:'#'+a.id
        return '<option value="'+key+'">'+name+' · '+(a.via==='floor'||a.via==='over'?'Base '+cm(a.y-.037):cm(a.y))+' cm'+('run' in a?' · '+a.status:'')+'</option>'
      }).join('')
      const boardOptions=boards.map(b=>'<option value="sent-'+b.run+'">DB-01 · '+cm(b.y)+' cm · '+b.pipes+'/6 PVC</option>').join('')
      const inspectable=sent.length+boards.length>0
      list.innerHTML=(inspectable?'<option value="draft">'+(locked?'Back to draft':'Select box')+'</option>':'')+
        (options+boardOptions||'<option>No boxes</option>')
      if(locked)list.value='sent-'+this.inspectRun
      else if(p)list.value=String(p.id)
      else if(inspectable)list.value='draft'
      list.disabled=(!p&&!inspectable)||this.map||!!this.drag
      const size=this.getNode<HTMLSelectElement>('[data-gang]')
      size.value=panel?'panel':String(fixed?.gang??d.gang)
      size.disabled=locked||this.map||!!this.drag
      this.getNode<HTMLSelectElement>('[data-wall]').disabled=!!this.drag
      this.getNode<HTMLSelectElement>('[data-circuit]').disabled=locked||this.map||!!this.drag
      for(const id of ['1','2'])this.action(id).disabled=this.map||!!unavailable||rowCount(d.points)>=36
      this.action('face').textContent=d.back?'Rear':'Front'
      this.action('face').setAttribute('aria-label',d.back?'Rear · Switch to front':'Front · Switch to rear')
      this.action('map').textContent=this.map?'Elevation':'Room map'
      this.root.classList.toggle('fp-map',this.map)
      if(!this.map){
        this.highlight.clear()
        this.canvas.style.cursor=''
      }
      this.canvas.setAttribute('aria-label',this.map?'Room map. Select a wall or number. Arrows select, Enter opens elevation, V views the wall.':'Wall '+wall.id+' elevation. Tap to add, drag to move, arrows to adjust.')
      for(const id of ['x+','x-','y+','y-','remove'])this.action(id).disabled=!p||this.map
      if(p){
        this.action('y+').disabled=this.map||p.y>=maxFixingHeight(wall)
        this.action('y-').disabled=this.map||p.y<=.32
      }
      this.action('stack').disabled=!p||this.map||!!unavailable||rowCount(d.points)>=36
      this.action('undo').disabled=!this.history.length
      this.action('send').textContent=d.points.length?'Spray & assign ('+rowCount(d.points)+')':'Spray & assign'
    }
    this.action('send').disabled=!d.points.length||!!error||!!this.drag
    this.getNode('[data-read=x]').textContent=location&&!this.map?'X '+cm(wall.width/2+(d.back?-location.x:location.x))+' cm':'X —'
    const bottom=read?.via==='floor'||read?.via==='over'
    this.getNode('[data-read=y]').textContent=location&&!this.map?(bottom?'↑ '+cm(location.y-.037):'Y '+cm(location.y))+' cm':'Y —'
    this.lastProgress=this.progress()
    this.lastPanels=this.panelStatus()
    const info=this.getNode('[data-info]')
    const inspection=panel&&!this.map?'DB-01 · 11 cm · '+panel.pipes+'/6 PVC · '+
      (this.orders.work.db.complete(panel)?'Complete':Math.floor(this.orders.work.db.progress(panel.run)*100)+'%'):fixed&&!this.map?fixed.status+' · C'+fixed.circuit+' · '+rowName(fixed)+' · '+
      (bottom?'Base '+cm(fixed.y-.037):'Centre '+cm(fixed.y))+' cm · Sent boxes are locked.':''
    info.classList.toggle('fp-error',!!(this.message||!inspection&&(error||unavailable)))
    if(this.map){
      info.classList.remove('fp-error')
      this.mapReadout()
    }else info.textContent=this.message||inspection||error||unavailable||(p?.attached?.length?rowName(p)+' · Joined 20 / 16 mm · Moves as one':
      p&&p.y>=maxFixingHeight(wall)?'Maximum height · '+cm(maxFixingHeight(wall))+' cm · 20 cm below the top.':
      p&&bottom?'Base '+cm(p.y-.037)+' cm · '+(p.via==='floor'?'Two drops per box · Two open ends':'Upper entries · Two open ends'):
      p?'Drag to move · Stack keeps X · Y is height above floor.':
      this.traces.some(j=>j.wall===wall.id&&j.back===d.back&&j.floor)?this.lastProgress+' · Gold rings mark open ends.':
      boards.length?'Select DB-01 to check its depth and lower entries.':
      this.lastProgress?this.lastProgress+' · Tap the wall to add more.':'Tap to add · Drag to move · Same circuit joins boxes on this wall.')
    this.draw()
  }
}
