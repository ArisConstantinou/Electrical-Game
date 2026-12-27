import './order-panel.css'
import {clipboardTabs} from './clipboard-tabs'
import {apprenticeNames} from './crew'
import {maxBends,type CrewCommand,type CrewOrders} from './crew-orders'
import {OrderDraft} from './order-draft'
import {dispatchRow} from './plan-transfer'
import {el} from './input'

type Task=Exclude<CrewCommand['kind'],'floor'>
type WorkerStatus=ReturnType<CrewOrders['status']>[number]
type Gesture=KeyboardEvent|MouseEvent
type Host={
  playing:()=>boolean
  available:()=>boolean
  edit:()=>void
  draw:(e:Gesture,spray:boolean)=>void
  putAway:()=>void
  resume:(e:Gesture)=>void
  manage:()=>void
  work:()=>void
}
const tasks:Task[]=['chisel','mix','bend']
const titles={chisel:'Chisel wall',mix:'Mix cement',bend:'Bend pipes'}
const hotkeys=['C','M','B']
const key=(label:string|number)=>'<kbd>'+label+'</kbd>'
const button=(id:string,text:string,extra='')=>'<button data-order="'+id+'" '+extra+'>'+text+'</button>'
const close='<svg viewBox="0 0 20 20"><path d="m5 5 10 10M5 15 15 5"/></svg>'
const back='<svg viewBox="0 0 20 20"><path d="M16 10H4m6-6-6 6 6 6"/></svg>'
const plural=(n:number,s:string)=>n+' '+s+(n===1?'':'s')
function updateText(node:Element,text:string){
  if(node.textContent!==text)node.textContent=text
}

