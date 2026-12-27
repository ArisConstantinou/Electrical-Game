import * as T from 'three'
import {SlabShade} from './slab-shade'
import {boxUV,wear} from './stock-wear'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

const {sin,cos,acos,PI,sqrt}=Math
const full=.254,halfDeck=.123,track=.235,fold=acos(.058/halfDeck)
const footRun=.713/cos(full),braceRun=.390/cos(full)
const link=halfDeck+braceRun*sin(full)
const spread=(t:number)=>.035+.219*sin(t*PI/2)
const shoulder=(a:number)=>.007+footRun*cos(a)

// Coordinates in the ladder root, before positioning the ladder in the room.
// The sockets are on the clear rail above the third tread, below the hinge.
export function stepGrip(t:number,hand:1|-1,side:1|-1,out:T.Vector3):T.Vector3{
  const u=T.MathUtils.clamp(t,0,1),a=spread(u),d=.074/cos(full)
  return out.set(hand*track,shoulder(a)-d*cos(a),side*(halfDeck*cos(fold*(1-u))+d*sin(a)))
}

const silver=0xc0c1ba,bright=0xe6e1d4,channel=0x82847f,steel=0xa8aaa3
const black=0x373733,safety=0xe89c31,grit=0x525550

// Consolidate the hardware of each rigid subassembly independently. Hinges,
// swinging feet and knee links never share a mesh across a moving joint.
function batch(root:T.Group,metal:T.Material,trim:T.Material,name:string){
  const pivot=new T.Group()
  pivot.name=name;root.add(pivot)
  const bins:T.BufferGeometry[][]=[[],[]]
  const tread=name.startsWith('Flanged'),shoe=name.startsWith('Self-levelling')
  let piece=0
  function part(geometry:T.BufferGeometry,color:number,x:number,y:number,z:number,rx=0,rz=0){
    const g=geometry.index?geometry.toNonIndexed():geometry
    if(g!==geometry)geometry.dispose()
    g.rotateX(rx).rotateZ(rz).translate(x,y,z)
    const c=new T.Color(color),p=g.attributes.position,normal=g.attributes.normal
    const shade=new Float32Array(3*p.count)
    for(let i=0;i<p.count;i++){
      const u=p.getX(i),v=p.getY(i),w=p.getZ(i)
      const upper=Math.max(0,normal.getY(i))
      const inner=tread&&Math.abs(u)>.18&&u*normal.getX(i)<-.07
      const feet=shoe?1:tread?1-T.MathUtils.smoothstep(v+footRun,0,.24):0
      const wash=.5+.24*sin(u*54+v*22)+.26*cos(w*88-u*19)
      const powder=(feet*.15+upper*(color===grit?.23:.115))*wash
      const light=(inner?.64:1)*(.87+.13*upper-.29*feet)*(.93+.12*wash)*(1-powder)
      shade[3*i]=c.r*light+.49*powder
      shade[3*i+1]=c.g*light+.36*powder
      shade[3*i+2]=c.b*light+.22*powder
    }
    g.setAttribute('color',new T.BufferAttribute(shade,3))
    bins[color===black||color===safety||color===grit?1:0].push(g)
  }
  function box(x:number,y:number,z:number,w:number,h:number,d:number,color:number,rx=0,radius=0){
    const g=radius?new RoundedBoxGeometry(w,h,d,2,radius):new T.BoxGeometry(w,h,d)
    boxUV(g,w,h,d,.29,(++piece)*17+Math.round(y*142+z*181))
    part(g,color,x,y,z,rx)
  }
  function pin(x:number,y:number,z:number,r:number,d:number,color:number,n=20){
    const g=new T.CylinderGeometry(r,r,d,n),uv=g.attributes.uv
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*r*26,uv.getY(i)*d*4)
    part(g,color,x,y,z,0,PI/2)
  }
  function finish(){
    for(const [i,pieces] of bins.entries())if(pieces.length){
      const merged=mergeGeometries(pieces,false)
      if(!merged)throw Error('Ladder subassembly '+name)
      for(const g of pieces)g.dispose()
      const m=new T.Mesh(merged,i?trim:metal)
      m.castShadow=m.receiveShadow=true
      pivot.add(m)
    }
    return pivot
  }
  return {box,pin,finish}
}

