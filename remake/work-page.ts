import './work-page.css'
import {clipboardTabs} from './clipboard-tabs'
import {steps,tools,keys,type Work} from './work'
import {localDay,validDay,restoreDates,moveDay,firstOfMonth,daysInMonth,weekday,inPeriod,dateLabel,type Period} from './work-dates'

type Actions={
  flip:(e:Event)=>void,close:(e:Event)=>void,find:(index:number,e:Event)=>void,
  guides:()=>void,changed:()=>void,planProgress:()=>string
}
const periods:Record<Period,string>={all:'All',today:'Today',week:'This week',month:'This month'}
const two=(n:number)=>String(n).padStart(2,'0')
const percent=(n:number)=>Math.floor(n*100)+'%'
const svg=(d:string)=>'<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+d+'"/></svg>'
const calendar=svg('M3 5h14v12H3z M6 3v4m8-4v4M3 9h14m-10 4h2')
const button=(id:string,label:string,attrs='')=>'<button type="button" data-work="'+id+'" '+attrs+'>'+label+'</button>'
const key=(name:string)=>'<kbd>'+name+'</kbd>'

export class WorkPage{
  private active=false
  private dates:(string|null)[]=[]
  private period:Period='all'
  private index=-1
  private month=''
  private today=localDay()
  private nextUpdate=0
  private bookmark?:string
  constructor(private root:HTMLElement,private work:Work,private actions:Actions){
    this.reset()
    root.addEventListener('click',e=>{
      if(!this.active)return
      const b=(e.target as Element).closest<HTMLButtonElement>('button[data-work]')
      if(b&&!b.disabled)this.act(b.dataset.work!,e)
    })
  }
  reset(dates?:(string|null)[]){
    this.dates=restoreDates(this.work.jobs.length,dates)
    this.today=localDay()
    this.period='all';this.month='';this.bookmark=undefined
    this.index=this.work.selected
    if(this.active)this.draw()
  }
  save(){return this.dates.slice()}
  private get canFind(){
    const job=this.work.jobs[this.index]
    return !!job&&!job.secured
  }
  open(returning=false){
    this.active=true;this.today=localDay()
    if(!returning||!this.bookmark){
      this.month='';this.index=this.work.selected
    }
    this.root.classList.remove('cp-drawing','cp-management')
    this.root.classList.add('cp-work')
    this.root.hidden=false
    this.draw(returning?this.bookmark:undefined)
    this.bookmark=undefined
  }
  hide(turning=false){
    if(!this.active)return
    if(turning){
      const selected=this.month?this.root.querySelector<HTMLElement>('.wp-day:focus')?.dataset.work:undefined
      this.bookmark=selected??(this.month?'set:'+this.month:'point:'+this.index)
    }
    this.active=false
    this.root.classList.remove('cp-work')
    if(this.root.querySelector('[data-work]')){
      this.root.hidden=true
      this.root.replaceChildren()
    }
  }
  private act(id:string,e:Event){
    const [action,value]=id.split(':')
    switch(action){
      case 'flip':this.actions.flip(e);return
      case 'close':this.actions.close(e);return
      case 'find':if(this.canFind)this.actions.find(this.index,e);return
      case 'guides':
        if(!this.work.guided&&this.canFind)this.work.selected=this.index
        this.actions.guides()
        this.refresh()
        return
      case 'filter':
        this.period=value as Period
        this.draw('filter:'+value)
        return
      case 'point':
        this.index=Number(value)
        this.draw(id)
        return
      case 'date':{
        this.index=Number(value)
        const selected=this.dates[this.index]??this.today
        this.month=firstOfMonth(selected)
        this.draw('set:'+selected)
        return
      }
      case 'month':
        this.month=firstOfMonth(this.month,Number(value))
        this.draw(id)
        return
      case 'set':{
        const date=value||null
        if(date!==null&&!validDay(date))return
        if(this.dates[this.index]!==date){
          this.dates[this.index]=date
          if(!inPeriod(date,this.period,this.today))this.period='all'
          this.actions.changed()
        }
        break
      }
      case 'back':break
      default:return
    }
    this.month=''
    this.draw('date:'+this.index)
  }
  private focus(b?:HTMLButtonElement|null){
    if(!b)return
    b.focus({preventScroll:true})
    b.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  key(e:KeyboardEvent):boolean{
    if(!this.active||e.altKey||e.ctrlKey||e.metaKey)return false
    const code=e.code
    if(code==='Escape'||code==='Backspace'){
      if(!this.month)return false
      if(!e.repeat)this.act('back',e)
      return true
    }
    const items=Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-work]:enabled'))
    const i=items.indexOf(document.activeElement as HTMLButtonElement),current=items[i]
    if(code==='Enter'||code==='NumpadEnter'||code==='Space'){
      if(!e.repeat&&current)this.act(current.dataset.work!,e)
      return true
    }
    if(!this.month&&(code==='KeyT'||code==='KeyH')){
      if(!e.repeat)this.act(code==='KeyT'?'find':'guides',e)
      return true
    }
    if(this.month&&code==='Delete'){
      if(!e.repeat)this.act('set:',e)
      return true
    }
    const dir=/^(Key[WA]|Arrow(Up|Left))$/.test(code)?-1:/^(Key[SD]|Arrow(Down|Right))$/.test(code)?1:0
    if(!dir)return false
    if(current?.classList.contains('wp-day')){
      const vertical=/^(Key[WS]|Arrow(Up|Down))$/.test(code)
      const date=moveDay(current.dataset.work!.slice(4),dir*(vertical?7:1))
      if(validDay(date)){
        const first=firstOfMonth(date)
        // W and S can leave the grid for quick dates and Back. Arrow keys
        // continue across month boundaries without losing the weekday.
        if(this.month!==first&&(code==='KeyW'||code==='KeyS')){
          this.focus(this.root.querySelector<HTMLButtonElement>(dir<0?'.wp-quick button':'[data-work="back"]'))
        }else if(this.month!==first){this.month=first;this.draw('set:'+date)}
        else this.focus(this.root.querySelector<HTMLButtonElement>('.wp-day[data-work="set:'+date+'"]'))
      }
    }else this.focus(items[(i+dir+items.length)%items.length])
    return true
  }
  private draw(focus?:string){
    if(!this.active)return
    const editing=!!this.month
    const header='<header><div class="cp-heading"><small>01 &nbsp; / &nbsp; <span data-site></span></small><h2>'+
      (editing?'Date for point '+two(this.index+1):'Work schedule')+'</h2></div>'+
      clipboardTabs('work')+
      button('close',svg('M5 5l10 10M5 15 15 5'),'aria-label="Close clipboard"')+'</header>'
    const body=editing?this.calendar():this.list()
    const footer=editing?
      button('back','Back')+'<small>Settings → Save shift keeps this schedule.</small>':
      button('guides','<span data-guides></span>'+key('H'))+
      button('find','Find work point '+key('T'),'class="cp-primary" '+(this.canFind?'':'disabled'))
    const root=this.root
    root.innerHTML=header+'<div class="cp-body wp-body">'+body+'</div><footer>'+footer+'</footer>'
    root.querySelector('[data-site]')!.textContent=this.work.world.plan.name
    if(!editing)this.refresh()
    const preferred=focus??'point:'+this.index
    this.focus(root.querySelector<HTMLButtonElement>('.wp-day[data-work="'+preferred+'"]')??
      root.querySelector<HTMLButtonElement>('[data-work="'+preferred+'"]:enabled')??
      root.querySelector<HTMLButtonElement>('.wp-body button:enabled'))
  }
  private list(){
    const visible=this.dates.flatMap((d,i)=>inPeriod(d,this.period,this.today)?[i]:[])
    if(!visible.includes(this.index))this.index=visible[0]??-1
    const unscheduled=this.dates.filter(d=>!d).length
    const monday=moveDay(this.today,-weekday(this.today))
    const range={all:unscheduled?unscheduled+' unscheduled':'All dates set',today:dateLabel(this.today),
      week:dateLabel(monday)+' – '+dateLabel(moveDay(monday,6)),month:dateLabel(this.today,'month')}[this.period]
    const summary='<div class="wp-summary"><b>'+dateLabel(this.today,'full')+'</b><span>Work points <em data-total></em></span></div>'+
      '<small data-plan-progress hidden></small>'+
      this.work.db.items.map(d=>'<div class="wp-panel"><b>DB-01 · Wall '+d.wall.spec.id+
        (d.back?' · Rear':'')+'</b><span data-panel="'+d.run+'"></span></div>').join('')+
      '<div class="wp-meter"><span></span></div><div class="wp-period" role="group" aria-label="Filter work by date">'+
      Object.entries(periods).map(([id,label])=>button('filter:'+id,label,'aria-pressed="'+(id===this.period)+'"')).join('')+'</div>'+
      '<div class="cp-section"><b>Work points</b><span>'+range+'</span></div>'
    const rows=visible.map(i=>{
      const o=this.work.outlets[i],date=this.dates[i],number=two(i+1)
      const label=date?dateLabel(date)+(date.slice(0,4)!==this.today.slice(0,4)?' '+date.slice(0,4):''):'Set date'
      return '<div class="wp-row">'+
        button('point:'+i,'<span><strong>Point '+number+' · '+o.gang+'G · Wall '+o.wall+'</strong><small>'+o.y.toFixed(2)+' m · <span data-stage></span></small></span><em data-percent="'+i+'"></em>',
          'class="wp-point" aria-pressed="'+(this.index===i)+'"')+
        button('date:'+i,calendar+label,'class="wp-date" aria-label="'+(date?'Reschedule':'Set date for')+' point '+number+
        (date?', '+dateLabel(date,'full'):'')+'"')+'</div>'
    }).join('')
    const details=this.index<0?'<div class="wp-empty"><b>No work scheduled '+(this.period==='all'?'':periods[this.period].toLowerCase())+'</b>'+
      '<p>Choose a work point in All to set its date.</p>'+button('filter:all','View all work')+'</div>':
      '<div class="wp-next"><div class="cp-section"><b>Point '+two(this.index+1)+'</b><span data-step></span></div>'+
      '<div class="wp-task"><strong data-task></strong><em data-required></em></div><p data-hint></p></div>'
    return summary+rows+details+
      '<div class="wp-tool"><div><b>In hand</b><strong data-tool></strong></div><small data-setting></small><small data-use></small><small data-readout></small></div>'
  }
  private calendar(){
    const date=this.dates[this.index],offset=weekday(this.month)
    const days=daysInMonth(this.month)
    const nav=button('month:-1',svg('M13 4l-6 6 6 6'),'aria-label="Previous month" '+(this.month==='0001-01-01'?'disabled':''))+
      '<strong>'+dateLabel(this.month,'month')+'</strong>'+
      button('month:1',svg('M7 4l6 6-6 6'),'aria-label="Next month" '+(this.month==='9999-12-01'?'disabled':''))
    let grid=['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=>'<b>'+day+'</b>').join('')+'<span></span>'.repeat(offset)
    for(let d=1;d<=days;d++){
      const id=this.month.slice(0,8)+two(d)
      grid+=button('set:'+id,String(d),'class="wp-day" aria-label="'+dateLabel(id,'full')+'" aria-pressed="'+(id===date)+'" '+
        (id===this.today?'aria-current="date"':''))
    }
    return '<div class="wp-picker"><div class="cp-section"><b>Scheduled</b><span>'+(date?dateLabel(date,'full'):'No date')+'</span></div>'+
      '<div class="wp-quick">'+button('set:'+this.today,'Today')+button('set:'+moveDay(this.today,1),'Tomorrow')+
      button('set:','Clear date',date?'':'disabled')+'</div><div class="wp-month">'+nav+'</div>'+
      '<div class="wp-grid" role="group" aria-label="Choose a date">'+grid+'</div></div>'
  }
  update(){
    if(!this.active||Date.now()<this.nextUpdate)return
    this.nextUpdate=Date.now()+150
    const day=localDay()
    if(day!==this.today){this.today=day;this.draw();return}
    if(!this.month)this.refresh()
  }
  private refresh(){
    const w=this.work
    const set=(selector:string,text:string)=>{
      const node=this.root.querySelector(selector)
      if(node&&node.textContent!==text)node.textContent=text
    }
    const find=this.root.querySelector<HTMLButtonElement>('[data-work="find"]')
    const disabled=!this.canFind
    if(find&&find.disabled!==disabled)find.disabled=disabled
    const total=percent(w.jobs.length?w.total:0)
    set('[data-total]',total)
    const progress=this.actions.planProgress()
    const plan=this.root.querySelector<HTMLElement>('[data-plan-progress]')
    if(plan&&plan.hidden===!!progress)plan.hidden=!progress
    if(progress)set('[data-plan-progress]','Plan · '+progress)
    for(const d of w.db.items){
      const step=w.db.step(d)
      const task=typeof step==='string'?step:step?.label??'Complete · 6 PVC entries'
      set('[data-panel="'+d.run+'"]',task+' · '+percent(w.db.progress(d.run)))
    }
    const meter=this.root.querySelector<HTMLElement>('.wp-meter span')
    if(meter&&meter.style.width!==total)meter.style.width=total
    for(const n of this.root.querySelectorAll<HTMLElement>('[data-percent]')){
      const progress=w.progress(Number(n.dataset.percent))
      const value=percent(progress/9)
      const title=progress>=9?'Inspected ✓':steps[Math.floor(progress)][1]
      const stage=n.parentElement!.querySelector('[data-stage]')!
      if(stage.textContent!==title)stage.textContent=title
      if(n.textContent!==value)n.textContent=value
    }
    if(this.index>=0){
      const stage=Math.floor(w.progress(this.index)),[needed,title,hint]=steps[stage]
      const i=tools.findIndex(([id])=>id===needed)
      set('[data-step]',stage===9?'Complete':'Step '+(stage+1)+' of 9')
      set('[data-task]',title)
      set('[data-hint]',hint)
      set('[data-required]',i<0?'':tools[i][1]+' · '+keys[i])
    }
    const tool=tools.find(([id])=>id===w.tool)
    let name=tool?.[1]??w.tool,setting=tool?.[2]??'',use=''
    if(w.tool==='hammer'){
      const bit=w.pointed?'Point':Math.round(w.blade*1000)+' mm'
      setting=bit+' · '+Math.round(w.roll*180/Math.PI)+'° · R rotate · Z bit'
      if(!w.guided){name+=' · Free chiselling';use='Hold to chisel · 5 boxes · L PVC · H guides'}
    }else if(w.freeBox){
      name+=' · '+w.boxGang+'G'
      setting=w.boxes.items.length+' fitted · R for '+(w.boxGang===2?'1G':'2G')
      use=w.boxes.over?'L connects PVC · Click to lift an unconnected box.':'Chisel 38 mm deep · Click when green.'
    }else if(w.freePipe){
      name+=' · 20 mm PVC'
      setting=w.pvc.pipes.length+' fitted · 3 m stock · '+(w.pvc.start?'R to cancel':w.tool==='pvc'?'R to lift':'L then R to lift')
      use=w.pvc.start?'Click a box or the other chase end.':'Click a box or a 32 mm deep chase.'
    }else if(w.tool==='spray')setting='N cycles 1G, 2G and DB-01 · R changes colour'
    else if(w.tool==='trowel')setting=w.world.station.servings+' portions · Release in green'
    set('[data-tool]',name)
    set('[data-setting]',setting)
    set('[data-use]',use)
    set('[data-readout]',w.readout())
    set('[data-guides]',w.guided?'Hide guides':'Show guides')
  }
}
