import * as T from 'three'
import {shovelLoad} from './shovel-load'
import type {PowerKit} from './tools'

const smooth=T.MathUtils.smoothstep
const gauss=(x:number)=>Math.exp(-x*x)
const rake=.35,axis=-.045,bar=1.031

// One solution for the release preview and the actual two-handed swing.
// Rotate the shaft about the D grip to clear a rising pile. Looking
// straight down keeps the lip over the feet in a narrow hole.
export type ShovelCast={carry:number,loft:number,narrow:number}
export const releaseAt=.345,throwTime=.82
const turn=new T.Euler()
export function castShovel(t:number,cast:ShovelCast,tip:T.Vector3,rotation:T.Quaternion){
  const wind=smooth(t,0,.22)-smooth(t,.22,.46)
  const sling=smooth(t,.19,.44)-smooth(t,.55,.98)
  const pitch=-.21-.12*wind+(.14+cast.loft)*sling
  const yaw=.64+.16*wind-(.25+.245*cast.narrow)*sling
  rotation.setFromEuler(turn.set(pitch,yaw,.14+.72*sling,'YXZ'))
  tip.set(0,axis,bar).applyQuaternion(rotation).negate()
  tip.x+=.16+.064*wind
  tip.y+=-.165-.062*wind+.055*sling
  tip.z+=-cast.carry+.06*wind-.093*sling
}

// A pressed shovel is cranked at the socket. Keep the working edge at the
// tool origin and the sand in the same raked coordinate frame as the pan.
function pan(){
  const pos:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[]
  const cols=64,rows=40,stride=cols+1,layer=stride*(rows+1)
  const worn=new T.Color(0xd8d5ca),shade=new T.Color()
  function quad(a:number,b:number,c:number,d:number){indices.push(a,b,c,a,c,d)}
  for(const side of [0,1])for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    const u=2*i/cols-1,t=j/rows,a=Math.abs(u),lip=smooth(a,.80,1)
    const rear=smooth(t,.72,1),edge=smooth(t,0,.30)
    const x=u*(.106-.006*rear)-.005*u**9*(1-smooth(t,0,.08))
    const z=t*.251+.008*a**6*(1-t)-.014*rear*a**8+.007*a**3*(1-smooth(t,0,.12))
    const bowl=(.008*u*u+.035*lip)*edge+.012*rear
    const spine=.025*smooth(t,.46,.86)*gauss(u/.18)
    const ribs=.0038*gauss((a-.49)/.076)*smooth(t,.18,.4)*(1-rear)
    const thickness=.00068+.00215*smooth(t,0,.055)
    const y=bowl+spine+ribs+.0022*edge*smooth(a,.96,1)-side*thickness
    pos.push(x,y,z);uv.push((x+.108)/.216,z/.252)
    // Silver wear line along the sharpened toe and the rolled cheeks.
    const wear=(1-smooth(t,0,.11))*.78+lip*.18+.25*smooth(a,.96,1)
    shade.setHex(0x687683).lerp(worn,wear)
    shade.multiplyScalar((.96+.056*Math.sin(i*42+j*.23)+.035*Math.cos(i*13.4-j*.77))*
      (1-.32*gauss(u/.27)*smooth(t,.45,.82)))
    colors.push(shade.r,shade.g,shade.b)
    const k=side*layer+j*stride+i
    if(i&&j){
      if(side)quad(k-stride-1,k-stride,k,k-1)
      else quad(k-stride-1,k-1,k,k-stride)
    }
  }
  // Give the cut perimeter separate vertices. Its narrow vertical faces
  // must not rotate the normals of the broad upper and lower surfaces.
  function rim(a:number,b:number){
    const j=pos.length/3
    for(const i of [a,b,b+layer,a+layer]){
      pos.push(pos[3*i],pos[3*i+1],pos[3*i+2])
      uv.push(uv[i*2],uv[i*2+1])
      colors.push(.54,.55,.56)
    }
    quad(j,j+1,j+2,j+3)
  }
  for(let i=0;i<cols;i++){rim(i,i+1);rim(layer-1-i,layer-2-i)}
  for(let i=0;i<rows*stride;i+=stride){rim(i+stride,i);rim(i+cols,i+cols+stride)}
  const blade=new T.BufferGeometry()
  blade.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  blade.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  blade.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  blade.setIndex(indices);blade.computeVertexNormals()
  return blade
}

// A swaged steel neck rises from the centre rib and rolls around the
// wooden shaft. Each station is z, y, lateral and vertical radius in mm.
function socket(){
  const profile=[
    [135,-42,2,1.8],[154,-44,9,5],[188,-45,17,11],[216,-49,22,18],
    [248,-51,24,23],[275,-47,22,22],[297,-45,21,21],[340,-45,20,20],
    [341,-45,18,18],[325,-45,17,17]
  ]
  const p:number[]=[],uv:number[]=[],index:number[]=[],n=40
  for(const [j,[z,y,w,h]] of profile.entries())for(let i=0;i<n;i++){
    const a=2*Math.PI*i/n
    p.push(.001*w*Math.cos(a),.001*(y+h*Math.sin(a)),.001*z)
    uv.push(i/n,j/(profile.length-1))
    if(j){
      const k=(j-1)*n+i,b=(j-1)*n+(i+1)%n
      index.push(k,b,k+n,b,b+n,k+n)
    }
  }
  for(let i=1;i<n-1;i++)index.push(0,i+1,i)
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(index);g.computeVertexNormals()
  return g
}

