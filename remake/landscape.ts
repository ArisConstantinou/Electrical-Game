import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { assets, release, sequence, SiteKit } from './site-kit'
import { wasmAvailable } from './runoff-solver'

const { abs, sin, cos, floor, hypot, max, PI } = Math
const { smoothstep, lerp } = T.MathUtils
const tau = PI * 2
const hash = (x: number, y: number) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  n = Math.imul(n ^ n >>> 13, 1274126177)
  return ((n ^ n >>> 16) >>> 0) / 4294967296
}

function noise(x: number, z: number) {
  const x0 = floor(x), z0 = floor(z), u = smoothstep(x - x0, 0, 1), v = smoothstep(z - z0, 0, 1)
  return lerp(lerp(hash(x0,z0), hash(x0+1,z0),u), lerp(hash(x0,z0+1), hash(x0+1,z0+1),u), v)
}

function heights(x: number, z: number) {
  const r = hypot(x,z), pad = max(abs(x) - 5, abs(z) - 4)
  const scrub = (noise(x*.16,z*.16) - .5) * 1.4 + (noise(x*.65,z*.65) - .5) * .16 + .035 * (noise(x*2,z*2) - .5)
  const rise = .4 + 3.2 * (noise(x*.063+13,z*.063)-.5) + .048 * (2*x+z)
  const foothills = (noise(x*.032+2,z*.031) - .31) * 10 + 3 * sin(.067*x+.023*z)
  const valley = .83 - .32 * sin(Math.atan2(z,x)*3 + .8)
  const crest = valley * (.39 + .47 * noise(x*.027,z*.021) + .13 * noise(x*.12,z*.12) + .04 * noise(x*.35,z*.35))
  return -.145 + scrub * smoothstep(pad,0,5) + rise * smoothstep(pad,1,16) +
    foothills * smoothstep(r,17,51) + crest * 36 * smoothstep(r,51,127)
}

// A regular near field gradually opens into a folded mountain backdrop.
// Contact uses the exact same triangle diagonal and elevations as the rendered ground.
const side = 120
const coords = Array.from({length: side*2+1}, (_,i) => {
  const t = i - side
  return t * .16 + t*t*t * .000075
})
const terrain = coords.map(z => coords.map(x => heights(x,z)))
function segment(x: number) {
  let a = 0, b = coords.length - 1
  while (a + 1 < b) {
    const mid = (a + b) >> 1
    if (x >= coords[mid]) a = mid
    else b = mid
  }
  return a
}

export function ground(x: number, z: number) {
  if (abs(x) <= 5 && abs(z) <= 4) return 0
  return terrainHeight(x,z)
}

export const terrainAxis:readonly number[]=coords
export function terrainHeight(x:number,z:number){
  const i = segment(x), j = segment(z)
  const u = (x - coords[i]) / (coords[i+1] - coords[i]), v = (z - coords[j]) / (coords[j+1] - coords[j])
  const a = terrain[j][i], b = terrain[j][i+1], c = terrain[j+1][i], d = terrain[j+1][i+1]
  return u + v <= 1 ? a + u*(b-a) + v*(c-a) : d + (1-u)*(c-d) + (1-v)*(b-d)
}

