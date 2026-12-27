import * as T from 'three'
import {dbBottom,dbHalf,dbPorts} from './db-spec'
import type {Stroke} from './spray'
import type {Aim} from './world'

type Ink=(x:number,y:number,u:number,v:number,r:number)=>void

// Shared metric paths for the tool's preview and individual projected spray
// dabs. The letters are cut through the stencil, not a floating HUD label.
function stencil(base:number,ink:Ink){
  const w=dbHalf,h=dbBottom
  for(const s of [-1,1]){
    ink(-w,h*s,w,h*s,.006)
    ink(w*s,-h,w*s,h,.006)
    for(let i=h;i<base;i+=.095)ink(s*w,-i,s*w,-Math.min(i+.06,base),.005)
  }
  for(const x of dbPorts){
    ink(x,-h+.006,x,-h-.055,.0046)
    for(let i=h+.17;i<base;i+=.23)ink(x,-i,x,-Math.min(i+.036,base),.0038)
  }
  const glyph=(x:number,points:number[])=>{
    for(let i=2;i<points.length;i+=2)
      ink(x+points[i-2]*.001,points[i-1]*.001,x+points[i]*.001,points[i+1]*.001,.0041)
  }
  for(const dx of [-.110,-.065])glyph(dx,[0,16,15,32,15,-32,0,-32,29,-32])
  glyph(.002,[29,5,21,12,8,12,0,4,0,-24,8,-32,21,-32,29,-25])
  glyph(.053,[0,-32,0,12,0,3,7,12,17,12,24,4,24,-32,24,3,32,12,42,12,49,4,49,-32])
}

export function dbStencil(hit:Aim,color:number,run:number):Stroke[]{
  const {wall,local:p,back}=hit
  const dabs:Stroke[]=[]
  const ink=color===0xf75722?0xffbe15:color===0x008cd7?0x00c5ff:color
  stencil(p.y-.026,(a,b,c,e,r)=>{
    const count=Math.max(1,Math.ceil(Math.hypot(c-a,e-b)/(r*1.03)))
    for(let i=0;i<=count;i++){
      const x=p.x+(back?-1:1)*T.MathUtils.lerp(a,c,i/count),y=p.y+T.MathUtils.lerp(b,e,i/count)
      const plaster=back?0:wall.frontAt?.(x,y)??0
      const d=plaster?-plaster:wall.body.contactDepth(x,y,back)
      if(!Number.isFinite(d)||d>=wall.spec.depth)continue
      const z=back?d-wall.spec.depth-.003:-d+.003
      dabs.push({id:wall.spec.id,back,x,y,z,r,color:ink,run})
    }
  })
  return dabs
}

export class DBPreview{
  private solid=new T.MeshBasicMaterial({color:0x79ffa6,side:T.DoubleSide,transparent:true,opacity:.91,depthWrite:false})
  private shape=new T.BufferGeometry()
  private vertices=new T.BufferAttribute(new Float32Array(512*6*3),3).setUsage(T.DynamicDrawUsage)
  private ghost=new T.Mesh(this.shape,this.solid)
  private base=0
  constructor(){
    this.shape.setAttribute('position',this.vertices)
    this.ghost.name='DB-01 · 11 cm spray template'
    this.ghost.frustumCulled=false
    this.ghost.raycast=()=>{}
  }
  hide(){this.ghost.removeFromParent()}
  show(hit:Aim|undefined,ok=false){
    if(!hit)return this.hide()
    const {wall,local:p,back}=hit
    if(this.ghost.parent!==wall.objects)wall.objects.add(this.ghost)
    this.ghost.rotation.y=back?Math.PI:0
    this.ghost.position.set(p.x,p.y,back?-wall.spec.depth-.022:.042)
    this.solid.color.setHex(ok?0x78ffc4:0xff6d42)
    if(this.base===p.y)return
    this.base=p.y
    let at=0
    stencil(p.y-.026,(a,b,c,e,r)=>{
      const h=Math.max(.0001,Math.hypot(c-a,e-b)),dx=(e-b)*r*.52/h,dy=(a-c)*r*.52/h
      for(const [x,y] of [[a+dx,b+dy],[a-dx,b-dy],[c+dx,e+dy],[c+dx,e+dy],[a-dx,b-dy],[c-dx,e-dy]])
        this.vertices.setXYZ(at++,x,y,0)
    })
    this.shape.setDrawRange(0,at)
    this.vertices.needsUpdate=true
  }
}
