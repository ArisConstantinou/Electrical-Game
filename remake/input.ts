export const el=(id:string)=>document.getElementById(id)!
type Source='mouse'|'keyboard'|'use'
const modified=(e:MouseEvent|KeyboardEvent)=>e.altKey||e.ctrlKey||e.metaKey

export class Input {
  keys=new Set<string>()
  held=false;pressed=false;released=false;jump=false;low=false
  padX=0;padY=0;sensitivity=1
  pointer=-1;stick=-1;trigger=-1
  dragging=false
  private sources=new Set<Source>()
  private wantsLock=false
  private captured=false
  private canvas=el('view')
  autoLock=true
  private ladderPress?:{at:number,source:number|'keyboard'}
  placingLadder?:()=>boolean
  interact?:()=>boolean
  releaseLoad?:()=>boolean
  private pressLadder(source:number|'keyboard',at:number){
    if(!this.ladderPress&&this.playing())this.ladderPress={source,at}
  }
  private releaseLadder(source:number|'keyboard',at:number){
    if(this.ladderPress?.source!==source)return
    const held=at-this.ladderPress.at>=470
    this.ladderPress=undefined
    if(this.playing())this.key(held?'OpenLadder':'KeyY')
  }
  checkLadderHold(now:number){
    if(this.ladderPress&&now-this.ladderPress.at>=470)this.releaseLadder(this.ladderPress.source,now)
  }

