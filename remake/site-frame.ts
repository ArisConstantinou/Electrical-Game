import {finishes} from './surface'
import * as T from 'three'
import { sequence, SiteKit, type Point } from './site-kit'
import { ground } from './landscape'
import {board,fittings,metalStock,postDust} from './site-stock'
import {SlabShade} from './slab-shade'
import {wear} from './stock-wear'

const { abs, sin, cos, PI, max, min } = Math

type Axis = 0 | 1 | 2
type Form = {
  // A tie runs along an axis. Its centre is specified in member coordinates.
  ties?: {axis: Axis, centre: Point, underside?: boolean}[]
  joints?: {axis: Axis, offsets: number[]}
  spacing: number
  pores?: number
}

function frameMaterial(kit: SiteKit, name: string, tint: number) {
  // Neither scan contains tie plugs. All sleeves and lift joints belong to
  // the mesh, so the colour and normal maps cannot add phantom fixings.
  const m = kit.material(name,tint,.86,.93,'concrete_screed-albedo-512.webp','concrete_floor-normal-512.webp',1.18)
  m.color.multiply(new T.Color(0xfff5e8))
  finishes.set(m,{kind:'frame'})
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec2 pasteUV = vMapUv * 4.17 + vec2(.37,.19);
      float paste = texture2D(map,pasteUV).g;
      float wash = texture2D(map,vMapUv*vec2(.86,.43)).g;
      diffuseColor.rgb *= clamp(.99 + (paste-.3)*1.48 + (wash-.3)*.74, .72, 1.15);
    `).replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec2 fleck = texture2D(normalMap,pasteUV).xy * 2. - 1.;
        normal = normalize(normal + tbn * vec3(fleck * 1.45,0.));
      #endif
    `)
  }
  return m
}