function field(kit: SiteKit) {
  const g = new T.PlaneGeometry(1,1,side*2,side*2)
  const pos = g.attributes.position, col = new T.BufferAttribute(new Float32Array(pos.count*3),3)
  const stone = new T.Color(.94,.99,.96), olive = new T.Color(.21,.42,.24)
  const ochre = new T.Color(1.03,1.08,.93), bark = new T.Color(.56,.64,.41), c = new T.Color()
  for (let i=0; i<pos.count; i++) {
    const xi = i % coords.length, zi = floor(i / coords.length)
    const x = coords[xi], z = coords[zi], y = terrain[zi][xi], r = hypot(x,z)
    pos.setXYZ(i,x,y,z)
    g.attributes.uv.setXY(i, (x + .19 * sin(.64*z) + .13*y) / 2.5, (z + .2 * cos(.57*x)) / 2.5)
    const grove = noise(x*.16,z*.16) * .51 + noise(x*.66,z*.66)*.27 + noise(x*.044,z*.044)*.22
    const track = smoothstep(abs(x+1.6 + sin(.26*z)) + max(0, -z), 1.35, 3.2)
    c.copy(ochre).lerp(bark, grove * smoothstep(r,5,9) * track)
    c.lerp(olive, smoothstep(grove,.32,.72)*smoothstep(r,9,39))
    c.lerp(stone, smoothstep(grove,.64,.95) * smoothstep(r,21,32))
    c.multiplyScalar(.84+.27*noise(x*1.1,z*1.1))
    col.setXYZ(i,c.r,c.g,c.b)
  }
  g.setAttribute('color',col)
  g.computeVertexNormals()
  const soil = kit.texture('gravelly_sand-albedo-512.webp')
  const mat = new T.MeshStandardMaterial({name:'Weathered gravel · lined track', map: soil, color: new T.Color(1.28,1.4,1.52),
    roughness: .97, bumpMap: soil, bumpScale:.007, vertexColors:true})
  const mesh = new T.Mesh(g,mat)
  mesh.receiveShadow = true
  mesh.name = 'Cyprus · vineyard foothills'
  kit.root.add(mesh)
  timberShade(kit)
}

// Preserve the exact triangles under the cribbing, including the changing
// spacing beyond the slab. The diffuse occlusion stays on the gravel as
// the sun moves, with a much tighter falloff around each bearing pad.
function timberShade(kit:SiteKit){
  const w=384,h=192,data=new Uint8Array(w*h*4)
  const halfWidth=2,halfDepth=1
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const x=abs((i+.5)*2*halfWidth/w-halfWidth),z=abs((j+.5)*2*halfDepth/h-halfDepth)
    const dx=abs(x-1.12),dz=abs(z-.36)
    const edge=hypot(max(0,dx-.087),max(0,dz-.087))
    const pad=.46*Math.exp(-32*edge)+.24*Math.exp(-10*edge)
    const bearer=.27*Math.exp(-7*hypot(max(dx-.04,0),max(z-.46,0)))
    const boards=.24*(1-smoothstep(x,.94,2))*(1-smoothstep(z,.2,1))
    data.set([255,255,255,Math.min(235,Math.round((1-(1-pad)*(1-bearer)*(1-boards))*255))],(j*w+i)*4)
  }
  const ao=new T.DataTexture(data,w,h)
  ao.generateMipmaps=true
  ao.magFilter=T.LinearFilter
  ao.minFilter=T.LinearMipmapLinearFilter
  ao.needsUpdate=true
  const p:number[]=[],uv:number[]=[],t:number[]=[]
  for(const x of [-2.84,2.84]){
    const z=-5.4,start=segment(x-halfWidth),end=segment(x+halfWidth)+1
    const front=segment(z-halfDepth),back=segment(z+halfDepth)+1
    const stride=end-start+1
    for(let j=front;j<=back;j++)for(let i=start;i<=end;i++){
      const n=p.length/3
      p.push(coords[i],terrain[j][i]+.0007,coords[j])
      uv.push(.5+(coords[i]-x)/(2*halfWidth),.5+(coords[j]-z)/(2*halfDepth))
      if(i<end&&j<back)t.push(n,n+stride,n+1,n+stride,n+stride+1,n+1)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(t)
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({map:ao,color:0x130c06,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,transparent:true,toneMapped:false}))
  mesh.name='Ambient contact · timber on gravel'
  mesh.raycast=()=>{}
  mesh.renderOrder=-3
  kit.root.add(mesh)
}

