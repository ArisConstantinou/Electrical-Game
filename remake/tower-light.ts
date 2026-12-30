import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import type {Grip} from './tools'
import type {CrewPose} from './crew-task'

const V=T.Vector3,up=new V(0,1,0)
const {PI,cos,sin}=Math
const {smoothstep:s,lerp}=T.MathUtils
const rubber=0x171d24,slate=0x37434d,red=0xda3226,orange=0xff952c,alloy=0xc6ced1
const dark=0x11151b,white=0xeaf0ea
export const handleHeight=.674,headHeight=2.12

// Bake the hardware for each independently moving part once. The folded
// tool and the standing lamp share the same hinges, grips and LED boards.
class Parts {
  pos:number[]=[]
  normals:number[]=[]
  tint:number[]=[]
  index:number[]=[]
  add(g:T.BufferGeometry,col:number,q?:T.Quaternion,p?:T.Vector3){
    if(q)g.applyQuaternion(q)
    if(p)g.translate(p.x,p.y,p.z)
    const {position,normal}=g.attributes,offset=this.pos.length/3
    const c=new T.Color(col)
    for(let i=0;i<position.count;i++){
      this.pos.push(position.getX(i),position.getY(i),position.getZ(i))
      this.normals.push(normal.getX(i),normal.getY(i),normal.getZ(i))
      this.tint.push(c.r,c.g,c.b)
    }
    const idx=g.index
    for(let i=0;i<(idx?.count??position.count);i++)this.index.push(offset+(idx?idx.getX(i):i))
    g.dispose()
  }
  box(c:number,x:number,y:number,z:number,w:number,h:number,d:number,r=0){
    this.add(r?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d),c,undefined,new V(x,y,z))
  }
  pipe(c:number,x:number,y:number,z:number,h:number,r:number,r2=r){
    this.add(new T.CylinderGeometry(r2,r,h,12),c,undefined,new V(x,y,z))
  }
  bar(c:number,a:T.Vector3,b:T.Vector3,r:number){
    const q=new T.Quaternion().setFromUnitVectors(up,new V().subVectors(b,a).normalize())
    this.add(new T.CylinderGeometry(r,r,a.distanceTo(b),10),c,q,new V().lerpVectors(a,b,.5))
  }
  geometry(){
    const g=new T.BufferGeometry()
    for(const [name,v] of [['position',this.pos],['normal',this.normals],['color',this.tint]] as const)
      g.setAttribute(name,new T.Float32BufferAttribute(v,3))
    g.setIndex(this.index)
    return g
  }
}
function hardware(){
  const base=new Parts(),leg=new Parts(),slide=new Parts(),cap=new Parts(),panel=new Parts(),light=new Parts()
  base.pipe(rubber,0,.409,0,.652,.039)
  base.pipe(red,0,.287,0,.33,.06,.052)
  base.pipe(slate,0,.111,0,.055,.062)
  base.pipe(rubber,0,.201,0,.017,.065)
  base.pipe(rubber,0,.408,0,.021,.062)
  // Slide-in battery, rails, release tab, charge gauge and boot.
  base.box(rubber,0,.164,.053,.166,.143,.112,.015)
  base.box(red,0,.18,.099,.149,.081,.066,.009)
  base.box(dark,0,.132,.102,.164,.038,.071,.007)
  base.box(slate,0,.212,.126,.118,.043,.022,.005)
  for(let i=0;i<4;i++)base.box(0x84e395,(i-1.5)*.021,.213,.138,.014,.009,.004)
  for(const a of [-1,1]){
    base.box(orange,a*.083,.182,.087,.013,.043,.047,.004)
    base.bar(red,new V(a*.028,.516,0),new V(a*.139,.573,0),.017)
    base.bar(red,new V(a*.028,.817,0),new V(a*.139,.771,0),.017)
    base.pipe(slate,a*.139,handleHeight,0,.222,.019)
    base.pipe(rubber,a*.139,handleHeight,0,.154,.021)
    for(const y of [.589,.754])base.pipe(red,a*.139,y,0,.018,.024)
  }
  base.pipe(red,0,.647,0,.357,.046)
  base.pipe(rubber,0,.795,0,.046,.054)
  base.pipe(alloy,0,.854,0,.07,.032)
  base.pipe(rubber,0,.889,0,.035,.045)
  base.box(orange,.053,.883,.005,.038,.026,.032,.006)
  base.pipe(slate,0,.494,0,.058,.067)
  for(let i=0;i<3;i++){
    const a=2*PI*i/3
    base.box(rubber,.059*sin(a),.487,.059*cos(a),.049,.057,.048,.008)
    base.pipe(alloy,.049*sin(a),.522,.049*cos(a),.015,.009)
  }
  leg.pipe(slate,0,-.238,0,.468,.017,.022)
  leg.pipe(red,0,-.151,0,.265,.022,.023)
  leg.pipe(alloy,0,-.312,0,.04,.019)
  leg.pipe(dark,0,-.473,0,.06,.032,.023)
  leg.pipe(rubber,0,-.502,.006,.02,.034)
  slide.pipe(alloy,0,-.277,0,.566,.023)
  slide.pipe(rubber,0,-.022,0,.049,.034)
  slide.box(orange,-.039,-.021,0,.033,.025,.026,.004)
  cap.pipe(alloy,0,-.354,0,.562,.015)
  cap.pipe(slate,0,-.091,0,.089,.028)
  cap.box(red,0,-.086,0,.118,.055,.069,.009)
  cap.box(slate,0,-.063,0,.338,.027,.039,.008)
  for(const a of [-1,0,1])cap.pipe(rubber,a*.161,-.045,0,.045,.02)
  // Three independently angled heads with heat sinks and recessed optics.
  panel.box(red,0,0,0,.154,.132,.066,.011)
  panel.box(slate,0,0,.036,.13,.106,.017,.006)
  for(let j=-4;j<=4;j++)panel.box(rubber,.013*j,0,.048,.007,.092,.012)
  panel.box(rubber,0,0,-.034,.157,.137,.03,.01)
  panel.box(alloy,0,0,-.05,.139,.115,.008,.004)
  panel.box(white,0,0,-.055,.128,.102,.004)
  for(let j=-1;j<=1;j++)for(let k=0;k<4;k++){
    const x=(k-1.5)*.03,y=j*.032
    panel.box(0xefe9c9,x,y,-.059,.026,.027,.005,.002)
    light.box(white,x,y,-.062,.024,.024,.003)
  }
  return {base:base.geometry(),leg:leg.geometry(),slide:slide.geometry(),cap:cap.geometry(),panel:panel.geometry(),light:light.geometry()}
}
let parts:ReturnType<typeof hardware>|undefined
const shell=new T.MeshStandardMaterial({vertexColors:true,roughness:.43,metalness:.31})
const glass=new T.MeshBasicMaterial({color:0xd9e1d7})
const lens=new T.MeshBasicMaterial({color:new T.Color(3.1,3.55,4.1),toneMapped:false})
const grip=(a:number):Grip=>({p:new V(a*.139,handleHeight,0),q:new T.Quaternion(),pose:'rear',thickness:.021})