export class OrderPanel {
  private root=el('crewPlan')
  private icons=(el('taskIcons') as HTMLTemplateElement).content
  private draft:OrderDraft
  private task?:Task
  private quantity=1
  private reviewing=false
  private notice=''
  private walking=new Map<number,{target:string,since:number}>()
  private worker=-1
  active=false
  get selected(){return this.active&&!this.reviewing?this.worker:-1}
  private pen?:'spray'|'assign'
  private get drawing(){return this.pen==='spray'}
  get targeting(){return this.pen==='assign'}
  get aiming(){return !!this.pen}
  private get choosingLine(){return this.task==='chisel'&&this.worker>=0&&!this.aiming}
  constructor(private orders:CrewOrders,private ui:Host){
    this.draft=new OrderDraft(orders)
    this.root.onclick=e=>{
      const b=(e.target as Element).closest<HTMLButtonElement>('button[data-order]')
      if(b&&!b.disabled)this.act(b.dataset.order!,e)
    }
    // Consume a key before the normal tool, mouse-lock or settings handler can
    // also use it, including on the same keystroke that returns to play.
    window.addEventListener('keydown',e=>this.keyboard(e),true)
  }
  private keyboard(e:KeyboardEvent){
    if(e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented)return
    const code=e.code,number=/^(Digit|Numpad)[123]$/.test(code)?Number(code.slice(-1))-1:-1
    const toggle=code==='KeyQ'&&e.shiftKey
    if(!this.active){
      if(!this.ui.playing()||!toggle&&code!=='KeyJ')return
      e.preventDefault();e.stopImmediatePropagation()
      if(!e.repeat)this.open()
      return
    }
    if(!this.aiming&&code==='KeyG')return
    if(!this.aiming&&code==='Enter'&&document.activeElement?.matches('[data-open-plan],[data-open-settings],[data-toggle-shift]'))return
    if(this.aiming&&/^(Key[WASDECRMF]|Arrow(Up|Down|Left|Right)|Space|Shift(Left|Right))$/.test(code))return
    if(!this.aiming&&(['Tab','PageUp','PageDown'].includes(code)||!e.shiftKey&&(code==='KeyQ'||code==='KeyE'))){
      e.preventDefault();e.stopImmediatePropagation()
      if(!e.repeat&&code!=='KeyE')this.ui.work()
      return
    }
    if(code==='Tab'||code==='Space'&&(e.target as Element)?.closest?.('#crewPlan button'))return
    e.preventDefault();e.stopImmediatePropagation()
    if(e.repeat)return
    if(toggle||code==='KeyQ'){this.review(e);return}
    if(code==='Escape'||code==='Backspace'){this.back(e);return}
    if(!this.aiming&&/^Key[WASD]$/.test(code)){
      this.cycle(code==='KeyW'||code==='KeyA'?-1:1,code==='KeyA'||code==='KeyD')
      return
    }
    if(code==='Enter'||code==='NumpadEnter'){
      const focused=document.activeElement as HTMLButtonElement|null
      if(focused&&this.root.contains(focused)&&focused.dataset.order&&!focused.disabled)this.act(focused.dataset.order,e)
      else if(this.aiming)this.pick(this.worker)
      else this.focusDefault()
      return
    }
    if(this.reviewing)return
    if(number>=0){this.pick(number);return}
    if(this.aiming)return
    if(this.choosingLine&&(code==='KeyF'||code==='KeyR')){this.startLine(e,code==='KeyR');return}
    if(code==='KeyJ'&&!this.draft.tasks.length){this.manage();return}
    if(this.task==='bend'){
      if(['ArrowRight','ArrowUp','Equal','NumpadAdd'].includes(code)){this.adjust(1);return}
      if(['ArrowLeft','ArrowDown','Minus','NumpadSubtract'].includes(code)){this.adjust(-1);return}
    }
    const idx=hotkeys.indexOf(code.slice(3))
    if(idx>=0)this.choose(tasks[idx])
  }
  private focus(button?:HTMLButtonElement){
    if(!button)return
    button.focus({preventScroll:true})
    button.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  private focusDefault(preferred?:string){
    const choice=preferred??(this.reviewing?'apply':this.choosingLine?'assign':
      !this.task&&this.worker>=0?'task:chisel':'worker:'+Math.max(this.worker,0))
    const find=(selector:string)=>this.root.querySelector<HTMLButtonElement>(selector)
    this.focus(find('[data-order="'+choice+'"]:enabled')??find('.cp-body button:enabled')??find('header button:enabled')??undefined)
  }
  private cycle(direction:number,horizontal:boolean){
    const current=document.activeElement as HTMLButtonElement|null
    const inFooter=current&&this.root.contains(current)&&current.closest('footer')
    if(horizontal&&this.task==='bend'&&!this.reviewing&&!inFooter&&this.orders.count){
      this.adjust(direction)
      if(!current||current.disabled||!this.root.contains(current))this.focusDefault()
      return
    }
    // Keep the paired footer buttons together horizontally. W/S can always
    // leave the footer and reach the list, even in a long scrolling review.
    const options=Array.from(this.root.querySelectorAll<HTMLButtonElement>(
      '.cp-body button:enabled:not([data-order^="quantity:"]),footer button:enabled,header [data-order=work]'))
    const pair=horizontal&&this.reviewing&&inFooter?options.filter(b=>inFooter.contains(b)):[]
    const list=pair.length>1?pair:options
    const i=current?list.indexOf(current):-1
    if(i<0){this.focus(direction>0?list[0]:list.at(-1));return}
    this.focus(list[(i+direction+list.length)%list.length])
  }
  private act(id:string,e:Gesture){
    const [action,value]=id.split(':')
    switch(action){
      case 'work':this.ui.work();break
      case 'erase-db':{
        this.orders.note=this.orders.eraseDBMark(Number(value))
        this.render()
        break
      }
      case 'panel':{
        if(this.draft.tasks.length||this.task||this.aiming)return
        const d=this.orders.work.db.find(Number(value))
        if(!d||this.orders.work.db.complete(d))return this.render()
        this.orders.note=this.orders.assignSpray(d.run)
        this.render()
        break
      }
      case 'sockets':{
        if(this.draft.tasks.length||this.task||this.aiming)return
        const error=dispatchRow(this.orders)
        if(error){this.warn(error);return}
        this.orders.note='4 double sockets · Base 50 cm · 3 apprentices'
        this.exit(e)
        break
      }
      case 'assign':case 'spray':this.startLine(e,action==='spray');break
      case 'worker':this.pick(Number(value));break
      case 'task':this.choose(value as Task);break
      case 'quantity':this.adjust(Number(value));break
      case 'remove':this.draft.remove(Number(value));this.notice='';this.render(id);break
      case 'review':this.review(e);break
      case 'apply':this.apply(e);break
      case 'cancel':this.exit(e);break
      case 'back':this.back(e);break
      case 'manage':this.manage();break
    }
  }
  open(){
    if(!this.ui.playing()||!this.ui.available())return
    this.showPage()
  }
  // Paging away suspends keyboard capture but keeps unsubmitted orders,
  // the chosen worker, and the review step until Apply or Cancel.
  leavePage(){
    if(!this.active||this.aiming)return
    this.active=false
    this.render()
  }
  showPage(){
    this.active=true
    this.ui.edit()
    this.render()
  }
  private choose(task:Task){
    if(this.task===task&&!this.reviewing&&!this.notice)return
    this.notice='';this.reviewing=false
    this.task=task;this.quantity=1
    this.render()
  }
  private startLine(e:Gesture,spray:boolean){
    if(spray&&this.draft.full){this.task=undefined;this.warn('Review your lines before spraying more.');return}
    if(spray)this.draft.beginLine()
    this.pen=spray?'spray':'assign'
    this.notice=''
    this.render()
    this.ui.draw(e,spray)
  }
  private stopLine(keep=false){
    this.draft.finishLine(keep?this.worker:undefined)
    this.pen=undefined;this.task=undefined
    this.ui.putAway()
    this.ui.edit()
  }
  confirmTarget(){
    if(!this.targeting)return
    const {work}=this.orders
    work.world.view()
    const target=this.draft.wallLines()
    if(!target.runs){this.refresh();return}
    this.draft.tasks.push({kind:'chisel',worker:this.worker,runs:target.runs})
    this.stopLine()
    this.render()
  }
  private pick(worker:number){
    if(worker<0||worker>=this.orders.count||this.reviewing)return
    if(worker===this.worker&&!this.task&&!this.aiming&&!this.notice){this.focusDefault();return}
    this.notice=''
    if(this.targeting){if(worker===this.worker)this.confirmTarget();return}
    if(this.drawing){
      if(worker!==this.worker){this.warn('Press '+(this.worker+1)+' to confirm the line.');return}
      if(!this.draft.marked){this.warn('Spray a line on a nearby wall first.');return}
      this.stopLine(true)
    }else{
      this.worker=worker
      if(this.task==='chisel'){this.render();return}
      if(this.task==='bend')this.draft.tasks.push({kind:'bend',worker,count:this.quantity})
      if(this.task==='mix')this.draft.tasks.push({kind:'mix',worker})
    }
    this.task=undefined;this.quantity=1
    this.render()
  }
  private adjust(delta:number){
    this.quantity=Math.min(maxBends,Math.max(1,this.quantity+delta))
    el('pipeCount').textContent=String(this.quantity)
    for(const b of this.root.querySelectorAll<HTMLButtonElement>('[data-order^="quantity:"]'))
      b.disabled=b.dataset.order?.endsWith(':-1')?this.quantity===1:this.quantity===maxBends
  }
  private back(e:Gesture){
    this.notice=''
    if(this.reviewing)this.reviewing=false
    else if(this.aiming)this.stopLine()
    else if(this.task)this.task=undefined
    else if(this.worker!==-1)this.worker=-1
    else if(this.draft.tasks.length)this.reviewing=true
    else{this.exit(e);return}
    this.render()
  }
  review(e:Gesture){
    if(this.aiming){this.warn('Confirm with '+(this.worker+1)+' or go back to discard.');return}
    if(!this.draft.tasks.length){this.exit(e);return}
    this.notice=''
    this.reviewing=!this.reviewing
    this.render()
  }
  private warn(msg:string){this.notice=msg;this.render()}
  private apply(e:Gesture){
    if(!this.reviewing||!this.draft.tasks.length)return
    const count=this.draft.tasks.length,error=this.draft.apply()
    if(error){this.warn(error);return}
    this.orders.note=plural(count,'order')+' sent'
    this.exit(e)
  }
  private manage(){
    if(this.draft.tasks.length||this.aiming)return
    this.reset()
    this.ui.manage()
  }
  private exit(e:Gesture){
    this.reset()
    this.ui.resume(e)
  }
  reset(){
    if(this.aiming)this.ui.putAway()
    this.pen=undefined
    this.draft.clear()
    this.walking.clear()
    this.worker=-1;this.task=undefined;this.quantity=1;this.notice=''
    this.active=this.reviewing=false
    this.render()
  }
  private face(id:number){
    const src=this.orders.work.world.crew.portrait(id)
    return '<span class="cp-face">'+(src?'<img alt="" src="'+src+'">':'')+'</span>'
  }
  private label(task:CrewCommand){
    if(task.kind==='floor')return 'Connect floor PVC'
    if(task.kind==='bend')return 'Bend pipes × '+task.count
    if(task.kind==='mix')return 'Mix cement'
    const walls=this.draft.walls(task)
    if(!walls.length)return 'Line no longer available'
    return 'Chisel wall'+(walls.length>1?'s ':' ')+walls.join(', ')+(task.runs.length>1?' · '+task.runs.length+' lines':'')
  }
  private roster(){
    const n=this.orders.count
    if(!n)return '<p>No apprentices on site.</p>'+button('manage','Set crew size '+key('J'),'class="cp-primary"')
    const cards=Array.from({length:n},(_,i)=>{
      const selected=i===this.worker,qty=this.draft.tasks.filter(t=>t.worker===i).length
      const status='<small data-status="'+i+'"><span></span><span></span></small><small class="cp-next" hidden></small>'
      const name='<b>'+apprenticeNames[i]+'</b>'+(qty?'<em>+'+qty+' draft</em>':'')
      return button('worker:'+i,this.face(i)+'<span class="cp-person">'+name+(n===1?status:'')+'</span>'+
        key(i+1)+(n>1?status:''),
        'class="cp-person-row" aria-pressed="'+selected+'"')
    }).join('')
    return n===1?cards:'<div class="cp-roster">'+cards+'</div>'
  }
  private reviewRows(){
    let html=''
    for(let i=0;i<this.orders.count;i++){
      const rows=this.draft.tasks.map((t,j)=>({t,j})).filter(({t})=>t.worker===i)
      if(!rows.length)continue
      html+='<div class="cp-owner">'+this.face(i)+apprenticeNames[i]+'</div>'
      rows.forEach(({t,j},index)=>{
        const description=this.label(t)
        html+='<div class="cp-line"><small>'+(index+1)+'</small>'+description+button('remove:'+j,close,
          'aria-label="Remove '+description+' for '+apprenticeNames[i]+'"')+'</div>'
      })
    }
    return html||'<p>No orders left.</p>'
  }
  private actions(){
    return '<div class="cp-actions">'+tasks.map((t,i)=>button('task:'+t,
      this.icons.querySelector('svg[data-task="'+t+'"]')!.outerHTML+'<span>'+titles[t]+'</span>'+key(hotkeys[i]))).join('')+'</div>'
  }
  private upcoming(s:WorkerStatus){
    const {id,point,spray}=s,commands=this.orders.commands(id)
    const requested=new Set<number>(),items:string[]=[]
    for(const c of commands){
      if(c.kind==='chisel')for(const run of c.runs)requested.add(run)
      items.push(c.kind==='floor'?'Floor PVC':c.kind==='bend'?'Bend × '+c.count:c.kind==='mix'?'Mix cement':plural(c.runs.length,'chase'))
    }
    if(point<0&&(spray===undefined||requested.has(spray))){
      const current=commands[0]
      if(current?.kind==='chisel'&&current.runs.length>1)items[0]=plural(current.runs.length-1,'chase')
      else items.shift()
    }
    for(const j of this.orders.sprayJobs){
      if(j.owner!==id||j.id===spray||requested.has(j.id))continue
      items.push((j.db?'Fit DB-01':j.ends?'Fit':'Chisel')+' wall '+j.wall)
    }
    for(const i of this.orders.queue(id))if(i!==point)items.push('Point '+(i+1))
    return items
  }
  activity(s:WorkerStatus){
    // The IK solver briefly reports walking while moving the bit to the
    // next contact. Only a sustained approach changes the visible task.
    const {id,label,spray,point,blocked}=s
    const contact=s.action==='chisel'||!s.action&&(spray!==undefined||point>=0)
    if(!blocked&&contact&&label.startsWith('Walking · ')){
      const task=label.slice('Walking · '.length),target=[spray,point,task].join('/')
      const previous=this.walking.get(id),now=performance.now()
      if(previous?.target!==target)this.walking.set(id,{target,since:now})
      else if(now-previous.since>=650)return 'Walking to wall'
      return task
    }
    this.walking.delete(id)
    if(blocked)return blocked
    if(spray!==undefined&&(label==='Checking spray line'||label==='Checking conduit entry'))return 'Chisel spray line'
    return label
  }
  refresh(){
    if(!this.active||this.reviewing)return
    if(this.targeting){
      const target=this.draft.wallLines()
      const reticle=el('reticle').classList
      if(reticle.contains('cp-ready')!==!!target.runs)reticle.toggle('cp-ready',!!target.runs)
      const hint=target.runs?'Wall '+target.wall+' · '+plural(target.runs.length,'line')+' · Click to assign':target.error!
      updateText(el('lineHint'),hint)
      return
    }
    if(this.drawing){
      if(this.draft.marked&&this.notice){this.notice='';this.root.querySelector<HTMLElement>('.cp-notice')!.hidden=true}
      const hint=this.draft.full?'Line limit reached · confirm or discard':this.draft.marked?'Continue marking or confirm the line.':(this.orders.work.reach||'Hold left click or USE to mark a wall.')
      updateText(el('lineHint'),hint)
      return
    }
    const statuses=this.orders.status()
    for(const node of this.root.querySelectorAll<HTMLElement>('[data-status]')){
      const id=Number(node.dataset.status),s=statuses[id],queue=s?this.upcoming(s):[]
      const first=this.orders.commands(id)[0]
      const run=s?.spray??(s?.point<0&&first?.kind==='chisel'?first.runs[0]:undefined)
      const job=run===undefined?undefined:this.orders.sprayJobs.find(j=>j.id===run)
      const at=job?'Wall '+job.wall:s?.point>=0?'Point '+(s.point+1):''
      updateText(node.firstElementChild!,s?this.activity(s):'Ready')
      updateText(node.lastElementChild!,at&&this.orders.count===1?' · '+at:at)
      const next=node.nextElementSibling as HTMLElement
      updateText(next,queue.length?'Next · '+queue.slice(0,2).join(' → ')+(queue.length>2?' +'+(queue.length-2):''):'')
      if(next.hidden!==!queue.length)next.hidden=!queue.length
      if(node.hasAttribute('data-blocked')!==!!s?.blocked)node.toggleAttribute('data-blocked',!!s?.blocked)
    }
    const stock=this.root.querySelector('small[data-stock]')
    if(stock)updateText(stock,plural(this.orders.bentStock,'bend')+' ready')
    const supplies=this.root.querySelector('[data-supplies]')
    if(supplies){
      const station=this.orders.work.world.station
      updateText(supplies,plural(this.orders.bentStock,'PVC bend')+'  /  '+plural(station.servings+station.sparePortions,'mortar portion'))
    }
    const log=this.root.querySelector<HTMLElement>('[data-log]')
    if(log){
      const note=this.orders.note.replace(/^A([1-3])\b/,(_,n)=>apprenticeNames[Number(n)-1])
      updateText(log,note?'Last update · '+note:'')
      if(log.hidden!==!note)log.hidden=!note
    }
  }
  private render(preferred?:string){
    const {root,task,worker,reviewing,aiming}=this,n=this.draft.tasks.length
    if(aiming||reviewing||this.choosingLine)this.walking.clear()
    root.hidden=!this.active
    el('app').classList.toggle('planning',this.active)
    el('app').classList.toggle('pointing',aiming)
    if(!this.targeting)el('reticle').classList.remove('cp-ready')
    el('crewOrders').setAttribute('aria-expanded',String(this.active))
    for(const id of ['openSettings','hideDock'])el(id).inert=this.active
    el('case').inert=el('crewOrders').inert=aiming
    root.classList.toggle('cp-drawing',aiming)
    if(!this.active){root.replaceChildren();return}
    const title=reviewing?'Review orders':task?titles[task]:n?'Crew orders':'Apprentice tasks'
    const canBack=reviewing||task||worker>=0||n
    const header='<header>'+(canBack?button('back',back,'aria-label="Back"'):'')+
      '<div class="cp-heading"><small>02 &nbsp; / &nbsp; <span data-site></span></small><h2>'+title+'</h2></div>'+
      clipboardTabs('crew')+
      (reviewing?'<em class="cp-stamp">Draft · '+n+'</em>':n?button('review','Draft · '+n,'class="cp-stamp" aria-label="Review orders"'):
        button('cancel',close,'aria-label="Close orders"'))+'</header>'
    let body='',footer=''
    if(reviewing){
      body=this.reviewRows()
      if(task)body+='<p>Only confirmed tasks are listed. Go back to finish your selection.</p>'
      footer=button('cancel','Cancel')+button('apply','Apply orders','class="cp-primary" '+(n?'':'disabled'))
    }else if(aiming){
      body='<p id="lineHint"></p>'
      footer=button('back',this.targeting?'Back':'Discard line')+button('worker:'+worker,'Confirm '+key(worker+1),'class="cp-primary"')
    }else if(this.choosingLine){
      body='<div class="cp-owner">'+this.face(worker)+apprenticeNames[worker]+'</div>'+
        button('assign','<span>Assign<small>Point at a wall with spray lines</small></span>'+key('F'),'class="cp-choice"')+
        button('spray','<span>Spray<small>Mark a new line yourself</small></span>'+key('R'),'class="cp-choice"')
    }else{
      if(task==='bend'&&this.orders.count){
        body+='<div class="cp-count"><span>Quantity<small data-stock></small></span>'+
          button('quantity:-1','−','aria-label="Fewer pipes"')+'<output id="pipeCount">'+this.quantity+'</output>'+
          button('quantity:1','+','aria-label="More pipes"')+'</div>'
      }
      if(this.orders.count){
        body+='<div class="cp-section"><b>'+(task?'Assign to':'Crew on duty')+'</b><span>'+plural(this.orders.count,'apprentice')+'</span></div>'
      }
      body+=this.roster()
      if(!n&&!task)for(const d of this.orders.work.db.items){
        if(this.orders.work.db.complete(d))continue
        const job=this.orders.sprayJobs.find(j=>j.id===d.run)
        if(job&&!job.paused)continue
        body+=button('panel:'+d.run,'<span>'+(job?.paused?'Resume':'Install')+' DB-01<small>Wall '+
          d.wall.spec.id+' · '+(d.back?'Rear':'Front')+' · 11 cm · '+d.pipes+' / 6 PVC entries</small></span>',
          'class="cp-choice cp-socket-row"')
        if(!d.placed)body+=button('erase-db:'+d.run,'Remove DB-01 mark',
          'class="cp-undo-db" title="Remove paint only. Existing cuts will remain."')
      }
      if(!n&&!task&&!this.orders.work.world.plan.finished)
        body+=button('sockets','<span>Install 4 double sockets<small>Wall '+this.orders.work.world.walls[0].spec.id+
          ' · Base 50 cm · Floor PVC · 3 apprentices</small></span>','class="cp-choice cp-socket-row"')
      if(!task&&this.orders.count)body+='<div class="cp-section"><b>New order</b><span>'+(worker>=0?apprenticeNames[worker]:'')+'</span></div>'+this.actions()
      if(n){
        body+='<div class="cp-section"><b>Draft orders</b><span>Not yet sent</span></div>'+
          this.draft.tasks.map((t,i)=>'<div class="cp-draft"><small>'+String(i+1).padStart(2,'0')+'</small><b>'+
            apprenticeNames[t.worker]+'</b><span>'+this.label(t)+'</span></div>').join('')
        footer=button('review','Review '+plural(n,'order')+' '+key('Shift + Q'),'class="cp-primary"')
      }else if(this.orders.count)footer=button('manage','Manage crew '+key('J'))+button('cancel','Close')
    }
    if(!aiming&&!reviewing&&!this.choosingLine)body+='<div class="cp-supplies"><b>Stock</b><span data-supplies></span></div><small data-log hidden></small>'
    const navigation=task==='bend'&&!reviewing&&this.orders.count?key('W S')+' Move '+key('A D')+' Quantity':key('W A S D')+' Move'
    root.innerHTML=(aiming?'':header)+'<div class="cp-body">'+body+'</div><div class="cp-notice" role="status" hidden></div>'+
      (aiming?'':'<div class="cp-nav">'+navigation+' '+key('Enter')+' Select</div>')+
      (footer?'<footer>'+footer+'</footer>':'')
    const notice=root.querySelector<HTMLElement>('.cp-notice')!
    const site=root.querySelector('[data-site]')
    if(site)site.textContent=this.orders.work.world.plan.name
    notice.hidden=!this.notice;notice.textContent=this.notice
    if(task==='bend'&&!reviewing&&this.orders.count)this.adjust(0)
    this.refresh()
    if(!aiming)this.focusDefault(preferred)
  }
}