function groundCover(kit: SiteKit) {
  const rand = sequence(1901), positions: number[] = [], colors: number[] = [], indices: number[] = []
  const tawny = new T.Color(0xc9a66e), grey = new T.Color(0x697446), gold = new T.Color(0xe4c57c)
  const dry = new T.Color(), bent = new T.Color()
  for (let patch=0; patch<1650; patch++) {
    const theta = tau * rand(), r = 5 + rand() ** 1.6 * 35
    const x = cos(theta)*r, z = sin(theta)*r
    if ((abs(x)<5.4 && abs(z)<4.4) || (z>0 && abs(x+1.6+sin(.26*z))<1.6)) continue
    const lush = noise(x*.48,z*.48)
    if (lush < .32) continue
    const count = 4 + 9*rand()
    const height = (.06 + rand()*.28) * (.52 + lush)
    dry.copy(tawny).lerp(grey,smoothstep(lush,.34,.8)).multiplyScalar(.7+rand()*.45)
    bent.copy(dry).lerp(gold,.45)
    for (let i=0; i<count; i++) {
      const px=x+(rand()-.5)*.24, pz=z+(rand()-.5)*.24, y=ground(px,pz)-.01
      const a=rand()*tau, h=height*(.45+.7*rand()), bend=h*(.12+.55*rand()), dx=sin(a)*bend, dz=cos(a)*bend, w=.0035+.006*rand()
      const left=w*cos(a), front=-w*sin(a)
      const n = positions.length/3
      positions.push(px-left,y,pz-front, px+left,y,pz+front, px+.42*dx-left*.55,y+h*.63,pz+.42*dz-front*.55,
        px+.42*dx+left*.55,y+h*.63,pz+.42*dz+front*.55, px+dx,y+h,pz+dz)
      for (let k=0;k<2;k++) colors.push(dry.r*.36,dry.g*.36,dry.b*.36)
      for (let k=0;k<2;k++) colors.push(dry.r,dry.g,dry.b)
      colors.push(bent.r,bent.g,bent.b)
      indices.push(n,n+1,n+2, n+2,n+1,n+3, n+2,n+3,n+4)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setIndex(indices)
  g.computeVertexNormals()
  const vegetation = new T.Mesh(g,new T.MeshStandardMaterial({side:T.DoubleSide, vertexColors:true, roughness:1}))
  vegetation.name = 'Dry verge · bent grass'
  vegetation.receiveShadow = true
  vegetation.raycast = () => {}
  kit.root.add(vegetation)
  gravel(kit,rand)
}

function cobble(detail:number,seed:number){
  // Weld the octants before displacement so the worn faces share normals.
  const shell=new T.IcosahedronGeometry(1,detail)
  shell.deleteAttribute('normal')
  shell.deleteAttribute('uv')
  const stone=mergeVertices(shell)
  shell.dispose()
  const p=stone.attributes.position,c=new T.BufferAttribute(new Float32Array(p.count*3),3)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const strata=noise(x*1.6+z+seed,y*2.7-z*.6)
    const grit=noise(x*7+y*5,z*8+seed)
    // Broad broken planes, a worn rim and a few fine limestone pits.
    const radius=.83+.24*strata+.069*grit+.042*sin(4*z+seed)*cos(3*x-y)
    p.setXYZ(i,radius*x+.083*y*z,radius*(y-.15*y**3+.094*x*z),radius*z+.073*x*y)
    const tint=(.77+strata*.23+.15*grit)*(.57+.43*smoothstep(y,-.38,.46))
    c.setXYZ(i,tint,tint*(.94+.08*grit),tint*(.85+.14*strata))
  }
  stone.setAttribute('color',c)
  stone.computeVertexNormals()
  return stone
}

function gravel(kit:SiteKit,rand:()=>number){
  const material=new T.MeshStandardMaterial({roughness:.97,vertexColors:true})
  const batches=[0,1,1,2,3].map((detail,i)=>({
    geometry:cobble(detail,13+i*27),poses:[] as T.Matrix4[],tints:[] as T.Color[]
  }))
  const transform=new T.Object3D(),point=new T.Vector3(),axis=new T.Vector3(0,1,0)
  const slope=new T.Vector3(),tilt=new T.Quaternion(),offsets:number[]=[]
  const positions:number[]=[],uv:number[]=[],indices:number[]=[]
  for(let i=0;i<1700;i++){
    const a=rand()*tau,r=4+17*rand()**2,x=cos(a)*r,z=sin(a)*r
    if(abs(x)<5.1&&abs(z)<4.1)continue
    const size=.009+rand()**3*.068+(r>8?rand()**9*.32:0)
    const batch=batches[size<.018?0:size<.082?1+(i%2):size<.19?3:4]
    transform.scale.set(size,(.35+rand()*.28)*size,size*(.54+.53*rand()))
    const roll=(rand()-.5)*.51,yaw=rand()*tau,pitch=(rand()-.5)*.43
    slope.set(ground(x-size,z)-ground(x+size,z),2*size,ground(x,z-size)-ground(x,z+size)).normalize()
    tilt.setFromUnitVectors(axis,slope)
    transform.rotation.set(roll,yaw,pitch,'YXZ')
    transform.quaternion.premultiply(tilt)
    transform.position.set(x,ground(x,z),z)
    transform.updateMatrix()
    // Measure against the actual triangulated ground, including ridge crossings.
    // Bury the lower third of the rounded shell instead of balancing on one tip.
    const vertices=batch.geometry.attributes.position
    offsets.length=0
    for(let n=0;n<vertices.count;n++){
      point.fromBufferAttribute(vertices,n).applyMatrix4(transform.matrix)
      offsets.push(ground(point.x,point.z)-point.y)
    }
    offsets.sort((a,b)=>a-b)
    transform.position.y+=offsets[floor(offsets.length*.66)]
    transform.updateMatrix()
    batch.poses.push(transform.matrix.clone())
    batch.tints.push(new T.Color(rand()<.7?0xb9a180:0x7d6853).multiplyScalar(.65+.55*rand()))
    if(size<.027)continue
    // Short, slope-conforming contact shadows also ground the stones outside
    // the sun camera. The two rings follow the same terrain as the rock seat.
    const start=positions.length/3,segments=8,rings=size>.1?2:1
    positions.push(x,ground(x,z)+.001,z)
    uv.push(.5,.5)
    for(let ring=1;ring<=rings;ring++)for(let k=0;k<segments;k++){
      const u=ring/rings*cos(k*tau/segments),v=ring/rings*sin(k*tau/segments)
      const px=x+1.6*(u*size*cos(yaw)+v*transform.scale.z*sin(yaw))
      const pz=z+1.6*(v*transform.scale.z*cos(yaw)-u*size*sin(yaw))
      positions.push(px,ground(px,pz)+.001,pz)
      uv.push(.5+.5*u,.5+.5*v)
      const base=start+1+(ring-1)*segments,b=base+k,c=base+(k+1)%segments
      if(ring===1)indices.push(start,c,b)
      else indices.push(b-segments,c-segments,b,b,c-segments,c)
    }
  }
  for(const {geometry,poses,tints} of batches){
    const chips=new T.InstancedMesh(geometry,material,poses.length)
    chips.name='Gravel · weathered limestone and clay'
    poses.forEach((m,i)=>{chips.setMatrixAt(i,m);chips.setColorAt(i,tints[i])})
    chips.castShadow=chips.receiveShadow=true
    kit.root.add(chips)
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(indices)
  const shadows=new T.Mesh(g,new T.MeshBasicMaterial({color:0x302718,map:kit.soft,opacity:.78,
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}))
  shadows.name='Ground contact · limestone'
  shadows.raycast=()=>{}
  kit.root.add(shadows)
}

function village(kit: SiteKit) {
  const random = sequence(1989)
  const stucco = kit.material('Hillside lime plaster',0xeee1c6,.92)
  const roofs = kit.material('Pantiles',0xae5130,.94)
  const shade = kit.material('Shutter recesses',0x344446,.78)
  const chimney = kit.material('Chimney caps',0xcebc9d,.97)
  // Small outlying houses sit on stepped foundations, beyond the playable area.
  for (let i=0; i<29; i++) {
    const cluster = i % 3, angle = [-1.1, 1.6, 3.65][cluster] + (random()-.5)*.94
    const r = 50 + 10 * (floor(i / 3) % 4) + random() * 5
    const x = cos(angle)*r, z = sin(angle)*r, y = ground(x,z)
    const w=4.5+random()*4, d=4+random()*2, h=random()>.62 ? 5.2 : 2.9
    kit.block(stucco,[x,y+(h-3)/2,z],[w,h+3,d],0,undefined,.62+random()*.4)
    for (const sign of [-1,1]) {
      kit.block(roofs,[x,y+h+d*.087,z+d*.25*sign],[w+.55,.18,(d*.5+.35)/cos(.34)],0,[sign*.34,0,0],.72+random()*.25)
      for (const dx of [-.29,0,.29]) {
        kit.block(shade,[x+dx*w,y+h-1.42,z+sign*d*.5],[1,1.4,.065])
      }
      for (const dz of [-.21,.21]) kit.block(shade,[x+sign*w*.5,y+h-1.42,z+dz*d],[.07,1.4,.9])
    }
    const ends = new T.BufferGeometry()
    const v:number[]=[]
    for(const s of [-1,1]) {
      const xx=x+w*.5*s
      v.push(xx,y+h-.02,z+d*.5*s, xx,y+h-.02,z-d*.5*s, xx,y+h+d*.18,z)
    }
    ends.setAttribute('position',new T.Float32BufferAttribute(v,3))
    ends.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(12),2))
    ends.computeVertexNormals()
    kit.add(ends,stucco,.74)
    kit.block(chimney,[x+w*.21,y+h+.66,z-.65],[.42,1.74,.44])
    kit.block(roofs,[x+w*.21,y+h+1.56,z-.65],[.59,.12,.58])
  }
  kit.flush(false)
}