// Each pair of neighbouring faces uses identical stations around the edge.
// The beveled corners, lift grooves and recessed sleeves are one closed shell.
function pour(kit: SiteKit, mat: T.MeshStandardMaterial, at: Point, size: Point,
  radius: number, light: number, form: Form) {
  const {ties=[],joints,spacing,pores=0} = form
  const random = sequence(Math.round(1000*(at[0]+37*at[1]+71*at[2])))
  const axes: Axis[] = [0,1,2], half = size.map(s=>s*.5)
  const inset = new T.Vector3(...size).multiplyScalar(.5).subScalar(radius)
  const lo = inset.clone().negate(), centre = new T.Vector3(...at)
  const stations = axes.map(axis=>{
    const h = half[axis]
    const cuts = new Set([-h,-h+radius*.5,-h+radius,h-radius,h-radius*.5,h])
    for (const tie of ties) if (tie.axis!==axis) {
      cuts.add(tie.centre[axis]-.024).add(tie.centre[axis]+.024)
    }
    if (joints?.axis===axis) for (const t of joints.offsets) {
      for (const u of [-.004,-.0017,0,.0017,.004]) cuts.add(t+u)
    }
    const fixed = [...cuts].sort((a,b)=>a-b)
    for (let i=1;i<fixed.length;i++) {
      const span = fixed[i]-fixed[i-1], n = Math.ceil(span/spacing)
      for (let j=1;j<n;j++) cuts.add(fixed[i-1]+span*j/n)
    }
    return [...cuts].sort((a,b)=>a-b)
  })
  const pos:number[]=[], norm:number[]=[], uv:number[]=[], color:number[]=[]
  const tile = mat.userData.tile
  for (const axis of axes) for (const sign of [-1,1]) {
    const du=random(), dv=random(), grainScale = (.94+.12*random())/tile
    const u = (axis+1)%3, v = (axis+2)%3
    const U = stations[u], V = stations[v]
    const sleeves = ties.filter(t=>t.axis===axis && (!t.underside || sign<0))
    const vertex = (a:number,b:number,depth=0,shade=1,na=0,nb=0) => {
      const raw = new T.Vector3().setComponent(axis,sign*half[axis]).setComponent(u,a).setComponent(v,b)
      const p = raw.clone().clamp(lo,inset)
      const n = raw.sub(p).normalize()
      let cut = depth
      if (joints) for (const t of joints.offsets) {
        const d = p.getComponent(joints.axis)-t
        if (abs(d)>=.004) continue
        const w = .5+.5*cos(d*PI/.004)
        cut += .0013*w
        shade *= 1-.34*w
      }
      p.addScaledVector(n,radius-cut)
      if (joints) for (const t of joints.offsets) {
        const d = p.getComponent(joints.axis)-t
        if (abs(d)<.004) n.setComponent(joints.axis,-.51*sin(d*PI/.004))
      }
      n.setComponent(u,n.getComponent(u)+na).setComponent(v,n.getComponent(v)+nb).normalize()
      p.add(centre)
      const foot = 1-T.MathUtils.smoothstep(p.y,-.06,.25)
      const l = light*shade*(1-.23*foot)*(.975+.025*sin(9*p.x+6*p.y+7*p.z))
      return {p,n,l,foot}
    }
    type Vertex = ReturnType<typeof vertex>
    const emit = ({p,n,l,foot}: Vertex) => {
      pos.push(p.x,p.y,p.z)
      norm.push(n.x,n.y,n.z)
      // Both vertical faces keep the same board direction and metric scale.
      uv.push(du+(axis===0?p.z:p.x)*grainScale,dv+(axis===1?p.z:p.y)*grainScale)
      color.push(l,l*(1-.05*foot),l*(.985-.09*foot))
    }
    const tri = (a:Vertex,b:Vertex,c:Vertex) => {
      emit(a); emit(sign>0?b:c); emit(sign>0?c:b)
    }
    const rows = V.map(b=>U.map(a=>vertex(a,b)))
    for (let j=1;j<V.length;j++) for (let i=1;i<U.length;i++) {
      const q = [rows[j-1][i-1],rows[j-1][i],rows[j][i],rows[j][i-1]]
      const a = (U[i]+U[i-1])*.5, b = (V[j]+V[j-1])*.5
      const socket = sleeves.find(t=>abs(t.centre[u]-a)<1e-6 && abs(t.centre[v]-b)<1e-6)
      const width = U[i]-U[i-1], height = V[j]-V[j-1]
      const pit = !socket && axis!==1 && min(width,height)>.044 && random()<pores
      if (!socket && !pit) {
        tri(q[0],q[1],q[2]); tri(q[2],q[3],q[0])
        continue
      }
      // Replace the face cell entirely. A rounded lip tapers into the
      // sleeve, followed by its cylindrical throat and shaded blind end.
      const r = socket ? (socket.underside?.012:.016)+.001*random() : .0018+.0035*random()
      const depth = socket ? (socket.underside?.009:.029) : r*.76
      const x = socket?a:a+(random()-.5)*width*.36, y = socket?b:b+(random()-.5)*height*.36
      const steps = socket?5:2, count = 4*steps
      const angles = Array.from({length:count},(_,s)=>{
        const t = 2*PI*s/count-3*PI/4
        const k = socket?1:.7+.6*random()
        return [cos(t)*k,sin(t)*k]
      })
      const ring = (scale:number,h:number,l:number,slope:number) =>
        angles.map(([dx,dy])=>vertex(x+r*scale*dx,y+r*scale*dy,h*depth,l,-slope*dx,-slope*dy))
      const rim = ring(1,0,.94,.18)
      const neck = ring(socket?.67:.56,socket?.26:.48,.55,1.8)
      const bore = socket ? ring(.57,.91,.16,1.53) : neck
      const base = vertex(x,y,depth,socket?.045:.26)
      // Bridge the exact boundary, including off-centre irregular pores.
      // A fixed angular fan can fold over itself in tall or narrow cells.
      const shell = q.concat(rim)
      const plane = ({p}:Vertex)=>new T.Vector2(p.getComponent(u),p.getComponent(v))
      for (const [a,b,c] of T.ShapeUtils.triangulateShape(q.map(plane),[rim.map(plane)])) {
        tri(shell[a],shell[b],shell[c])
      }
      for (let k=0;k<count;k++) {
        const next = (k+1)%count
        tri(rim[k],rim[next],neck[next]); tri(rim[k],neck[next],neck[k])
        if (socket) {
          tri(neck[k],neck[next],bore[next]); tri(neck[k],bore[next],bore[k])
        }
        tri(bore[k],bore[next],base)
      }
    }
  }
  const g = new T.BufferGeometry()
  for (const [name,values] of Object.entries({position:pos,normal:norm,uv,color})) {
    g.setAttribute(name,new T.Float32BufferAttribute(values,name==='uv'?2:3))
  }
  kit.add(g,mat)
}

