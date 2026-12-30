import type {LooseUnit} from './bearing'
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'
import { pryShell } from './shell'
export type Strike={head:'point'|'flat'|'peen'|'poll',angle:number,back:boolean,side?:number}
// Nominal load contour in wall metres. Grain, voids and fatigue modulate
// the break after this initial contact, never the aiming guide.
export function impactMetric(head:Strike['head']|undefined,edge:number,cross:number,end=false){
  if(end)return Math.hypot(edge,cross*(head==='peen'?1.55:head==='flat'?1.16:.91))
  if(head==='flat')return Math.hypot(edge,cross*1.52)
  if(head==='peen')return Math.hypot(edge,cross*2.65)
  if(head==='poll')return Math.max(Math.abs(edge),Math.abs(cross))+.19*Math.min(Math.abs(edge),Math.abs(cross))
  return Math.sqrt(edge*edge+cross*cross)
}
export type Loss = {crushed:number[], detached:number[]}

// Coordinates in the lattice run into the wall, opposite local Z. Each column
// holds up to 32 solid/void bits, including the holes the clay is extruded with.
// Only differences from the undamaged bond have to be kept in the save file.
export function grain(a: number, b: number, c: number) {
  let n = Math.imul(a, 0x7feb352d) ^ Math.imul(b, 0x846ca68b) ^ Math.imul(c, 0x9e3779b9)
  n = Math.imul(n ^ (n >>> 16), 0x21f0aaad)
  n = Math.imul(n ^ (n >>> 15), 0x735a2d97)
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296
}

const X = 25, Y = 18 // half block per patch, full course with bed joint
export const brickColumns=2*X
export const patchRows=Y
const latticeRows = (height:number) => Math.max(1, Math.round(height / .0061))
export const brickCourseHeight = (height:number) => Y * (height / latticeRows(height))
const first = (n: number) => 31 - Math.clz32(n & -n)
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const noise = (x: number, y: number, seed: number) => {
  const i = Math.floor(x), j = Math.floor(y)
  return mix(mix(grain(i, j, seed), grain(i + 1, j, seed), x - i),
    mix(grain(i, j + 1, seed), grain(i + 1, j + 1, seed), x - i), y - j)
}
// Coordinates around the cores of the 100 mm partition block. The
// collision/damage mask stays addressable by old saves. Its clipped corners
// supply 22–28 ordered vertices per rim, shared by jambs and cut surfaces.
// CH02 stands on its 300 x 100 bed in the villa. Keep the four-hole
// section for previously excavated short courses.
function makeDie(tall:boolean){
  return Array.from({length:tall?2*Y:Y},(_,v)=>Array.from({length:17},(_,k)=>{
    if(v<2||v>(tall?34:16)||k<2||k>14||v===18)return
    const l=k<=8?2:9,r=k<=8?8:14
    const b=v<=8?2:v<=17?9:v<=26?19:27
    const t=v<=8?8:v<=17?(tall?17:16):v<=26?26:34
    const dx=Math.min(k-l,r-k),dy=Math.min(v-b,t-v)
    const corner=dx===0&&dy===0
    if(dx&&dy&&(dx!==1||dy!==1))return
    const x=(2*k-l-r)/(r-l),y=(2*v-b-t)/(t-b)
    const radius=corner?3.92:3.18
    const scale=radius/Math.hypot(x,y)
    return {z:(k<=8?4.35:11.65)+x*scale, y:(v<=8?(tall?5.3:5.12):v<=17?(tall?13.7:12.68):v<=26?22.3:30.7)+y*scale,
      rim:!corner}
  }))
}
const die=makeDie(false),partitionDie=makeDie(true)