// One mipmapped scale-leaf pattern for the small twigs on every folded spray.
// The woody limbs, forks, crown spacing and silhouette are built in 3D below.
function cypressScales() {
  const width=128,height=256,data=new Uint8Array(width*height*4),rand=sequence(793)
  // Keep the colour outside the edges light so filtering does not form black rims.
  for(let i=0;i<data.length;i+=4)data[i]=data[i+1]=data[i+2]=190
  function stem(x:number,y:number,u:number,v:number,radius:number,light:number) {
    const steps=Math.ceil(hypot(u-x,v-y))+1
    for(let i=0;i<=steps;i++) {
      const t=i/steps,px=lerp(x,u,t),py=lerp(y,v,t),r=radius*(1-.69*t)
      const tone=Math.min(255,light+42*t)
      for(let j=floor(py-r);j<=py+r+1;j++)for(let k=floor(px-r);k<=px+r+1;k++) {
        if(k<0||j<0||k>=width||j>=height)continue
        const alpha=255*Math.min(1,r+.58-hypot(k-px,j-py)),at=(j*width+k)*4
        if(alpha>data[at+3]){
          data[at]=data[at+1]=data[at+2]=tone
          data[at+3]=alpha
        }
      }
    }
  }
  stem(64,0,64,253,5,114)
  for(let j=0;j<16;j++)for(const s of [-1,1]) {
    const y=4+j*14+rand()*8
    const spread=(.52+.48*sin(PI*y/235))*(1-.54*y/235)
    const x=64+s*(43+rand()*17)*spread,top=y+(.7+rand()*.3)*Math.min(68,246-y)
    stem(64,y,x,top,4.7,142+rand()*38)
    for(let k=0;k<11;k++) {
      const t=.09+k*.078,px=lerp(64,x,t),py=lerp(y,top,t)
      const dx=s*(k%2?-.23:1)*(9+rand()*13)*spread*(1-.48*t)
      stem(px,py,px+dx,Math.min(254,py+10+rand()*19),3.1+rand()*1.7,157+rand()*61)
    }
  }
  const tex=new T.DataTexture(data,width,height)
  tex.generateMipmaps=true
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.magFilter=T.LinearFilter
  tex.needsUpdate=true
  return tex
}