export class TowerProp{
  readonly id='tower'
  readonly root=new T.Group()
  readonly right=grip(1)
  readonly left=grip(-1)
  readonly end=new V()
  private legs:T.Mesh[]=[]
  private heads:T.Mesh[]=[]
  private boards:T.Mesh[]=[]
  private slide:T.Mesh
  private cap:T.Mesh
  constructor(){
    const kit=parts??=hardware()
    const fit=(parent:T.Object3D,g:T.BufferGeometry,material:T.Material=shell)=>{
      const obj=new T.Mesh(g,material)
      obj.receiveShadow=obj.castShadow=material===shell
      parent.add(obj)
      return obj
    }
    const base=fit(this.root,kit.base)
    this.root.name='Cordless tower · battery / tripod / mast'
    this.slide=fit(base,kit.slide)
    this.cap=fit(this.slide,kit.cap)
    for(let i=0;i<3;i++){
      const leg=fit(base,kit.leg),a=2*i*PI/3
      leg.position.set(.059*sin(a),.485,.059*cos(a))
      leg.rotation.order='YXZ';leg.rotation.y=a
      this.legs.push(leg)
      const head=fit(this.cap,kit.panel)
      head.position.set((i-1)*.161,0,0)
      head.rotation.order='YXZ'
      this.heads.push(head)
      this.boards.push(fit(head,kit.light,glass))
    }
    this.extend(0)
  }
  extend(t:number){
    const spread=s(t,.06,.33),high=s(t,.34,.86)
    this.slide.position.y=lerp(.915,1.467,high)
    this.cap.position.y=lerp(.162,headHeight-1.467,s(t,.45,.91))
    const y=this.slide.position.y+this.cap.position.y
    this.end.set(0,y,-.06)
    for(let i=0;i<3;i++){
      const leg=this.legs[i],head=this.heads[i]
      leg.rotation.x=-lerp(.071,.584,spread)
      leg.scale.y=.48/(.512*cos(leg.rotation.x))
      head.rotation.x=-lerp(1.38,.54,s(t,.24,.59))
      head.rotation.y=(1-i)*.54*s(t,.26,.68)
      this.boards[i].material=t>.89?lens:glass
    }
    return this
  }
  animate(p:CrewPose){
    this.cap.rotation.y=p.angle*s(p.phase,.34,.82)
    return this.extend(p.phase)
  }
  dispose(){this.root.removeFromParent()}
}

// Batch the unfolded static parts into just two instanced draws for all
// positions, keeping the articulated version only in a worker's hands.
export function standingTowers(n:number){
  const template=new TowerProp().extend(1),body=new Parts(),lamps=new Parts()
  template.root.updateMatrixWorld(true)
  template.root.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    const out=o.material===shell?body:lamps
    const g=o.geometry,xyz=g.attributes.position,normal=g.attributes.normal,color=g.attributes.color
    const at=out.pos.length/3,p=new V()
    for(let i=0;i<xyz.count;i++){
      p.fromBufferAttribute(xyz,i).applyMatrix4(o.matrixWorld)
      out.pos.push(p.x,p.y,p.z)
      p.fromBufferAttribute(normal,i).transformDirection(o.matrixWorld)
      out.normals.push(p.x,p.y,p.z)
      out.tint.push(color.getX(i),color.getY(i),color.getZ(i))
    }
    for(let i=0;i<g.index!.count;i++)out.index.push(at+g.index!.getX(i))
  })
  const frame=new T.InstancedMesh(body.geometry(),shell,n),led=new T.InstancedMesh(lamps.geometry(),lens,n)
  frame.name='Work lights · erected towers'
  led.name='Work lights · LEDs'
  frame.receiveShadow=frame.castShadow=true
  for(const m of [frame,led]){m.count=0;m.frustumCulled=false}
  return {frame,led}
}
