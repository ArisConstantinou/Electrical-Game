import * as T from 'three'
import {pencilOffset} from './clipboard-grip'
import {TurnedSheets,foldedPoint,across as cols,strips as rows} from './clipboard-leaves'

// Keep one reusable impression for the active turn. Finished leaves stay
// curled on the back of the board without duplicating live DOM or canvases.
const gripRow=rows*3/4
const horizontal=new T.Vector3(1,0,0)
const ramp=(a:number,b:number,x:number)=>T.MathUtils.smoothstep(x,a,b)
export class ClipboardTurn {
  private snapshot=new T.CanvasTexture(document.createElement('canvas'))
  private shape=new T.PlaneGeometry(1,1,cols,rows)
  private front=new T.MeshStandardMaterial({roughness:1,toneMapped:false})
  private leaf=new T.Group()
  private pile=new TurnedSheets()
  private folded=new T.Vector3()
  private under=0
  private upper=0
  private target=0
  private time=1
  private forward=true
  private crop=new T.Vector4()
  private angles=new T.Euler()
  private curl=new T.Quaternion()
  private offset=new T.Vector3()
  readonly contact=new T.Vector3()
  readonly anchor=new T.Vector3()
  readonly tilt=new T.Quaternion()
  weight=0
  extend=0
  pinch=0
  constructor(board:T.Group,private flat:T.MeshStandardMaterial,private live:T.CanvasTexture){
    this.snapshot.colorSpace=T.SRGBColorSpace
    this.snapshot.anisotropy=live.anisotropy
    const back=new T.MeshStandardMaterial({color:0xf5ebcf,side:T.BackSide,roughness:1,toneMapped:false})
    for(const material of [this.front,back]){
      const face=new T.Mesh(this.shape,material)
      face.castShadow=face.receiveShadow=true
      face.frustumCulled=false
      this.leaf.add(face)
    }
    this.leaf.visible=false
    board.add(this.leaf,this.pile.root)
  }
  get active(){return this.time<1}
  get approaching(){return this.time<.5}
  index(page:number,w:number,h:number,inset:number,header:number){
    this.pile.fit(w,h,inset,header)
    if(!this.active){
      this.target=page
      this.pile.show(page)
    }
  }
  start(to:number,root:HTMLElement){
    if(to===this.target)return
    const toCrew=to>this.target
    const from=this.target
    // A second tab press reverses the existing curl at the same vertex.
    const resume=this.active&&this.forward!==toCrew?1-this.time:0
    this.finish()
    this.under=Math.min(from,to)
    this.upper=Math.max(from,to)
    this.target=to
    this.pile.show(to)
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const src=this.live.image as HTMLCanvasElement,dst=this.snapshot.image as HTMLCanvasElement
    if(!src.width||!root.offsetWidth||!root.offsetHeight)return
    if(src.width!==dst.width||src.height!==dst.height){
      this.snapshot.dispose()
      dst.width=src.width;dst.height=src.height
    }
    const ctx=dst.getContext('2d')!
    ctx.clearRect(0,0,dst.width,dst.height)
    ctx.drawImage(src,0,0)
    this.snapshot.needsUpdate=true
    this.flat.map=toCrew?this.live:this.snapshot
    this.front.map=toCrew?this.snapshot:this.live
    // Crop inside the wood and below the fixed metal clamp.
    const inset=getComputedStyle(root,'::before')
    const u=(parseFloat(inset.left)+2)/root.offsetWidth
    const v=(parseFloat(inset.bottom)+2)/root.offsetHeight
    const top=1-(parseFloat(getComputedStyle(root).paddingTop)-2)/root.offsetHeight
    this.crop.set(u,v,1-u,top)
    const uv=this.shape.attributes.uv
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      uv.setXY(j*(cols+1)+i,u+(1-2*u)*i/cols,top+(v-top)*j/rows)
    }
    uv.needsUpdate=true
    this.time=resume
    this.forward=toCrew
    this.leaf.visible=true
    this.pile.show(this.under)
  }
  finish(){
    this.flat.map=this.live
    this.pile.show(this.target)
    this.leaf.visible=false
    this.time=1
    this.weight=this.pinch=this.extend=0
  }
  update(dt:number,width:number,height:number){
    if(!this.active)return
    this.time=Math.min(1,this.time+dt/.84)
    if(this.time>=1){this.finish();return}
    const p=this.forward?this.time:1-this.time
    const {x:left,y:bottom,z:right,w:top}=this.crop
    const pos=this.shape.attributes.position,step=height*(top-bottom)/rows
    const pick=ramp(.102,.259,p),lift=ramp(.315,.70,p)
    const toss=ramp(.745,.934,p),over=ramp(.82,.996,p)
    const throwBack=Math.sin(Math.PI*over)
    const layer=this.under
    // Each strip retains its length. Feed a rolling fold up the sheet as
    // the left edge rises, then let the tail follow over the metal clip.
    // Keep the first two columns level across the finger pads.
    const slope=Math.min(.46,.046/(step*gripRow))*pick*(1-.59*lift)*(1-toss)
    for(let i=0;i<=cols;i++){
      const u=i/cols,x=(left+(right-left)*u-.5)*width
      const lag=ramp(.2,1,u)
      const pull=ramp(.315+.055*lag,.70+.033*lag,p)
      const fold=.80-.37*pull-.63*toss
      const tail=.80+.045*pull+.72*toss
      let y=(top-.5)*height,z=.00055
      for(let j=0;j<=rows;j++){
        if(over>0){
          const q=foldedPoint(this.folded,width,height,left*width,(top-.5)*height,u,j/rows,layer)
          // Sweep the free edge past the back, outside the board volume.
          const py=y+(q.y-y)*over
          const pz=z+(q.z-z)*over-throwBack*j*step*.84*ramp(.12,.29,j/rows)
          // The clamped end stays on the front until it clears the wood.
          const wrap=j/rows<.65?ramp(0,.002,py-height/2):1
          pos.setXYZ(j*(cols+1)+i,x+(q.x-x)*over,py,Math.max(pz,-.0009)+(Math.min(0,pz+.0009))*wrap)
        }else pos.setXYZ(j*(cols+1)+i,x,y,z)
        const t=(j+.5)/gripRow
        const wave=ramp(fold-.154,fold+.154,t)-ramp(tail-.154,tail+.154,t)
        const angle=Math.PI*wave+slope*(1-.74*lag)*ramp(.28,.65,t)
        y-=step*Math.cos(angle)
        z+=step*Math.sin(angle)
      }
    }
    pos.needsUpdate=true
    this.shape.computeVertexNormals()
    this.pile.carry(this.under,this.upper,this.shape,over)

    // A real vertex on the moving margin constrains both the glove and
    // the pencil. Roll the wrist with the local tangent, then let go
    // before momentum carries the free end past the top of the board.
    this.contact.fromBufferAttribute(pos,gripRow*(cols+1))
    this.extend=ramp(.085,.205,p)*(1-ramp(.765,.915,p))
    this.pinch=ramp(.255,.307,p)*(1-ramp(.705,.76,p))
    this.weight=ramp(0,.222,p)*(1-ramp(.786,1,p))
    const slip=1-ramp(.17,.285,p)+ramp(.715,.80,p)
    // Roll the shaft clear of the curl. Solve from the two pads on the
    // margin back to the lead without sliding the pencil in the glove.
    this.tilt.setFromEuler(this.angles.set(0.74188,0.06934,0.66257,'YXZ'))
    this.tilt.premultiply(this.curl.setFromAxisAngle(horizontal,-slope))
    this.anchor.set(.052-.032*slip,.027,.00465+.008*slip)
    this.anchor.applyAxisAngle(horizontal,-slope)
    this.anchor.x+=this.contact.x
    this.anchor.y+=p>.745?Math.min(this.contact.y,(top-.5)*height-.012):this.contact.y
    this.anchor.z+=p>.745?Math.max(.034,this.contact.z):this.contact.z
    // Lift the exposed point past the rolling fold once the pads release.
    this.anchor.z+=.022*ramp(.754,.79,p)
    // Pin the pads to the margin independently of where the pencil sits.
    this.anchor.sub(this.offset.copy(pencilOffset).applyQuaternion(this.tilt))
  }
}