function cypress(kit: SiteKit, planting?:number[][]) {
  const rand=sequence(592)
  const bark=kit.material('Cypress · furrowed trunks and limbs',0xa48a70,1,1.8,'bark-willow-512.webp')
  const foliage=new T.MeshStandardMaterial({name:'Cypress · scale leaves',map:cypressScales(),
    vertexColors:true,side:T.DoubleSide,roughness:.96,alphaTest:.32,alphaToCoverage:true})
  const batch=()=>({xyz:[] as number[],uv:[] as number[],rgb:[] as number[],tri:[] as number[]})
  const wood=batch(),crowns=Array.from({length:6},batch)
  // A tapered limb joins a pair of rings perpendicular to its growth axis.
  function limb(p:T.Vector3,q:T.Vector3,r0:number,r1:number,sides:number) {
    const axis=q.clone().sub(p),length=axis.length(),start=wood.xyz.length/3
    const across=axis.clone().cross(new T.Vector3(0,0,1)).normalize()
    const up=axis.clone().cross(across).normalize()
    for(let j=0;j<=sides;j++){
      const a=j*tau/sides
      const radial=across.clone().multiplyScalar(cos(a)).addScaledVector(up,sin(a))
      const tint=.83+.17*cos(3*a+length)
      for(const end of [false,true]){
        const v=(end?q:p).clone().addScaledVector(radial,end?r1:r0)
        wood.xyz.push(v.x,v.y,v.z)
        wood.uv.push(j*tau*r0/sides,end?length*.6:0)
        wood.rgb.push(tint,tint,tint)
      }
      const n=start+2*j
      if(j<sides)wood.tri.push(n,n+2,n+1,n+1,n+2,n+3)
    }
  }
  const shade=new T.Color(0x374b32),sunlit=new T.Color(0x809253)
  for(let i=0;i<(planting?.length??109);i++){
    // Keep the planting sequence and collision footprints independent of detail.
    const place=planting?.[i]
    const a=place?(place[3]+tau)%tau:tau*rand(),r=place?hypot(place[0],place[1]):16+rand()**1.25*69
    const x=place?.[0]??cos(a)*r,z=place?.[1]??sin(a)*r,y=ground(x,z)
    const h=place?3*place[2]:3+rand()*6.5,w=h*(place ? .205 : .058+rand()*.066),lean=(rand()-.5)*h*.07
    const light=.81+.39*rand(),detail=sequence(491+i*113),near=r<31
    if(!place&&r<27)kit.solids.push({x,z,w:w*.67,d:w*.67,top:y+h})
    const crown=crowns[floor(a*6/tau)]
    const trunk=(t:number)=>new T.Vector3(x+lean*t,y+h*t,z)
    const foot=trunk(.045),fork=trunk(.28)
    limb(trunk(-.3/h),foot,w*.245,w*.16,near?10:6)
    limb(foot,fork,w*.16,w*.11,near?10:6)
    limb(fork,trunk(.93),w*.11,w*.008,near?8:5)
    if(near)for(let k=0;k<5;k++){
      const b=k*tau/5+a,dx=x+cos(b)*w*.39,dz=z+sin(b)*w*.39
      limb(trunk(.063),new T.Vector3(dx,ground(dx,dz)-.055,dz),w*.097,w*.042,5)
    }
    // Each shoot bends outward at its knee and then turns up towards daylight.
    // The central ridge and the two wing tips have independent depth and normals.
    function spray(base:T.Vector3,knee:T.Vector3,tip:T.Vector3,azimuth:number,width:number,level:number){
      const start=crown.xyz.length/3,twist=(detail()-.5)*.88
      const tint=shade.clone().lerp(sunlit,.09+.4*level+.26*detail()).multiplyScalar(light)
      const flip=detail()<.5
      for(let row=0;row<3;row++){
        const p=row===0?base:row===1?knee:tip,b=azimuth+twist*(row-1)
        const reach=width*(row===0?.56:row===1?1:.53)
        for(let side=-1;side<=1;side++){
          const lateral=side*reach,fold=side===0?0:-.42*reach
          crown.xyz.push(p.x+cos(b)*fold-sin(b)*lateral,p.y-abs(lateral)*.27,p.z+sin(b)*fold+cos(b)*lateral)
          crown.uv.push(.5+(flip?-.5:.5)*side,row*.5)
          const lum=(.42+.37*row)*(side===0?1.12:.9)
          crown.rgb.push(tint.r*lum,tint.g*lum,tint.b*lum)
          const n=start+row*3+side+1
          if(row<2&&side<1)crown.tri.push(n,n+3,n+1,n+1,n+3,n+4)
        }
      }
    }
    const count=near?94:60,low=.105+.062*detail()
    for(let k=0;k<count;k++){
      const f=(k+detail())/count,t=low+(.84-low)*f
      const angle=a+2.399963*k+(detail()-.5)*.43
      const radial=new T.Vector3(cos(angle),0,sin(angle))
      const profile=(.49+.51*smoothstep(f,0,.24))*(1-.79*f**1.65)
      const reach=w*profile*(.73+.41*detail())
      const length=Math.min(1-t,(.14+.095*detail())*(1-.27*f))
      const base=trunk(t),knee=trunk(t+length*.39).addScaledVector(radial,reach*.78)
      const tip=trunk(t+length).addScaledVector(radial,reach*(.82+.24*detail())*(1-.82*f**8))
      const breadth=w*(near?.48:.61)*(.72+.41*detail())*(1-.61*f*f)
      if(near||k%3===0)limb(base,knee,w*.038*(1-.57*f),w*.009,near?4:3)
      spray(base,knee,tip,angle+(detail()-.5)*1.45,breadth,f)
      if(near&&k%3!==0){
        const s=k%2?-1:1,offset=new T.Vector3(-radial.z,0,radial.x)
        const sideTip=tip.clone().lerp(knee,.23).addScaledVector(offset,s*breadth*.86)
        const elbow=knee.clone().lerp(sideTip,.48).addScaledVector(radial,.26*breadth)
        spray(knee,elbow,sideTip,angle+s*.94,breadth*.58,f)
      }
    }
  }
  // Keep indexed vertices shared across each fold. Sector bounds cull trees
  // behind the camera without submitting a separate draw for every branch.
  for(const part of [wood,...crowns]){
    if(!part.tri.length)continue
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(part.xyz,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(part.uv,2))
    g.setAttribute('color',new T.Float32BufferAttribute(part.rgb,3))
    g.setIndex(part.tri)
    g.computeVertexNormals()
    const mesh=new T.Mesh(g,part===wood?bark:foliage)
    if(planting)mesh.castShadow=mesh.receiveShadow=true
    mesh.name=mesh.material.name
    mesh.raycast=()=>{}
    kit.root.add(mesh)
  }
}