export function makeStepFrame(preview=false){
  const root=new T.Group()
  root.name='Aluminium platform ladder'
  const map=preview?null:wear('alloy')
  const metal=new T.MeshStandardMaterial({name:'Brushed aluminium · site steps',vertexColors:true,
    metalness:.61,roughness:.64,map,roughnessMap:map,bumpMap:map,bumpScale:.00034})
  const trim=new T.MeshStandardMaterial({name:'Rubber and moulded safety trim',vertexColors:true,
    metalness:.025,roughness:.9,map,bumpMap:map,bumpScale:.00042})
  const assembly=(name:string)=>batch(root,metal,trim,name)
  const halves=[-1,1].map(side=>{
    const rail=assembly('Flanged rails and three nonslip steps')
    const sole=assembly('Self-levelling rubber soles')
    const deck=assembly('Platform leaf and hinge brackets')
    const brace=assembly('Folding knee links')
    for(const hand of [-1,1]){
      const x=hand*track
      rail.box(x,-footRun*.484,0,.036,footRun-.016,.064,silver,0,.0045)
      for(const lip of [-1,1]){
        rail.box(x+hand*.0187,-footRun*.515,lip*.021,.002,.650,.003,bright)
        rail.box(x+hand*.0185,-footRun*.515,lip*.024,.0016,.650,.002,channel)
      }
      rail.box(x+hand*.018,-footRun*.515,0,.0018,.646,.033,channel)
      rail.box(x,-footRun+.037,0,.050,.060,.076,black,0,.006)
      rail.box(x,-footRun+.069,0,.046,.017,.072,safety,0,.003)
      // The centre of the pin is the sole's actual rotation axis.
      sole.box(x,0,0,.054,.014,.083,black,0,.003)
      sole.box(x,.008,0,.048,.009,.055,grit,0,.002)
      for(let j=-3;j<=3;j++)sole.box(x,.003,j*.010,.055,.005,.004,grit)
      rail.pin(x+hand*.024,-footRun+.014,0,.0055,.004,steel)
      for(const y of [.19,.38,.57]){
        const distance=(.720-y+.013)/cos(full)
        for(const z of [-.015,.015]){
          rail.pin(x+hand*.020,-distance,z,.0065,.003,steel)
          rail.pin(x+hand*.022,-distance,z,.0042,.0025,bright,6)
        }
      }
      // Cast knuckles straddle each rail. They turn about the same axle as
      // the deck, preserving the gap between the leaf and its moving leg.
      rail.box(x,0,0,.043,.058,.068,safety,0,.008)
      deck.box(x+hand*.023,.009,-side*.013,.008,.058,.075,safety,0,.003)
      deck.pin(x+hand*.027,0,0,.017,.009,black)
      deck.pin(x+hand*.030,0,0,.010,.009,bright,6)

      // A small lateral stagger lets the opposed link ends nest side by side.
      const bx=hand*(.259+side*.003)
      brace.box(bx,0,-side*link/2,.005,.023,link,bright,0,.002)
      brace.box(bx+hand*.0027,0,-side*link/2,.001,.010,link-.042,channel)
      brace.pin(bx,0,0,.0115,.006,silver)
      brace.pin(bx,0,-side*link,.0115,.006,silver)
      rail.pin(hand*.255,-braceRun,0,.0075,.022,steel)
      rail.pin(hand*.266,-braceRun,0,.0045,.004,bright,6)
    }
    // Tread ridges lie in the sole plane at full extension. Their top faces
    // remain at precisely 190, 380 and 570 mm when the ladder is locked.
    for(const y of [.19,.38,.57]){
      const distance=(.720-y)/cos(full)
      function tread(raise:number,across:number,w:number,h:number,d:number,tint:number,r=0){
        const a=side*full
        rail.box(0,-distance+raise*cos(a)-across*sin(a),raise*sin(a)+across*cos(a),w,h,d,tint,a,r)
      }
      tread(-.015,0,.446,.026,.106,silver,.003)
      tread(-.016,side*.052,.422,.010,.003,channel)
      tread(-.024,side*.051,.426,.002,.003,bright)
      for(const hand of [-1,1]){
        const v=-distance-.014*cos(side*full)-side*.054*sin(side*full)
        const z=side*.054*cos(side*full)-.014*sin(side*full)
        rail.box(hand*.201,v,z,.014,.014,.0025,steel,side*full,.0011)
        rail.box(hand*.201,v,z+side*.0014,.006,.003,.001,channel,side*full)
      }
      for(let j=-4;j<=4;j++)tread(-.001,j*.0105,.428,.002,.004,j%2?bright:steel)
    }
    // Folding platform: the two inboard edges share a hinge at z=0. The
    // outboard lips project 33 mm past their pivots on the locked ladder.
    deck.box(0,.046,-side*.044,.515,.024,.153,silver,0,.004)
    for(let j=0;j<8;j++)deck.box(0,.059,-side*(.011+j*.018-.033),.487,.002,.007,grit)
    deck.box(0,.044,side*.032,.503,.020,.006,black,0,.002)
    return {side,frame:rail.finish(),foot:sole.finish(),leaf:deck.finish(),bar:brace.finish()}
  })
  const latch=assembly('Over-centre locking catches')
  for(const s of [-1,1]){
    latch.pin(s*.258,0,0,.0145,.016,steel)
    latch.pin(s*.266,0,0,.009,.007,safety)
    latch.pin(s*.269,0,0,.004,.002,bright,6)
  }
  const knee=latch.finish()
  const centre=assembly('Continuous platform hinge')
  for(let i=-6;i<=6;i++)centre.pin(i*.038,0,0,.006,.037,i%2?steel:bright)
  const hinge=centre.finish()

  function open(amount:number){
    const t=T.MathUtils.clamp(amount,0,1),a=spread(t),h=shoulder(a)
    const z=halfDeck*cos(fold*(1-t)),span=z+braceRun*sin(a)
    // The leaf's lower hinge line sits 34 mm above its outboard axle.
    // Solve against that offset to keep the centre pin on both leaves.
    const theta=acos(z/Math.hypot(halfDeck,.034))-Math.atan2(.034,halfDeck)
    const rise=sqrt(Math.max(0,link*link-span*span))
    const lean=Math.atan2(rise,span),y=h-braceRun*cos(a)
    for(const {side,frame,foot,leaf,bar} of halves){
      frame.position.set(0,h,side*z)
      frame.rotation.x=-side*a
      foot.position.set(0,.007,side*(z+footRun*sin(a)))
      leaf.position.set(0,h,side*z)
      leaf.rotation.x=side*theta
      bar.position.set(0,y,side*span)
      bar.rotation.x=side*lean
    }
    knee.position.set(0,y+rise,0)
    hinge.position.set(0,h+halfDeck*sin(theta)+.034*cos(theta),0)
  }
  // Attach only to a placed ladder, never to the translucent placement
  // preview. The contact centres are the pivots of the levelling soles.
  let shade:SlabShade|undefined
  function groundFeet(){
    if(root.position.y>.065){
      if(shade)shade.visible=false
      return
    }
    if(!shade){shade=new SlabShade(5);root.add(shade)}
    root.updateWorldMatrix(true,false)
    const m=root.matrixWorld,e=m.elements,yaw=Math.atan2(e[8],e[10])
    shade.begin()
    for(const {foot} of halves)for(const x of [-track,track]){
      const z=foot.position.z
      shade.pad(e[12]+e[0]*x+e[8]*z,e[14]+e[2]*x+e[10]*z,.054,.083,yaw,.122,1,
        e[13]+e[1]*x+e[9]*z)
    }
    // A broad, much weaker occlusion from the platform and treads.
    shade.pad(e[12],e[14],.39,Math.abs(halves[0].foot.position.z)*1.46,yaw,.31,.215,e[13])
    shade.end(m)
  }
  open(1)
  return {root,open,groundFeet,clearFeet(){if(shade)shade.visible=false}}
}
