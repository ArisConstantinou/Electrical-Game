import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'
import { pryShell } from './shell'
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
const first = (n: number) => 31 - Math.clz32(n & -n)
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const noise = (x: number, y: number, seed: number) => {
  const i = Math.floor(x), j = Math.floor(y)
  return mix(mix(grain(i, j, seed), grain(i + 1, j, seed), x - i),
    mix(grain(i, j + 1, seed), grain(i + 1, j + 1, seed), x - i), y - j)
}
export interface Edits {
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
    this.ny = Math.max(1, Math.round(height / .0061))
    this.nz = clamp(Math.round(depth / .00625), 6, 32)
    this.dx = width / this.nx
    this.dy = height / this.ny
    this.dz = depth / this.nz
    this.across = Math.ceil(this.nx / X)
    this.rows = Math.ceil(this.ny / Y)
    this.full = 0xffffffff >>> (32 - this.nz)
    let ribs = 3 | (3 << (this.nz - 2))
    const chambers = Math.max(2, Math.round(this.nz / 6.4))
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
      (noise(i / X, j / Y, this.seed + 27) - .5) * 1.72
  }
  shiftY(i: number, j: number) {
    return clamp(Math.min(j, this.ny - j) / 4, 0, 1) *
      ((noise(i / 39, j / Y, this.seed + 31) - .5) * 1.13 +
       (noise(i / 104, j / (Y * 4), this.seed + 37) - .5) * 1.1)
  }
  // Shared corner deformation, including the fracture interior. Interpolating
  // the tuck through the full thickness keeps thin shells from inverting.
  offset(i: number, j: number, k: number) {
    const row = Math.floor(j / Y), col = Math.floor((i + (row & 1) * X) / (X * 2))
    const u = i - col * X * 2 + (row & 1) * X, v = j - row * Y
    const edge = Math.min(u, 2 * X - u, v, Y - v)
    const s = this.seed
    const pitch = (grain(col, row, s + 15) - .5) * .009
    const roll = (grain(col, row, s + 14) - .5) * .013
    const laid = (grain(col, row, s + 12) - .41) * .017
    const plane = clamp(laid + (u / (2 * X) - .5) * roll + (v / Y - .5) * pitch, -.008, .013)
    const sand = grain(i, j, s + 10)
    const outer = 1 - 2 * k / this.nz
    let z: number
    if (!edge) {
      const groove = .0069 + .006 * noise(i / 7, j / 5, s + 7) + .0034 * (sand - .5)
      z = -outer * groove
    } else {
      const chip = grain(i, j, s + 24)
      const bevel = edge === 1 ? .0017 + .0018 * sand + .0055 * chip ** 8 :
        edge === 2 ? .00034 + .0021 * chip ** 14 : 0
      z = plane + outer * ((sand - .5) * .00048 - bevel)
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
    return [clamp(i, 0, this.nx - 1e-6), clamp(j, 0, this.ny - 1e-6)]
  }

  mortar(x: number, y: number) {
    const v = y % Y, u = (x + (Math.floor(y / Y) & 1) * X) % (2 * X)
    return v === 0 || v === Y - 1 || u === 0 || u === X * 2 - 1
  }
  private original(x: number, y: number) {
    const v = y % Y
    return x === 0 || x === this.nx - 1 || y === this.ny - 1 || this.mortar(x, y) ||
      v === 1 || v === Y - 2 || v === 8 ? this.full : this.perforated
  }
  solid(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) return 0
    const p = y * this.nx + x
    return this.changes.get(p) ?? this.weathered.get(p) ?? this.original(x, y)
  }
  private channel(x: number, y: number) {
    const row = Math.floor(y / Y)
    return 2 * (row * (this.across + 1) + Math.floor((x + X * (row & 1)) / (2 * X))) + +(y % Y > 8)
  }
  // Rendering can omit the inside of a sealed tube. Once a rib or shell
  // breaks, expose the complete adjoining channel, not only the impact mark.
  visibleAir(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) return this.full
    const profile = this.original(x, y)
    const p = y * this.nx + x
    const mask = this.changes.get(p) ?? this.weathered.get(p) ?? profile
    const exposed = profile === this.full ? 0 : this.openings.get(this.channel(x, y)) ?? 0
    return (profile & ~mask) | exposed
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
    const partner = a + (((a + b) & 1) ? -1 : 1)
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
    if (this.mortar(x, y)) this.mortarVolume += removed * this.dx * this.dy * this.dz
    return removed
  }

  hit(point: Vector3, radius: number, energy: number, pieces?:Loss, direction?:Vector3) {
    this.mortarVolume = 0
    if (![point.x, point.y, point.z, radius, energy].every(Number.isFinite) || energy <= 0 ||
      radius <= 0 || point.z > .018 || point.z < -this.depth - .018 ||
      Math.abs(point.x) > this.width / 2 + .003 || point.y < -.003 || point.y > this.height + .003) return 0
    const r = clamp(radius, .005, .22)
    const [u, v] = this.locate(point.x, point.y)
    const k = clamp((this.offset(u, v, -point.z / this.dz) - point.z) / this.dz, 0, this.nz)
    const cx = clamp(Math.floor(u), 0, this.nx - 1), cy = clamp(Math.floor(v), 0, this.ny - 1)
    // Only the side facing the bit can be broken. For interior contacts use
    // the closer surviving boundary, even beyond the middle of the block.
    const at = this.solid(cx, cy)
    const reverse = at ? Math.abs(k - (32 - Math.clz32(at))) < Math.abs(k - first(at)) : k > this.nz / 2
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
    const strength = Math.min(5, energy) * .0155 / this.dz
    const faceLoad=energy*(r<=.015?.51:.395),faceZ=reverse?this.nz-1:0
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
      const q = i === cx && j === cy ? 0 : Math.sqrt(a * a + b * b) / (r * lobe)
      if (q >= 1) continue
      const mortar=this.mortar(i,j), contact=1-q*q
      let impulse:number
      if(z===faceZ){
        // Load the intact firing skin before a flake breaks free. Fatigue is
        // attached to the contacted cell, including across saves and tool
        // changes. Concentrated point tips and softer joints yield sooner.
        const key=(j*this.nx+i)*32+z
        const load=(mortar?energy*.61:faceLoad)*contact**.35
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
        const toughness = .76 + .42 * grain(this.seed, key, z)
        const net = impulse + (this.fatigue.get(key) ?? 0) - toughness
        if (net < 0) {
          this.fatigue.set(key, net + toughness)
          break
        }
        current &= ~(1 << z)
        z += step
        impulse = net * .94
      }
      if ((current >>> 0) !== old) lost += this.cut(i, j, old, current,pieces?.crushed)
    }
    if (lost) lost += this.release(left, bottom, right, top,pieces?.detached)
    return lost * this.dx * this.dy * this.dz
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

  serialize(): Edits {
    return { columns: Array.from(this.changes), fatigue: Array.from(this.fatigue), blows: this.blows }
  }
  restore(data: Edits) {
    recent.delete(this)
    this.dirty.clear()
    this.changes.clear()
    this.fatigue.clear()
    this.openings.clear()
    this.exposeWeathering()
    this.blows = data?.blows >>> 0
    for (const [p, mask] of data?.columns ?? []) {
      if (!Number.isInteger(p) || p < 0 || p >= this.nx * this.ny || !Number.isInteger(mask)) continue
      const x = p % this.nx, y = Math.floor(p / this.nx)
      this.changes.set(p, (mask & (this.weathered.get(p) ?? this.original(x, y))) >>> 0)
      this.mark(x, y)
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
// is expanded into a cell-boundary mesh, using the same atlas coordinates.
export class Surface {
  private readonly position: number[] = []
  private readonly color: number[] = []
  private readonly uv: number[] = []
  private readonly skin: number[] = []
  private readonly core: number[] = []
  private coreStart = 0
  private readonly ranges = new Map<number, number[]>()
  constructor(private readonly wall: Bond) {}

  private corners = new Map<number, number>()
  private rebuild?: Rebuild

  private vertex(x: number, y: number, z: number, face: number, mortar: boolean, skin: boolean, u: number, v: number) {
    const b = this.wall
    const i = x + (face === 2 ? 1 : face === 3 ? 0 : u)
    const j = y + (face === 4 ? 1 : face === 5 ? 0 : v)
    const k = z + (face === 0 ? 0 : face === 1 ? 1 : face < 4 ? u : v)
    const hash = j * (b.nx + 1) + i
    const key = ((hash * 33 + k) * 6 + face) * 2 + +mortar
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
    const course = Math.floor(y / Y)
    const block = Math.floor((x + X * (course & 1)) / (2 * X))
    const origin = block * 2 * X - X * (course & 1)
    const seed = b.seed + (face === 1 ? 122 : 0)
    const shade = .64 + .48 * grain(block, course, b.seed)
    const ochre = grain(block, course, b.seed + 8)
    const front = k === 0 || k === b.nz
    const localY = j % Y
    const localX = (i + ((Math.floor(j / Y) & 1) * X)) % (X * 2)
    const edge = Math.min(localX, 2 * X - localX, localY, Y - localY)
    const grainX = grain(hash, k, b.seed + 3) - .5
    const grainY = grain(hash, k, b.seed + 4) - .5
    const grainZ = grain(hash, k, b.seed + 5) - .5
    const boundary = !i || !j || i === b.nx || j === b.ny
    const jitter = boundary ? 0 : front ? (edge <= 1 ? .40 : .095) : .24
    let px = i + b.shiftX(i, j) + grainX * jitter
    let py = j + b.shiftY(i, j) + grainY * jitter
    let pz = k + (front || boundary ? 0 : grainZ * .34)
    const missing = build?.missing
    if (!boundary && (!front || (missing
      ? missing[at] || missing[at - 1] || missing[at - stride] || missing[at - stride - 1]
      : b.missing(i, j) || b.missing(i - 1, j) || b.missing(i, j - 1) || b.missing(i - 1, j - 1)))) {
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
        const bevel = front ? .52 : .68
        px += bevel * ax / count; py += bevel * ay / count
        pz += (front ? .47 + .13 * (3 - count) : .69) * az / count
      }
    }
    this.position.push(px * b.dx - b.width / 2, py * b.dy, -pz * b.dz + b.offset(i, j, k))
    if (skin) {
      // The photos have distinctive broken right corners on tiles 1 and
      // 7. Crop those away, so only a real loss of clay creates a break.
      const tile = Math.floor(grain(block, course, seed + 11) * 8)
      const left = .022 + .107 * grain(block, course, seed + 30)
      const right = (tile === 1 || tile === 7 ? .16 : .023) + .09 * grain(block, course, seed + 32)
      const bottom = .036 + .041 * grain(block, course, seed + 33)
      const top = .031 + .049 * grain(block, course, seed + 34)
      const s = (i - origin - 1) / (X * 2 - 2)
      const f = (j - Y * course - 1) / (Y - 2)
      const tx = mix(left, 1 - right, grain(block, course, seed + 1) > .5 ? 1 - s : s)
      const ty = mix(bottom, 1 - top, grain(block, course, seed + 2) > .5 ? 1 - f : f)
      this.uv.push(((tile & 1) + tx) * .5, ((tile >> 1) + ty) * .25)
      const rim = edge <= 1 ? .58 + .28 * grainX : edge === 2 ? .86 : 1
      const base = clamp(.68 + py * b.dy * 1.6 + grainY * .13, .57, 1)
      const ao = shade * rim * base * (.94 + .13 * noise(i / 12, j / 8, seed + 44))
      this.color.push(ao * (.90 - .13 * ochre), ao * (.71 + .43 * ochre), ao * (.61 + .46 * ochre))
    } else {
      const recess = Math.min(k, b.nz - k)
      const broken = .12 + .89 * Math.exp(-recess * .31)
      const ao = (front ? (edge ? 1.02 : .66) : broken) * (.93 + grainZ * .32)
      this.uv.push((face === 2 || face === 3 ? k * b.dz : i * b.dx) * 3.9,
        (face >= 4 ? k * b.dz : j * b.dy) * 3.9)
      if (mortar) {
        const lime = ao * (1.14 + .79 * noise(i / 16, j / 8, seed + 52))
        this.color.push(lime, lime * .87, lime * .72)
      } else {
        const clay = ao * (1.9 + shade)
        this.color.push(clay, clay * (.25 + .16 * ochre), clay * (.104 + .09 * ochre))
      }
    }
    return id
  }

  private quad(x: number, y: number, z: number, face: number, w = 1, h = 1, run = 1) {
    // Face codes in local coordinates: +Z -Z +X -X +Y -Y.
    const b = this.wall
    const mortar = b.mortar(x, y)
    const skin = !mortar && ((face === 0 && z === 0) || (face === 1 && z === b.nz - 1))
    const dst = skin ? this.skin : this.core
    const a = face === 2 || face === 3 ? run : w, c = face >= 4 ? run : h
    const p = this.vertex(x, y, z, face, mortar, skin, 0, 0)
    const q = this.vertex(x, y, z, face, mortar, skin, a, 0)
    const r = this.vertex(x, y, z, face, mortar, skin, a, c)
    const s = this.vertex(x, y, z, face, mortar, skin, 0, c)
    const splitBottom = a > 1 && (face < 4 && y % Y === 0)
    const splitTop = a > 1 && (face < 4 && ((y + c) % Y === 0 || y + c === b.ny))
    const splitLeft = c > 1 && ((face < 2 || face >= 4) && x % X === 0)
    const splitRight = c > 1 && ((face < 2 || face >= 4) && ((x + a) % X === 0 || x + a === b.nx))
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
      const ux = [0, 1, 2, 6, 11, 16, 21, 23, 24, X], uy = [0, 1, 2, 7, 12, 16, 17, Y]
      for (let a = 1; a < ux.length; a++) for (let c = 1; c < uy.length; c++) {
        const x = x0 + ux[a - 1], y = y0 + uy[c - 1]
        if (x >= x1 || y >= y1) continue
        const w = Math.min(x1, x0 + ux[a]) - x, h = Math.min(y1, y0 + uy[c]) - y
        this.quad(x, y, 0, 0, w, h)
        this.quad(x, y, b.nz - 1, 1, w, h)
      }
      if (x0 && x1 < b.nx && y0 && y1 < b.ny) {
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
        // Changes to the missing flag also affect the exterior surfaces.
        let mask = prior.solid[at] ^ solid[at]
        if (prior.missing[at] !== missing[at]) mask |= 1 | (1 << (b.nz - 1))
        if (!mask) continue
        changed[at] |= mask
        if (x < x1) changed[at + 1] |= mask
        if (y < y1) changed[at + stride] |= mask
        if (x < x1 && y < y1) changed[at + stride + 1] |= mask
      }
      this.rebuild = { id, origin, solid, missing, changed, prior }
    }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (!detailed && x && x < b.nx - 1 && y && y < b.ny - 1) continue
      const at = (y - y0 + 1) * stride + x - x0 + 1
      const s = this.rebuild ? this.rebuild.solid[at] : b.solid(x, y)
      if (!s) continue
      const air=airGrid?airGrid[at]:0
      for (let face = detailed ? 0 : 2; face < 6; face++) {
        const neighbour = face === 0 ? (air << 1) | 1 : face === 1 ? (air >>> 1) | (1 << (b.nz - 1)) :
          airGrid ? airGrid[at + (face===2?1:face===3?-1:face===4?stride:-stride)] :
          face === 2 ? b.visibleAir(x + 1, y) : face === 3 ? b.visibleAir(x - 1, y) :
          face === 4 ? b.visibleAir(x, y + 1) : b.visibleAir(x, y - 1)
        if (!detailed && neighbour !== b.full) continue
        for (let exposed = s & neighbour; exposed;) {
          const start = first(exposed)
          exposed &= exposed - 1
          let run = 1
          if (!detailed) while (exposed && first(exposed) === start + run) {
            run++
            exposed &= exposed - 1
          }
          this.quad(x, y, start, face, 1, 1, run)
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