  constructor(public playing:()=>boolean,public look:(dx:number,dy:number)=>void,public key:(code:string)=>void,
    openSettings:()=>void,private report:(msg:string)=>void=()=>{},private allowLock=true){
    const c=this.canvas
    const down=(source:Source)=>{
      if(!this.held)this.pressed=true
      this.sources.add(source);this.held=true
    }
    const up=(source:Source,cancel=false)=>{
      if(!this.sources.delete(source)||this.sources.size)return
      if(cancel)this.interrupt()
      else{this.released=true;this.held=false}
    }
    const escapePlay=()=>{
      const placing=this.placingLadder?.()
      this.ladderPress=undefined
      this.interrupt();this.unlock()
      if(placing)this.key('CancelLadder')
      else openSettings()
    }
    let lockEscapeAt=-Infinity
    document.addEventListener('pointerlockchange',e=>{
      if(this.locked){
        // A browser can grant a delayed request after the menu has opened.
        if(!this.wantsLock||!playing()||document.hidden){this.unlock();return}
        this.captured=true
        this.report('Mouse locked · M to release · Esc for settings · P to pause')
      }else if(this.captured){
        // Browsers can consume Escape to release the pointer. Explicit
        // releases (M, Alt, panels) clear captured before exiting the lock.
        this.captured=this.wantsLock=false
        if(playing()&&!document.hidden&&!document.pointerLockElement){
          lockEscapeAt=e.timeStamp
          escapePlay()
        }else this.interrupt()
      }
    })
    document.addEventListener('pointerlockerror',()=>this.lockFailed())
    window.addEventListener('keydown',e=>{
      // Some browsers deliver the same key after pointerlockchange.
      if(e.code==='Escape'&&e.timeStamp-lockEscapeAt<90){e.preventDefault();return}
      if(!playing())return
      if(e.code==='Escape'){
        e.preventDefault()
        if(!e.repeat)escapePlay()
        return
      }
      if(e.code==='AltLeft'||e.code==='AltRight'){this.interrupt();this.unlock();return}
      if(modified(e)||e.defaultPrevented)return
      const target=e.target as HTMLElement|null
      if(target?.closest?.('input, textarea, select, [contenteditable="true"]'))return
      if(e.code==='Enter'&&target?.closest?.('button'))return
      if(e.code!=='F12')e.preventDefault()
      if(e.repeat)return
      if(e.code==='KeyM'){this.toggleLock();return}
      this.keys.add(e.code)
      if(e.code==='KeyY')this.pressLadder('keyboard',e.timeStamp)
      else if(e.code==='KeyE'){if(!this.interact?.())down('keyboard')}
      else if(e.code==='Space')this.jump=true
      else this.key(e.code)
    })
    window.addEventListener('keyup',e=>{
      if(e.code==='Escape')lockEscapeAt=-Infinity
      this.keys.delete(e.code)
      if(e.code==='KeyE')up('keyboard')
      if(e.code==='KeyY')this.releaseLadder('keyboard',e.timeStamp)
    })
    const ladder=el('ladderAction')
    ladder.onpointerdown=e=>{
      if(!playing()||e.button!==0||modified(e))return
      e.preventDefault();ladder.setPointerCapture(e.pointerId)
      this.pressLadder(e.pointerId,e.timeStamp)
    }
    ladder.onpointerup=e=>this.releaseLadder(e.pointerId,e.timeStamp)
    ladder.onlostpointercapture=ladder.onpointercancel=e=>{
      if(this.ladderPress?.source===e.pointerId)this.ladderPress=undefined
    }
    ladder.onclick=e=>{if(playing()&&e.detail===0)this.key('KeyY')}
    c.addEventListener('contextmenu',e=>e.preventDefault())
    let tx=0,ty=0
    c.addEventListener('pointerdown',e=>{
      if(!playing()||modified(e)||this.wantsLock&&!this.locked)return
      if(e.pointerType==='mouse'){
        if(e.button===2&&this.placingLadder?.()){this.key('CancelLadder');return}
        if(e.button!==2&&e.button!==0)return
        this.dragging=true
        if(e.button===0)down('mouse')
      }else if(this.pointer===-1){
        c.setPointerCapture(e.pointerId);this.pointer=e.pointerId;tx=e.clientX;ty=e.clientY
      }
    })
    window.addEventListener('pointerup',e=>{
      if(e.pointerId===this.pointer)this.pointer=-1
      if(e.pointerType==='mouse'){this.dragging=!!(e.buttons&3);if(!(e.buttons&1))up('mouse')}
    })
    // Chorded mouse buttons have only one pointerdown and pointerup.
    // Handle a primary click that starts or ends during a right drag.
    c.addEventListener('mousedown',e=>{
      if(playing()&&e.button===0&&!modified(e)&&(this.locked||this.dragging&&(e.buttons&2)))down('mouse')
    })
    window.addEventListener('mouseup',e=>{if(e.button===0)up('mouse')})
    document.documentElement.addEventListener('pointerleave',e=>{
      if(e.pointerType==='mouse'&&!this.locked){
        this.dragging=false;up('mouse',true)
      }
    })
    // Locked look uses the relative MouseEvent stream. Browsers that
    // also dispatch pointermove must apply each delta exactly once.
    window.addEventListener('mousemove',e=>{
      if(!this.locked||!playing()||modified(e))return
      if(!(e.buttons&1))up('mouse')
      this.mouseLook(e.movementX,e.movementY)
    })
    window.addEventListener('pointermove',e=>{
      if(!playing())return
      if(e.pointerType==='mouse'){
        if(modified(e)){up('mouse',true);return}
        if(!(e.buttons&1))up('mouse')
        if(!(e.buttons&3))this.dragging=false
        if(!this.locked&&(e.target===c||this.dragging))this.mouseLook(e.movementX,e.movementY)
      }else if(e.pointerId===this.pointer){
        this.look((e.clientX-tx)*.004*this.sensitivity,(e.clientY-ty)*.004*this.sensitivity)
        tx=e.clientX;ty=e.clientY
      }
    })
    c.addEventListener('wheel',e=>{
      if(!playing()||modified(e)||!e.deltaY)return
      e.preventDefault();this.key(e.deltaY<0?'Prev':'Next')
    },{passive:false})
    let lx=0,ly=0
    const use=el('use')
    use.onpointerdown=e=>{
      if(!playing()||this.trigger!==-1||modified(e)||e.button!==0)return
      if(this.releaseLoad?.()){e.preventDefault();return}
      e.preventDefault();use.setPointerCapture(e.pointerId);this.trigger=e.pointerId;lx=e.clientX;ly=e.clientY;down('use')
    }
    use.onpointermove=e=>{if(e.pointerId===this.trigger){this.look((e.clientX-lx)*.003*this.sensitivity,(e.clientY-ly)*.003*this.sensitivity);lx=e.clientX;ly=e.clientY}}
    use.onpointerup=e=>{if(e.pointerId===this.trigger){this.trigger=-1;up('use')}}
    use.onlostpointercapture=e=>{if(e.pointerId===this.trigger){this.trigger=-1;up('use',true)}}
    const pad=el('walk')
    const drag=(e:PointerEvent)=>{
      if(e.pointerId!==this.stick)return
      const r=pad.getBoundingClientRect(),x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2
      const scale=Math.max(r.width*.32,Math.hypot(x,y))
      this.padX=x/scale;this.padY=-y/scale
      ;(pad.firstElementChild as HTMLElement).style.transform='translate('+this.padX*30+'px,'+this.padY*30+'px)'
    }
    pad.onpointerdown=e=>{if(playing()){pad.setPointerCapture(e.pointerId);this.stick=e.pointerId;drag(e)}}
    pad.onpointermove=drag
    pad.onpointerup=pad.onlostpointercapture=e=>{if(e.pointerId===this.stick)this.releaseStick()}
    el('jump').onpointerdown=()=>{if(playing())this.jump=true}
    el('crouch').onclick=()=>{if(playing()){this.low=!this.low;el('crouch').classList.toggle('on',this.low)}}
    const adjust=el('adjust')
    let touchStart=Infinity
    adjust.onpointerdown=e=>{touchStart=e.pointerType==='touch'?e.timeStamp:Infinity}
    adjust.onpointercancel=()=>{touchStart=Infinity}
    adjust.onclick=e=>{
      if(playing())this.key(e.timeStamp-touchStart>=500?'KeyZ':'KeyR')
      touchStart=Infinity
    }
    el('openSettings').onclick=openSettings
    window.addEventListener('pointercancel',e=>{
      if(e.pointerType==='mouse'){this.dragging=false;up('mouse',true)}
      if(e.pointerId===this.trigger){this.trigger=-1;up('use',true)}
      if(e.pointerId===this.stick)this.releaseStick()
      if(e.pointerId===this.pointer)this.pointer=-1
    })
    const loseFocus=()=>{if(playing()){this.interrupt();this.clear();this.unlock();openSettings()}}
    window.addEventListener('blur',loseFocus)
    document.addEventListener('visibilitychange',()=>{if(document.hidden)loseFocus()})
  }
  mouseLook(dx:number,dy:number){
    const scale=.0032*this.sensitivity
    this.look(dx*scale,dy*scale)
  }
  get locked(){return document.pointerLockElement===this.canvas}
  get desktopMouse(){
    return this.allowLock&&typeof this.canvas.requestPointerLock==='function'&&
      (!window.matchMedia||window.matchMedia('(any-pointer: fine)').matches)
  }
  // Called only when crossing from a menu into play. Releasing the
  // mouse or declining a request never arms a later click on the wall.
  enterPlay(e?:MouseEvent|KeyboardEvent){
    if(!this.autoLock||!this.desktopMouse||!e?.isTrusted||modified(e))return
    if(e.type==='click'){
      const pointer=e as PointerEvent & {sourceCapabilities?:{firesTouchEvents:boolean}}
      if(pointer.button!==0||pointer.pointerType&&pointer.pointerType!=='mouse'||pointer.sourceCapabilities?.firesTouchEvents)return
    }else if(e.type!=='keydown'||(e as KeyboardEvent).code==='Escape')return
    if(!this.wantsLock&&!this.locked)this.requestLock()
  }
  private lockFailed(){
    if(!this.wantsLock||this.captured)return
    this.wantsLock=false
    if(this.playing())this.report('Mouse lock unavailable · move to look, Alt to reposition')
  }
  toggleLock(){
    if(this.locked||this.wantsLock){this.unlock();return}
    this.requestLock()
  }
  private requestLock(){
    if(!this.allowLock||!this.playing()||document.hidden||document.pointerLockElement)return
    this.interrupt()
    this.wantsLock=true
    try{
      const result=this.canvas.requestPointerLock()
      result?.catch(()=>this.lockFailed())
    }catch{this.lockFailed()}
  }
  unlock(){
    this.captured=this.wantsLock=false
    if(this.locked){
      this.interrupt();document.exitPointerLock()
      if(this.playing()&&!document.hidden)this.report('Mouse free · M to lock')
    }
  }
  private interrupt(){
    if(this.held||this.pressed||this.released)this.key('Cancel')
    this.cancelUse()
  }
  cancelUse(){
    this.sources.clear();this.trigger=-1
    this.held=this.pressed=this.released=this.dragging=false
  }
  releaseStick(){this.stick=-1;this.padX=this.padY=0;(el('walk').firstElementChild as HTMLElement).style.transform=''}
  clear(){this.ladderPress=undefined;this.releaseStick();this.keys.clear();this.pointer=-1;this.jump=false;this.cancelUse()}
  consume(){this.pressed=this.released=this.jump=false}
  axis(plus:string,minus:string){return Number(this.keys.has(plus))-Number(this.keys.has(minus))}
}
