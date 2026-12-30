import type {BufferGeometry} from 'three'

// A fractured edge can overhang the shell by a fraction of a cell. Index
// the actual projected triangles for footprint tests, so a guide cannot
// point at a vanished sliver after the last blow.
export function depthProbe(g: BufferGeometry, thickness: number, bins?:DepthIndex) {
  const p = g.getAttribute('position').array, index = g.getIndex()!
  const scale = probeScale
  if(!g.boundingBox)g.computeBoundingBox()
  const {min, max} = g.boundingBox!
  const left = Math.floor(min.x * scale), bottom = Math.floor(min.y * scale)
  const width = Math.floor(max.x * scale) - left + 1
  // Verified worker patches already contain both lists. Untouched sections
  // and main-thread repairs still build their index on first contact.
  return (x: number, y: number, back = false) => {
    if (x < min.x || x > max.x || y < min.y || y > max.y) return Infinity
    bins??=indexDepth(g)
    // WebGPU widens Uint16 indices on first upload. Surface.cover writes
    // into the replacement buffer, so sampling the old array would leave
    // an invisible intact face in front of every subsequent chisel strike.
    const ix=index.array
    const {heads,links}=bins
    let d = Infinity
    const bin = ((Math.floor(y*scale)-bottom)*width + Math.floor(x*scale)-left)*2 + +back
    for (let k = heads[bin]; k; k = links[k+1]) {
      // Surface.cover can erase an intact face in place. Always read live indices.
      const t = links[k], a = ix[t]*3, b = ix[t+1]*3, c = ix[t+2]*3
      if (a === b) continue
      const ax = p[a], ay = p[a+1]
      const bx = p[b] - ax, by = p[b+1] - ay
      const cx = p[c] - ax, cy = p[c+1] - ay
      const den = bx * cy - by * cx
      const u = ((x - ax) * cy - (y - ay) * cx) / den
      const v = ((y - ay) * bx - (x - ax) * by) / den
      if (u >= 0 && v >= 0 && u + v <= 1) {
        const z = (1 - u - v) * p[a+2] + u * p[b+2] + v * p[c+2]
        d = Math.min(d, back ? thickness + z : -z)
      }
    }
    return d
  }
}


// Bins are indexed in wall space and hold triangle offsets, never sampled
// depths. The caller still reads the current index buffer after a cut.
export const probeScale=1/.009
export function indexDepth(g:BufferGeometry,compact=false){
  const p=g.getAttribute('position').array,ix=g.getIndex()!.array
  const {min,max}=g.boundingBox!,scale=probeScale
  if(!ix.length)return {heads:new Int32Array(),links:new Int32Array()}
  const left=Math.floor(min.x*scale),bottom=Math.floor(min.y*scale)
  const width=Math.floor(max.x*scale)-left+1
  const heads = new Int32Array(2 * width * (Math.floor(max.y * scale) - bottom + 1))
  let links = new Int32Array(Math.max(32, ix.length * 2))
  let used = 1
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3
    if (a === b) continue
    const ax = p[a], ay = p[a+1], bx = p[b], by = p[b+1], cx = p[c], cy = p[c+1]
    const cross = (bx-ax)*(cy-ay) - (by-ay)*(cx-ax)
    if (!cross) continue
    const x0 = Math.floor(Math.min(ax,bx,cx)*scale) - left
    const x1 = Math.floor(Math.max(ax,bx,cx)*scale) - left
    const y0 = Math.floor(Math.min(ay,by,cy)*scale) - bottom
    const y1 = Math.floor(Math.max(ay,by,cy)*scale) - bottom
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const bin = (j*width+i)*2 + +(cross < 0)
      if (used+1 >= links.length) {
        const grown = new Int32Array(links.length*2)
        grown.set(links)
        links = grown
      }
      links[used] = t
      links[used+1] = heads[bin]
      heads[bin] = used
      used += 2
    }
  }
  // Forecasts include alternative blows. Transfer only the used pairs
  // and use 16-bit offsets when both triangle and link indices fit.
  if(compact){
    const pairs=links.subarray(0,used)
    if(used<=65535&&ix.length<=65535)return {heads:new Uint16Array(heads),links:new Uint16Array(pairs)}
    links=pairs.slice()
  }
  return {heads,links}
}
export type DepthIndex=ReturnType<typeof indexDepth>