function finishFloor(kit: SiteKit) {
  const rand = sequence(88)
  // One extra row wraps the thin screed over the rounded footing. The
  // working floor remains at zero, clear of the lower slab top at -2 mm.
  const g = new T.PlaneGeometry(10,8,92,74).rotateX(-PI/2)
  const pos = g.attributes.position, uv = g.attributes.uv
  const luminance = new T.BufferAttribute(new Float32Array(pos.count*3),3)
  for (let i=0;i<pos.count;i++) {
    const col = i%93, row = Math.floor(i/93)
    const lipX = col===0 || col===92, lipZ = row===0 || row===74
    const x=lipX ? Math.sign(col-46)*4.9974 : (col-46)*4.994/45
    const z=lipZ ? Math.sign(row-37)*3.9974 : (row-37)*3.994/36
    pos.setXYZ(i,x,lipX || lipZ ? -.007 : 0,z)
    const edge = min(5-abs(x),4-abs(z))
    const wash = .935 + .035*sin(x*3 + sin(z*1.65)) + .046*cos(z*2.7+.3*x) + .038*rand()
    const shade = wash * (.82 + .18*T.MathUtils.smoothstep(edge,0,.33))
    luminance.setXYZ(i,shade, shade*.995, shade*.98)
    uv.setXY(i,x/2.5+.018*sin(z*1.35),-z/2.5+.023*cos(x*1.9))
  }
  g.computeVertexNormals()
  g.setAttribute('color',luminance)
  const floor = new T.MeshStandardMaterial({
    name:'Power floated screed',color:0xf7e4cd,
    map:kit.texture('concrete_screed-albedo-512.webp'),
    normalMap:kit.texture('concrete_floor-normal-512.webp',false),
    normalScale:new T.Vector2(.47,.47), roughness:.79,
    roughnessMap:kit.texture('concrete_floor-albedo-512.webp',false),
    vertexColors:true
  })
  // Original albedo and normal are a matched scan. Restrict its roughness variation to dry concrete.
  finishes.set(floor,{kind:'floor'})
  floor.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = clamp(.39 + .72 * roughnessFactor, .43, .9);')
  }
  const slab = new T.Mesh(g,floor)
  slab.name='Finished slab · top'
  slab.receiveShadow=true
  kit.root.add(slab)
  // Narrow, tapering shrinkage fissures interrupt the broad plane in the perimeter bays.
  const fissures:number[]=[]
  function crack(x: number,z: number,heading: number,n: number,width: number) {
    let a=heading, ax=sin(a)*width,az=-cos(a)*width
    for(let i=0;i<n;i++) {
      a = .71*a+.29*heading+(rand()-.5)*1.44
      const len=.02+.072*rand(), bx=x+cos(a)*len, bz=z+sin(a)*len
      if(abs(bx)>4.99 || abs(bz)>3.99)break
      const w=width*(1-i/n)*(.42+.64*rand()), dx=sin(a)*w,dz=-cos(a)*w
      const y=.00062
      fissures.push(x+ax,y,z+az, x-ax,y,z-az, bx-dx,y,bz-dz, bx-dx,y,bz-dz, bx+dx,y,bz+dz, x+ax,y,z+az)
      if(n>14 && rand()<.14)crack(bx,bz,a+(rand()>.5?.77:-.77),10,width*.58)
      x=bx;z=bz;ax=dx;az=dz
    }
  }
  for(const s of [-1,1]) {
    crack(4.98*s,-.62, s<0?.45:3.34, 41,.00185)
    crack(1.7*s,3.98*s,-s*1.1,27,.00135)
    crack(3.21*s,-3.97,1.8,25,.0013)
  }
  const veins = new T.BufferGeometry()
  veins.setAttribute('position',new T.Float32BufferAttribute(fissures,3))
  const cracks = new T.Mesh(veins,new T.MeshBasicMaterial({color:0x524339,transparent:true,opacity:.67,side:T.DoubleSide,depthWrite:false}))
  cracks.name='Screed · hairlines'
  // Both faces of these coplanar strokes have the same unlit ink.
  cracks.material.forceSinglePass=true
  cracks.raycast=()=>{}
  kit.root.add(cracks)

  // Actual floor chips with sharp edges and distinct broken faces.
  const pieces = new T.InstancedMesh(new T.IcosahedronGeometry(1,0),new T.MeshStandardMaterial({roughness:.96}),380)
  const part = new T.Object3D(), tint = new T.Color()
  for(let i=0; i<pieces.count; i++) {
    const s = rand()<.5?1:-1
    const x= i%2 ? s*(4.9-1.6*rand()**3):rand()*9.7-4.85
    const z= i%2 ? rand()*7.8-3.9 : s*(3.92-.77*rand()**3)
    const size=.004+.046*rand()**4
    part.position.set(x,size*.17,z)
    part.scale.set(size,size*(.21+rand()*.31),size*(.35+.59*rand()))
    part.rotation.set(rand()*.44,rand()*PI,rand()*.32)
    part.updateMatrix()
    pieces.setMatrixAt(i,part.matrix)
    pieces.setColorAt(i,tint.set(rand()<.46 ? 0xb76543 : 0x9d9381).multiplyScalar(.52+.61*rand()))
    if (size>.026)kit.contact(x,0,z,size*3.1,size*2.4)
  }
  pieces.name='Clay chips and casting spall'
  pieces.castShadow=pieces.receiveShadow=true
  pieces.raycast=()=>{}
  kit.root.add(pieces)
}

