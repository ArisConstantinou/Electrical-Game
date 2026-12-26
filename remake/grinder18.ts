import * as T from 'three'
import type {PowerKit,Point} from './tools'

// AG 125. The blade turns about local X and its leading rim touches Z=0.
// The left hand grips the +Y gearhead lug. The right hand grips the barrel.
export function grinder18(k:PowerKit){
  const {root,tool,red,darkRed,nylon,rubber,slit,steel,alloy,bright,yellow,
    half,grip,surface,piece,form,rod,turned,plate,pivot,decal,battery}=k
  const axis=.0625,motor=.041,tau=Math.PI*2
  const spin=pivot(root,'Abrasive wheel',0,0,axis)
  const rim=surface(0xa6a090,.54,.67)
  const core=surface(0x505963,.38,.72)

  // Machining lines follow the rotating steel, not the camera. The two
  // compact linear maps use the same material batches as the parent parts.
  function finish(striated:boolean){
    const size=striated?256:128,texels=new Uint8Array(size*size*4)
    let seed=1848
    for(let i=0;i<size*size;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const grit=seed/4294967296
      const x=(i%size+.5)/size-.5,y=(Math.floor(i/size)+.5)/size-.5
      const r=Math.sqrt(x*x+y*y),phase=Math.atan2(y,x)
      const brushed=Math.sin(r*456)+.67*Math.sin(r*187)+.35*Math.sin(phase*4+r*267)
      const wear=striated?203+grit*29+brushed*13:197+grit*57-(grit<.018?46:0)
      const value=T.MathUtils.clamp(wear,0,255)
      texels[i*4]=texels[i*4+1]=texels[i*4+2]=value
      texels[i*4+3]=255
    }
    const map=new T.DataTexture(texels,size,size)
    map.wrapS=map.wrapT=T.RepeatWrapping
    map.minFilter=T.LinearMipmapLinearFilter
    map.magFilter=T.LinearFilter
    map.generateMipmaps=true
    map.needsUpdate=true
    if(!striated)map.repeat.set(10,10)
    return map
  }
  core.map=finish(true)
  // Ground steel web, keyed expansion slots and brazed diamond segments.
  // The ten keyholes are cut out of the web rather than painted on top.
  const web=new T.Shape()
  const count=10,step=tau/count
  for(let i=0;i<count;i++){
    const a=step*i,b=a+step
    web.absarc(0,0,.0563,a+.012,b-.012,false)
    const x=.0485*Math.cos(b),y=.0485*Math.sin(b)
    web.absarc(x,y,.00165,b-.42,b+.42,true)
    const sector=new T.Shape()
    sector.absarc(0,0,.0625,a+.016,b-.016,false)
    sector.absarc(0,0,.0561,b-.016,a+.016,true)
    sector.closePath()
    const shoe=new T.ExtrudeGeometry(sector,{depth:.0026,bevelEnabled:false,curveSegments:6})
    piece(spin,rim,shoe.translate(0,0,-.0013),[0,0,0],0,half)
    const vent=new T.Path()
    vent.absarc(.040*Math.cos(a+.22),.040*Math.sin(a+.22),.003,0,tau,true)
    web.holes.push(vent)
  }
  web.closePath()
  const bore=new T.Path()
  bore.absarc(0,0,.0111,0,tau,true)
  web.holes.push(bore)
  const sheet=new T.ExtrudeGeometry(web,{depth:.00185,bevelEnabled:false,curveSegments:9})
  const webPoints=sheet.getAttribute('position'),webUV=sheet.getAttribute('uv')
  for(let i=0;i<webPoints.count;i++){
    webUV.setXY(i,.5+webPoints.getX(i)/.125,.5+webPoints.getY(i)/.125)
  }
  piece(spin,core,sheet.translate(0,0,-.000925),[0,0,0],0,half)

  // Annular screen print on both faces. Segments remain visible as the
  // rotational blur grows, while the contrasting ink loses its hard edges.
  for(const sign of [-1,1]){
    const x=sign*.00096,ry=sign*half
    for(const [inner,outer,ink] of [[.016,.033,darkRed],[.033,.035,red],[.035,.03555,bright]] as const){
      piece(spin,ink,new T.RingGeometry(inner,outer,64),[x,0,0],0,ry)
    }
    for(let i=0;i<3;i++){
      piece(spin,yellow,new T.RingGeometry(.031,.033,20,1,2.1*i,1.21),[x*1.03,0,0],0,ry)
    }
  }
  decal(spin,'125','DIAMOND',.022,.009,[-.0011,.024,0],0,-half,0,'#651d17')
  // Optical integration at speed avoids a stationary or reversing blade
  // at integer multiples of the render rate. Rotor angle is continuous.
  const blur=surface(0x626568,.47,.58)
  blur.transparent=true
  blur.depthWrite=false
  for(const sign of [-1,1]){
    piece(root,blur,new T.RingGeometry(.017,.056,64),[sign*.0014,0,axis],0,sign*half)
  }
  const boss=pivot(spin,'M14 lock nut')
  boss.rotation.z=-half
  turned(boss,bright,[[-.0105,0],[-.0105,.012],[-.0098,.016],[-.008,.017],
    [-.0055,.017],[-.005,.014],[-.002,.014],[-.0017,.017],[-.00093,.017],
    [-.00093,.011], [.005,.011],[.005,0]],[0,0,0],0,44)
  rod(boss,steel,.016,.016,.005,[0,.0034,0],0)
  rod(boss,alloy,.007,.007,.001,[0,-.0106,0],0,0,0,24)
  for(let j=0;j<4;j++)rod(boss,slit,.00155,.00155,.0006,[Math.sin(j*half)*.010,-.0106,Math.cos(j*half)*.010],0,0,0,12)

  // Pressed steel guard, including its folded lip, inboard flange and
  // quick-release collar. Only the rear half faces the wheel.
  const guard=surface(0x272d32,.46,.54)
  const shroud=new T.LatheGeometry([
    [-.0115,.0628],[-.012,.0638],[-.012,.066],[-.010,.0685],[.0085,.0685],
    [.0115,.066],[.0115,.020],[.010,.019],[.0096,.0654],[.008,.0667],
    [-.009,.0667],[-.0104,.0654],[-.0104,.0635],[-.0115,.0628]
  ].map(([x,r])=>new T.Vector2(r,x)),64,-half,Math.PI)
  piece(root,guard,shroud,[0,0,axis],0,0,-half)
  for(const side of [-1,1]){
    const cap=new T.Shape([[-.0115,.063],[-.012,.066],[-.010,.0685],[.0085,.0685],
      [.0115,.066],[.0115,.020],[.0096,.020],[.0096,.0654],[.008,.0667],
      [-.009,.0667],[-.0104,.0654],[-.0104,.0635]].map(([x,r])=>new T.Vector2(-x,side*r)))
    piece(root,guard,new T.ShapeGeometry(cap),[0,0,axis],0,Math.PI)
  }
  // Three concentric stampings interrupt the broad sheet-metal backplate.
  // The rolled bead is worn through to bare zinc in short, uneven sections.
  for(const [radius,y] of [[.055,.0115],[.048,.0115],[.066,-.012]]){
    const bead=new T.LatheGeometry([[-.0005,-.0012],[.0005,-.001],
      [.001,.0002],[.00035,.001],[-.00055,.0013]].map(([h,d])=>
        new T.Vector2(radius+d,y+h*Math.sign(y))),54,-1.47,2.94)
    piece(root,nylon,bead,[0,0,axis],0,0,-half)
  }
  for(const [angle,arc] of [[-1.42,.25],[-1.11,.032],[-.71,.14],[-.29,.046],
    [.09,.07],[.51,.19],[.94,.13],[1.33,.034]]){
    const wear=new T.LatheGeometry([[-.0106,.06805],[-.0099,.06862],[-.0094,.06861]].map(
      ([x,r])=>new T.Vector2(r,x)),6,angle,arc)
    piece(root,alloy,wear,[0,0,axis],0,0,-half)
  }
  rod(root,alloy,.020,.020,.015,[.0135,0,axis],0,0,half)
  rod(root,guard,.022,.022,.006,[.013,0,axis],0,0,half)
  rod(root,steel,.0227,.0227,.003,[.0165,0,axis],0,0,half)
  form(root,alloy,[.009,.016,.009],[.015,.009,.083],.0018)
  rod(root,bright,.0023,.0023,.023,[.015,.009,.083],0,0,0,16)
  form(root,nylon,[.009,.007,.027],[.015,.021,.093],.002,-.26)

  // Die cast gearcase, ribs and bearing carrier. Profile is local (-Z,Y).
  const casting=surface(0xa0a5a8,.52,.62)
  casting.map=finish(false)
  plate(root,casting,[[-.121,-.023],[-.11,-.028],[-.077,-.029],[-.055,-.026],
    [-.041,-.020],[-.035,-.010],[-.034,.009],[-.042,.022],[-.055,.028],
    [-.083,.032],[-.108,.028],[-.121,.023]],.046,[.044,0,0],0,half,0,.004)
  rod(root,steel,.029,.029,.005,[.022,0,axis],0,0,half)
  rod(root,alloy,.026,.027,.005,[.070,0,axis],0,0,half)
  rod(root,casting,.023,.024,.004,[.073,0,axis],0,0,half)
  // Turned outer bosses, machined counterbores and six-lobe socket screws.
  function socket(x:number,y:number,z:number,r:number,side=1){
    const angle=-side*half
    const outline=new T.Shape()
    outline.absarc(0,0,r,0,tau,false)
    const hole=new T.Path()
    for(let i=0;i<36;i++){
      const a=i*tau/36,l=r*(.54+.113*Math.cos(6*a))
      if(i)hole.lineTo(Math.cos(a)*l,Math.sin(a)*l)
      else hole.moveTo(l,0)
    }
    hole.closePath()
    outline.holes.push(hole)
    piece(root,steel,new T.ShapeGeometry(outline,11),[x,y,z],0,-angle)
    rod(root,slit,r*.8,r*.8,.0006,[x-side*.00042,y,z],0,0,half,18)
    const profile=[[-.001,.72],[-.001,1.08],[-.00042,1.08],[0,.995]]
    const bezel=new T.LatheGeometry(profile.map(([d,w])=>new T.Vector2(r*w,d)),24)
    piece(root,bright,bezel,[x,y,z],0,0,angle)
  }
  function ring(mat:T.MeshStandardMaterial,x:number,r:number,wire:number){
    piece(root,mat,new T.TorusGeometry(r,wire,6,40),[x,0,axis],0,half)
  }
  ring(bright,.0729,.024,.00068)
  ring(alloy,.0751,.0197,.00045)
  ring(steel,.07515,.016,.00052)
  for(let i=0;i<4;i++){
    const a=(i+.5)*half
    const y=.023*Math.sin(a),z=axis+.023*Math.cos(a)
    rod(root,casting,.005,.005,.008,[.070,y,z],0,0,half,20)
    rod(root,slit,.0038,.0038,.002,[.074,y,z],0,0,half,16)
    socket(.0757,y,z,.003)
  }
  for(const y of [-.013,0,.013]){
    form(root,casting,[.005,.003,.035],[.071,y,.100],.0012,y*9)
  }
  rod(root,nylon,.0115,.012,.003,[.076,0,axis],0,0,half)
  rod(root,red,.009,.010,.005,[.079,0,axis],0,0,half)
  for(let i=-1;i<2;i++)form(root,darkRed,[.0007,.001,.012],[.0815,.004*i,axis],0)

  // The secondary handle threads directly into the gearbox's +Y side.
  // Its axis lies in the wheel plane. The opposing M8 boss stays capped.
  const lugX=.044,lugZ=.086
  const mount:Point=[lugX,0,lugZ]
  for(const s of [-1,1]){
    const face=s>0?0:Math.PI
    turned(root,casting,[[.025,.016],[.030,.015],[.033,.0138],[.036,.012],
      [.036,.0095],[.035,.0095]],mount,face,40)
    rod(root,steel,.0095,.0095,.004,[lugX,s*.035,lugZ],0,0,0,32)
  }
  rod(root,nylon,.0071,.007,.001,[lugX,-.037,lugZ],0,0,0,24)
  rod(root,slit,.0049,.0049,.00065,[lugX,-.0373,lugZ],0,0,0,6)
  for(const x of [.028,.060]){
    form(root,casting,[.003,.004,.042],[x,.0302,.089],.0012,.065)
    form(root,alloy,[.001,.001,.025],[x,.0323,.088],0,.065)
  }
  // The hex shoulder tightens on the machined seat. The key and a very
  // short section of the threaded shank remain visible above the collar.
  rod(root,alloy,.0107,.0107,.0013,[lugX,.0376,lugZ],0)
  rod(root,steel,.009,.009,.0048,[lugX,.0405,lugZ],0,0,0,6)
  rod(root,alloy,.004,.004,.008,[lugX,.046,lugZ],0)
  for(let i=0;i<4;i++)rod(root,bright,.0045,.0045,.00055,[lugX,.0435+i*.0012,lugZ],.044,0,0,20)
  // Compliant isolator and moulded finger stop with a contrasting gasket.
  turned(root,rubber,[[.047,.004],[.047,.011],[.048,.013],[.050,.0138],[.051,.012],
    [.052,.012],[.053,.0148],[.055,.0148],[.056,.012],[.057,.012],[.058,.0158],
    [.060,.0158],[.061,.0125],[.062,.0125],[.064,.017],[.067,.018],[.069,.018]],mount,0,36)
  turned(root,red,[[.065,.017],[.066,.020],[.068,.022],[.070,.022],[.071,.019]],mount,0,44)
  turned(root,nylon,[[.069,.019],[.070,.025],[.071,.0295],[.073,.030],
    [.076,.030],[.077,.029],[.079,.024],[.082,.0195]],mount,0,48)

  // Three shallow finger valleys and a flared end, plus staggered herringbone
  // rubber lands. Keep the glove on the same axis along the entire grip.
  const contour=(y:number)=>{
    const t=(y-.128)/.049
    const scallop=.00048*Math.cos((y-.086)*tau/.023)
    return .0179+.00245*t*t+scallop
  }
  const rings:number[][]=[[.077,.017]]
  for(let i=0;i<=49;i++){
    const y=.079+.002*i
    rings.push([y,contour(y)])
  }
  rings.push([.181,.0216],[.182,.022],[.184,.022],[.184,.018])
  turned(root,rubber,rings,mount,0,40)
  const relief=surface(0x2d3539,.84,.03)
  const tread:number[]=[],tex:number[]=[],tri:number[]=[]
  for(let side=0;side<4;side++)for(let row=0;row<9;row++){
    const start=tread.length/3
    for(let i=0;i<=12;i++){
      const u=i/12,dir=side*half+1.39*(u-.5)
      const station=.085+row*.0099+.0058*(1-Math.abs(2*u-1))
      for(const [dy,lift] of [[-.002,-.00015],[-.001,.0007],[.001,.0007],[.002,-.00015]]){
        const y=station+dy,r=contour(y)+lift
        tread.push(r*Math.sin(dir),y,r*Math.cos(dir))
        tex.push(u,(dy+.002)*250)
      }
      if(i)for(let j=0;j<3;j++){
        const a=start+4*(i-1)+j
        tri.push(a,a+4,a+1,a+1,a+4,a+5)
      }
    }
  }
  const gripSkin=new T.BufferGeometry()
  gripSkin.setIndex(tri)
  gripSkin.setAttribute('position',new T.Float32BufferAttribute(tread,3))
  gripSkin.setAttribute('uv',new T.Float32BufferAttribute(tex,2))
  gripSkin.computeVertexNormals()
  piece(root,relief,gripSkin,mount)
  turned(root,red,[[.1835,.020],[.184,.022],[.185,.0225],[.187,.0225],[.187,.020]],mount,0,40)
  turned(root,nylon,[[.186,.020],[.187,.0224],[.189,.0224],[.191,.021],
    [.192,.018],[.192,.013],[.190,.012],[.190,0]],mount,0,40)
  rod(root,rubber,.011,.011,.0006,[lugX,.1903,lugZ],0)
  for(let i=-1;i<=1;i++)form(root,red,[.002,.00065,.011],[lugX+i*.004,.1907,lugZ],0,0,.4)
  tool.left=grip([lugX,.128,lugZ],0,-.49,Math.PI,.0185,'auxiliary')

  // Superelliptic vents and clamshell. Each station is (Z, width/2, height/2).
  // Rings share vertices around the seam. The side louvers curve with the shell.
  function skin(mat:T.MeshStandardMaterial,rings:Point[],power=2.8,arc=0,sweep=tau,lean=0){
    const n=Math.max(7,Math.ceil(48*sweep/tau)),closed=sweep===tau
    const width=closed?n:n+1
    const points:number[]=[],uv:number[]=[],indices:number[]=[]
    for(let i=0;i<rings.length;i++){
      const [z,w,h]=rings[i]
      for(let j=0;j<width;j++){
        const a=arc+sweep*j/n,c=Math.cos(a),s=Math.sin(a)
        const r=(Math.abs(c)**power+Math.abs(s)**power)**(-1/power)
        points.push(c*w*r,s*h*r,z+lean*s*r)
        uv.push(j/n,i/(rings.length-1))
        if(i>0&&j<n){
          const a=(i-1)*width+j,b=(i-1)*width+(j+1)%width
          indices.push(a,b,a+width,b,b+width,a+width)
        }
      }
    }
    const geo=new T.BufferGeometry()
    geo.setIndex(indices)
    geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    geo.computeVertexNormals()
    piece(root,mat,geo,[motor,0,0])
  }
  skin(steel,[[.109,.025,.025],[.117,.034,.033],[.122,.034,.033],[.126,.031,.029]])
  skin(nylon,[[.121,.032,.031],[.122,.035,.034],[.126,.036,.035],
    [.131,.036,.035],[.134,.034,.033]])
  skin(red,[[.129,.034,.034],[.132,.036,.036],[.139,.0375,.0365],
    [.186,.0375,.0365],[.194,.036,.036],[.220,.035,.035],
    [.231,.034,.034],[.238,.0315,.032],[.248,.030,.030],[.256,.029,.028]])
  for(const sign of [-1,1]){
    const side=sign<0?Math.PI:0
    skin(slit,[[.193,.035,.035],[.195,.0367,.036],[.220,.036,.0355],
      [.224,.034,.034]],2.8,side-.46,.92,-.008)
    for(let j=0;j<6;j++){
      const z=.195+.005*j,r=.0368-j*.00014
      skin(red,[[z,r-.002,.035],[z+.0007,r+.0007,.037],
        [z+.0025,r+.0007,.037],[z+.0035,r-.002,.035]],2.8,side-.49,.98,-.008)
    }
    // Side intake is a recessed slit behind diagonal bridges. The black
    // returns protect the label from abrasion when laid down on either side.
    for(const upper of [-1,1]){
      const angle=side+upper*.553
      skin(nylon,[[.139,.035,.034],[.142,.0386,.0375],[.177,.0386,.0375],
        [.186,.0372,.0364]],2.8,angle-.155,.31,-.004)
      skin(slit,[[.145,.0370,.0363],[.147,.0388,.0378],
        [.175,.0388,.0378],[.179,.0365,.034]],2.8,angle-.093,.186,-.004)
      for(let j=0;j<5;j++){
        const z=.148+j*.006
        skin(red,[[z,.037,.036],[z+.001,.0392,.0382],[z+.0025,.0392,.0382],
          [z+.0035,.037,.036]],2.8,angle-.112,.224,-.011)
      }
    }
    // Raised flat marking lands follow the side panels. Fasteners sit in
    // counterbores at the split line of the injection moulding.
    const x=motor+sign*.037
    plate(root,darkRed,[[-.183,-.011],[-.148,-.011],[-.143,-.006],[-.143,.011],
      [-.181,.011],[-.187,.006],[-.187,-.007]],.002,[x,0,0],0,half,0,.00055)
    decal(root,'FERRUM','AG 125  /  18V',.040,.015,[x+sign*.00162,0,.165],0,sign*half,0,'#771b18')
    for(const z of [.138,.230]){
      const flank=motor+sign*(z<.2?.0372:.034)
      rod(root,slit,.0039,.0039,.0017,[flank,0,z],0,0,half,20)
      socket(flank+sign*.00147,0,z,.0029,sign)
    }
    skin(darkRed,[[.135,.035,.0362],[.139,.0375,.0368],[.187,.0375,.0368],
      [.196,.036,.0363],[.224,.035,.0352],[.233,.033,.0339],[.246,.029,.0302]],
      2.8,sign*half-.027,.054)
  }
  // Motor spine, service markings and a knurled slide in two guide rails.
  for(const d of [-1,1]){
    const a=half+d*.47
    skin(darkRed,[[.136,.037,.036],[.142,.0385,.0373],[.175,.0385,.0373],
      [.183,.037,.036]],2.8,a-.066,.132)
    skin(red,[[.141,.0375,.0365],[.143,.039,.0379],[.173,.039,.0379],
      [.176,.0375,.0365]],2.8,a-.043,.086)
    form(root,alloy,[.001,.002,.034],[motor+d*.0104,.0383,.206],0)
  }
  plate(root,darkRed,[[-.010,-.014],[.010,-.014],[.011,.010],[.008,.015],
    [-.008,.015],[-.011,.010]],.001,[motor,.0364,.162],-half,0,0,.00045)
  decal(root,'18V','BRUSHLESS',.017,.010,[motor,.03742,.162],-half,0,0,'#2c3031')
  for(const d of [-1,1]){
    form(root,red,[.013,.0007,.001],[motor,.0374,.162+d*.009],0)
  }
  // The thumb slide advances towards the blade. A contrasting land is
  // exposed only after the switch moves away from its stop.
  form(root,nylon,[.024,.007,.048],[motor,.035,.207],.003)
  form(root,slit,[.019,.001,.039],[motor,.0385,.207],0)
  form(root,yellow,[.012,.001,.006],[motor,.039,.222],0)
  const button=pivot(root,'Slide switch',motor,.040,.213)
  form(button,rubber,[.019,.007,.029],[0,0,0],.003)
  for(let i=0;i<6;i++)form(button,nylon,[.016,.0018,.0018],[0,.0036,i*.0036-.009],0)

  // Waist, overmould and raised grip ribs. The 29 mm contact radius at
  // the centre matches the gloved palm. The pack begins behind the wrist.
  skin(nylon,[[.239,.031,.031],[.241,.032,.032],[.249,.032,.032],
    [.255,.030,.030],[.260,.028,.028]],2.3)
  skin(rubber,[[.248,.0305,.0305],[.252,.0315,.0315],[.258,.031,.031],
    [.271,.029,.029],[.286,.0286,.0286],[.326,.0286,.0286],
    [.341,.029,.029],[.350,.031,.031],[.355,.032,.032],[.36,.030,.030]],2.15)
  for(let j=0;j<8;j++){
    const z=.267+j*.010
    for(const a of [0,Math.PI]){
      const r=j===0?.0295:.0289
      skin(nylon,[[z,r-.0008,r-.0008],[z+.0008,r+.00065,r+.00065],
        [z+.0021,r+.00065,r+.00065],[z+.0028,r-.0008,r-.0008]],2.15,a-1.29,2.58,-.004)
    }
  }
  skin(red,[[.349,.029,.029],[.354,.032,.033],[.360,.034,.036],
    [.376,.036,.046],[.381,.039,.052],[.386,.039,.053],[.391,.037,.051]],2.7)
  for(const a of [0,Math.PI]){
    skin(slit,[[.356,.032,.033],[.359,.0348,.036],[.376,.037,.046],
      [.379,.036,.045]],2.7,a-.54,1.08)
    for(let i=0;i<4;i++){
      const z=.359+.0045*i,r=.035+.0006*i,h=.036+.0027*i
      skin(nylon,[[z,r-.001,h],[z+.0005,r+.0006,h],[z+.002,r+.0007,h],
        [z+.0024,r-.001,h]],2.7,a-.545,1.09)
    }
  }
  battery(motor,0,.386,-half)
  tool.right=grip([motor,0,.30],-half,0,0,.029)

  // Integrate the shaft instead of multiplying the wall clock by pressure.
  // A soft start takes 0.26 s, an electronic brake takes 0.39 s. A tool
  // restored after a long pause cannot accumulate turns while stowed.
  let previous=0,speed=0
  tool.action=(s,pressure)=>{
    const elapsed=s.time-previous
    if(elapsed<0||elapsed>.25)speed=0
    const dt=elapsed>0&&elapsed<=.25?elapsed:0
    previous=s.time
    const running=s.use&&pressure>.13
    const next=running?Math.min(1,speed+dt/.26):Math.max(0,speed-dt/.39)
    spin.rotation.x+=dt*465*(next+speed)
    speed=next
    blur.opacity=.83*T.MathUtils.smoothstep(speed,.03,.18)
    button.position.z=.213-.011*pressure
    button.rotation.x=-.09*pressure
  }
}
