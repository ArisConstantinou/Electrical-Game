import * as T from 'three'
import {toLocal,type WallPlan,type Plan} from './plan'
import {cases} from './box-row'
import {circuitColor,planRoutes,type PlanFixing} from './plan-layout'
import type {World} from './world'
import {slabGuide,slabReach} from './floor-route'
type ViewInfo={label:string,slab:boolean}

// Distance on the floor to the nearest point of the chosen face, including
// the ends of short walls. The editor's coordinates are measured from centre.
export function faceDistance(w:WallPlan,back:boolean,p:{x:number,z:number}){
  const q=toLocal(w,p.x,p.z)
  return Math.hypot(Math.max(0,Math.abs(q.x)-w.width/2),q.z+(back?w.depth:0))
}

// A single, non-interactive shell outside the masonry pick/collision trees.
// Both faces light up, even when looking at the rear of a selected wall.
export class WallHighlight {
  private fill=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial({
    transparent:true,opacity:.135,depthWrite:false,toneMapped:false,fog:false
  }))
  private edges=new T.LineSegments(new T.EdgesGeometry(this.fill.geometry),
    new T.LineBasicMaterial({transparent:true,opacity:.98,depthWrite:false,toneMapped:false,fog:false}))
  constructor(){
    this.fill.name='Room plan · wall locator'
    this.fill.raycast=this.edges.raycast=()=>{}
    this.fill.add(this.edges)
  }
  show(world:World,w:WallPlan,hover:boolean){
    const fill=this.fill
    if(!fill.parent)world.scene.add(fill)
    fill.rotation.y=w.yaw
    fill.position.set(w.x-Math.sin(w.yaw)*w.depth/2,w.height/2,w.z-Math.cos(w.yaw)*w.depth/2)
    fill.scale.set(w.width+.012,w.height+.012,w.depth+.10)
    this.edges.material.color.setHex(hover?0x54ffea:0xffcd58)
    fill.material.opacity=hover?.16:.085
    fill.material.color.copy(this.edges.material.color)
  }
  clear(){this.fill.removeFromParent()}
}

// One view pass, using an independent lens. The near plane slices away
// intervening rooms, keeping the surface, cutouts, fittings and wet plaster.
export function fitWallCamera(eye:T.PerspectiveCamera,w:WallPlan,back:boolean,width:number,height:number,bar:number,slab=false){
  const limit=Math.max(1,Math.min((width-36)/w.width,(height-bar-34)/w.height)*.94)
  const focal=height/(2*Math.tan(eye.fov*Math.PI/360))
  // Frame the outer slab edge in perspective. Leave the image plane
  // parallel to the wall so dimensions and the draft still line up.
  const distance=focal/limit+(slab?slabReach:0)
  const k=focal/distance
  const apron=slab?(limit-k)*w.height/2:0
  const dz=back?-w.depth-distance:distance
  eye.position.set(w.x+Math.sin(w.yaw)*dz,w.height/2,w.z+Math.cos(w.yaw)*dz)
  eye.rotation.set(0,w.yaw+(back?Math.PI:0),0)
  eye.near=Math.max(.025,distance-(slab?slabReach:.21))
  eye.setViewOffset(width,height,0,(apron-bar)/2,width,height)
  eye.updateMatrixWorld(true)
  return k
}

