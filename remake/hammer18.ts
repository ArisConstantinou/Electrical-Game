import * as T from 'three'
import { sideHandleAngle } from './contact'
import type { Point, PowerKit } from './tools'

// Tool space is metres from the tip. Sections below are in millimetres,
// [station, half width, bottom, crown, fillet]. Sweep the shell, bumpers
// and saddle separately so that the highlights follow their changing radii.
type Section = [number,number,number,number,number]
function mould(sections:Section[]){
  const pos:number[]=[],uv:number[]=[],indices:number[]=[]
  const n=24
  const add=(x:number,y:number,z:number)=>{
    pos.push(x*.001,y*.001,z*.001)
    uv.push(x*.005,(y+z)*.005)
  }
  for(const [z,w,b,t,r] of sections){
    for(let i=0;i<4;i++){
      const x=(i===0||i===3?1:-1)*(w-r),y=i<2?t-r:b+r
      for(let j=0;j<=5;j++){
        const angle=(i+j/5)*Math.PI/2
        add(x+r*Math.cos(angle),y+r*Math.sin(angle),z)
      }
    }
  }
  const last=n*(sections.length-1)
  for(let i=0;i<n;i++){
    const j=(i+1)%n
    for(let a=0;a<last;a+=n)
      indices.push(a+i,a+j,a+i+n,a+j,a+j+n,a+i+n)
    for(const k of [0,last]){
      const [z,,b,t]=sections[k/n],l=pos.length/3
      add(0,(b+t)/2,z)
      for(const m of k?[i,j]:[j,i])add(pos[(k+m)*3]*1000,pos[(k+m)*3+1]*1000,z)
      indices.push(l,l+1,l+2)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// A pierced fan cover. The angled louvers have inner walls with a visible
// return over a dark cavity, including at a grazing camera angle.
function ventCover(){
  const profile=new T.Shape()
  profile.moveTo(-.044,-.016)
  profile.lineTo(.031,-.016)
  profile.quadraticCurveTo(.036,-.016,.038,-.012)
  profile.lineTo(.046,.012)
  profile.quadraticCurveTo(.047,.016,.042,.016)
  profile.lineTo(-.03,.016)
  profile.quadraticCurveTo(-.035,.016,-.038,.012)
  profile.lineTo(-.046,-.012)
  profile.quadraticCurveTo(-.047,-.016,-.044,-.016)
  for(let i=-4;i<=4;i++){
    const x=i*.0084,h=.0115-.0004*Math.abs(i),a=h*.34
    const slot=new T.Path()
    slot.moveTo(x-a-.002,-h)
    slot.lineTo(x+a-.002,h)
    slot.quadraticCurveTo(x+a,h+.0035,x+a+.002,h)
    slot.lineTo(x-a+.002,-h)
    slot.quadraticCurveTo(x-a,-h-.0035,x-a-.002,-h)
    profile.holes.push(slot)
  }
  return new T.ExtrudeGeometry(profile,{depth:.0026,curveSegments:4,bevelSegments:2,bevelSize:.00035,bevelThickness:.00035})
}

export function hammer18(k:PowerKit){
  const {root,tool,red,darkRed,nylon,rubber,slit,steel,alloy,bright,yellow,enamel,
    half,grip,piece,form,rod,turned,plate,pivot,decal,screws,support,battery}=k
  const zero:Point=[0,0,0]
  const bit=pivot(root,'Indexable SDS shank')
  const blade=pivot(bit,'Flared cutting edge')
  const point=pivot(bit,'Point chisel')
  plate(blade,alloy,[[-.025,.004],[.025,.004],[.025,.012],[.009,.070],[-.009,.070],[-.025,.012]],.008,zero,half,0,0,.0003)
  plate(blade,bright,[[0,0],[.005,.004],[.005,-.004]],.05,zero,0,-half,0,0)
  turned(point,bright,[[0,.00012],[.006,.0011],[.014,.0021],[.014,0]],zero,half,16)
  turned(point,alloy,[[.013,.002],[.058,.0093],[.065,.0097],[.071,.0097],[.071,0]],zero,half,16)
  turned(bit,alloy,[[.063,0],[.063,.009],[.074,.0098],[.259,.0098],[.263,.0094],[.280,.0094],[.286,.011],[.315,.011]],zero,half,32)
  for(const z of [.075,.257,.27,.273])rod(bit,steel,.0099,.0099,.0012,[0,0,z])
  // Dust boot, ribbed release sleeve and compression rings.
  turned(root,rubber,[[.292,.011],[.292,.021],[.295,.025],[.300,.025],[.301,.029],[.304,.031],[.308,.031],[.309,.027],[.312,.027],[.314,.031],[.320,.031],[.324,.034],[.33,.034]])
  rod(root,alloy,.029,.028,.002,[0,0,.309])
  turned(root,nylon,[[.327,.031],[.332,.039],[.337,.039],[.338,.037],[.370,.037],[.373,.042],[.377,.042],[.38,.035]])
  // Cut the 32 axial grooves straight into the sleeve's perimeter.
  const sleeve=new T.CylinderGeometry(.041,.041,.032,128,1,true)
  const p=sleeve.getAttribute('position')
  for(let i=0;i<p.count;i++){
    if(i%129%4<2){p.setX(i,p.getX(i)*.908);p.setZ(i,p.getZ(i)*.908)}
  }
  sleeve.computeVertexNormals()
  piece(root,rubber,sleeve,[0,0,.354],half)
  turned(root,steel,[[.378,.031],[.379,.035],[.381,.036],[.386,.036],[.388,.033]])
  turned(root,nylon,[[.385,.033],[.389,.043],[.397,.046],[.475,.048],[.483,.055],[.508,.055],[.517,.049]])
  rod(root,alloy,.048,.048,.025,[0,0,.409])
  for(const z of [.392,.421,.434,.446,.458,.47,.483]){
    turned(root,rubber,[[z-.0025,.046],[z-.001,.049],[z+.001,.049],[z+.0025,.046]],zero,half,40)
  }
  support(.409,sideHandleAngle)
  // Magnesium transmission under the red ventilated motor shell.
  piece(root,alloy,mould([[468,43,-42,42,38],[475,48,-48,48,37],[488,52,-57,51,31],[504,53,-70,51,28],[519,52,-72,45,21]]),zero)
  piece(root,nylon,mould([[483,49,-57,49,32],[487,54,-66,53,30],[499,55,-86,53,28],[510,55,-99,52,25],[524,53,-111,48,20]]),zero)
  const shell:Section[]=[
    [494,45,-67,44,27],[498,49,-84,49,25],[505,52,-103,54,24],
    [515,53,-113,56,19],[529,53,-120,56,17],[578,53,-120,56,16],
    [608,53,-120,54,16],[619,53,-119,50,16],[629,51,-116,44,14],
    [638,47,-109,37,13],[643,38,-100,29,12],[645,34,-93,25,11]
  ]
  piece(root,red,mould(shell),zero)
  // A thin dark join runs around both halves of the injection moulding.
  const outline=shell.map(([z,,,t])=>[z*.001,t*.001+.00045])
  for(const [z,,b] of shell.slice().reverse())outline.push([z*.001,b*.001-.00045])
  plate(root,darkRed,outline,.0015,zero,0,-half,0,0)
  piece(root,nylon,mould([[504,36,-119,-102,8],[510,46,-128,-101,10],[520,48,-133,-108,10],[610,48,-133,-108,10],[620,46,-128,-103,10],[625,38,-121,-100,8]]),zero)
  battery(0,-.128,.565,0,true)

  for(const side of [-1,1]){
    const x=.053*side
    // Cast shoulder rails wrap the corner ahead of the side plate.
    plate(root,nylon,[[.487,.017],[.499,.031],[.514,.031],[.523,.019],[.523,-.033],[.501,-.079],[.492,-.048]],.0033,[x,0,0],0,-half,0,.0013)
    screws([.055*side,.013,.509],side,.004)
    screws([.055*side,-.036,.506],side,.004)
    screws([x,.024,.604],side,.0035)
    screws([x,-.039,.609],side,.0035)
    // Set the serial plate between raised ribs, clear of the cooling outlet.
    plate(root,darkRed,[[.524,.011],[.595,.011],[.607,-.002],[.607,-.027],[.538,-.027],[.524,-.013]],.0015,[x,0,0],0,-half)
    decal(root,'FERRUM','HX 18  /  BRUSHLESS  •  SDS',.071,.022,[.0546*side,-.008,.565],0,side*half,0,'#831b18').name='HX 18 side plate'
    // Both sides use the same airflow direction.
    plate(root,slit,[[-.0455,-.015],[.0355,-.015],[.045,.015],[-.035,.015]],.001,[x,-.075,.564],0,-half,0,.00025)
    const vent=ventCover()
    if(side>0)vent.translate(0,0,-.0031)
    piece(root,nylon,vent,[x,-.075,.564],0,-half)
    const stripe=[[.516,-.095],[.598,-.095],[.612,-.102],[.612,-.105],[.525,-.105]]
    plate(root,rubber,stripe,.0026,[x,0,0],0,-half)
    for(let i=0;i<4;i++){
      const z=.541+i*.016
      plate(root,darkRed,[[z,.020],[z+.003,.020],[z+.010,.037],[z+.007,.037]],.0015,[x,0,0],0,-half,0,.0003)
    }
  }

  // Two banks of exhaust slots across the rear face. Keep the centre
  // seam exposed where the left and right mouldings meet.
  for(const side of [-1,1]){
    const port:Point=[side*.018,-.055,.6452]
    plate(root,nylon,[[-.012,-.016],[-.009,-.023],[.009,-.023],[.012,-.016],[.012,.018],[.008,.022],[-.008,.022],[-.012,.018]],.002,port,0,0,0,.0007)
    for(let i=0;i<5;i++){
      const y=port[1]-.015+i*.0075,w=i===0||i===4?.015:.019
      form(root,slit,[w,.004,.00045],[port[0],y,.647],0)
      form(root,rubber,[w,.0013,.002],[port[0],y+.0019,.6477],0,.27)
    }
  }
  // Selector is top-facing, visible at work from either shoulder.
  rod(root,nylon,.032,.034,.006,[0,.0565,.553],0)
  rod(root,slit,.024,.025,.004,[0,.060,.553],0)
  rod(root,red,.020,.023,.005,[0,.064,.553],0)
  const selector=pivot(root,'Impact selector',0,.067,.553)
  form(selector,rubber,[.014,.014,.044],[0,.004,0],.004)
  form(selector,yellow,[.004,.001,.011],[0,.011,-.014],0)
  for(let i=-2;i<=2;i++){
    const a=i*.56
    form(root,enamel,[.002,.001,i===0?.006:.004],[Math.sin(a)*.028,.0596,.553-Math.cos(a)*.028],0,-a)
  }
  for(const side of [-1,1]){
    const x=side*.035
    plate(root,rubber,[[.507,.038],[.526,.056],[.58,.056],[.585,.049],[.516,.035]],.009,[x,0,0],0,-half,0,.0013)
  }
  rod(root,steel,.006,.006,.002,[0,.055,.601],0)
  rod(root,slit,.003,.003,.002,[0,.056,.601],0,0,0,6)

  const cradle=pivot(root,'Isolated D frame')
  for(const y of [.003,-.117]){
    piece(root,rubber,mould([[627,26,-18,18,14],[636,32,-22,22,14],[649,32,-22,22,14],[657,28,-19,19,14]]),[0,y,0])
    for(const z of [641,647,653]){
      piece(root,nylon,mould([[z-1.6,31,-22,22,13],[z,34,-23,23,14],[z+1.6,31,-22,22,13]]),[0,y,0])
    }
  }
  piece(cradle,red,mould([[653,28,-14,20,11],[673,28,-13,23,11],[710,27,-14,23,11],[725,25,-25,19,12],[735,23,-32,7,10],[737,19,-30,0,9]]),zero)
  piece(cradle,red,mould([[652,28,-141,-99,13],[680,27,-148,-108,13],[708,27,-151,-109,12],[729,25,-149,-104,12],[739,22,-139,-101,11],[741,17,-130,-105,9]]),zero)
  // The heel of the frame is solid and capped. The pack locks under
  // the motor, leaving this hand opening clear in both player views.
  piece(cradle,rubber,mould([[670,20,-154,-139,6],[683,26,-157,-143,6],[720,26,-157,-143,6],[733,21,-151,-139,5],[738,18,-143,-133,4]]),zero)
  for(const side of [-1,1]){
    const x=side*.027
    plate(cradle,nylon,[[.657,.011],[.685,.010],[.697,.002],[.69,-.004],[.657,-.004]],.0024,[x,0,0],0,-half)
    plate(cradle,darkRed,[[.656,-.118],[.692,-.128],[.69,-.136],[.656,-.129]],.0024,[x,0,0],0,-half)
    rod(cradle,slit,.0058,.0058,.003,[x,-.128,.706],0,0,half,24)
    rod(cradle,steel,.0038,.0038,.003,[x+side*.0006,-.128,.706],0,0,half,20)
    rod(cradle,nylon,.0018,.0018,.003,[x+side*.001,-.128,.706],0,0,half,6)
  }
  decal(cradle,'HX 18','18 V   /   AV ISOLATION',.041,.018,[0,.0234,.691],-half,0)
  // Vary the oval grip section towards the heel. Its centre and rake
  // stay registered to the existing gloved-hand grasp at y = -65 mm.
  piece(cradle,rubber,mould([
    [-126,19,-18,20,15],[-115,21,-24,22,16],[-100,22,-27,20,15],
    [-81,21,-25,21,15],[-65,21,-24,23,16],[-44,21,-24,24,16],
    [-28,22,-24,25,17],[-17,22,-23,24,16],[-10,20,-21,23,14]
  ]),[0,0,.713],-half)
  for(let i=0;i<6;i++){
    const y=-.043-i*.011,z=.737+.00024*Math.max(0,i-2)**2
    rod(cradle,nylon,.0014,.0014,.024,[0,y,z],0,0,half,10)
  }
  const trigger=pivot(cradle,'Percussion switch',0,-.021,.693)
  plate(trigger,nylon,[[-.010,.005],[.002,.005],[.002,-.059],[-.008,-.059],[-.009,-.045],[-.016,-.026],[-.016,-.007]],.024,zero,0,-half,0,.0014)
  for(let i=0;i<4;i++)rod(trigger,rubber,.0011,.0011,.021,[0,-.01-i*.005,-.0172],0,0,half,10)
  rod(cradle,slit,.0066,.0066,.055,[0,.002,.711],0,0,half)
  rod(cradle,red,.005,.005,.059,[0,.002,.711],0,0,half)
  tool.right=grip([0,-.065,.713],-.06,0,0,.022,'auxiliary')
  // Only these five pivots change when an apprentice copies a stroke.
  for(const node of [bit,blade,point,trigger,selector])node.userData.hammerActuator=true
  tool.action=(s,pressure)=>{
    // Keep the edge on the material during percussion. Only the free
    // shank has play when it is off the wall.
    const travel=s.contactPose?.strike?0:.0015*pressure*(1-s.pulse)
    bit.position.z=travel
    bit.rotation.z=s.roll
    blade.scale.x=T.MathUtils.clamp((s.bladeWidth??.05)/.05,.15,1.8)
    blade.visible=!s.pointed
    point.visible=!blade.visible
    tool.end.z=travel
    trigger.rotation.x=-.19*pressure
    selector.rotation.y=s.pointed?-.56:.56
  }
}