export function buildFrame(kit: SiteKit) {
  const rand = sequence(99)
  const concrete=frameMaterial(kit,'Concrete · stripped shutters',0xfaf9f4)
  const arris=frameMaterial(kit,'Slab perimeter · weathered edges',0xe1dfd8)
  const plug=kit.material('Acrow props · pin holes',0x453e37,.97)
  const rust=kit.material('Reinforcing steel · patina',0xbba5a2,.71,.64,'rusty_metal_03-diff-1k.jpg',undefined,1,.43)
  const steel=kit.material('Reinforcing steel · exposed',0x63544a,.57,1,undefined,undefined,1,.63)
  const wood=kit.material('Temporary formwork · pine',0xe8c69f,.84,2.4,'wooden_planks-albedo-512.webp','wooden_planks-normal-512.webp',.45)
  const cap=kit.material('Rebar protection caps',0xd95312,.77,.13)
  cap.map=cap.roughnessMap=wear('polymer')
  metalStock([steel])
  finishFloor(kit)
  const alongX = Array.from({length:7},(_,i)=>(i-3)*1.25)
  const alongZ = [-2.4,-1.2,0,1.2,2.4]
  pour(kit,arris,[0,-.153,0],[10,.302,8],.006,.9,{spacing:.57,pores:.48,joints:{axis:0,offsets:alongX}})
  // Each shutter impression is an individual cast panel with shallow reveals and tie cones.
  pour(kit,arris,[0,2.939,0],[10,.254,8],.006,.96,{spacing:.54,pores:.45,joints:{axis:0,offsets:alongX}})
  for(let i=0;i<8;i++)for(let j=0;j<4;j++) {
    const x=-4.375+i*1.25,z=-3+j*2
    const ties: NonNullable<Form['ties']> = []
    for(const sx of [-.47,.47])for(const sz of [-.74,.74]) {
      ties.push({axis:1,centre:[sx,0,sz],underside:true})
    }
    // The shallow packing in Interior fills the 3 mm joins between panels.
    pour(kit,concrete,[x,2.807,z],[1.247,.014,1.997],.0018,.88+.12*rand(),{ties,spacing:.55})
  }
  for(const sign of [-1,1]) {
    pour(kit,concrete,[0,2.691,sign*3.81],[9.96,.233,.359],.006,1,{
      spacing:.26,pores:.24,joints:{axis:0,offsets:alongX},
      ties:Array.from({length:8},(_,i)=>({axis:2,centre:[(i-3.5)*1.25,0,0]}))
    })
    pour(kit,concrete,[sign*4.81,2.691,0],[.359,.233,7.28],.006,1,{
      spacing:.26,pores:.24,joints:{axis:2,offsets:alongZ},
      ties:Array.from({length:6},(_,i)=>({axis:0,centre:[0,0,(i-2.5)*1.2]}))
    })
    for (const z of [-3.8,0,3.8]) {
      const x=sign*4.8
      kit.solids.push({x,z,w:.4,d:.4,top:3.066,bearing:true})
      const ties: NonNullable<Form['ties']> = []
      for (const y of [.44,1.12,1.88,2.39]) {
        ties.push({axis:0,centre:[0,y-1.31,0]},{axis:2,centre:[0,y-1.31,0]})
      }
      pour(kit,concrete,[x,1.31,z],[.39,2.62,.39],.009,.91+.08*rand(),{
        spacing:.088,pores:.17,ties,joints:{axis:1,offsets:[.79-1.31,1.64-1.31]}
      })
      pour(kit,arris,[x,.036,z],[.407,.072,.408],.0035,.86,{spacing:.105,pores:.38})
      pour(kit,arris,[x,2.541,z],[.403,.073,.403],.004,.86,{spacing:.105,pores:.22})
      kit.contact(x,0,z,1.25,1.27)
      // Starter cage for the next pour, with two closed rectangular stirrups.
      for (const sx of [-.123,.123])for(const sz of [-.123,.123]){
        const endY=3.81+rand()*.22
        kit.rod(rust,[x+sx,3.055,z+sz],[x+sx,endY,z+sz],.0105)
        kit.rod(cap,[x+sx,endY-.046,z+sz],[x+sx,endY+.009,z+sz],.018)
        kit.rod(cap,[x+sx,endY+.007,z+sz],[x+sx,endY+.016,z+sz],.032)
      }
      for(const h of [3.21,3.49])for(const s of [-1,1]) {
        kit.rod(steel,[x-.139,h,z+s*.137],[x+.139,h,z+s*.137],.005)
        kit.rod(steel,[x+s*.137,h,z-.139],[x+s*.137,h,z+.139],.005)
      }
    }
  }
  kit.flush()

  // A stripped-out bay with timber bearers and another still carrying its adjustable props.
  const red=kit.material('Acrow props · oxide primer',0x944236,.55,1,undefined,undefined,1,.32)
  const zinc=kit.material('Acrow props · galvanized steel',0xbcc0bc,.42,1,undefined,undefined,1,.76)
  metalStock([zinc,red])
  const ambient=new SlabShade(4)
  ambient.begin()
  for(const x of [-3.9,3.9]) {
    const z = x<0 ? 2.3 : -3
    kit.block(wood,[x,2.741,z],[1.34,.118,.138],.004)
    for(const dx of [-.5,.5]){
      const px=x+dx
      kit.solids.push({x:px,z,w:.14,d:.14,top:2.799,bearing:true})
      ambient.pad(px,z,.145,.15,0,.172,1.31)
      for(const y of [.007,2.675])kit.block(steel,[px,y,z],[.145,.014,.15],.003)
      kit.rod(red,[px,.01,z],[px,1.69,z],.036,12)
      kit.rod(zinc,[px,1.65,z],[px,2.67,z],.028,12)
      kit.rod(steel,[px,1.52,z],[px,1.73,z],.041,12)
      fittings(kit,steel,red,plug,px,z)
      kit.rod(red,[px,1.61,z],[px,1.667,z],.056,12)
      kit.rod(red,[px-.176,1.64,z],[px+.176,1.64,z],.011)
      for(let i=0;i<9;i++){
        const y=1.79+i*.075
        kit.rod(plug,[px,y,z-.029],[px,y,z+.029],.0075)
      }
      kit.rod(steel,[px,1.79,z-.091],[px,1.79,z+.091],.008)
    }
  }
  ambient.end()
  kit.root.add(ambient)
  // Stacked shuttering stock, resting on cribbing outside the working bay.
  for(const side of [-1,1]) {
    const x=side*2.84,z=-5.4,sleepers=[x-1.12,x+1.12]
    let seat=-Infinity
    for(const px of sleepers)for(const u of [-.09,0,.09]){
      for(let i=0;i<=26;i++)seat=max(seat,ground(px+u,z-.52+i*.04)+.026)
    }
    let base=seat
    for(const px of sleepers){
      for(const pz of [z-.36,z+.36]){
        // Level timber bears on four pads with undersides fitted to the slope.
        const g=new T.BoxGeometry(.18,1,.18,4,1,4)
        const {position:p,normal:n,uv}=g.attributes,tile=wood.userData.tile
        for(let i=0;i<p.count;i++){
          const ax=px+p.getX(i),az=pz+p.getZ(i)
          const ay=p.getY(i)>0?seat:ground(ax,az)-.003
          base=min(base,ay)
          p.setXYZ(i,ax,ay,az)
          uv.setXY(i,(n.getX(i)?az:ax)/tile,(n.getY(i)?az:ay)/tile)
        }
        g.computeVertexNormals()
        kit.add(g,wood,.78)
      }
      kit.block(wood,[px,seat+.075,z],[.126,.15,1.04],.005)
    }
    let top=seat+.15
    const rows=side===1?10:6
    for(let j=0;j<rows;j++){
      for(let k=0;k<4;k++) {
        const length=2.57+rand()*.44
        board(kit,wood,x+rand()*.07,top+.023,z+k*.216-.32,length,
          (rand()-.5)*.009,.8+.24*rand(),j,j===rows-1)
      }
      top+=.046
      if(j%3===2){
        for(const dx of [-1,1]) kit.block(wood,[x+dx,top+.017,z],[.064,.034,.93],.002)
        top+=.034
      }
    }
    kit.solids.push({x,z,w:3,d:.96,top,base,bearing:true})
  }
  kit.flush()
  for(const mesh of kit.root.children)if(mesh instanceof T.Mesh&&
    (mesh.material===red||mesh.material===zinc))postDust(mesh)
}
