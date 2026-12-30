import * as T from 'three'

const {clamp}=T.MathUtils
type Point={x:number,y:number,pan:boolean}

// Screen-space input for both orthographic tool previews. An orbit changes
// the pose, never the magnification. Offsets are measured in CSS pixels.
export class Inspection {
  readonly rotation=new T.Quaternion()
  readonly offset=new T.Vector2()
  zoom=1
  private delta=new T.Quaternion()
  private axis=new T.Vector3()
  private pointers=new Map<number,Point>()
  private stage?:HTMLElement
  private notify=()=>{}
  private width=1
  private height=1

  reset(){
    this.cancel()
    this.rotation.identity()
    this.offset.set(0,0)
    this.zoom=1
    this.notify()
  }
  cancel(){
    for(const id of this.pointers.keys()){
      if(this.stage?.hasPointerCapture(id))this.stage.releasePointerCapture(id)
    }
    this.pointers.clear()
    this.stage?.classList.remove('panning')
  }
  resize(w:number,h:number){
    if(w<=0||h<=0)return
    if(this.width!==w||this.height!==h){
      this.offset.multiplyScalar(Math.min(w,h)/Math.min(this.width,this.height))
      this.width=w;this.height=h
    }
  }
  // At 1x the bounding sphere fits even if a long tool turns end over end.
  // Limit depth as well, so even fully zoomed PVC can't cross the near plane.
  get diameter(){return Math.min(900,.91*Math.min(this.width,this.height))*this.zoom}
  constrain(extent:T.Vector3,q:T.Quaternion){
    // Leave a reachable part of the tool on screen. At high magnification
    // allow travelling along the actual projected axes, including diagonals.
    const p=this.offset,w=this.width*.41,h=this.height*.41
    if(Math.abs(p.x)<=w&&Math.abs(p.y)<=h)return
    let x=p.x,y=p.y
    const scale=.5*this.diameter/extent.length()
    for(let i=0;i<3;i++){
      const len=extent.getComponent(i)*scale
      const a=this.axis.set(0,0,0).setComponent(i,1).applyQuaternion(q)
      const t=clamp((x*a.x-y*a.y)/Math.max(.0001,a.x*a.x+a.y*a.y),-len,len)
      x-=t*a.x;y+=t*a.y
    }
    p.x+=clamp(x,-w,w)-x
    p.y+=clamp(y,-h,h)-y
  }
  rotate(dx:number,dy:number){
    const distance=Math.hypot(dx,dy)
    if(!distance)return
    const radians=distance*Math.PI/Math.max(260,Math.min(540,this.width,this.height))
    this.axis.set(dy/distance,dx/distance,0)
    this.rotation.premultiply(this.delta.setFromAxisAngle(this.axis,radians)).normalize()
    this.notify()
  }
  pan(dx:number,dy:number){
    this.offset.x+=dx;this.offset.y+=dy
    this.notify()
  }
  magnify(factor:number,x=0,y=0){
    if(!Number.isFinite(factor)||factor<=0)return
    const next=clamp(this.zoom*factor,.4,7.5)
    const ratio=next/this.zoom
    this.offset.x=x+(this.offset.x-x)*ratio
    this.offset.y=y+(this.offset.y-y)*ratio
    this.zoom=next
    this.notify()
  }
  key(e:KeyboardEvent){
    const x=+(e.code==='ArrowRight')-+(e.code==='ArrowLeft')
    const y=+(e.code==='ArrowDown')-+(e.code==='ArrowUp')
    if(x||y){
      if(e.shiftKey)this.pan(x*24,y*24)
      else this.rotate(x*24,y*24)
    }else if(e.code==='Equal'||e.code==='NumpadAdd')this.magnify(1.2)
    else if(e.code==='Minus'||e.code==='NumpadSubtract')this.magnify(1/1.2)
    else if(e.code==='KeyR'||e.code==='Home')this.reset()
    else return false
    e.preventDefault()
    return true
  }
  bind(stage:HTMLElement,changed:()=>void,start=()=>{}){
    this.stage=stage
    this.notify=changed
    const points=this.pointers
    const zoomAt=(factor:number,clientX:number,clientY:number)=>{
      const r=stage.getBoundingClientRect()
      this.magnify(factor,clientX-r.left-r.width/2,clientY-r.top-r.height/2)
    }
    stage.oncontextmenu=e=>e.preventDefault()
    stage.onpointerdown=e=>{
      if(e.button<0||e.button>2||points.size>=2)return
      e.preventDefault()
      if(!points.size)start()
      const pan=e.button!==0||e.shiftKey
      if(!document.pointerLockElement)stage.setPointerCapture(e.pointerId)
      points.set(e.pointerId,{x:e.clientX,y:e.clientY,pan})
      stage.classList.toggle('panning',pan||points.size>1)
    }
    stage.onpointermove=e=>{
      const p=points.get(e.pointerId)
      if(!p)return
      const dx=e.clientX-p.x,dy=e.clientY-p.y
      if(points.size===2){
        const [a,b]=points.values(),other=a===p?b:a
        const before=Math.hypot(other.x-p.x,other.y-p.y)
        const after=Math.hypot(other.x-e.clientX,other.y-e.clientY)
        if(before>2&&after>2)zoomAt(after/before,(other.x+p.x)/2,(other.y+p.y)/2)
        this.pan(dx/2,dy/2)
      }else if(p.pan||e.shiftKey)this.pan(dx,dy)
      else this.rotate(dx,dy)
      p.x=e.clientX;p.y=e.clientY
    }
    stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
      if(!points.delete(e.pointerId))return
      stage.classList.toggle('panning',!!points.values().next().value?.pan)
    }
    stage.onwheel=e=>{
      e.preventDefault()
      if(!e.deltaY)return
      start()
      const unit=e.deltaMode===1?18:e.deltaMode===2?this.height:1
      const pixels=clamp(e.deltaY*unit,-240,240)
      zoomAt(Math.exp(-pixels*(e.ctrlKey?.009:.0018)),e.clientX,e.clientY)
    }
  }
}