export interface Edits {
  ch02?:boolean
  emptyRuns?:[number,number][]
  columns: [number, number][]
  fatigue: [number, number][]
  blows: number
}
export class Bond {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly dx: number
  readonly dy: number
  readonly dz: number
  readonly across: number
  readonly rows: number
  readonly full: number
  readonly perforated: number
  readonly upright: boolean
  private oldPartition=false
  get course(){return this.upright||this.depth<=.101&&!this.oldPartition?2*Y:Y}
  readonly changes = new Map<number, number>()
  readonly fatigue = new Map<number, number>()
  readonly dirty = new Set<number>()
  private readonly openings = new Map<number, number>()
  private readonly weathered = new Map<number, number>()
  private readonly hero: boolean
  blows = 0
  mortarVolume = 0
  constructor(readonly width: number, readonly height: number, readonly depth: number, readonly seed: number) {
    if (![width, height, depth].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid wall size')
    this.nx = Math.max(1, Math.round(width / .0062))
    this.ny = latticeRows(height)
    this.nz = clamp(Math.round(depth / .00625), 6, 32)
    this.dx = width / this.nx
    this.dy = height / this.ny
    this.dz = depth / this.nz
    this.across = Math.ceil(this.nx / X)
    this.rows = Math.ceil(this.ny / Y)
    this.full = 0xffffffff >>> (32 - this.nz)
    // External blocks are stood on end. Their flutes run up the course,
    // with an independent cell every ~38 mm across the stretcher.
    this.upright = depth >= .399
    let ribs = 3 | (3 << (this.nz - 2))
    const chambers = this.upright ? 8 : depth <= .101 ? 2 : Math.max(2, Math.round(this.nz / 6.4))
    if (this.upright) ribs = 1 | (1 << (this.nz - 1))
    for (let i = 1; i < chambers; i++) ribs |= 1 << Math.floor(i * this.nz / chambers)
    this.perforated = ribs >>> 0
    this.hero = seed === 892 && width === 4.8 && height === 2.8
    this.weather()
  }

  // The cut clay web and the ragged, less deeply crushed joint are both
  // part of the starting solid. Save games need only store subsequent loss.
  private weather() {
    const scar = (cx: number, cy: number, rx: number, ry: number, depth: number, tilt: number) => {
      const tag = this.seed + Math.round(cy * 1000)
      const ox = (cx + this.width / 2) / this.dx, oy = cy / this.dy
      const w = Math.ceil(1.45 * rx / this.dx), h = Math.ceil(1.65 * ry / this.dy)
      for (let j = Math.max(0, Math.floor(oy - h)); j < Math.min(this.ny, oy + h); j++) {
        for (let i = Math.max(0, Math.floor(ox - w)); i < Math.min(this.nx, ox + w); i++) {
          const x = (i + .5 - ox) * this.dx / rx
          const y = (j + .5 - oy) * this.dy / ry - x * tilt
          const angle = Math.atan2(y, x)
          const fissure = .16 * Math.sin(3 * angle + tag) + .09 * Math.cos(7 * angle - tag)
          const fracture = noise(i / 5, j / 4, tag) - .5
          const edge = 1 - Math.hypot(x, y) + fissure + fracture * .42 + .12 * (grain(i, j, tag) - .5)
          if (edge <= 0) continue
          const mortar = this.mortar(i, j)
          const scale = mortar ? .49 + .45 * noise(i / 7, j / 5, tag + 2) : 1
          const loss = clamp(Math.ceil((depth / this.dz) * Math.pow(edge, .78) * scale), 1, this.nz - 3)
          const key = j * this.nx + i
          this.weathered.set(key, (this.solid(i, j) & (0xffffffff << loss)) >>> 0)
        }
      }
    }
    if (this.hero) {
      scar(-.595, 1.50, .202, .141, .068, .27)
      scar(-.75, 1.39, .061, .041, .026, -.32)
      scar(-.375, 1.56, .046, .024, .023, .2)
      scar(2.14, 1.13, .157, .092, .056, -.35)
      scar(2.26, 1.04, .068, .087, .041, .13)
      scar(.83, 2.06, .056, .031, .024, .04)
      scar(-1.78, .51, .082, .041, .035, .24)
    } else if (this.width > .6 && grain(this.seed, 2, 77) < .68) {
      const edge = grain(this.seed, 3, 77) < .5 ? 1 : -1
      scar(edge * (this.width / 2 - .075), this.height * (.18 + .63 * grain(this.seed, 4, 77)),
        .045 + .04 * grain(this.seed, 5, 77), .035, .026, -.16)
    }
    this.exposeWeathering()
  }
  private exposeWeathering() {
    for (const p of this.weathered.keys()) this.mark(p % this.nx, Math.floor(p / this.nx))
  }

  // Offsets are measured in lattice units. A bed sags slowly across a run,
  // while head joints lean with each individual course.
  shiftX(i: number, j: number) {
    return clamp(Math.min(i, this.nx - i) / 4, 0, 1) *
      (noise(i / X, j / Y, this.seed + 27) - .5) * (this.upright?.52:1.72)
  }
  shiftY(i: number, j: number) {
    return clamp(Math.min(j, this.ny - j) / 4, 0, 1) *
      (this.upright?.26:1)*((noise(i / 39, j / Y, this.seed + 31) - .5) * 1.13 +
       (noise(i / 104, j / (Y * 4), this.seed + 37) - .5) * 1.1)
  }
  // Shared corner deformation, including the fracture interior. Interpolating
  // the tuck through the full thickness keeps thin shells from inverting.
  offset(i: number, j: number, k: number) {
    const row = Math.floor(j / this.course), col = Math.floor((i + (row & 1) * X) / (X * 2))
    const u = i - col * X * 2 + (row & 1) * X, v = j - row * this.course
    const edge = Math.min(u, 2 * X - u, v, this.course - v)
    const s = this.seed
    const pitch = (grain(col, row, s + 15) - .5) * .002
    const roll = (grain(col, row, s + 14) - .5) * .003
    const laid = (grain(col, row, s + 12) - .46) * .0035
    const lift = this.depth<=.101||this.upright ? 1.65 : 1
    const plane = lift * clamp(laid + (u / (2 * X) - .5) * roll + (v / this.course - .5) * pitch, -.002, .003)
    const sand = grain(i, j, s + 10)
    const outer = 1 - 2 * k / this.nz
    let z: number
    if (!edge) {
      const groove = (lift>1?.0037:.0014) + .0013 * noise(i / 7, j / 5, s + 7) + .0018 * (sand - .5)
      // Only a little of the compressed foam extrudes past the bed.
      if(this.upright&&v===0){
        const bead=noise(i/6,row,s+311)+.26*(sand-.5)
        z=outer*clamp((bead-.59)*.014,-.004,.003)
      }else z = -outer * groove
    } else {
      const chip = grain(i, j, s + 24)
      const bevel = edge === 1 ? (this.upright?.00036:.0008) + .00082 * sand + .0027 * chip ** 9 :
        edge === 2 ? .0002 + .0011 * chip ** 14 : 0
      // The unbroken ceramic skin follows a flat die. Its fine pressed
      // relief is sampled separately from the shape of the tubes.
      const bow=lift>1 ? .00165*(noise(i/13,j/10,s+69)-.5) : 0
      z = plane + outer * ((sand - .5) * .00048 + bow - bevel)
    }
    if (this.hero) {
      const x = i * this.dx - this.width / 2, y = j * this.dy
      const clearance = Math.min(Math.max(Math.abs(x) - .067, Math.abs(y - 1.42) - .17),
        Math.max(Math.abs(x - 1.32) - .102, Math.abs(y - .74) - .17))
      z *= .12 + .88 * clamp(clearance / .049, 0, 1)
    }
    return z
  }
  private locate(x: number, y: number) {
    const a = (x + this.width / 2) / this.dx, b = y / this.dy
    let i = a, j = b
    for (let n = 0; n < 2; n++) {
      i = a - this.shiftX(i, j)
      j = b - this.shiftY(i, j)
    }
    // Invert the narrowed seam so a blow just above the bead strikes
    // ceramic. Interior samples keep their original cell addresses.
    if(this.upright){
      const expand=(q:number,edge:number,pull:number)=>{
        const d=Math.abs(q-edge)
        if(d>2)return q
        const local=d<1-pull?d/(1-pull):1+(d-1+pull)/(1+pull)
        return edge+Math.sign(q-edge)*local
      }
      const bed=Math.round(j/this.course)
      j=expand(j,bed*this.course,this.foamPull(i,bed))
      const half=X*(Math.floor(j/this.course)&1)
      i=expand(i,Math.round((i+half)/(2*X))*2*X-half,.84)
    }
    return [clamp(i, 0, this.nx - 1e-6), clamp(j, 0, this.ny - 1e-6)]
  }

  // Thermal units have a thin bonded bed and a tight vertical clay
  // interlock. Preserve joint cells as support and fracture boundaries.
  foamPull(i:number,bed:number){
    const bead=noise(i/6,bed,this.seed+311)
    return .84-.44*clamp((bead-.51)*3,0,1)
  }
  foam(y:number){
    const v=y%this.course
    return this.upright&&(v===0||v===this.course-1)
  }
  mortar(x: number, y: number) {
    const v=y%this.course, u=(x+(Math.floor(y/this.course)&1)*X)%(2*X)
    if(v===0||v===this.course-1)return true
    if(this.depth<=.101&&Math.min(x,this.nx-1-x)<8)return false
    return u===0||u===X*2-1
  }
  private original(x: number, y: number) {
    const v = y % this.course
    if (this.upright) {
      const u = (x + (Math.floor(y / this.course) & 1) * X) % (2 * X)
      // Both cut ends need a return, including half blocks in staggered courses.
      return this.mortar(x,y) || u % 6 === 0 || x === 0 || x === this.nx-1 || y === this.ny-1 ? this.full : this.perforated
    }
    if(this.depth<=.101){
      if(y===this.ny-1||this.mortar(x,y)||v===1||v===8)return this.full
      if(this.oldPartition){
        if(v===16)return this.full
        if(v===15)return this.perforated|0x2284
      }else{
        if(v===17||v===18||v===26||v===34)return this.full
        if(v===16||v===19||v===25||v===27||v===33)return this.perforated|0x2284
      }
      if(v===2||v===7||v===9)return this.perforated|0x2284
      return this.perforated
    }
    return x === 0 || x === this.nx - 1 || y === this.ny - 1 || this.mortar(x, y) ||
      v === 1 || v === Y - 2 || v === 8 ? this.full : this.perforated
  }
  solid(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) return 0
    const p = y * this.nx + x
    return this.changes.get(p) ?? this.weathered.get(p) ?? this.original(x, y)
  }
  private channel(x: number, y: number) {
    const row = Math.floor(y / this.course)
    if(this.upright) {
      const along=x+X*(row&1)
      return row*(this.nx+X)+Math.floor(along/(2*X))*9+Math.floor(along%(2*X)/6)
    }
    return 2 * (Math.floor(y/Y) * (this.across + 1) + Math.floor((x + X * (row & 1)) / (2 * X))) + +(y % Y > 8)
  }
  // Rendering can omit the inside of a sealed tube. Once a rib or shell
  // breaks, expose the complete adjoining channel, not only the impact mark.
  openEnd(x:number,y:number) {
    if(this.depth>.101)return false
    const u=(x+(Math.floor(y/this.course)&1)*X)%(2*X)
    return x-u<8||x-u+2*X>=this.nx-7
  }
  visibleAir(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) return this.full
    const profile = this.original(x, y)
    const p = y * this.nx + x
    const mask = this.changes.get(p) ?? this.weathered.get(p) ?? profile
    const exposed = profile === this.full ? 0 : this.openings.get(this.channel(x, y)) ?? 0
    if(this.openEnd(x,y))return this.full&~mask
    return (profile & ~mask) | (exposed & ~profile)
  }
  private open(x: number, y: number, mask: number) {
    if (x < 0 || y < 0 || x >= this.nx || y >= this.ny || this.original(x, y) === this.full) return
    const key = this.channel(x, y), old = this.openings.get(key) ?? 0
    let bits = mask & this.full & ~this.perforated & ~old
    if (!bits) return
    for (;;) {
      const add = ((bits << 1) | (bits >>> 1)) & ~this.perforated & ~bits
      if (!add) break
      bits |= add
    }
    this.openings.set(key, bits | old)
    const a = Math.floor(x / X), b = Math.floor(y / Y)
    this.dirty.add(b * this.across + a)
    if(this.upright){
      // Vertical cells span two mesh tiles, including their common seam.
      const other=b^1
      for(const row of [b,other])if(row<this.rows)for(const col of [a-1,a,a+1])
        if(col>=0&&col<this.across)this.dirty.add(row*this.across+col)
      return
    }
    const partner = a + (((a + Math.floor(y/this.course)) & 1) ? -1 : 1)
    if (partner >= 0 && partner < this.across) this.dirty.add(b * this.across + partner)
  }
  depthAt(x: number, y: number) {
    if (Math.abs(x) > this.width / 2 || y < 0 || y > this.height) return this.depth
    const [u, v] = this.locate(x, y)
    const i = Math.floor(u), j = Math.floor(v)
    const solid = this.solid(i, j)
    return solid ? first(solid) * this.dz : this.depth
  }
  // Keep the worker snapshot local even after a long shift. Openings are
  // shared along an entire hollow channel. Preserve their complete map.
  forecastArea(point:Vector3) {
    if(this.changes.size+this.fatigue.size<6000)return this
    const [u,v]=this.locate(point.x,point.y)
    const changes=new Map<number,number>(),fatigue=new Map<number,number>()
    // A hit can open the other half of a block. Include the two end
    // tiles, the impact radius, support flood and the corner halo.
    const left=Math.max(0,Math.floor(u)-2*X-18), right=Math.min(this.nx-1,Math.floor(u)+2*X+18)
    const bottom=Math.max(0,Math.floor(v)-Y-18), top=Math.min(this.ny-1,Math.floor(v)+Y+18)
    for(let y=bottom;y<=top;y++)for(let x=left;x<=right;x++){
      const column=y*this.nx+x,bits=this.changes.get(column)
      if(bits!==undefined)changes.set(column,bits)
    }
    for(const [key,f] of this.fatigue){
      const x=(key>>>5)%this.nx,y=Math.floor((key>>>5)/this.nx)
      if(x>=left&&x<=right&&y>=bottom&&y<=top)fatigue.set(key,f)
    }
    return Object.assign(Object.create(Bond.prototype) as Bond,this,{changes,fatigue})
  }
  // Everything a detailed patch reads, including the shared corner halo
  // and any chambers opened by a strike on another part of the block.
  patchState(tile:number, expected?:Uint32Array) {
    const x0=tile%this.across*X, y0=Math.floor(tile/this.across)*Y
    const state=expected??new Uint32Array((X+2)*(Y+2)*3)
    let i=0
    for(let y=y0-1;y<=y0+Y;y++)for(let x=x0-1;x<=x0+X;x++){
      const solid=this.solid(x,y)>>>0, air=this.visibleAir(x,y)>>>0, missing=+this.missing(x,y)
      if(expected){
        if(expected[i]!==solid||expected[i+1]!==air||expected[i+2]!==missing)return
      }else{
        state[i]=solid;state[i+1]=air;state[i+2]=missing
      }
      i+=3
    }
    return state
  }
  boundsOf(tile:number){
    // Include the jitter and course offsets used by locate().
    const i=tile%this.across*X,j=Math.floor(tile/this.across)*Y
    return {x0:(i-4)*this.dx-this.width/2,x1:(i+X+4)*this.dx-this.width/2,
      y0:(j-4)*this.dy,y1:(j+Y+4)*this.dy}
  }
  tileAt(x: number, y: number) {
    const [u, v] = this.locate(x, y)
    return Math.floor(v / Y) * this.across + Math.floor(u / X)
  }
  missing(i: number, j: number) {
    const p = j * this.nx + i
    return this.changes.has(p) || this.weathered.has(p)
  }
  private mark(x: number, y: number) {
    // Both sides of a patch boundary can be newly exposed by one cut.
    const a = Math.floor(x / X), b = Math.floor(y / Y)
    const tile = b * this.across + a
    this.dirty.add(tile)
    if (x % X === 0 && a) this.dirty.add(tile - 1)
    if (x % X === X - 1 && a + 1 < this.across) this.dirty.add(tile + 1)
    if (y % Y === 0 && b) this.dirty.add(tile - this.across)
    if (y % Y === Y - 1 && b + 1 < this.rows) this.dirty.add(tile + this.across)
    const da = x % X === 0 ? -1 : x % X === X - 1 ? 1 : 0
    const db = y % Y === 0 ? -1 : y % Y === Y - 1 ? 1 : 0
    if (da && db && a + da >= 0 && a + da < this.across && b + db >= 0 && b + db < this.rows) {
      this.dirty.add(tile + db * this.across + da)
    }
    const loss = this.original(x, y) & ~this.solid(x, y)
    this.open(x, y, (loss << 1) | (loss >>> 1))
    this.open(x + 1, y, loss); this.open(x - 1, y, loss)
    this.open(x, y + 1, loss); this.open(x, y - 1, loss)
  }
  detach(x:number,y:number,mask:number){
    const before=this.solid(x,y)
    this.cut(x,y,before,(before&~mask)>>>0)
  }

  private cut(x: number, y: number, before: number, after: number, pieces?:number[]) {
    const idx = y * this.nx + x
    this.changes.set(idx, after >>> 0)
    this.mark(x, y)
    let removed = 0
    for (let n = before & ~after; n; n &= n - 1) {
      const key=idx * 32 + first(n)
      this.fatigue.delete(key)
      pieces?.push(key)
      removed++
    }
    if (!this.upright&&this.mortar(x, y)) this.mortarVolume += removed * this.dx * this.dy * this.dz
    return removed
  }

  endInset(j:number,k:number){
    const v=j%this.course,edge=Math.min(v,this.course-v)
    const rib=Math.round(k/4)*4
    const groove=rib>0&&rib<this.nz?.0027*Math.max(0,1-Math.abs(k-rib)):0
    return groove+Math.max(0,1-edge)*.00235+Math.min(1,Math.max(0,2-edge))*.00085
  }
  // The return of a doorway is an X surface. A Z depth probe on it
  // would find the front face even after the middle of the end is gone.
  endDepth(side:number,y:number,z:number){
    if(y<0||y>this.height||z>0||z< -this.depth)return Infinity
    const x=side>0?this.nx-1:0
    const v=this.locate(side*this.width/2,y)[1],j=Math.floor(v)
    const layer=(this.offset(side>0?this.nx:0,j,-z/this.dz)-z)/this.dz
    const k=clamp(Math.floor(layer),0,this.nz-1)
    for(let d=0;d<this.nx;d++)if(this.solid(x-side*d,j)&(1<<k))
      return d===0&&this.upright?this.endInset(v,layer):d*this.dx
    return Infinity
  }

  private hitEnd(point:Vector3,r:number,energy:number,side:number,head:Strike['head'],pieces?:Loss){
    const depth=this.width/2-side*point.x
    const [,v]=this.locate(point.x,point.y)
    const left=side>0?this.nx-1:0
    const phase=grain(this.seed,Math.floor(v),++this.blows)*Math.PI*2
    const cut=new Map<number,number>()
    const reach=Math.ceil((depth+r+.013)/this.dx)
    const bottom=Math.max(0,Math.floor(v-2*r/this.dy)),top=Math.min(this.ny-1,Math.ceil(v+2*r/this.dy))
    for(let j=bottom;j<=top;j++){
      const b=(j+.5-v)*this.dy
      for(let k=0;k<this.nz;k++){
        const a=(k+.5)*this.dz+point.z-this.offset(left,j,k)
        // Correlate adjacent fracture points so individual cells cannot
        // punch isolated pinholes above and below the broken shell.
        const grainEdge=noise(k*.79,j*.32,this.seed+this.blows)
        const lobe=1+.16*Math.sin(3*Math.atan2(b,a)+phase)+.23*(grainEdge-.5)
        const q=impactMetric(head,a,b,true)/(r*lobe)
        // A thin vertical web sheds a longer flake into the adjacent
        // chamber. Transverse ribs arrest the split at each cell edge.
        const web=this.upright&&!(this.perforated&(1<<k))
        const drift=b*.18*Math.cos(phase)
        const split=web&&Math.hypot((a+drift)*1.12,b/(1.05+.72*grainEdge))<r
        if(q>=1&&!split&&!(Math.abs(a)<=this.dz*.51&&Math.abs(b)<=this.dy*.51))continue
        for(let d=0;d<Math.min(reach,this.nx);d++){
          const x=left-side*d,mask=this.solid(x,j)
          if(!(mask&(1<<k)))continue
          if(d*this.dx>depth+this.dx*1.6||d*this.dx<depth-r-.012)break
          const count=split?2:Math.max(1,Math.round((1-Math.min(1,q)**2)*energy*(1.65+grainEdge)))
          for(let n=0;n<count&&d+n<this.nx;n++){
            const i=x-side*n,key=j*this.nx+i
            const old=cut.get(key)??this.solid(i,j)
            if(!(old&(1<<k)))break
            cut.set(key,(old&~(1<<k))>>>0)
          }
          break
        }
      }
    }
    let lost=0
    for(const [key,mask] of cut){
      const x=key%this.nx,j=Math.floor(key/this.nx)
      lost+=this.cut(x,j,this.solid(x,j),mask,pieces?.crushed)
    }
    if(lost)lost+=this.release(side>0?this.nx-reach:0,bottom,side>0?this.nx-1:reach,top,pieces?.detached)
    return lost*this.dx*this.dy*this.dz
  }

  hit(point: Vector3, radius: number, energy: number, pieces?:Loss, direction?:Vector3, strike?:Strike) {
    this.mortarVolume = 0
    if (![point.x, point.y, point.z, radius, energy].every(Number.isFinite) || energy <= 0 ||
      radius <= 0 || point.z > .018 || point.z < -this.depth - .018 ||
      Math.abs(point.x) > this.width / 2 + .003 || point.y < -.003 || point.y > this.height + .003) return 0
    const r = clamp(radius, .005, .22)
    if(strike?.side)return this.hitEnd(point,r,energy,Math.sign(strike.side),strike.head,pieces)
    const [u, v] = this.locate(point.x, point.y)
    const k = clamp((this.offset(u, v, -point.z / this.dz) - point.z) / this.dz, 0, this.nz)
    const cx = clamp(Math.floor(u), 0, this.nx - 1), cy = clamp(Math.floor(v), 0, this.ny - 1)
    // Only the side facing the bit can be broken. For interior contacts use
    // the closer surviving boundary, even beyond the middle of the block.
    const at = this.solid(cx, cy)
    const reverse = strike ? strike.back : at ? Math.abs(k - (32 - Math.clz32(at))) < Math.abs(k - first(at)) : k > this.nz / 2
    const step = reverse ? -1 : 1
    const left = Math.max(0, Math.floor(u - 1.35 * r / this.dx))
    const bottom = Math.max(0, Math.floor(v - 1.35 * r / this.dy))
    const right = Math.min(this.nx - 1, Math.ceil(u + 1.35 * r / this.dx))
    const top = Math.min(this.ny - 1, Math.ceil(v + 1.35 * r / this.dy))
    const phase = grain(this.seed, cx + cy * this.nx, ++this.blows) * Math.PI * 2
    if(direction&&r>=.019){
      const plate=pryShell(this,point,r,direction,reverse,cx,cy,
        (x,y,before,after)=>this.cut(x,y,before,after,pieces?.detached))
      if(plate<0)return 0
      if(plate>0){
        // Clear unsupported islands, but never transfer the same blow through
        // the newly open chamber to a second clay web.
        const extra=Math.ceil(.13/Math.min(this.dx,this.dy))
        const loose=this.release(left-extra,bottom-extra,right+extra,top+extra,pieces?.detached)
        return (plate+loose)*this.dx*this.dy*this.dz
      }
    }
    const head=strike?.head
    const axis=strike?.angle??0,along=Math.cos(axis),across=Math.sin(axis)
    // Keep an independent seed for the outward flake. A blow which only
    // bruises the skin must not expose a chamber or emit a loose plate.
    let seed=-1,nearest=Infinity
    const pierced=head?new Set<number>():undefined
    const strength = Math.min(5, energy) * .0155 / this.dz
    const faceLoad=energy*(head==='peen'?.72:head==='poll'?.87:r<=.015?.51:.395),faceZ=reverse?this.nz-1:0
    let lost = 0
    for (let j = bottom; j <= top; j++) for (let i = left; i <= right; i++) {
      const old = this.solid(i, j)
      if (!old) continue
      let z = reverse ? 31 - Math.clz32(old) : first(old)
      const level = z + (reverse ? 1 : 0)
      const ahead = (level + (point.z - this.offset(i + .5, j + .5, level)) / this.dz) * step
      // Don't transfer an impact over an empty chamber to the next web.
      if (ahead > 1.72 || ahead < -r / this.dz - 1.35) continue
      const a = (i + .5 - u) * this.dx, b = (j + .5 - v) * this.dy
      const theta = Math.atan2(b, a)
      const lobe = 1 + .12 * Math.sin(theta * 3 + phase) + .09 * Math.cos(theta * 5 - phase) +
        .18 * (grain(i, j, this.seed) - .5)
      const edge=a*along+b*across,cross=b*along-a*across
      const footprint=head?impactMetric(head,edge,cross):Math.sqrt(a*a+b*b)
      const q = i === cx && j === cy ? 0 : footprint / (r * lobe)
      if (q >= 1) continue
      const joint=this.mortar(i,j),foam=this.foam(j),mortar=joint&&!this.upright,contact=1-q*q
      let impulse:number
      if(z===faceZ){
        // Load the intact firing skin before a flake breaks free. Fatigue is
        // attached to the contacted cell, including across saves and tool
        // changes. Concentrated point tips and softer joints yield sooner.
        const key=(j*this.nx+i)*32+z
        const load=(foam?energy*1.22:mortar?energy*.61:faceLoad)*contact**.35
        const stress=(this.fatigue.get(key)??0)+load
        const threshold=.76+.42*grain(this.seed,key,z)
        if(stress<threshold){
          this.fatigue.set(key,stress)
          continue
        }
        // The stored load released the face, not the next web behind it.
        impulse=Math.max(strength*contact**.68*(mortar?.83:1),threshold)
        this.fatigue.delete(key)
      }else impulse=strength*contact**.68*(mortar?.83:.66)
      let current = old
      while (z >= 0 && z < this.nz && current & (1 << z)) {
        const key = (j * this.nx + i) * 32 + z
        const toughness = (.76 + .42 * grain(this.seed, key, z))*(foam?.35:1)
        const net = impulse + (this.fatigue.get(key) ?? 0) - toughness
        if (net < 0) {
          // An exactly spent blow leaves no fatigue in the next web.
          if(net+toughness>0)this.fatigue.set(key, net + toughness)
          break
        }
        current &= ~(1 << z)
        z += step
        impulse = net * .94
      }
      if ((current >>> 0) !== old) {
        lost += this.cut(i, j, old, current,pieces?.crushed)
        if(head&&!joint&&this.original(i,j)!==this.full){
          const removed=old&~current
          const last=reverse?first(removed):31-Math.clz32(removed)
          const next=last+step
          if(next>=0&&next<this.nz&&!(this.original(i,j)&(1<<next))){
            const key=(j*this.nx+i)*32+last
            pierced!.add(key)
            if(q<nearest){seed=key;nearest=q}
          }
        }
      }
    }
    // A fractured ceramic shell sheds strips along the unsupported span.
    // Rib columns and bed joints stop the split. No impulse crosses the void.
    if(seed>=0&&strike&&(this.upright||this.depth<=.101)){
      lost+=this.splitSkin(seed,strike,r,u,v,pierced!,pieces?.detached)
    }
    const halo=seed<0?0:Math.ceil(.09/Math.min(this.dx,this.dy))
    if (lost) lost += this.release(left-halo,bottom-halo,right+halo,top+halo,pieces?.detached)
    return lost * this.dx * this.dy * this.dz
  }

  private splitSkin(seed:number,hit:Strike,r:number,u:number,v:number,pierced:Set<number>,detached?:number[]){
    const {head,angle,back}=hit,step=back?-1:1,layer=seed&31
    const bit=1<<layer,voidBit=1<<(layer+step)
    const alignment=Math.abs(this.upright?Math.sin(angle):Math.cos(angle))
    const length=head==='point'?r*1.34:head==='peen'?r*(1.35+.9*alignment):
      head==='poll'?r*1.92:r*(1.5+.78*alignment)
    const width=head==='peen'?r*(1.09-.55*alignment):r*(head==='point'?.95:1.12)
    const pending=[seed>>>5],seen=new Set<number>()
    const tag=this.seed+layer*127+this.blows
    // A partition face tears lengthwise over the unsupported bore. Vary
    // the two ends independently and taper each edge toward the tip.
    const tube=this.depth<=.101
    const skew=grain(seed,this.blows,this.seed)-.5
    let lost=0
    for(let i=0;i<pending.length;i++){
      const index=pending[i]
      if(seen.has(index))continue
      seen.add(index)
      const x=index%this.nx,y=Math.floor(index/this.nx)
      const profile=this.original(x,y)
      if(!(profile&bit)||profile&voidBit||this.mortar(x,y))continue
      const a=(x+.5-u)*this.dx,b=(y+.5-v)*this.dy
      const t=(this.upright?b:a)/length,s=(this.upright?a:b)/width
      const reach=tube?(1.16+Math.sign(t)*skew*.66):1
      const drift=tube?.35*skew*t+.34*(noise(x/5,layer,tag)-.5):0
      const d=Math.abs(t/reach)**(tube?1.55:2.7)+Math.abs(s-drift)**2.1
      if(d>1+.58*(noise(x/3,y/3,tag)-.5)+.22*(grain(x,y,tag)-.5))continue
      const old=this.solid(x,y)
      if(old&bit){
        // Follow only this thin exterior skin or one interior septum.
        // Leave an overhanging edge at the irregular end of a split.
        let mask=bit
        const adjacent=layer-step
        if(adjacent>=0&&adjacent<this.nz&&(profile&(1<<adjacent))&&
          d<(tube?.94:.78)+.22*grain(x,y,tag+1))mask|=1<<adjacent
        lost+=this.cut(x,y,old,(old&~mask)>>>0,detached)
      }else if(!pierced.has(index*32+layer))continue
      if(x)pending.push(index-1)
      if(x+1<this.nx)pending.push(index+1)
      if(y)pending.push(index-this.nx)
      if(y+1<this.ny)pending.push(index+this.nx)
    }
    return lost
  }

  // Flood the local disturbed zone from its uncut perimeter. Bit propagation
  // in Z joins adjacent cells but cannot jump a factory void. Detached flakes
  // leave the contact field before the next raycast.
  private release(x0: number, y0: number, x1: number, y1: number, detached?:number[]) {
    x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4)
    x1 = Math.min(this.nx - 1, x1 + 4); y1 = Math.min(this.ny - 1, y1 + 4)
    const pitch = x1 - x0 + 3, n = pitch * (y1 - y0 + 3)
    const solid = new Uint32Array(n), support = new Uint32Array(n)
    const queue: number[] = []
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const p = (j - y0 + 1) * pitch + i - x0 + 1
      solid[p] = this.solid(i, j)
      if (j === y0 || (i === x0 && x0 > 0) || (i === x1 && x1 < this.nx - 1) || (j === y1 && y1 < this.ny - 1)) {
        support[p] = solid[p]
        if (solid[p]) queue.push(p)
      }
    }
    for (let t = 0; t < queue.length; t++) {
      const p = queue[t]
      for (const q of [p + 1, p - 1, p + pitch, p - pitch]) {
        let add = support[p] & solid[q] & ~support[q]
        if (!add) continue
        for (;;) {
          const next = ((add << 1) | (add >>> 1)) & solid[q] & ~add
          if (!next) break
          add |= next
        }
        support[q] |= add
        queue.push(q)
      }
    }
    let lost = 0
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const p = (j - y0 + 1) * pitch + i - x0 + 1
      if (solid[p] !== support[p]) lost += this.cut(i, j, solid[p], support[p],detached)
    }
    return lost
  }

  // Carve the existing installation into the same lattice used for live
  // impacts. A restored save already contains this excavation.
  chase(depth:(x:number,y:number)=>number){
    for(let j=0;j<this.ny;j++)for(let i=0;i<this.nx;i++){
      const x=(i+.5+this.shiftX(i,j))*this.dx-this.width/2
      const y=(j+.5+this.shiftY(i,j))*this.dy
      const d=depth(x,y)
      if(d<=0)continue
      const layers=Math.min(this.nz-2,Math.ceil((d+this.offset(i,j,0))/this.dz))
      const old=this.solid(i,j),after=old&(-1<<layers)
      if(old!==(after>>>0))this.cut(i,j,old,after)
    }
  }

  // Indexed demolition for a seekable shift. Compute the material removed
  // from the original lattice once, then apply only the crossed impacts.
  // Restoring also rebuilds the open hollow channels, which cannot be
  // rewound by simply putting the outside shell back.
  timedChase(bounds:{left:number,right:number,top:number,back?:boolean},
    sample:(x:number,y:number)=>{depth:number,at:number,frontDrill?:readonly {at:number}[]}|undefined,
    detach?:(wall:Bond,cuts:Map<number,[number,number][]>)=>void){
    const original=this.serialize()
    const cuts=new Map<number,[number,number][]>()
    const i0=Math.max(0,Math.floor((bounds.left+this.width/2)/this.dx)-2)
    const i1=Math.min(this.nx,Math.ceil((bounds.right+this.width/2)/this.dx)+2)
    const j1=Math.min(this.ny,Math.ceil(bounds.top/this.dy)+2)
    for(let j=0;j<j1;j++)for(let i=i0;i<i1;i++){
      const cut=sample((i+.5+this.shiftX(i,j))*this.dx-this.width/2,(j+.5+this.shiftY(i,j))*this.dy)
      if(!cut||!(cut.depth>0))continue
      const relief=bounds.back?-this.offset(i,j,this.nz):this.offset(i,j,0)
      const layers=Math.min(this.nz-2,Math.max(1,Math.ceil((cut.depth+relief)/this.dz)))
      const mask=bounds.back?this.full>>>layers:-1<<layers
      const before=this.solid(i,j),after=(before&mask)>>>0
      const record=(at:number,bits:number)=>{
        let cells=cuts.get(at)
        if(!cells)cuts.set(at,cells=[])
        cells.push([j*this.nx+i,bits])
      }
      if(before!==after)record(cut.at,after)
      // Only a marked bore can cut through both skins. Start from the
      // earlier rear chase and advance the bit from the opposite face.
      if(cut.frontDrill){
        let solid=after
        const feed=cut.frontDrill
        for(let k=1;k<=feed.length&&solid;k++){
          const depth=Math.ceil(this.nz*k/feed.length)
          const next=depth>=this.nz?0:(solid&(-1<<depth))>>>0
          if(next!==solid)record(feed[k-1].at,next)
          solid=next
        }
      }
    }
    // A connected shell can hold on until its last supporting edge
    // breaks. Resolve those times before indexing playback and rewind.
    detach?.(this,cuts)
    const keys=[...cuts.keys()].sort((a,b)=>a-b)
    // Keep the tiles affected by each strike, including channels opened in
    // its partner brick. Rewinding replays the cheap bit masks but redraws
    // only tiles crossed since the previous frame.
    const touched:number[][]=[]
    let cursor=0
    const seek=(time:number)=>{
      let end=cursor
      while(end>0&&keys[end-1]>time)end--
      while(end<keys.length&&keys[end]<=time)end++
      if(cursor===end)return false
      const start=cursor,dirty=new Set(this.dirty)
      this.dirty.clear()
      if(end<start){
        for(let i=end;i<start;i++)for(const tile of touched[i])dirty.add(tile)
        this.restore(original)
        cursor=0
      }
      while(cursor<end){
        this.applyCuts(cuts.get(keys[cursor])!)
        if(end>start){
          touched[cursor]??=Array.from(this.dirty)
          for(const tile of this.dirty)dirty.add(tile)
          this.dirty.clear()
        }
        cursor++
      }
      this.dirty.clear()
      for(const tile of dirty)this.dirty.add(tile)
      return true
    }
    return Object.assign(seek,{cuts})
  }
  applyCuts(cells:readonly [number,number][]){
    for(const [p,bits] of cells){
      this.changes.set(p,bits)
      this.mark(p%this.nx,Math.floor(p/this.nx))
    }
  }

  serialize(): Edits {
    const state:Edits={columns:Array.from(this.changes),fatigue:Array.from(this.fatigue),blows:this.blows}
    // A fallen course can clear tens of thousands of complete columns.
    // Store consecutive empty spans separately from partial excavations.
    if(state.columns.length>5000){
      const empty=state.columns.filter(([,bits])=>!bits).map(([p])=>p).sort((a,b)=>a-b)
      if(empty.length){
        state.columns=state.columns.filter(([,bits])=>bits)
        const runs:[number,number][]=[]
        for(const p of empty){
          const last=runs[runs.length-1]
          if(last&&p===last[0]+last[1])last[1]++
          else runs.push([p,1])
        }
        state.emptyRuns=runs
      }
    }
    if(this.depth<=.101)state.ch02=!this.oldPartition
    return state
  }
  restore(data: Edits) {
    recent.delete(this)
    this.dirty.clear()
    this.changes.clear()
    this.fatigue.clear()
    this.openings.clear()
    // Never move old holes or installed boxes onto another course. A
    // pristine partition in a legacy shift can use the current bond.
    const legacy=this.depth<=.101&&(data?.ch02===false||
      data?.ch02==null&&!!(data?.columns?.length||data?.fatigue?.length))
    if(legacy!==this.oldPartition){
      this.oldPartition=legacy
      this.weathered.clear()
      this.weather()
    }else this.exposeWeathering()
    this.blows = data?.blows >>> 0
    for (const [p, mask] of data?.columns ?? []) {
      if (!Number.isInteger(p) || p < 0 || p >= this.nx * this.ny || !Number.isInteger(mask)) continue
      const x = p % this.nx, y = Math.floor(p / this.nx)
      this.changes.set(p, (mask & (this.weathered.get(p) ?? this.original(x, y))) >>> 0)
      this.mark(x, y)
    }
    let end=0
    for(const [start,length] of data?.emptyRuns??[]){
      if(!Number.isInteger(start)||!Number.isInteger(length)||start<end||length<=0||start+length>this.nx*this.ny)continue
      end=start+length
      for(let p=start;p<end;p++){
        this.changes.set(p,0)
        this.mark(p%this.nx,Math.floor(p/this.nx))
      }
    }
    for (const [p, f] of data?.fatigue ?? []) {
      if (Number.isInteger(p) && p >= 0 && p < this.nx * this.ny * 32 && f > 0 && f < 1.2) this.fatigue.set(p, f)
    }
  }
}