async function grove(kit: SiteKit) {
  const places = [[-7.9,-6.8,1.39,.24],[6.9,-8.7,1.54,2.4],[-8.3,5.3,1.74,4.2],
    [10.1,7.8,1.33,-.77],[.18,-15.8,1.7,-2.36],[12.2,-4.8,1.76,.83],[-15,-4.9,1.33,1.53]]
  for (const [x,z,s] of places) kit.solids.push({x,z,w:s*.48,d:s*.5,top:ground(x,z)+3*s})
  // Only the WASM decoder ships with the compressed courtyard scan. If
  // compilation is blocked, retain the grove and its exact collision sites.
  if(!wasmAvailable())return cypress(kit,places)
  const draco = new DRACOLoader().setDecoderPath(assets + 'draco/').setWorkerLimit(1)
  const loader = new GLTFLoader().setDRACOLoader(draco)
  try {
    const {scene} = await loader.loadAsync(assets + 'vegetation/courtyard-tree/courtyard-tree-optimized.glb')
    if (kit.disposed) return release(scene)
    scene.traverse(m => {
      if (!(m instanceof T.Mesh)) return
      const mat=m.material as T.MeshStandardMaterial
      if(m.name.includes('leaves')) {
        mat.transparent=false
        // The GLB contains RGB leaves on black, without an alpha channel.
        // Use the scanned green mask for both the visible and depth passes.
        mat.alphaMap=mat.map
        mat.alphaTest=.019
        mat.alphaToCoverage=true
        mat.depthWrite=true
        mat.shadowSide=T.DoubleSide
        mat.color.setRGB(1.03,1.08,.96)
      }
      // Share the scan, but let each camera cull individual trees. Keep the
      // transform and tint in the instance attributes used by the shaders.
      const t = new T.Object3D()
      places.forEach(([x,z,s,a],i)=>{
        const tree = new T.InstancedMesh(m.geometry,mat,1)
        tree.name=m.name
        t.position.set(x,ground(x,z)-.065,z)
        t.rotation.y=a
        t.scale.set(s,s*(.94+.086*(i%3)),s)
        t.updateMatrix()
        tree.setMatrixAt(0,t.matrix)
        tree.setColorAt(0,new T.Color().setRGB(.87+.042*(i%4),.9+.034*(i%3),.82+.048*(i%5)))
        tree.computeBoundingSphere()
        tree.castShadow=tree.receiveShadow=true
        kit.root.add(tree)
      })
    })
  } finally { draco.dispose() }
}