function drawDraft(canvas:HTMLCanvasElement,plan:Plan,w:WallPlan,back:boolean,points:PlanFixing[],k:number,distance:number){
  const near=distance?k*distance/(distance-slabReach):k
  const width=w.width*near,height=w.height*(k+near)/2
  canvas.style.width=width+'px';canvas.style.height=height+'px'
  canvas.width=Math.ceil(2*width);canvas.height=Math.ceil(2*height)
  const c=canvas.getContext('2d')!
  const sy=canvas.height*k/height
  c.setTransform(canvas.width*k/width*(back?-1:1),0,0,-sy,canvas.width/2,sy*w.height)
  c.lineJoin='round'
  const stroke=(circuit:number)=>{
    c.strokeStyle='#13262f';c.lineWidth=5/k;c.stroke()
    c.strokeStyle='#'+circuitColor(circuit).toString(16).padStart(6,'0');c.lineWidth=2.5/k;c.stroke()
  }
  c.setLineDash([9/k,4/k])
  for(const r of planRoutes(plan,points)){
    c.beginPath()
    if(r.floor?.kind==='drops')continue
    if(r.floor&&distance){
      const path=slabGuide(r.points[0],r.to!==undefined?r.points.at(-1):undefined)
      for(const p of path){
        const scale=distance/(distance-p.z)
        c.lineTo(p.x*scale,w.height/2+(p.y-w.height/2)*scale)
      }
    }else for(const a of r.points)c.lineTo(a.x,a.y)
    stroke(r.circuit)
  }
  c.setLineDash([])
  for(const first of points)for(const a of cases(first,back)){
    const half=a.gang===1?.037:.072
    c.beginPath();c.rect(a.x-half,a.y-.037,2*half,.074)
    c.fillStyle='#15354dbb';c.fill();stroke(a.circuit)
  }
}

export class WallView {
  private eye=new T.PerspectiveCamera(42,1,.025,400)
  private panel=document.createElement('section')
  private canvas=document.createElement('canvas')
  private bar:HTMLElement
  private layer:HTMLButtonElement
  private status:HTMLElement
  private stamp=''
  private slab=false
  private draft:PlanFixing[]=[]
  private wall!:WallPlan
  private back=false
  constructor(private world:World,exit:()=>void,flip:()=>void){
    const el=this.panel
    el.className='fp-view'
    el.setAttribute('aria-label','Live wall view')
    el.innerHTML='<header><button type="button" data-return>Back to plan</button>'+
      '<div><strong></strong><span></span></div><button type="button" data-face></button>'+
      '<button type="button" data-draft aria-pressed="true">Draft</button></header>'
    this.bar=el.querySelector('header')!
    this.status=el.querySelector('span')!
    this.layer=el.querySelector('[data-draft]')!
    this.layer.onclick=()=>{
      const on=this.layer.getAttribute('aria-pressed')!=='true'
      this.layer.setAttribute('aria-pressed',String(on))
      this.stamp=''
    }
    el.querySelector<HTMLButtonElement>('[data-return]')!.onclick=exit
    el.querySelector<HTMLButtonElement>('[data-face]')!.onclick=flip
    this.canvas.setAttribute('aria-hidden','true')
    el.append(this.canvas)
  }
  get active(){return this.panel.isConnected}
  open(w:WallPlan,back:boolean,draft:PlanFixing[],info:ViewInfo){
    this.wall=w;this.back=back;this.draft=draft;this.stamp=''
    this.bar.querySelector('strong')!.textContent='Wall '+w.id+' · '+(back?'Rear':'Front')+' · '+w.width.toFixed(2)+' × '+w.height.toFixed(2)+' m'
    this.update(info)
    this.bar.querySelector('[data-face]')!.textContent=back?'Show front':'Show rear'
    this.layer.hidden=!draft.length
    if(!this.active)this.layer.setAttribute('aria-pressed','true')
    if(!this.active){
      this.world.renderer.domElement.parentElement!.append(this.panel)
      this.bar.querySelector('button')!.focus({preventScroll:true})
    }
  }
  update({label,slab}:ViewInfo){
    if(this.status.textContent!==label)this.status.textContent=label
    this.slab=slab||this.draft.some(p=>p.via==='floor')
  }
  lens(){
    const {clientWidth:w,clientHeight:h}=this.panel,bar=this.bar.offsetHeight
    const stamp=w+'/'+h+'/'+bar+'/'+this.slab
    if(this.stamp!==stamp&&w&&h){
      this.stamp=stamp
      this.eye.coordinateSystem=this.world.camera.coordinateSystem
      const k=fitWallCamera(this.eye,this.wall,this.back,w,h,bar,this.slab)
      this.canvas.style.top=(h+bar)/2+'px'
      drawDraft(this.canvas,this.world.plan,this.wall,this.back,this.layer.getAttribute('aria-pressed')==='true'?this.draft:[],k,
        this.slab?this.eye.near+slabReach:0)
    }
    return this.eye
  }
  close(){this.panel.remove()}
}