// Only detailed single-tile meshes can recur between impacts. Keep a small
// working set of their lattice snapshots and borrow their rendered buffers.
// Eviction affects CPU work only. Coarse wall sections never enter this cache.
const stride = X + 2, cells = stride * (Y + 2)
interface Columns {
  solid: Uint32Array
  missing: Uint8Array
}
interface TileSnapshot extends Columns {
  corners: Map<number, number>
  position: Float32Array
  color: Float32Array
  uv: Float32Array
}
interface Rebuild extends Columns {
  id: number
  origin: number
  changed: Uint32Array
  prior?: TileSnapshot
}
const recent = new WeakMap<Bond, Map<number, TileSnapshot>>()

// Coarse intact patches are all submitted as one mesh. A chipped patch alone
// is expanded into a cell-boundary mesh, using the same metric texture coordinates.
export class Surface {
  private readonly position: number[] = []
  private readonly color: number[] = []
  private readonly uv: number[] = []
  private readonly skin: number[] = []
  private readonly core: number[] = []
  constructor(private readonly wall: Bond,readonly ranges=new Map<number,number[]>(),private coreStart=0) {}

  private corners = new Map<number, number>()
  private rebuild?: Rebuild
  private detached=false

  private vertex(x: number, y: number, z: number, face: number, mortar: boolean, skin: boolean, u: number, v: number) {
    const b = this.wall
    const i = x + (face === 2 ? 1 : face === 3 ? 0 : u)
    const j = y + (face === 4 ? 1 : face === 5 ? 0 : v)
    const k = z + (face === 0 ? 0 : face === 1 ? 1 : face < 4 ? u : v)
    const hash = j * (b.nx + 1) + i
    const courseY=j%b.course
    const profile=b.nz===16&&b.depth<=.101?(b.course===Y?die:partitionDie)[courseY][k]:undefined
    const bore=profile?.rim&&!mortar&&face!==2&&face!==3
    const key = ((hash * 33 + k) * 6 + (bore?0:face)) * 4 + +mortar*2 + +skin
    const known = this.corners.get(key)
    if (known !== undefined) return known
    const id = this.position.length / 3
    this.corners.set(key, id)
    // The block, course, face and material are fixed by the tile and key.
    // Only the eight neighbouring cells can change the deburring offset.
    const build = this.rebuild
    const at = build ? j * stride + i - build.origin : 0
    const layers = k === 0 ? 1 : 3 << (k - 1)
    if (build?.prior && !(build.changed[at] & layers)) {
      const prior = build.prior, old = prior.corners.get(key)
      if (old !== undefined) {
        const p = old * 3, t = old * 2
        this.position.push(prior.position[p], prior.position[p + 1], prior.position[p + 2])
        this.color.push(prior.color[p], prior.color[p + 1], prior.color[p + 2])
        this.uv.push(prior.uv[t], prior.uv[t + 1])
        return id
      }
    }
    const course = Math.floor(y / b.course)
    const block = Math.floor((x + X * (course & 1)) / (2 * X))
    const seed = b.seed + (face === 1 ? 122 : 0)
    const shade = .61 + .65 * grain(block, course, b.seed)
    const ochre = grain(block, course, b.seed + 8)
    const front = k === 0 || k === b.nz
    const localY = j % b.course
    const localX = (i + ((Math.floor(j / b.course) & 1) * X)) % (X * 2)
    const edge = Math.min(localX, 2 * X - localX, localY, b.course - localY)
    const grainX = grain(hash, k, b.seed + 3) - .5
    const grainY = grain(hash, k, b.seed + 4) - .5
    const grainZ = grain(hash, k, b.seed + 5) - .5
    const boundary = !i || !j || i === b.nx || j === b.ny
    const jitter = boundary ? 0 : b.upright ? .055 : front ? (edge <= 1 ? .36 : .045) : .24
    let px = i + b.shiftX(i, j) + grainX * jitter
    let py = j + b.shiftY(i, j) + grainY * jitter
    if(b.upright){
      // Compress the two joint cells to a ~2 mm seam at both faces.
      // Shared vertices keep the exposed return continuous after cuts.
      if(i>0&&i<b.nx){
        if(localX===1)px-=.84
        if(localX===2*X-1)px+=.84
      }else{
        // Pressed flutes and a recessed foam line on the exposed end.
        // Share the profile with adjoining faces and the lip of a cut.
        px+=(i===0?1:-1)*b.endInset(j,k)/b.dx
      }
      const squeeze=b.foamPull(i,Math.round(j/b.course))
      if(localY===1)py-=squeeze
      if(localY===b.course-1)py+=squeeze
    }
    let pz = k + (front || boundary ? 0 : grainZ * .34)
    const missing = build?.missing
    if(profile){
      const burr=profile.rim?.065:.085
      py=j-courseY+profile.y+b.shiftY(i,j)+grainY*burr
      pz=profile.z+grainZ*burr
    }
    const torn=missing
      ? missing[at] || missing[at-1] || missing[at-stride] || missing[at-stride-1]
      : false
    const tornEnd=b.upright&&torn&&(i===0||i===b.nx)&&!front
    if (!this.detached && (!boundary||tornEnd) && (!profile||torn) && (!front||torn)) {
      // Deburr fractured corners toward their surviving neighbours. Use
      // the same deformation on every face sharing this lattice point.
      let ax = 0, ay = 0, az = 0, count = 0
      for (let m = -1; m <= 0; m++) for (let n = -1; n <= 0; n++) {
        const solids = build ? build.solid[at + m + n * stride] : b.solid(i + m, j + n)
        for (let l = -1; l <= 0; l++) if (k + l >= 0 && k + l < b.nz && (solids & (1 << (k + l)))) {
          ax += m + .5; ay += n + .5; az += l + .5; count++
        }
      }
      if (count > 0 && count !== 4) {
        const bevel = profile?.31:front?.52:.68
        // Smooth both convex and concave turns of the same fracture.
        // Pulling every corner towards the solid leaves a staircase.
        if(tornEnd){
          // A broken edge retreats into the wall. Keep uncut points
          // on the die even when another depth in this column broke.
          if(count<4){
            px+=ax/count*.85
            py+=ay/count*.63+grainY*.38
            pz+=grainZ*.29
          }
        }else if(b.depth<=.101&&torn){
          const half=front?2:4
          const turn=count===half?0:Math.sign(half-count)/Math.min(count,2*half-count)
          const inset=profile?.32:.64
          px+=ax*turn*inset;py+=ay*turn*inset
        }else{
          px+=bevel*ax/count;py+=bevel*ay/count
        }
        pz += (profile?.28:front?.47+.13*(3-count):.69)*az/count
      }
    }
    if(b.depth<=.101&&torn&&!boundary&&front){
      // A chipped lip wanders by up to two millimetres. Apply it only
      // along the newly exposed cut, on both the skin and its return.
      const support=build!.solid
      const bit=1<<(k===0?0:b.nz-1)
      if(!((support[at]&support[at-1]&support[at-stride]&support[at-stride-1])&bit)){
        px+=grainX*.32;py+=grainY*.38;pz+=grainZ*.37
      }
    }
    this.position.push(px * b.dx - b.width / 2, py * b.dy, -pz * b.dz + b.offset(i, j, k))
    if (skin) {
      const origin=block*2*X-X*(course&1)
      const end=face===2||face===3
      const s=end?k/b.nz:clamp((i-origin-1)/(2*X-2),0,1)
      const t=clamp((j-course*b.course-1)/(b.course-2),0,1)
      const tall=b.course===2*Y
      const tile=(b.upright?12:tall?4:0)+Math.floor(grain(block,course,seed+11)*(tall&&!b.upright?8:4))
      const u=b.upright?t:s,v=b.upright?s:t
      const a=grain(block,course,seed+1)>.5?u:1-u
      const c=grain(block,course,seed+2)>.5?v:1-v
      this.uv.push(((tile&3)+(10+492*a)/512)*.25,((tile>>2)+(10+172*c)/192)*.25)
      // Kiln colour belongs to the unit. Dust patches and water staining
      // run independently over several units, even where an atlas tile repeats.
      const border=end?Math.min(k,b.nz-k,localY,b.course-localY):edge
      const rim=border<=1?.49+.27*grainX:border===2?.88:end&&k%4===0?.79:1
      const dust=noise((end?2*k:i)/19,j/13,seed+44),wash=noise(i/89,j/61,seed+18)
      const pale=clamp((dust+.48*wash+grain(block,course,b.seed+20)*.4-1.04)*2.1,0,1)
      const light=shade*rim*(.71+.36*dust+.24*wash)
      this.color.push(light*(1.07-.14*ochre-.11*pale),light*(.65+.70*ochre+.53*pale),light*(.56+.83*ochre+.96*pale))
    } else {
      const recess=Math.min(k,b.nz-k)
      const end=b.upright||b.openEnd(i,j)?Math.min(i,b.nx-i):Infinity
      // A detached end is exposed to daylight even when it used to be
      // deep inside the wall. Keep the shading inside the hollow cells.
      const ambient=this.detached?(face>=2?.82:.13+.79*Math.exp(-recess*.38)):!b.upright&&end<Infinity&&!torn?.017+.97*Math.exp(-end*.46):
        Math.max(.035+.93*Math.exp(-end*.35),.08+.91*Math.exp(-recess*.38))
      const ao=(front?(edge?.97:.76):ambient)*(.96+grainZ*(mortar?.41:.21))
      const across=face===2||face===3
      this.uv.push((across?pz*b.dz:px*b.dx)*4.3,
        (bore?py*b.dy+pz*b.dz*.61:face>=4?pz*b.dz:py*b.dy)*4.3)
      if(mortar&&b.upright){
        const bead=noise(i/6,Math.round(j/b.course),b.seed+311)
        if(b.foam(y)){
          const exposed=clamp((bead-.35)*3.2,0,1)
          const light=ao*(.36+3.45*exposed)
          this.color.push(light,light*.75,light*.34)
        }else if(across)this.color.push(ao*shade*2.35,ao*shade*.68,ao*shade*.30)
        else this.color.push(ao*.53,ao*.12,ao*.055)
      }else if (mortar) {
        const lime = ao * (.86 + .78 * noise(i / 16, j / 8, seed + 52))
        this.color.push(lime, lime*.88, lime*.69)
      } else {
        const clay=ao*shade*(torn?1.13+.36*grainY:1)
        this.color.push(clay*2.41,clay*(.66+.20*ochre),clay*(.28+.13*ochre))
      }
    }
    return id
  }

