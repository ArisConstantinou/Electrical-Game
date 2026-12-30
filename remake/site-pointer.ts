// The canvas owns the browser pointer lock. While a sheet is open,
// project relative motion into the bounds of the game and dispatch to
// the actual controls under the tip, including the perspective clipboard.
import type {Input} from './input'
type Control=HTMLInputElement|HTMLSelectElement
type Press={target:Element,button:number,control?:Control}
const limit=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n))
const actionable='button,select,input,label,[role="button"],a[href]'
const options='[data-site-option]'
export class SitePointer{
  private icon=document.createElement('span')
  private menu=false
  private watching=false
  private x=0
  private y=0
  private hover?:Element
  private press?:Press
  private list?:HTMLElement
  private pointerId=1
  private previousClick?:{target:Element,time:number}
  constructor(private input:Input,private looking:()=>boolean){
    const c=this.icon
    c.id='sitePointer'
    c.setAttribute('aria-hidden','true')
    c.innerHTML='<svg viewBox="0 0 22 27"><path d="M1 1L20 16L12 16L16 24L12 26L8 17L2 23Z" stroke="#142621" stroke-linejoin="round" stroke-width="1.8" fill="#fffdf3"/></svg>'
    c.hidden=true
    document.body.append(c)
    document.addEventListener('pointerlockchange',()=>this.sync())
    window.addEventListener('resize',()=>{this.closeList();this.position()})
    window.addEventListener('blur',()=>this.cancel())
    window.addEventListener('keydown',e=>{
      if(!this.active)return
      if(e.code==='Escape'){
        this.input.unlock()
        this.sync()
        e.preventDefault();e.stopImmediatePropagation()
      }else if(!this.watching&&e.code==='KeyM'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&
        !(e.target instanceof HTMLElement&&e.target.matches('input[type=text],textarea,[contenteditable=true]'))){
        e.stopImmediatePropagation();e.preventDefault()
        this.input.unlock()
        this.sync()
      }else if(this.list&&e.code!=='Tab')this.closeList()
    },true)
    // Under Pointer Lock Chrome delivers both pointermove and mousemove.
    // Forward exactly one stream. Synthetic DOM events never loop back.
    const handle=(e:MouseEvent)=>{
      if(!e.isTrusted||!this.active)return
      if(e instanceof PointerEvent&&e.pointerType&&e.pointerType!=='mouse')return
      e.stopImmediatePropagation()
      if(e instanceof PointerEvent&&e.type==='pointerdown')this.pointerId=e.pointerId
      if(e.type.startsWith('pointer'))return
      e.preventDefault()
      if(e.type==='mousemove')this.move(e)
      if(e.type==='mousedown')this.down(e)
      if(e.type==='mouseup')this.up(e)
      if(e instanceof WheelEvent)this.wheel(e)
    }
    for(const type of ['pointermove','pointerdown','pointerup','mousemove','mousedown','mouseup',
        'click','auxclick','dblclick','contextmenu','wheel'] as const){
      window.addEventListener(type,handle,{capture:true,passive:false})
    }
  }
  get active(){return this.menu&&this.input.locked}
  show(menu:boolean,watch=false){
    this.input.menuLock=this.menu=menu
    this.watching=watch
    this.sync()
  }
  private sync(){
    if(!this.active){
      this.cancel()
      this.icon.hidden=true
      return
    }
    if(!this.x&&!this.y){this.x=innerWidth*.5;this.y=innerHeight*.5}
    this.position()
    this.icon.hidden=false
  }
  private position(){
    this.x=limit(this.x,1,innerWidth-2);this.y=limit(this.y,1,innerHeight-2)
    this.icon.style.transform='translate3d('+this.x+'px,'+this.y+'px,0)'
  }
  private hit(){return document.elementFromPoint(this.x,this.y)??document.body}
  private cancel(){
    const press=this.press;this.press=undefined
    if(press)press.target.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerType:'mouse',pointerId:this.pointerId}))
    this.hover?.closest(actionable)?.removeAttribute('data-pointed')
    this.hover=undefined
    this.previousClick=undefined
    this.closeList()
    this.icon.classList.remove('holding')
  }
  private event(e:MouseEvent):PointerEventInit{
    return {view:window,clientX:this.x,clientY:this.y,movementX:e.movementX,movementY:e.movementY,
      screenX:window.screenX+this.x,screenY:window.screenY+this.y,
      buttons:e.buttons,button:e.button,altKey:e.altKey,shiftKey:e.shiftKey,ctrlKey:e.ctrlKey,metaKey:e.metaKey,
      pointerType:'mouse',pointerId:this.pointerId,isPrimary:true,bubbles:true,cancelable:true,composed:true}
  }
  private move(e:MouseEvent){
    const look=this.looking()||this.watching&&this.press?.target.closest('.watch-look')
    if(!look){this.x+=e.movementX;this.y+=e.movementY;this.position()}
    const flags=this.event(e),p=this.press
    const hit=p?.target??this.hit()
    if(this.hover!==hit){
      const old=this.hover
      if(old){
        old.closest(actionable)?.removeAttribute('data-pointed')
        old.dispatchEvent(new PointerEvent('pointerout',{...flags,relatedTarget:hit}))
        old.closest(actionable)?.dispatchEvent(new PointerEvent('pointerleave',{...flags,bubbles:false,relatedTarget:hit}))
      }
      this.hover=hit
      const next=hit.closest(actionable)
      if(next){
        next.setAttribute('data-pointed','')
        next.dispatchEvent(new PointerEvent('pointerenter',{...flags,bubbles:false,relatedTarget:old}))
      }
      hit.dispatchEvent(new PointerEvent('pointerover',{...flags,relatedTarget:old}))
    }
    if(p?.control instanceof HTMLInputElement&&p.control.type==='range')this.range(p.control)
    hit.dispatchEvent(new PointerEvent('pointermove',flags))
    hit.dispatchEvent(new MouseEvent('mousemove',flags))
  }
  private down(e:MouseEvent){
    if(this.press)return
    const target=this.hit()
    if(this.list&&!this.list.contains(target)){this.closeList();return}
    const flags=this.event(e)
    const control=target.closest<Control>('select,input')??undefined
    this.press={target,control,button:e.button}
    const normal=target.dispatchEvent(new PointerEvent('pointerdown',flags))
    if(!this.active||!normal||!target.dispatchEvent(new MouseEvent('mousedown',flags)))return
    if(e.button===0){
      const el=target.closest<HTMLElement>(actionable)
      if(el&&!el.matches(':disabled'))el.focus({preventScroll:true})
      if(control instanceof HTMLInputElement&&control.type==='range')this.range(control)
    }
    this.icon.classList.toggle('holding',this.looking()||this.watching&&!!target.closest('.watch-look'))
  }
  private up(e:MouseEvent){
    const p=this.press
    if(!p||e.button!==p.button)return
    this.press=undefined
    this.icon.classList.remove('holding')
    const flags=this.event(e),{target,control}=p
    target.dispatchEvent(new PointerEvent('pointerup',flags))
    target.dispatchEvent(new MouseEvent('mouseup',flags))
    if(!this.active||!target.isConnected||p.button!==0)return
    if(control instanceof HTMLInputElement&&control.type==='range'){
      control.dispatchEvent(new Event('change',{bubbles:true}))
      return
    }
    const hit=this.hit()
    if(hit!==target&&(!target.closest(actionable)||hit.closest(actionable)!==target.closest(actionable)))return
    if(control instanceof HTMLSelectElement){
      if(!control.disabled)this.pick(control)
      return
    }
    const el=target.closest(actionable)??target
    if(el.matches(':disabled'))return
    const double=this.previousClick?.target===el&&e.timeStamp-this.previousClick.time<380
    this.previousClick={target:el,time:e.timeStamp}
    target.dispatchEvent(new PointerEvent('click',{...flags,detail:double?2:1}))
    if(double&&this.active&&target.isConnected)target.dispatchEvent(new MouseEvent('dblclick',{...flags,detail:2}))
  }
  private range(el:HTMLInputElement){
    if(el.disabled)return
    const box=el.getBoundingClientRect(),width=box.width||1
    const inset=width*8/(el.offsetWidth||width)
    const f=limit((this.x-box.left-inset)/(width-2*inset),0,1)
    const last=el.value
    el.valueAsNumber=+el.min+f*(+el.max-+el.min)
    if(el.value!==last)el.dispatchEvent(new Event('input',{bubbles:true}))
  }
  private wheel(e:WheelEvent){
    const target=this.hit()
    const flags={...this.event(e),deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode}
    if(!target.dispatchEvent(new WheelEvent('wheel',flags)))return
    const scale=e.deltaMode===1?17:e.deltaMode===2?innerHeight:1
    for(let n:Element|null=target;n;n=n.parentElement){
      const s=getComputedStyle(n)
      if(/auto|scroll/.test(s.overflowY)&&n.scrollHeight>n.clientHeight){
        n.scrollBy(e.deltaX*scale,e.deltaY*scale)
        return
      }
    }
  }
  private closeList(){
    this.list?.remove();this.list=undefined
  }
  // Browser-owned popups cannot follow a relative pointer. Offer the
  // same enabled options at the control's on-screen coordinates.
  private pick(select:HTMLSelectElement){
    this.closeList()
    const list=this.list=document.createElement('div')
    list.id='siteOptions'
    list.role='listbox'
    list.setAttribute('aria-label',select.getAttribute('aria-label')||select.labels?.[0]?.textContent||'Options')
    for(const option of select.options){
      if(option.hidden)continue
      const b=document.createElement('button')
      b.dataset.siteOption=String(option.index);b.disabled=option.disabled
      b.textContent=option.label;b.role='option'
      b.setAttribute('aria-selected',String(option.selected))
      list.append(b)
    }
    list.onclick=e=>{
      const b=(e.target as Element).closest<HTMLButtonElement>(options)
      if(!b||b.disabled||!select.isConnected)return
      const i=Number(b.dataset.siteOption)
      this.closeList()
      if(i===select.selectedIndex)return
      select.selectedIndex=i
      select.dispatchEvent(new Event('input',{bubbles:true}))
      select.dispatchEvent(new Event('change',{bubbles:true}))
    }
    const r=select.getBoundingClientRect()
    list.style.minWidth=Math.min(innerWidth-16,Math.max(138,r.width))+'px'
    document.body.append(list)
    const width=list.offsetWidth,height=list.offsetHeight
    list.style.left=limit(r.left,8,innerWidth-width-8)+'px'
    list.style.top=limit(r.bottom+height+6<innerHeight?r.bottom+3:r.top-height-3,8,innerHeight-height-8)+'px'
    list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  }
}
