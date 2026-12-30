import {Matrix4,Vector3} from 'three'
import {impactMetric} from './fracture'
import type {Work} from './work'

// Draw through the held tool, but only for the surface selected by the
// game's own visibility / contact solver. No second cast or damage simulation.
export class ImpactGuide {
  private root=document.createElement('div')
  private contour:SVGPathElement
  private steel:SVGPathElement
  private dot:SVGPathElement
  private matrix=new Matrix4()
  private p=new Vector3()
  private last=''
  constructor(scene:HTMLElement){
    const root=this.root
    root.id='impactGuide'
    root.hidden=true
    root.setAttribute('aria-hidden','true')
    root.style.cssText='position:absolute;inset:0;pointer-events:none'
    root.innerHTML=`<svg width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <defs>
        <path id="impactBand" vector-effect="non-scaling-stroke"/>
        <path id="impactSteel" vector-effect="non-scaling-stroke"/>
        <path id="impactDot" vector-effect="non-scaling-stroke"/>
      </defs>
      <g stroke="#101c22" opacity=".85">
        <use href="#impactBand" stroke-width="3.6"/>
        <use href="#impactSteel" stroke-width="3.6"/>
        <use href="#impactDot" stroke-width="6"/>
      </g>
      <use href="#impactBand" stroke="currentColor" fill="currentColor" fill-opacity=".09" stroke-width="1.6"/>
      <use href="#impactSteel" stroke="white" stroke-width="1.5"/>
      <use href="#impactDot" stroke="white" stroke-width="3"/>
    </svg>`
    this.contour=root.querySelector('#impactBand')!
    this.steel=root.querySelector('#impactSteel')!
    this.dot=root.querySelector('#impactDot')!
    scene.append(root)
  }
  hide(){if(!this.root.hidden)this.root.hidden=true}
  update(work:Work){
    const hit=work.impactTarget
    if(!hit||hit.distance>2.6||hit.distance<.10)return this.hide()
    const profile=work.strikeProfile(hit)
    if(!profile)return this.hide()
    const {head,angle,side}=profile
    const ready=work.canStrike(hit)
    const {camera}=work.world
    this.matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(hit.wall.root.matrixWorld)
    const {x,y,z}=hit.local
    const project=(u:number,v:number)=>{
      const q=this.p.set(side?x:x+u,y+v,side?z+u:z).applyMatrix4(this.matrix)
      return ((1+q.x)*500).toFixed(2)+' '+((1-q.y)*500).toFixed(2)
    }
    const centre=project(0,0)
    if(this.p.z< -1||this.p.z>1||Math.abs(this.p.x)>1||Math.abs(this.p.y)>1)return this.hide()
    const c=Math.cos(angle),s=Math.sin(angle)
    const oriented=(u:number,v:number)=>project(c*u-s*v,s*u+c*v)
    const r=work.impactRadius
    // Static masonry and a steady camera need no attribute writes.
    const key=[centre,project(r,0),project(0,r),head,angle.toFixed(4),ready,!!side,hit.render].join('/')
    if(this.root.hidden)this.root.hidden=false
    if(key===this.last)return
    this.last=key
    this.root.dataset.head=head
    this.root.dataset.ready=String(ready)
    this.root.style.color=ready?'#ffda65':'#c3cdd1'
    this.contour.setAttribute('stroke-dasharray',ready?'none':'3 4')
    let path=''
    for(let i=0;i<48;i++){
      const a=i*Math.PI/24,u=Math.cos(a),v=Math.sin(a)
      const scale=hit.render?r:r/impactMetric(head,u,v,!!side)
      path+=(i?'L':'M')+(side?project:oriented)(u*scale,v*scale)
    }
    this.contour.setAttribute('d',path+'Z')
    // Inner mark is the steel itself. The outer contour is the nominal
    // patch loaded by the blow, before fractures follow webs and joints.
    const half=head==='peen'?.017:head==='poll'?.015:work.blade/2
    const mark=head==='point'?'':head==='poll'?
      'M'+oriented(-half,-half)+'L'+oriented(half,-half)+'L'+oriented(half,half)+'L'+oriented(-half,half)+'Z':
      'M'+oriented(-half,0)+'L'+oriented(half,0)
    this.steel.setAttribute('d',mark)
    this.dot.setAttribute('d','M'+centre+'h.01')
  }
}