  private quad(x: number, y: number, z: number, face: number, w = 1, h = 1, run = 1) {
    // Face codes in local coordinates: +Z -Z +X -X +Y -Y.
    const b = this.wall
    const mortar = b.mortar(x, y)
    const end=b.upright&&(face===2&&x===b.nx-1||face===3&&x===0)
    const skin = end?!b.foam(y):!mortar && ((face === 0 && z === 0) || (face === 1 && z === b.nz - 1))
    const dst = skin ? this.skin : this.core
    const a = face === 2 || face === 3 ? run : w, c = face >= 4 ? run : h
    const p = this.vertex(x, y, z, face, mortar, skin, 0, 0)
    const q = this.vertex(x, y, z, face, mortar, skin, a, 0)
    const r = this.vertex(x, y, z, face, mortar, skin, a, c)
    const s = this.vertex(x, y, z, face, mortar, skin, 0, c)
    const splitBottom = a > 1 && (face < 4 && y % Y === 0)
    const splitTop = a > 1 && (face < 4 && ((y + c) % Y === 0 || y + c === b.ny))
    const splitLeft = c > 1 && (end?z===1:(face < 2 || face >= 4) && x % X === 0)
    const splitRight = c > 1 && (end?z+a===b.nz-1:(face < 2 || face >= 4) && ((x + a) % X === 0 || x + a === b.nx))
    if (!splitBottom && !splitTop && !splitLeft && !splitRight) {
      if ((face & 1) === 0) dst.push(p, q, r, p, r, s)
      else dst.push(p, r, q, p, s, r)
      return
    }
    // A neighbouring patch can turn into a fine fracture mesh at any
    // instant. Preserve every lattice point on the border of the coarse
    // mesh as well, including where a cut reaches a wall end.
    const centre = this.position.length / 3
    for (const attr of [this.position, this.color, this.uv]) {
      const n = attr === this.uv ? 2 : 3
      for (let t = 0; t < n; t++) attr.push(.25 * (attr[p * n + t] + attr[q * n + t] + attr[r * n + t] + attr[s * n + t]))
    }
    let prev = p
    const join = (next: number) => {
      if (face & 1) dst.push(centre, next, prev)
      else dst.push(centre, prev, next)
      prev = next
    }
    if (splitBottom) for (let i = 1; i < a; i++) join(this.vertex(x, y, z, face, mortar, skin, i, 0))
    join(q)
    if (splitRight) for (let j = 1; j < c; j++) join(this.vertex(x, y, z, face, mortar, skin, a, j))
    join(r)
    if (splitTop) for (let i = a - 1; i > 0; i--) join(this.vertex(x, y, z, face, mortar, skin, i, c))
    join(s)
    if (splitLeft) for (let j = c - 1; j > 0; j--) join(this.vertex(x, y, z, face, mortar, skin, 0, j))
    join(p)
  }

