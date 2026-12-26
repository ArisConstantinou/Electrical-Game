import * as T from 'three'
import type {PowerKit,Point} from './tools'

// Each mould station is [distance along the tool, half-width, half-height,
// vertical offset] in mm. Superelliptic cross-sections ease into the round
// gearbox and narrow at the finger saddle without shifting the IK sockets.
type Station=[number,number,number,number?]
const mm=.001, tau=Math.PI*2
function mould(stations:Station[],exponent:number,segments=40){
  const positions:number[]=[],uv:number[]=[],index:number[]=[]
  const shape=(v:number)=>Math.sign(v)*Math.pow(Math.abs(v),2/exponent)
  for(let i=0;i<stations.length;i++){
    const [z,w,h,c=0]=stations[i]
    for(let n=0;n<segments;n++){
      const a=n*tau/segments
      positions.push(mm*w*shape(Math.cos(a)),mm*(c+h*shape(Math.sin(a))),mm*z)
      uv.push(n/segments,i/(stations.length-1))
      if(i){
        const k=(i-1)*segments+n,j=(i-1)*segments+(n+1)%segments
        index.push(k,j,k+segments,j,j+segments,k+segments)
      }
    }
  }
  const last=segments*(stations.length-1)
  for(let n=1;n<segments-1;n++)index.push(0,n+1,n,last,last+n,last+n+1)
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

// A lobed sleeve has a continuous machined edge and real valleys between teeth.
function ribs(r:number,len:number,depth:number,count:number){
  const g=new T.CylinderGeometry(r,r,len,count*4,1,true)
  const p=g.attributes.position
  for(let i=0;i<p.count;i++){
    const factor=(i%(4*count+1))%4<2?1:1-depth/r
    p.setXYZ(i,p.getX(i)*factor,p.getY(i),p.getZ(i)*factor)
  }
  g.computeVertexNormals()
  return g
}

function clutch(){
  const canvas=document.createElement('canvas')
  canvas.width=1536;canvas.height=96
  const ctx=canvas.getContext('2d')!
  ctx.fillStyle='#22262b';ctx.fillRect(0,0,1536,96)
  ctx.textAlign='center';ctx.font='bold 54px Arial'
  for(let i=0;i<12;i++){
    const x=i*128+64
    ctx.fillStyle=i<10?'#f1efe6':'#ffc056'
    ctx.fillText(i<10?String(1+i*2):i===10?'DR':'HD',x,65)
    ctx.fillRect(x-3,73,6,23)
    ctx.fillRect(x+61,84,6,12)
  }
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4
  return new T.MeshStandardMaterial({map,roughness:.58})
}

export function drill18(k:PowerKit,drill:boolean){
  const {root,tool,red,darkRed,nylon,rubber,slit,steel,alloy,bright,yellow,half,grip,
    surface,piece,form,rod,turned,plate,pivot,decal,screws,battery}=k
  const l=drill?.16:.085,back=l+(drill?.164:.116)
  const spin=pivot(root,drill?'Three-jaw chuck and carbide bit':'Hex spindle and locking sleeve')
  const lens=surface(0xd9e6ef,.19,.16)
  lens.emissive.setHex(0xfff6d8);lens.emissiveIntensity=0
  if(drill){
    // The cutting insert is wider than the fluted core and ground on both sides.
    rod(spin,alloy,.00395,.00395,l-.004,[0,0,(l+.004)/2],half,0,0,24)
    plate(spin,bright,[[0,0],[.005,.0024],[.005,.007],[.003,.009],[-.003,.009],[-.005,.007],[-.005,.0024]],
      .0025,[0,0,0],half,0,0,0)
    for(const phase of [0,Math.PI]){
      const helix:Point[]=[]
      for(let i=0;i<=120;i++){
        const a=phase+i*.33
        helix.push([.0041*Math.sin(a),.0041*Math.cos(a),.009+i*.001])
      }
      const curve=new T.CatmullRomCurve3(helix.map(p=>new T.Vector3(...p)))
      piece(spin,steel,new T.TubeGeometry(curve,160,.00097,8),[0,0,0])
    }
    for(let i=0;i<3;i++){
      const a=i*tau/3
      form(spin,bright,[.005,.005,.012],[.007*Math.sin(a),.007*Math.cos(a),l+.001],.0006,.29,0,-a)
    }
    turned(spin,steel,[[l,.009],[l,.013],[l+.002,.014],[l+.006,.014],[l+.011,.019],[l+.013,.019]])
    turned(spin,rubber,[[l+.011,.018],[l+.015,.021],[l+.042,.023],[l+.047,.023],[l+.048,.020]]).geometry.normalizeNormals()
    piece(spin,nylon,ribs(.0234,.024,.0025,32),[0,0,l+.030],half)
    for(const [z,r] of [[.013,.020],[.045,.0235],[.048,.021]])rod(spin,alloy,r,r,.0015,[0,0,l+z])
    turned(root,slit,[[.207,.018],[.210,.028],[.212,.030],[.238,.030],[.241,.032]])
    piece(root,rubber,ribs(.031,.011,.0022,23),[0,0,.218],half)
    piece(root,clutch(),new T.CylinderGeometry(.0303,.0303,.013,72,1,true,.26),[0,0,.23],half)
    rod(root,bright,.032,.031,.002,[0,0,.238])
    plate(root,yellow,[[0,-.004],[.003,.003],[-.003,.003]],.001,[0,.033,.243],half,0,0,0)
  }else{
    // The hex bit seats inside a short sliding collar. Four cast bosses
    // extend over the silver hammer case and hold the nose to the gearbox.
    rod(spin,steel,.00366,.00366,l-.010,[0,0,(l+.010)/2],half,0,0,6)
    rod(spin,bright,.0032,.0007,.010,[0,0,.005],half,0,0,4)
    for(let i=0;i<2;i++)form(spin,bright,[.0064,.0011,.0055],[0,0,.0036],0,0,0,i*half)
    rod(spin,red,.0041,.0041,.015,[0,0,.048],half,0,0,6)
    turned(spin,bright,[[.084,.0035],[.084,.008],[.086,.011],[.090,.011],[.093,.010],[.105,.010],[.107,.012]])
    piece(spin,nylon,ribs(.0128,.012,.0017,24),[0,0,.098],half)
    rod(spin,yellow,.012,.012,.002,[0,0,.105])
    turned(root,alloy,[[.106,.010],[.107,.019],[.110,.022],[.116,.022],[.12,.025],[.136,.032],[.154,.032],[.155,.015]])
    rod(root,rubber,.023,.023,.004,[0,0,.114])
    rod(root,steel,.0326,.0326,.004,[0,0,.146])
    for(let i=0;i<4;i++){
      const a=Math.PI*.25+i*half,x=.028*Math.cos(a),y=.028*Math.sin(a)
      rod(root,alloy,.006,.005,.025,[x,y,.141],half,0,0,16)
      rod(root,slit,.0039,.0039,.002,[x,y,.128],half,0,0,12)
      rod(root,steel,.0027,.0027,.002,[x,y,.1275],half,0,0,6)
    }
    // Three recessed work lights sit around the stationary anvil.
    for(let i=0;i<3;i++){
      const a=i*tau/3,x=.016*Math.cos(a),y=.016*Math.sin(a)
      rod(root,slit,.0038,.0038,.003,[x,y,.107],half,0,0,20)
      rod(root,lens,.0028,.0028,.001,[x,y,.1054],half,0,0,20)
    }
  }

  const rear:Point=[0,0,back]
  piece(root,red,mould(drill?
    [[-86,28,29],[-82,31,32],[-74,34,35],[-62,36,37,-1],[-32,36,38,-2],[-25,36,37,-1],
      [-9,35,34],[4,34,33],[14,31,30],[17,28,27]]:
    [[-54,29,30],[-51,34,34],[-43,36,36,-1],[-18,36,36,-1],[-11,35,35],[0,33,33],[9,32,31],[13,28,29]],3.1),rear)
  // Continuous split seam on top of the clamshell and a real two-speed slide.
  const selector=back-(drill?.05:.028)
  form(root,darkRed,[.001,.0018,drill?.035:.024],[0,drill?.0356:.0344,selector],0)
  if(drill){
    form(root,slit,[.024,.005,.037],[0,.036,selector],.0023)
    form(root,nylon,[.022,.008,.021],[0,.040,selector-.005],.0028)
    for(let i=-1;i<=1;i++)form(root,rubber,[.018,.0018,.0016],[0,.044,selector-.005+i*.004],0)
    for(const x of [-.002,.002])form(root,yellow,[.001,.001,.005],[x,.039,selector+.012],0)
  }else{
    for(const side of [-1,1])form(root,rubber,[.009,.004,.029],[side*.019,.033,selector],.00145,0,0,-side*.39)
  }
  const badge=back-(drill?.043:.032)
  for(const s of [-1,1]){
    const width=drill?.050:.035
    form(root,darkRed,[.003,.022,width+.004],[s*.035,0,badge],.00145)
    decal(root,'FERRUM',drill?'HD 18   /   TWO-SPEED':'ID 18   /   IMPACT',width,.017,
      [s*.0366,0,badge],0,s*half,0,'#941814')
    screws([s*.0354,-.017,badge+.012],s,.0024)
    screws([s*.0354,.017,badge-.009],s,.0024)
    // Swept vent blades taper around the quarter panel.
    for(let i=0;i<4;i++){
      const z=back+(drill?-.013:-.011)+.005*i
      const x=.0356-.00045*i
      plate(root,slit,[[-.004,-.009],[-.001,-.010],[.004,.009],[.001,.010]],.0014,[s*x,0,z],0,-half,0,.00033)
    }
  }
  // The operator sees the exhaust end for most of the shift. Give the
  // two motors distinct cooling grilles with depth behind every opening.
  const end=back+(drill?.014:.009)
  const tail:Point=[0,0,end]
  piece(root,rubber,mould([[ -7,33,32],[0,34,33],[5,33,32],[9,31,30],[12,26,26]],drill?2.45:3.3),tail)
  rod(root,slit,.025,.026,.004,[0,0,end+.012])
  turned(root,nylon,[[.012,.025],[.015,.026],[.016,.025],[.016,.023],[.013,.023]],tail)
  if(drill){
    for(let i=0;i<12;i++){
      const a=i*tau/12
      form(root,nylon,[.003,.016,.003],[.016*Math.sin(a),.016*Math.cos(a),end+.015],0,0,0,-a+.2)
    }
    rod(root,red,.0115,.012,.004,[0,0,end+.015])
    rod(root,darkRed,.0095,.0095,.001,[0,0,end+.017])
  }else{
    for(let i=-3;i<=3;i++){
      const y=i*.006,z=end+.015
      form(root,nylon,[2*Math.sqrt(.0235**2-y*y),.0025,.004],[0,y,z],0,-.32)
    }
    form(root,red,[.025,.016,.005],[0,0,end+.017],.002)
  }
  decal(root,'18V',drill?'HD  /  BL':'ID  /  BL',.015,.009,[0,0,end+(drill?.0176:.0196)],0,0)

  // The grip centreline follows the original 0.12 rad wrist rake. A
  // separate foot flares into the battery shoe below the little finger.
  const saddle:Point=[0,0,back-.016]
  piece(root,red,mould([[19,29,38,-4],[29,27,37,-3],[40,24,32,-2],[52,21,24,-3],
    [66,20,22,-2],[96,19,21,1],[121,21,23,4],[133,23,26,4],[144,26,30,3]],3),saddle,half)
  piece(root,rubber,mould([[49,19,23,-2],[55,21.5,23,-2],[76,20.6,22,0],[93,20,22,1],
    [110,21,23.5,3],[124,22,25,4],[132,23,26.5,4]],2.6),saddle,half)
  for(const s of [-1,1]){
    plate(root,red,[[-.019,.032],[-.017,.015],[-.012,-.027],[-.005,-.036],[-.008,-.013],[-.010,.025]],
      .002,[s*.019,-.094,back-.013],0,-half,0,.0009)
    for(let i=0;i<6;i++){
      const x=.020+.00012*(i-2)**2
      form(root,nylon,[.0014,.002,.013],[s*x,-.076-.008*i,back-.011+.0008*i],0,-.32)
    }
  }
  // Trigger slides 6 mm under the index finger. The forward/reverse
  // cross-bolt remains fixed directly above it.
  form(root,nylon,[.061,.010,.017],[0,-.031,back-.033],.003)
  const trigger=pivot(root,'Variable-speed trigger',0,-.038,back-.043)
  plate(trigger,rubber,[[-.011,0],[.004,0],[.005,-.031],[-.010,-.029],[-.008,-.015]],.026,
    [0,0,0],0,-half,0,.0018)
  const shoe=back-.022
  piece(root,red,mould([[128,20,25,10],[134,25,32,8],[141,32,45,2],[146,35,51],
    [154,35,51],[157,33,49]],3.8),[0,0,shoe],half)
  if(drill){
    form(root,slit,[.023,.013,.008],[0,-.147,shoe-.049],.003,-.31)
    form(root,lens,[.016,.007,.004],[0,-.146,shoe-.053],.0018,-.31)
  }
  // Spring steel belt hook, folded back at the top and flared off the pack.
  plate(root,steel,[[.030,0],[.031,.014],[.034,.018],[.043,.018],[.046,.015],[.047,-.019],
    [.052,-.026],[.050,-.027],[.045,-.020],[.044,.013],[.042,.016],[.035,.016],[.033,.013],[.032,0]],
    .012,[0,-.151,shoe+.022],0,0,0,.00045)
  screws([.046,-.143,shoe+.022],1,.003)
  battery(0,-.154,shoe)
  tool.right=grip([0,-.086,back-.016],-.12)
  let time=0,speed=0,afterglow=0
  tool.action=(s,press)=>{
    // Integrate speed instead of multiplying the clock by pressure, so a
    // release brakes the rotor in place instead of winding the bit backwards.
    const dt=T.MathUtils.clamp(s.time-time,0,.05)
    time=s.time
    const target=(drill?118:162)*press
    speed=T.MathUtils.damp(speed,target,press>0.1?22:47,dt)
    spin.rotation.z=(spin.rotation.z+speed*dt)%tau
    trigger.position.z=back-.043+.006*press
    afterglow=press>.04?.48:Math.max(0,afterglow-dt)
    lens.emissiveIntensity=3*Math.min(1,afterglow*8)
  }
}