export function siteShovel(k:PowerKit){
  const {root,tool,grip,piece,plate,form,pivot,rod,turned,surface,red,darkRed,slit,nylon,rubber,steel,alloy,half}=k
  const head=pivot(root,'Shovel · raked scoop')
  head.rotation.x=rake
  const skin=surface(0xffffff,.48,.54)
  skin.vertexColors=true
  piece(head,skin,pan(),[0,0,0]).name='Pressed steel pan'
  for(const side of [-1,1]){
    // A folded tread bridges the rear of each cheek to the socket.
    plate(head,steel,[[.021,.239],[.077,.238],[.085,.242],[.084,.256],[.073,.261],[.021,.261]].map(([x,z])=>[x*side,z]),
      .005,[0,.019,0],half,0,0,.0013)
    for(let i=0;i<5;i++)
      form(head,alloy,[.0024,.0015,.013],[side*(.031+i*.0105),.023,.249],0)
  }
  piece(root,alloy,socket(),[0,0,0])
  turned(root,steel,[[.327,.019],[.328,.021],[.331,.022],[.339,.022],[.342,.021],[.342,.018]],[0,axis,0],half,40)
  // Varnished ash with long grain. Preserve the shaft radius under the
  // supporting hand while easing towards the ferrules at each end.
  const wood=new T.CylinderGeometry(.018,.018,.566,64,42)
  const p=wood.getAttribute('position'),grain=new T.BufferAttribute(new Float32Array(p.count*3),3)
  const shade=new T.Color()
  for(let i=0;i<p.count;i++){
    const theta=Math.atan2(p.getX(i),p.getZ(i)),y=p.getY(i)
    const line=theta+.023*Math.sin(y*12+theta*2)+.014*Math.sin(y*19+theta*4)
    shade.setHex(0xbd8b52).multiplyScalar((1+.10*Math.sin(26*line)+.068*Math.cos(45*line)+.08*Math.sin(9*line))*
      (1-.32*smooth(Math.abs(y),.226,.271)))
    grain.setXYZ(i,shade.r,shade.g,shade.b)
  }
  wood.setAttribute('color',grain)
  const ash=surface(0xffffff,.60,.015)
  ash.vertexColors=true
  piece(root,ash,wood,[0,axis,.61],half).name='Sealed ash shaft'
  turned(root,red,[[.855,.017],[.857,.022],[.862,.023],[.875,.021],[.895,.022],[.913,.018],[.921,.009],[.922,0]],[0,axis,0],half,48)
  rod(root,nylon,.023,.023,.006,[0,axis,.864])
  for(const z of [.303,.88]){
    rod(root,nylon,.007,.007,.044,[0,axis,z],0)
    rod(root,steel,.005,.005,.046,[0,axis,z],0)
    rod(root,slit,.002,.002,.0468,[0,axis,z],0,0,0,6)
  }
  // Split D yoke. The two sides leave the finger well completely open.
  // The straight spindle is the only geometry inside the grasp.
  for(const s of [-1,1]){
    const cheek=[[.001,.89],[.018,.886],[.024,.905],[.032,.916],[.067,.937],[.078,.949],
      [.084,.963],[.086,bar],[.067,bar],[.065,.97],[.06,.959],[.052,.952],[.02,.935],[.004,.923]]
    plate(root,red,cheek.map(([x,z])=>[x*s,z]),.021,[0,axis,0],half,0,0,.0036)
    for(const face of [-1,1]){
      const rib=[[.027,.924],[.062,.944],[.074,.96],[.076,1.008],[.072,1.002],[.069,.965],[.059,.950],[.032,.935]]
      plate(root,darkRed,rib.map(([x,z])=>[x*s,z]),.0015,[0,axis+face*.014,0],half,0,0,.0007)
    }
    rod(root,red,.021,.021,.026,[s*.077,axis,bar],0,0,half)
    rod(root,darkRed,.016,.016,.002,[s*.090,axis,bar],0,0,half)
    rod(root,nylon,.010,.010,.002,[s*.091,axis,bar],0,0,half)
    rod(root,steel,.006,.006,.002,[s*.092,axis,bar],0,0,half)
    rod(root,slit,.0025,.0025,.002,[s*.093,axis,bar],0,0,half,6)
    for(const x of [.055,.059,.063])rod(root,nylon,.020,.020,.0018,[s*x,axis,bar],0,0,half)
  }
  rod(root,rubber,.019,.019,.134,[0,axis,bar],0,0,half,48)
  for(let i=-5;i<=5;i++)rod(root,nylon,.0193,.0193,.001,[i*.009,axis,bar],0,0,half)
  // The player's right thumb belongs inside the opening. The left palm
  // supports the shaft from underneath, closer to the loaded balance point.
  tool.right=grip([0,axis,bar],0,0,half,.019)
  tool.left=grip([0,axis,.602],-half,0,0,.018)
  const sand=shovelLoad()
  const grains=(sand.children[0] as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>).material
  head.add(sand)
  tool.action=s=>{
    grains.color.setHex(s.grain==='mortar'?0xa9a59c:s.grain==='cement'?0xbebdb8:s.grain==='soil'?0x9d613e:0xffddaa)
    grains.roughness=s.grain==='mortar'?.56:.96
    const load=s.dig??0,tip=s.tipOut??0
    const amount=tip>0?1-smooth(tip,.31,.60):load>0?smooth(load,.28,.54):s.sand?1:0
    sand.visible=amount>.01
    sand.scale.set(.73+amount*.27,Math.max(.01,amount),.7+.3*amount)
    sand.position.z=tip?-.082*(1-amount):.04*(1-amount)
  }
}