  patch(id: number, detailed: boolean) {
    this.corners.clear()
    this.rebuild = undefined
    const b = this.wall
    const x0 = (id % b.across) * X, y0 = Math.floor(id / b.across) * Y
    const x1 = Math.min(x0 + X, b.nx), y1 = Math.min(y0 + Y, b.ny)
    const skin = this.skin.length, core = this.core.length
    if (!detailed) {
      const ux = [0, 1, 2, 6, 11, 16, 21, 23, 24, X]
      const uy = [0,1,2,7,12,16,17,Y]
      for (let a = 1; a < ux.length; a++) for (let c = 1; c < uy.length; c++) {
        const x = x0 + ux[a - 1], y = y0 + uy[c - 1]
        if (x >= x1 || y >= y1) continue
        const w = Math.min(x1, x0 + ux[a]) - x, h = Math.min(y1, y0 + uy[c]) - y
        this.quad(x, y, 0, 0, w, h)
        this.quad(x, y, b.nz - 1, 1, w, h)
      }
      if (x0 && x1 < b.nx && y0 && y1 < b.ny && (b.depth>.101||x0>=2*X+8&&x1<=b.nx-2*X-8)) {
        this.ranges.set(id, [skin, this.skin.length, core, this.core.length])
        return
      }
    }
    // Adjacent cells share four neighbours. Compute visibility once for
    // each lattice column, including the surrounding one-cell border.
    const airGrid = detailed ? new Uint32Array(cells) : null
    if (airGrid) {
      const prior = recent.get(b)?.get(id)
      const origin = (y0 - 1) * stride + x0 - 1
      const solid = new Uint32Array(cells), missing = new Uint8Array(cells)
      const changed = new Uint32Array(cells)
      for (let y = y0 - 1; y <= y1; y++) for (let x = x0 - 1; x <= x1; x++) {
        const at = y * stride + x - origin
        airGrid[at] = b.visibleAir(x, y)
        solid[at] = b.solid(x, y)
        missing[at] = +b.missing(x, y)
        if (!prior) continue
        // Every removed cell touches four corners in each of two layers.
        // A new cut also changes shading and bevels along the bore.
        let mask = prior.solid[at] ^ solid[at]
        if (prior.missing[at] !== missing[at]) mask = b.full
        if (!mask) continue
        changed[at] |= mask
        if (x < x1) changed[at + 1] |= mask
        if (y < y1) changed[at + stride] |= mask
        if (x < x1 && y < y1) changed[at + stride + 1] |= mask
      }
      this.rebuild = { id, origin, solid, missing, changed, prior }
    }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const jamb=b.depth<=.101&&(b.openEnd(x,y)||b.openEnd(x-1,y)||b.openEnd(x+1,y))
      if (!detailed && !jamb && x && x < b.nx - 1 && y && y < b.ny - 1) continue
      const at = (y - y0 + 1) * stride + x - x0 + 1
      const s = this.rebuild ? this.rebuild.solid[at] : b.solid(x, y)
      if (!s) continue
      const air=airGrid?airGrid[at]:jamb?b.visibleAir(x,y):0
      for (let face = detailed||jamb ? 0 : 2; face < 6; face++) {
        const neighbour = face === 0 ? (air << 1) | 1 : face === 1 ? (air >>> 1) | (1 << (b.nz - 1)) :
          airGrid ? airGrid[at + (face===2?1:face===3?-1:face===4?stride:-stride)] :
          face === 2 ? b.visibleAir(x + 1, y) : face === 3 ? b.visibleAir(x - 1, y) :
          face === 4 ? b.visibleAir(x, y + 1) : b.visibleAir(x, y - 1)
        if (!detailed && !jamb && neighbour !== b.full) continue
        let exposed=s&neighbour
        if(!detailed&&face<2)exposed&=~(1|(1<<(b.nz-1)))
        // Extrude the original section along the bore. An intact wall
        // needs rings at the rim, shadow falloff and patch seams only.
        // Cut patches retain every cell. Never bridge the head joint.
        let width=1
        if(!detailed&&jamb&&exposed&&face!==2&&face!==3&&y>0&&y<b.ny-1){
          const limit=x1-1
          if(x>x0&&x<limit&&x!==x0+1&&x!==x0+4&&x!==x0+12&&x!==x1-4)continue
          if(x>x0&&x<limit){
            let next=limit
            for(const line of [x0+4,x0+12,x1-4])if(line>x&&line<next)next=line
            width=next-x
          }
        }
        for (;exposed;) {
          const start = first(exposed)
          exposed &= exposed - 1
          let run = 1
          if (!detailed&&!jamb&&!(b.upright&&face<4)) while (exposed && first(exposed) === start + run) {
            run++
            exposed &= exposed - 1
          }
          let height=1
          if(!detailed&&b.upright&&face<4&&start>0&&start<b.nz-1){
            // Preserve each vertical edge and foam boundary. Interior
            // straight flutes only need a few samples along their length.
            const row=y-y0
            if(row>1&&row<Y-2){
              if((row-2)%5)continue
              height=Math.min(5,Y-2-row,y1-y)
            }
          }
          this.quad(x, y, start, face, width, height, run)
        }
      }
    }
    if (!detailed) this.ranges.set(id, [skin, this.skin.length, core, this.core.length])
  }

  // Permanent weathering is part of the parent draw until struck.
  // Keep the original vertex split, triangle order and tile removal ranges.
  append(id:number, g:BufferGeometry) {
    const first=this.position.length/3, a=this.skin.length,b=this.core.length
    for(const [name,out] of [['position',this.position],['color',this.color],['uv',this.uv]] as const){
      const src=g.attributes[name].array
      for(let i=0;i<src.length;i++)out.push(src[i])
    }
    const indices=g.index!.array
    for(const group of g.groups){
      const dst=group.materialIndex===0?this.skin:this.core
      for(let j=group.start;j<group.start+group.count;j++)dst.push(first+indices[j])
    }
    this.ranges.set(id,[a,this.skin.length,b,this.core.length])
  }

  // The spare indices map to degenerate triangles so rays and shadows both
  // see precisely the same opening, including holes through the entire wall.
  cover(geometry: BufferGeometry, id: number) {
    const range = this.ranges.get(id), index = geometry.getIndex()
    if (!range || !index) return
    index.array.fill(0, range[0], range[1])
    index.array.fill(0, range[2] + this.coreStart, range[3] + this.coreStart)
    // Keep every pending tile when several chisels hit before a draw.
    // Indices outside these two ranges are immutable for this tile.
    if(range[1]>range[0])index.addUpdateRange(range[0],range[1]-range[0])
    if(range[3]>range[2])index.addUpdateRange(this.coreStart+range[2],range[3]-range[2])
    index.needsUpdate = true
    this.ranges.delete(id)
  }

  // Build just the detached clay, with the original atlas coordinates,
  // hollow section and head joints. Merge parallel strips along the bore.
  loose({x,y,w,h,bits}:LooseUnit,shellOnly=false){
    this.detached=true
    const b=this.wall,side=new Uint32Array(bits.length)
    for(let face=0;face<6;face++){
      for(let k=0;k<bits.length;k++){
        const s=bits[k]
        const other=face===0?s<<1:face===1?s>>>1:
          face===2?(k%w===w-1?0:bits[k+1]):face===3?(k%w?bits[k-1]:0):
          face===4?bits[k+w]:bits[k-w]
        side[k]=shellOnly?(face<2?s&~other&(face===0?1:1<<(b.nz-1)):other?0:s):s&~other
      }
      for(let k=0;k<side.length;k++)while(side[k]){
        const i=k%w,j=Math.floor(k/w),z=first(side[k]),bit=1<<z
        const mortar=b.mortar(x+i,y+j)
        let across=1,tall=1,run=1
        if(face!==2&&face!==3){
          while(across<6&&i+across<w&&side[k+across]&bit&&b.mortar(x+i+across,y+j)===mortar)across++
        }
        if(face<4&&(b.upright||face<2&&(z===0||z===b.nz-1))){
          row:while(tall<6&&j+tall<h){
            for(let u=0;u<across;u++)if(!(side[k+tall*w+u]&bit)||b.mortar(x+i+u,y+j+tall)!==mortar)break row
            tall++
          }
        }
        if(face>=2&&(b.upright||shellOnly)&&across===1)while(z+run<b.nz&&side[k]&(1<<(z+run)))run++
        const mask=(0xffffffff>>>(32-run))<<z
        for(let v=0;v<tall;v++)for(let u=0;u<across;u++)side[k+v*w+u]&=~mask
        this.quad(x+i,y+j,z,face,across,tall,run)
      }
    }
    return this.geometry()
  }

  geometry() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.color, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.skin.concat(this.core))
    g.addGroup(0, this.skin.length, 0)
    g.addGroup(this.skin.length, this.core.length, 1)
    this.coreStart = this.skin.length
    g.computeVertexNormals()
    g.computeBoundingSphere()
    // Skip initial weathering and unusually fragmented tiles. Each wall
    // retains at most 16 corner maps, with up to 8192 entries apiece.
    if (this.rebuild && this.wall.blows > 0 && this.corners.size === this.position.length / 3 && this.corners.size <= 8192) {
      const { id, solid, missing } = this.rebuild
      let cache = recent.get(this.wall)
      if (!cache) recent.set(this.wall, cache = new Map())
      cache.delete(id)
      if (cache.size >= 16) cache.delete(cache.keys().next().value!)
      cache.set(id, {
        solid, missing, corners: this.corners,
        position: g.attributes.position.array as Float32Array,
        color: g.attributes.color.array as Float32Array,
        uv: g.attributes.uv.array as Float32Array,
      })
      this.corners = new Map()
    }
    this.rebuild = undefined
    this.position.length = 0; this.color.length = 0; this.uv.length = 0
    this.skin.length = 0; this.core.length = 0
    this.corners.clear()
    return g
  }
}
