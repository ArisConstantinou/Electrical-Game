import {finishes} from './surface'
import {wear} from './stock-wear'
import * as T from 'three'
import {villaLayout,spans,lintelBase,lintelThickness} from './villa'
import { initialPlan, type Plan } from './plan'
import { sequence, SiteKit, type Point } from './site-kit'

const { cos, sin, PI, abs, min, max } = Math

// Coordinates in the shuttering frame. +z looks into the room on all four walls.
class Bay {
  private readonly c: number
  private readonly s: number
  readonly rand: () => number
  constructor(private x: number, private z: number, readonly yaw: number, seed: number) {
    this.c = cos(yaw)
    this.s = sin(yaw)
    this.rand = sequence(seed)
  }
  at(x: number, y: number, z: number): Point {
    return [this.x + this.c*x + this.s*z, y, this.z - this.s*x + this.c*z]
  }
}

// Sweep a rounded section along each cast member. The shutter radius is
// continuous through the pour, with small local variations from wear.
function cast(kit: SiteKit, mat: T.MeshStandardMaterial, bay: Bay, centre: Point, size: Point,
  light = 1, ties: number[] = [], upright = false) {
  const [x,y,z] = centre, [w,h,d] = size, rand = bay.rand
  const length = upright ? h : w, half = (upright ? w : h)/2, depth = d/2
  const bevel = min(.0065,half*.18,depth*.17)
  const pos: number[] = [], uv: number[] = [], colors: number[] = [], normals: number[] = []
  const du = rand(), dv = rand(), scale = 1/mat.userData.tile
  const vector = (u: number,a: number,b: number) => new T.Vector3(...(upright
    ? bay.at(x-a,y+u,z+b) : bay.at(x+u,y+a,z+b)))
  const origin = vector(0,0,0), along = vector(1,0,0).sub(origin)
  const across = new T.Vector3(), delta = new T.Vector3()
  let base: T.Vector3 | undefined, perimeter = 0
  const vertex = (v: T.Vector3, lum: number, axis: number, n: T.Vector3) => {
    pos.push(v.x,v.y,v.z)
    normals.push(n.x,n.y,n.z)
    if (base) {
      // Unwrap around each edge, including the tie recess. Switching the
      // mapping plane at 45 degrees would put a hard seam on every highlight.
      const s = perimeter + delta.subVectors(v,base).dot(across), t = v.dot(along)
      uv.push(du+(upright ? s : t)*scale,dv+(upright ? t : s)*scale)
    } else uv.push(du+(axis === 0 ? -v.z : v.x)*scale, dv+(axis === 1 ? -v.z : v.y)*scale)
    const foot = max(0,1-v.y/.28), head = max(0,1-(2.80-v.y)/.18)
    const l = light*lum*(1-.27*foot*foot-.29*head*head)
    colors.push(l,l*(1-.045*foot),l*(.985-.09*foot))
  }
  const normal = new T.Vector3(), edge = new T.Vector3()
  function face(a: T.Vector3,b: T.Vector3,c: T.Vector3,l: number,lb = l,lc = l,
    na?: T.Vector3, nb?: T.Vector3, nc?: T.Vector3) {
    normal.subVectors(b,a).cross(edge.subVectors(c,a)).normalize()
    const nx = abs(normal.x), ny = abs(normal.y), nz = abs(normal.z)
    const axis = nx > ny && nx > nz ? 0 : ny > nz ? 1 : 2
    vertex(a,l,axis,na ?? normal); vertex(b,lb,axis,nb ?? normal); vertex(c,lc,axis,nc ?? normal)
  }
  // The sleeve tapers into the actual surface. Its lip catches grazing light,
  // while the cone and unfilled bore are visible from oblique viewing angles.
  function tie(a: T.Vector3,b: T.Vector3,c: T.Vector3,d: T.Vector3) {
    const corners = [a,b,c,d]
    const mid = a.clone().add(b).add(c).add(d).multiplyScalar(.25)
    const tangent = b.clone().sub(a).normalize()
    const n = tangent.clone().cross(d.clone().sub(a)).normalize()
    const up = n.clone().cross(tangent)
    const radius = .016+rand()*.003
    const rim = (angle: number,r: number,distance: number) => mid.clone()
      .addScaledVector(tangent,r*cos(angle)).addScaledVector(up,r*sin(angle)).addScaledVector(n,distance)
    const core = mid.clone().addScaledVector(n,-.028)
    for (let i=0;i<16;i++) {
      const k = Math.floor(i/4), p = corners[k], q = corners[(k+1)%4]
      const theta = (i-6)*PI/8, next = theta + PI/8
      const a0 = p.clone().lerp(q,(i%4)/4), a1 = p.clone().lerp(q,(i%4+1)/4)
      const b0 = rim(theta,radius,0), b1 = rim(next,radius,0)
      const c0 = rim(theta,.009,-.010), c1 = rim(next,.009,-.010)
      face(a0,a1,b1,1,1,.84); face(a0,b1,b0,1,.84,.84)
      face(b0,b1,c1,.71,.71,.25); face(b0,c1,c0,.71,.25,.25)
      face(c0,c1,core,.11,.11,.023)
    }
  }
  const stations = [-length/2,length/2]
  for (let u=-length/2+.028;u<length/2-.012;u+=.061+.041*rand()) {
    if (!ties.some(t=>abs(t-u)<.051)) stations.push(u)
  }
  for (const t of ties) stations.push(t-.05,t+.05)
  stations.sort((a,b)=>a-b)
  const wear = Array.from({length:4},()=>({u:(rand()-.5)*length,r:.08+.074*rand(),phase:rand()*PI*2}))
  const edges = Array.from({length:16},(_,i)=>{
    const corner = Math.floor(i/4), angle = (corner-1+i%4/3)*PI/2
    const a = cos(angle), b = sin(angle)
    return {corner,a,b,n:vector(0,a,b).sub(origin)}
  })
  const section = (u: number) => {
    const radius = wear.map(({u:centre,r,phase})=>{
      const t = max(0,1-abs(u-centre)/r)
      return bevel*(1+.055*sin(18*u+phase)+.29*t*t*(3-2*t))
    })
    return edges.map(({corner,a,b})=>{
      const r = radius[corner]
      return vector(u,(corner<2 ? 1 : -1)*(half-r)+a*r,
        (corner===0 || corner===3 ? -1 : 1)*(depth-r)+b*r)
    })
  }
  let prev = section(stations[0])
  const start = vector(-length/2,0,0), end = vector(length/2,0,0)
  for (let i=1;i<stations.length;i++) {
    const ring = section(stations[i])
    const hole = ties.some(t=>abs(t-stations[i]+.05)<1e-6)
    perimeter = 0
    for (let k=0;k<edges.length;k++) {
      const j = (k+edges.length-1)%edges.length
      const a = prev[j], b = prev[k], c = ring[k], d = ring[j]
      base = undefined
      if (i===1) face(start,b,a,.84)
      if (i===stations.length-1) face(end,d,c,.85)
      base = a
      across.subVectors(b,a).normalize()
      if (hole && (k%8===0 || upright && k%4===0)) tie(a,b,c,d)
      else {
        const n = edges[j].n, m = edges[k].n
        face(a,b,c,1,1,1,n,m,m); face(a,c,d,1,1,1,n,m,n)
      }
      perimeter += a.distanceTo(b)
    }
    prev = ring
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
  kit.add(geo,mat)
}

// Only the folded support and fasteners belong to the immutable batch.
function lintel(kit:SiteKit,b:Bay,span:typeof spans[number],angle:T.MeshStandardMaterial){
  const {depth,width}=span
  const bottom=lintelBase(span),lip=depth>.39?.055:.048
  const rotation:Point=[0,b.yaw,0]
  const plate=(m:T.MeshStandardMaterial,x:number,y:number,z:number,size:Point,r:number,light=1)=>
    kit.block(m,b.at(x,y,z),size,r,rotation,light)
  const half=width/2
  plate(angle,0,bottom+lintelThickness/2,0,[width+.244,lintelThickness,depth+.058],.0016,.79)
  for(const side of [-1,1]){
    const z=side*(depth/2+.026)
    plate(angle,0,bottom+lip/2+.005,z,[width+.244,lip,.006],.0014)
    plate(angle,0,bottom+lip+.004,z-side*.007,[width+.244,.004,.021],.0014,1.3)
    for(const end of [-1,1]){
      const x=end*(half+.062),y=bottom+.005+lip/2
      // A bearing plate and two short studs sit beyond the clear span.
      plate(angle,x,y,z+side*.004,[.104,lip-.006,.004],.001,.82)
      for(const dx of [-.029,.029]){
        const at=(d:number)=>b.at(x+dx,y,z+side*d)
        kit.rod(angle,at(.006),at(.008),.012,16)
        kit.add(new T.CylinderGeometry(.008,.008,.008,6).rotateX(PI/2).rotateY(b.yaw)
          .translate(...at(.012)),angle,1.24)
      }
    }
  }
}

export class Interior {
  private readonly kit = new SiteKit()
  get solids(){return this.kit.solids}
  get fixedRoot(){return this.kit.root}
  get structure(){return this.kit.root.children.filter(o=>o.userData.pieces)}
  readonly ready: Promise<void>

  constructor(scene: T.Scene, plan: Plan) {
    const kit = this.kit
    kit.root.name = 'Infill frame · returns, lintels and exposed reinforcement'
    const unchanged = (...ids: number[]) => ids.every(id => {
      const w = plan.walls.find(w=>w.id===id), ref = initialPlan.walls.find(w=>w.id===id)
      return w && ref && (['x','z','yaw','width','height','depth'] as const).every(k=>abs(w[k]-ref[k])<1e-6)
    })
    const concrete = kit.material('Cast concrete · shuttered edges',0xe8e5de,.84,1.22,
      'concrete-wall-009-albedo-1k.jpg','concrete-wall-009-normal-1k.jpg',1.04)
    const bed = kit.material('Dry packing · cement and grit',0xd1c9ba,.97,.55,
      'concrete-albedo-512.webp','concrete-normal-512.webp',.88)
    // Keep broad shutter stains at scale. The smaller aggregate scan is
    // sampled separately for the stipple and fine relief between air holes.
    finishes.set(concrete,{kind:'concrete',grain:bed.map,relief:bed.normalMap})
    concrete.onBeforeCompile = shader => {
      shader.uniforms.castGrain = { value: bed.map }
      shader.uniforms.castRelief = { value: bed.normalMap }
      shader.fragmentShader = `
        uniform sampler2D castGrain;
        uniform sampler2D castRelief;
      ` + shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        vec2 gritUv = vMapUv * 4.37 + vec2(.37,.23);
        float grit = texture2D(castGrain, gritUv).g;
        float stain = texture2D(castGrain, vMapUv * vec2(1.63,.43)).g;
        diffuseColor.rgb *= clamp(1. + 1.18*(grit-.14) + .64*(stain-.14), .72, 1.21);
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 small = texture2D(castRelief, gritUv).xy * 2. - 1.;
          normal = normalize(normal + tbn * vec3(small * .52, 0.));
        #endif
      `)
    }
    const steel = kit.material('Hot rolled deformed bars',0xb79a87,.76,.35,'rusty_metal_03-diff-1k.jpg',undefined,1,.36)
    const wire = kit.material('Annealed wire and nails',0x5c4940,.62,1,undefined,undefined,1,.52)
    wire.map=wire.roughnessMap=wear('alloy')
    wire.userData.tile=.11
    const timber = kit.material('Saw-cut packing wedges',0xe8c192,.87,1.18,
      'wooden_planks-albedo-512.webp','wooden_planks-normal-512.webp',.52)

    function wedge(b: Bay,x: number,y: number,z: number,sign: number) {
      const g = new T.BoxGeometry(.106,.021,.081)
      const {position:p,uv} = g.attributes
      const offset = b.rand()
      for (let i=0;i<p.count;i++) {
        const taper = .61 - sign*p.getX(i)*7
        p.setY(i,(p.getY(i)+.0105)*taper)
        uv.setXY(i,offset+uv.getX(i)*.12,.42+uv.getY(i)*.038)
      }
      g.computeVertexNormals()
      kit.add(g.rotateY(b.yaw+.1*sign).translate(...b.at(x,y,z)),timber,.93)
    }

    function column(x: number,z: number,seed: number) {
      kit.solids.push({x,z,w:.35,d:.35,top:2.8,bearing:true})
      const b = new Bay(x,z,0,seed)
      const stops = [0,.084,.815,1.712,2.52,2.805]
      for (let i=1;i<stops.length;i++) {
        const y = (stops[i-1]+stops[i])/2, height = stops[i]-stops[i-1]
        const width = i===1 ? .35 : .336+.0016*b.rand()
        cast(kit,concrete,b,[0,y,0],[width,height-.0015,width],i===1?.71:.93+.06*b.rand(),
          height>.4 ? [(b.rand()-.5)*.084] : [],true)
        if (i>1) kit.block(bed,b.at(0,stops[i-1],0),[.334,.007,.334],.002,undefined,.62)
      }
      // Narrow, uneven grout fillets run down the two masonry abutments.
      for (let i=0;i<2;i++) {
        const join = new Bay(x,z,i ? PI/2 : 0,seed+i*41)
        const side = i ? Math.sign(z) : -Math.sign(x)
        for (let j=0;j<4;j++) {
          cast(kit,bed,join,[side*.171,.35+j*.7,0],[.021+.012*join.rand(),.7,.224],.74+.11*join.rand(),[],true)
        }
      }
      kit.contact(x,0,z,.91,.89)
    }

    // A broken-out face reveals actual cover depth, longitudinal bars and
    // closed stirrups on both sides. The darker core sits behind the steel.
    function cage(b: Bay,x: number,y: number,length: number) {
      cast(kit,bed,b,[x,y,0],[length+.016,.157,.102],.39)
      const start = x-length/2, end = x+length/2
      for (const s of [-1,1]) {
        for (const dy of [-.035,.035]) {
          const z = s*.086
          kit.rod(steel,b.at(start-.018,y+dy,z),b.at(end+.018,y+dy,z),.0085,9)
          for (let u=start+.012;u<end;u+=.018) {
            kit.rod(steel,b.at(u-.002,y+dy-.006,z+s*.007),b.at(u+.002,y+dy+.006,z+s*.007),.0014,4)
          }
        }
      }
      for (let u=start+.068;u<end-.022;u+=.145) {
        for (const s of [-1,1]) {
          kit.rod(steel,b.at(u,y-.052,s*.098),b.at(u,y+.052,s*.098),.005,7)
          kit.rod(steel,b.at(u,y+s*.049,-.098),b.at(u,y+s*.049,.098),.005,7)
          kit.rod(wire,b.at(u-.011,y-.046,s*.081),b.at(u+.01,y-.023,s*.108),.0017,5)
          kit.rod(wire,b.at(u+.01,y-.023,s*.108),b.at(u+.017,y-.013,s*.115),.0014,5)
        }
      }
    }

    function header(b: Bay,gap: number,sill: boolean,exposed: boolean) {
      const bottom = sill ? 2.42 : 2.56, width = gap+.3
      const top = 2.783, height = top-bottom
      if (exposed) {
        const pocket = sill ? .67 : .48, centre = sill ? .51 : -.16, y = bottom+height*.51
        for (const sign of [-1,1]) {
          const inner = centre+sign*pocket/2, outer = sign*width/2
          cast(kit,concrete,b,[(outer+inner)/2,(bottom+top)/2,0],[abs(outer-inner),height,.254],.94,
            abs(outer-inner)>.38 ? [sign*.024] : [])
        }
        cast(kit,concrete,b,[centre,(bottom+y-.074)/2,0],[pocket,y-.074-bottom,.25],.89)
        cast(kit,concrete,b,[centre,(top+y+.074)/2,0],[pocket,top-y-.074,.251],.96)
        cage(b,centre,y,pocket)
      } else {
        cast(kit,concrete,b,[0,(bottom+top)/2,0],[width,height,.249],.94,[-gap*.36,gap*.36])
      }
      cast(kit,bed,b,[0,2.792,0],[width,.019,.237],.66)
      for (const s of [-1,1]) {
        const edge = s*gap/2
        cast(kit,bed,b,[edge+s*.072,bottom-.008,0],[.143,.019,.233],.78)
        wedge(b,edge+s*.084,bottom-.018,s*.103,-s)
        if (sill) {
          // Projecting reveals continue across the full brick thickness.
          const h = bottom-.81
          cast(kit,concrete,b,[edge+s*.032,.81+h/2,0],[.126,h,.286],.92,[-.5,.51],true)
          cast(kit,bed,b,[edge+s*.101,.81+h/2,0],[.019,h,.218],.81,[],true)
        } else {
          // Thin mortar returns retain the clear width of each unfinished doorway.
          cast(kit,bed,b,[edge+s*.026,bottom/2,0],[.057,bottom,.219],.84,[],true)
        }
      }
      if (sill) {
        cast(kit,bed,b,[0,.818,0],[gap,.017,.23],.73)
        cast(kit,concrete,b,[0,.848,0],[gap-.038,.048,.329],1.01)
        cast(kit,bed,b,[0,.825,-.142],[gap-.058,.011,.021],.61)
        for (const s of [-1,1]) wedge(b,s*.907,.809,s*.105,s)
      }
    }

    // The soffit panels in buildFrame start at 2.800 m. Fill their recessed
    // joins just behind the rounded lips, clear of the old backing strips at
    // 2.8025 m and 2.8035 m. Stagger the two runs at their intersections.
    for (let i=1;i<8;i++) kit.block(bed,[i*1.25-5,2.8011,0],[.0059,.0015,7.99],0,undefined,.54)
    for (let j=1;j<4;j++) kit.block(bed,[0,2.80155,j*2-4],[9.99,.0014,.0059],0,undefined,.54)

    if(villaLayout(plan)){
      const angle=kit.material('Folded steel lintels',0x74736d,.61,.33,undefined,undefined,1,.47)
      angle.map=angle.roughnessMap=wear('alloy')
      for(const s of spans){
        const bay=new Bay(s.x,s.z,s.alongZ?PI/2:0,950+s.wall)
        kit.section='lintel'
        lintel(kit,bay,s,angle)
        kit.section=undefined
        if(s.sill)cast(kit,concrete,bay,[0,s.sill+.023,0],[s.width-.006,.046,s.depth+.056],1)
      }
    }
    if (unchanged(1,2,9)) column(-2.50,-2.90,371)
    if (unchanged(1,4)) column(2.50,-2.90,732)
    if (unchanged(3,7)) column(-2.50,3.30,127)
    if (unchanged(6,8)) column(2.50,3.30,933)
    if (unchanged(2,3)) header(new Bay(-2.50,-.08, PI/2,335),1.16,false,true)
    if (unchanged(5,6)) header(new Bay(2.50,2.115,-PI/2,464),1.13,false,false)
    if (unchanged(7,8)) header(new Bay(1.28,3.30, PI,553),.96,false,false)
    if (unchanged(4,5,11)) header(new Bay(2.50,-.865,-PI/2,866),2.47,true,true)

    kit.flush()
    scene.add(kit.root)
    this.ready = Promise.all(kit.pending).then(()=>{})
    this.ready.catch(error=>console.error('Interior material unavailable',error))
  }
  dispose() { this.kit.dispose() }
}