async function bushes(kit: SiteKit) {
  const url=assets+'vegetation/wild-rooibos-1k/'
  const [{scene},alpha]=await Promise.all([
    new GLTFLoader().loadAsync(url+'wild_rooibos_bush_1k.gltf'),
    new T.TextureLoader().loadAsync(url+'textures/wild_rooibos_bush_alpha_1k.jpg')
  ])
  if (kit.disposed) {alpha.dispose(); release(scene);return}
  alpha.flipY=false
  const rand=sequence(782)
  const obj=new T.Object3D()
  const all:T.Matrix4[]=[]
  // Split each sector at 12 metres so a distant bush cannot pull an
  // entire roadside patch into the camera or the sun's shadow map.
  const sectors=6, patches=Array.from({length:2*sectors},()=>[] as number[])
  for(let i=0; i<125; i++){
    const a=rand()*tau, r=5.8+rand()**1.4*27
    const x=cos(a)*r, z=sin(a)*r
    if((abs(x)<5.8 && abs(z)<4.7) || (z>0 && abs(x+1.6+sin(.26*z)) < 1.9))continue
    obj.position.set(x,ground(x,z)-.026,z)
    obj.rotation.y=rand()*tau
    const s=.68+rand()*1.5
    obj.scale.set(s*1.5,s,s*1.26)
    obj.updateMatrix()
    patches[floor(a*sectors/tau)+(r<12?0:sectors)].push(all.length)
    all.push(obj.matrix.clone())
  }
  scene.getObjectByName('wild_rooibos_bush_d')?.traverse(m=>{
    if (!(m instanceof T.Mesh))return
    const mat=m.material as T.MeshStandardMaterial
    if(mat.transparent){
      mat.alphaMap=alpha
      mat.transparent=false
      mat.alphaTest=.39
      mat.alphaToCoverage=true
      mat.depthWrite=true
      mat.shadowSide=T.DoubleSide
    }
    // Sample in planting order so regrouping never changes a plant's colour.
    const tints=all.map(()=>new T.Color().setRGB(.71+rand()*.32,.94+rand()*.27,.73+.33*rand()))
    for(const patch of patches){
      if(!patch.length)continue
      const sprigs=new T.InstancedMesh(m.geometry,mat,patch.length)
      sprigs.name='Dry scrub · '+mat.name
      patch.forEach((index,i)=>{
        sprigs.setMatrixAt(i,all[index])
        sprigs.setColorAt(i,tints[index])
      })
      sprigs.computeBoundingSphere()
      sprigs.castShadow=sprigs.receiveShadow=true
      kit.root.add(sprigs)
    }
  })
}

export function landscape(kit: SiteKit) {
  const first=kit.root.children.length
  field(kit)
  groundCover(kit)
  village(kit)
  cypress(kit)
  return Promise.all([grove(kit), bushes(kit)]).then(()=>{
    // Shade distant opaque terrain and foliage after the building so
    // depth rejection can skip pixels behind the walls and slab.
    for(const o of kit.root.children.slice(first)){
      if(o instanceof T.Mesh&&!o.renderOrder&&!Array.isArray(o.material)&&
        !o.material.transparent&&o.material.depthTest&&o.material.depthWrite)o.renderOrder=1
    }
  })
}
