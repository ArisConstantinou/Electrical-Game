import type {Input} from './input'

// The clipboard stays open and the normal tool input stays disabled. Give
// the temporary lock its own owner, distinct from the play canvas, so an
// Escape, a late grant or a failed request cannot switch the game to play.
export class ClipboardLook {
  private pointer=-1
  private x=0
  private y=0
  private tookLock=false
  private readonly fine=window.matchMedia('(any-pointer: fine)')

  constructor(private surface:HTMLElement,input:Pick<Input,'mouseLook'|'autoLock'|'desktopMouse'>,
              private available:()=>boolean){
    const stop=()=>this.cancel()
    const invalid=(e:MouseEvent)=>!(e.buttons&2)||e.altKey||e.ctrlKey||e.metaKey||!this.available()
    window.addEventListener('pointerdown',e=>{
      if(e.pointerType!=='mouse'||e.button!==2||e.buttons!==2||this.active||invalid(e)||document.hidden)return
      // Capture above the paper, including the map, so this press never
      // moves the pencil, focuses a field or starts a box drag.
      e.stopPropagation()
      this.pointer=e.pointerId
      this.x=e.clientX
      this.y=e.clientY
      surface.classList.add('looking-around')
      if(!document.pointerLockElement)surface.setPointerCapture(e.pointerId)
      if(!input.autoLock||!input.desktopMouse||document.pointerLockElement)return
      // Relative motion is optional. The pointer capture also works in an
      // embedded browser, or when the player prefers the free cursor.
      try{surface.requestPointerLock()?.catch(()=>{})}catch{/* keep capture */}
    },true)
    window.addEventListener('mousedown',e=>{
      if(!this.active)return
      e.preventDefault()
      e.stopPropagation()
    },true)
    window.addEventListener('contextmenu',e=>{
      if(this.active||e.button===2&&this.available())e.preventDefault()
    },true)
    window.addEventListener('pointermove',e=>{
      if(e.pointerId!==this.pointer)return
      e.stopPropagation()
      if(invalid(e)){stop();return}
      if(this.locked||document.pointerLockElement){
        if(!this.locked)input.mouseLook(e.movementX,e.movementY)
        return
      }
      input.mouseLook(e.clientX-this.x,e.clientY-this.y)
      this.x=e.clientX
      this.y=e.clientY
    },true)
    window.addEventListener('mousemove',e=>{
      if(!this.active||!this.locked)return
      if(invalid(e)){stop();return}
      input.mouseLook(e.movementX,e.movementY)
    })
    document.addEventListener('pointerlockchange',()=>{
      if(this.locked){
        if(!this.active){document.exitPointerLock();return}
        if(!this.available()||document.hidden){stop();return}
        this.tookLock=true
      }else if(this.tookLock)stop()
    })
    const release=(e:PointerEvent)=>{if(e.pointerId===this.pointer)stop()}
    window.addEventListener('pointerup',release,true)
    window.addEventListener('pointercancel',release,true)
    // A chord can release the right button without a pointerup.
    window.addEventListener('mouseup',e=>{if(this.active&&e.button===2)stop()},true)
    surface.addEventListener('lostpointercapture',e=>{
      if(e.target===surface&&!this.locked)release(e)
    })
    window.addEventListener('keydown',e=>{
      if(this.active&&(e.key==='Escape'||e.altKey||e.ctrlKey||e.metaKey))stop()
    },true)
    window.addEventListener('blur',stop)
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
  }

  get active(){return this.pointer!==-1}
  get showHint(){return this.fine.matches&&this.available()}
  private get locked(){return document.pointerLockElement===this.surface}
  cancel(){
    if(!this.active)return
    const id=this.pointer
    this.pointer=-1
    this.tookLock=false
    this.surface.classList.remove('looking-around')
    if(this.surface.hasPointerCapture(id))this.surface.releasePointerCapture(id)
    if(this.locked)document.exitPointerLock()
  }
}
