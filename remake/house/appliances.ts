import * as T from 'three'
import type { Point, SiteKit } from '../site-kit'

const { cos, sin, PI } = Math
const turn = PI*2
type Finish = T.MeshStandardMaterial
type Paint = (ctx:CanvasRenderingContext2D,w:number,h:number)=>void

// All parts use the same metre frame as the plaster, with front faces at +Z.
// The caller batches and disposes them together with the rest of the room.
export function appliances(kit: SiteKit) {
  const finish = (name:string, color:number, roughness:number, metalness=0)=>
    kit.material(name,color,roughness,1,undefined,undefined,1,metalness)
  const enamel = finish('Warm white vitreous enamel',0xf3f4f3,.29,.08)
  const trim = finish('Appliance mouldings',0xe0e4e6,.38)
  const graphite = finish('Graphite fascia',0x2d3b48,.31,.14)
  const rubber = finish('Rubber bellows and seals',0x20272b,.68)
  const steel = finish('Spun stainless steel',0xb7c4c9,.26,.56)
  const nickel = finish('Bright nickel trim',0xe3e6e3,.19,.76)
  const copper = finish('Drawn copper pipe',0xcc794b,.33,.53)
  const brass = finish('Machined brass',0xe1b36a,.27,.54)
  const hot = finish('Vermilion enamel',0xdd4639,.32)
  const cold = finish('Blue enamel',0x256fae,.33)
  const glass = finish('Smoked door glass',0x6690a5,.105,.15)
  glass.transparent = true
  glass.opacity = .31
  glass.depthWrite = false
  glass.envMapIntensity = 1.65
  const block = (m:Finish,p:Point,d:Point,r=.002,angle=0) =>
    kit.block(m,p,d,r,angle?[0,0,angle]:undefined)
  function spun(m:Finish, p:Point, section:[number,number][], upright=false, sides=64) {
    const g = new T.LatheGeometry(section.map(([r,h])=>new T.Vector2(r,h)),sides)
    if (!upright) g.rotateX(PI/2)
    kit.add(g.translate(...p),m)
  }
  function disc(m:Finish,[x,y,z]:Point,r:number,d:number,segments=40) {
    kit.rod(m,[x,y,z-d],[x,y,z],r,segments)
  }
  function hose(m:Finish,points:Point[],r:number) {
    const path = new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
    kit.add(new T.TubeGeometry(path,points.length*7,r,12),m)
  }
  // Screen printing is applied to individual dial faces, never the metalwork.
  function print(name:string,p:Point,w:number,h:number,bg:string,draw:Paint,round=false) {
    const m = finish(name,0xffffff,.44)
    if (typeof document!=='undefined') {
      const sheet = document.createElement('canvas')
      sheet.width=512
      sheet.height=Math.round(512*h/w)
      const c=sheet.getContext('2d')!
      c.fillStyle=bg
      c.fillRect(0,0,sheet.width,sheet.height)
      c.textBaseline='middle'
      c.textAlign='center'
      draw(c,sheet.width,sheet.height)
      const map = new T.CanvasTexture(sheet)
      map.colorSpace=T.SRGBColorSpace
      map.anisotropy=8
      m.map=map
    } else m.color.set(bg)
    const g=round?new T.CircleGeometry(w/2,64):new T.PlaneGeometry(w,h)
    kit.add(g.translate(...p),m)
  }
  const badge:Paint=(c,w,h)=>{
    c.fillStyle='#edf5fa'
    c.font='600 88px Arial'
    c.fillText('A R I S',w/2,h*.54)
  }

  // Front loader. The fascia has a through opening into a separate tub.
  const X=-1.85, F=-2.12, floor=.014, centreZ=F-.298, doorY=floor+.398
  const washer = (x:number,y:number,z:number):Point => [X+x,floor+y,F+z]
  kit.solids.push({x:X,z:centreZ+.03,w:.602,d:.656,top:floor+.85,bearing:true})
  kit.contact(X,floor,centreZ,.96,.93)
  for (const sign of [-1,1]) {
    for (const z of [-.54,-.061]) {
      kit.rod(rubber,washer(sign*.25,0,z),washer(sign*.25,.042,z),.026,20)
      kit.contact(X+sign*.25,floor,F+z,.18,.18)
    }
    block(enamel,washer(sign*.29,.425,-.303),[.018,.778,.579],.007)
    for (let j=0;j<5;j++) {
      const z=-.082-.109*j
      block(trim,washer(sign*.298,.419,z),[.004,.604,.04],.002)
      block(enamel,washer(sign*.299,.419,z),[.004,.597,.034],.002)
    }
  }
  block(trim,washer(0,.419,-.589),[.585,.771,.014],.004)
  block(rubber,washer(0,.036,-.298),[.574,.029,.565],.006)
  block(enamel,washer(0,.058,-.298),[.594,.035,.59],.004)
  for (let i=0;i<20;i++) block(graphite,washer(-.26+i*.007,.057,-.0027),[.003,.014,.001],0)
  block(rubber,washer(0,.817,-.298),[.594,.013,.59],.003)
  block(enamel,washer(0,.836,-.298),[.602,.028,.596],.006)
  const front=new T.Shape()
  front.moveTo(-.293,-.321)
  front.lineTo(.293,-.321)
  front.lineTo(.293,.29)
  front.lineTo(-.293,.29)
  front.closePath()
  const aperture=new T.Path()
  aperture.absarc(0,0,.187,0,turn,true)
  front.holes.push(aperture)
  kit.add(new T.ExtrudeGeometry(front,{depth:.014,bevelSegments:3,bevelSize:.002,
    bevelThickness:.002,curveSegments:40}).translate(X,doorY,F-.016),enamel)
  disc(steel,washer(.199,.148,.002),.055,.005)
  disc(enamel,washer(.199,.148,.004),.053,.004)
  block(trim,washer(.199,.195,.005),[.025,.004,.002],.0008)

  const axis:Point=[X,doorY,F]
  spun(steel,axis,[[.207,-.009],[.219,0],[.222,.009],[.219,.02],[.21,.029],[.184,.031],[.18,.012]],false,96)
  spun(graphite,axis,[[.208,.023],[.212,.033],[.208,.047],[.196,.059],[.185,.06],
    [.174,.056],[.167,.048],[.165,.028],[.17,.012]],false,96)
  spun(nickel,axis,[[.182,.055],[.181,.061],[.178,.062],[.176,.059],[.175,.055]],false,96)
  spun(rubber,axis,[[.189,.022],[.167,.026],[.16,.018],[.155,-.008],[.158,-.016],
    [.167,-.025],[.168,-.032],[.154,-.045],[.151,-.061],[.168,-.084]],false,80)
  spun(steel,axis,[[.153,-.066],[.195,-.086],[.201,-.1],[.201,-.31],[.193,-.325],[.172,-.335]],false,80)
  spun(glass,axis,[[.169,.03],[.167,.043],[.157,.05],[.144,.049],[.127,.039],
    [.109,.026],[.081,.018],[.036,.016],[0,.016]],false,96)
  block(steel,washer(.212,.399,.034),[.017,.088,.034],.007)
  block(rubber,washer(.214,.399,.051),[.008,.076,.008],.003)
  // Drum perforations are cut out of the steel face, with a shadowed backing.
  const drum=new T.Shape()
  drum.absarc(0,0,.178,0,turn,false)
  for (let j=1;j<=6;j++) for(let i=0;i<j*6;i++) {
    const a=turn*i/(j*6)+j*.16
    const hole=new T.Path()
    hole.absarc(cos(a)*j*.025,sin(a)*j*.025,.0031,0,turn,true)
    drum.holes.push(hole)
  }
  kit.add(new T.ShapeGeometry(drum,6).translate(X,doorY,F-.334),steel)
  disc(rubber,[X,doorY,F-.34],.20,.006,64)
  for (let i=0;i<3;i++) {
    const a=i*turn/3+.36
    block(steel,[X+.183*cos(a),doorY+.183*sin(a),F-.21],[.043,.061,.2],.013,a)
  }

  block(trim,washer(0,.752,-.014),[.596,.124,.044],.005)
  block(enamel,washer(-.2,.752,.008),[.181,.11,.015],.004)
  block(graphite,washer(-.2,.726,.015),[.147,.021,.005],.002)
  block(trim,washer(-.2,.718,.017),[.145,.009,.009],.002)
  print('Detergent drawer legend',washer(-.2,.778,.0158),.16,.037,'#eff0ee',(c,w,h)=>{
    c.fillStyle='#253444'
    c.font='bold 54px Arial'
    c.fillText('A R I S',w*.23,h*.5)
    c.font='500 27px Arial'
    c.fillText('8 kg    /    1400',w*.76,h*.5)
  })
  const dial=washer(-.05,.752,.01)
  disc(graphite,dial,.044,.008)
  disc(nickel,washer(-.05,.752,.035),.04,.026)
  disc(enamel,washer(-.05,.752,.037),.035,.004)
  for (let i=0;i<=16;i++) {
    const a=turn*(i/20-.15)
    block(graphite,washer(-.05+.049*cos(a),.752+.049*sin(a),.0087),[.005,.0015,.001],0,a)
  }
  block(graphite,washer(-.05,.782,.0378),[.002,.008,.001],0)
  block(graphite,washer(.143,.752,.01),[.272,.107,.013],.005)
  print('Wash cycle display',washer(.143,.752,.0169),.26,.094,'#233441',(c,w,h)=>{
    c.fillStyle='#c2dae3'
    c.font='32px Arial'
    c.fillText('40°',65,55)
    c.fillText('1400',204,55)
    c.fillStyle='#90e6ee'
    c.font='52px monospace'
    c.fillText('1:35',w*.768,56)
    c.fillStyle='#adbfc9'
    c.font='17px Arial'
    for (const [i,text] of ['TEMP','SPIN','RINSE','START'].entries()) {
      c.fillText(text,64+128*i,h-33)
      c.fillRect(34+i*128,h-13,60,2)
    }
  })
  block(rubber,[-1.77,1.21,-2.74],[.055,.047,.049],.01)
  kit.rod(rubber,[-1.77,1.193,-2.73],[-1.77,1.166,-2.73],.008,12)
  hose(trim,[[-1.77,1.175,-2.73],[-1.766,1.08,-2.731],[-1.74,.978,-2.732],
    [-1.676,.884,-2.733],[-1.64,.789,-2.728],[-1.64,.766,-2.704]],.005)

  heater()

  function heater() {
    const x=1.65,z=-2.49
    const axis:Point=[x,1.92,z]
    // Rolled tank jacket and two pressed, domed end caps.
    spun(enamel,axis,[[0,-.455],[.156,-.454],[.195,-.451],[.215,-.444],
      [.23,-.431],[.238,-.414],[.24,-.393],[.24,.375],[.238,.393],
      [.23,.409],[.214,.424],[.192,.434],[.154,.443],[.105,.448],[0,.45]],true,96)
    for (const y of [-.394,.379]) {
      spun(steel,axis,[[.239,y-.004],[.241,y-.002],[.241,y+.002],[.239,y+.004]],true,96)
      block(steel,[x,y+1.92,-2.739],[.29,.041,.122],.006)
    }
    disc(nickel,[x,2.184,z+.246],.055,.021,64)
    disc(graphite,[x,2.184,z+.247],.051,.004,64)
    print('Tank temperature dial',[x,2.184,z+.248],.097,.097,'#edf3f4',(c,w,h)=>{
      c.translate(w/2,h/2)
      for (let i=0;i<=40;i++) {
        const a=PI*(.76+1.48*i/40)
        c.fillStyle=i<12?'#4086b2':i>30?'#cf5947':'#415762'
        c.save(); c.rotate(a)
        c.fillRect(i%5===0?166:186,-3,i%5===0?52:32,6)
        c.restore()
      }
      c.font='bold 46px Arial'
      c.fillStyle='#34495a'
      c.fillText('°C',0,99)
    },true)
    block(hot,[x+.008,2.198,z+.249],[.0024,.042,.001],0,-.49)
    disc(graphite,[x,2.184,z+.251],.005,.003)
    block(graphite,[x,2.003,z+.238],[.135,.045,.02],.004)
    print('Tank badge',[x,2.003,z+.2485],.122,.034,'#304151',badge)
    block(enamel,[x,1.586,z+.215],[.372,.19,.114],.014)
    block(graphite,[x,1.586,z+.271],[.344,.156,.013],.005)
    print('Thermostat scale',[x,1.586,z+.278],.33,.142,'#2c3b48',(c,w,h)=>{
      c.fillStyle='#e2e8eb'
      c.font='bold 28px Arial'
      c.fillText('THERMO',118,71)
      c.font='15px Arial'
      c.fillText('A R I S',118,104)
      c.fillText('MIN',291,174)
      c.fillText('MAX',449,174)
      c.translate(w*.723,h/2)
      for(let i=0;i<=26;i++) {
        c.fillStyle=i<4?'#6dc8f8':i>22?'#df745f':'#eef1f2'
        c.save(); c.rotate(PI*(.81+1.38*i/26))
        c.fillRect(71,-2,i%5?7:13,4)
        c.restore()
      }
    })
    disc(rubber,[x+.074,1.586,z+.28],.046,.009)
    disc(enamel,[x+.074,1.586,z+.298],.041,.019)
    block(graphite,[x+.084,1.615,z+.299],[.003,.014,.002],0,-.34)
    disc(hot,[x-.09,1.553,z+.282],.007,.005)
    for (const sign of [-1,1]) for (const y of [1.544,1.628]) {
      disc(steel,[x+sign*.178,y,z+.272],.004,.004,16)
    }

    for (const sign of [-1,1]) {
      const px=x+sign*.09, accent=sign===1?cold:hot
      const pipe=(m:Finish,bottom:number,top:number,r:number)=>
        kit.rod(m,[px,bottom,z],[px,top,z],r,24)
      pipe(steel,1.39,1.479,.015)
      pipe(accent,1.437,1.458,.021)
      pipe(brass,1.399,1.418,.018)
      kit.add(new T.CylinderGeometry(.019,.019,.016,6).translate(px,1.39,z),nickel)
      pipe(copper,1.174,1.391,.011)
      const bend = new T.QuadraticBezierCurve3(new T.Vector3(px,1.174,z),
        new T.Vector3(px,1.142,z),new T.Vector3(px,1.142,z-.032))
      kit.add(new T.TubeGeometry(bend,12,.011,16),copper)
      kit.rod(copper,[px,1.142,z-.032],[px,1.142,-2.764],.011,16)
      disc(steel,[px,1.142,-2.749],.034,.024)
      disc(trim,[px,1.142,-2.745],.031,.006)
      disc(nickel,[px,1.142,-2.74],.018,.009)
      pipe(nickel,1.181,1.222,.016)
      disc(brass,[px,1.2,z+.024],.011,.024)
      block(accent,[px+.029*sign,1.2,z+.026],[.072,.013,.012],.002)
      disc(steel,[px,1.2,z+.034],.005,.005,16)
      if (sign===1) {
        pipe(brass,1.317,1.367,.019)
        kit.rod(brass,[px,1.343,z],[px+.055,1.343,z],.013,20)
        kit.rod(nickel,[px+.047,1.343,z],[px+.072,1.343,z],.015,20)
        block(hot,[px+.073,1.327,z],[.009,.051,.014],.002)
        hose(steel,[[px+.043,1.343,z],[px+.043,1.296,z],[px+.043,1.27,z-.006],
          [px+.043,1.27,z-.048]],.008)
      }
    }
    kit.rod(rubber,[1.5,1.454,z],[1.5,1.479,z],.013,20)
    hose(trim,[[.99,1.26,-2.764],[.99,1.209,-2.749],[1.005,1.126,-2.731],
      [1.073,1.042,-2.694],[1.202,1.006,-2.63],[1.341,1.04,-2.568],
      [1.449,1.151,-2.512],[1.497,1.31,-2.492],[1.5,1.462,z]],.0052)
  }
}
