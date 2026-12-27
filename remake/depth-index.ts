import type {BufferGeometry} from 'three'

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
