import * as T from 'three'
import { grain, type Bond } from './fracture'

/** One connected piece removed from the wall. The low five bits of each
 * key are the inward layer. All dimensions and the returned centre are in
 * wall-local metres. Only faces adjacent to air belong to the loose piece. */
export function flake(wall: Bond, keys: number[], mortar: boolean) {
  const { nx, nz, dx, dy, dz, seed } = wall
  let x0 = nx, y0 = wall.ny, z0 = nz, x1 = 0, y1 = 0, z1 = 0
  for (const key of keys) {
    const column = key >>> 5, x = column % nx, y = Math.floor(column / nx), z = key & 31
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z)
    x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z)
  }
  if (!keys.length) throw new Error('Empty masonry fragment')

  // One-cell halo avoids wraparound at the edge of a course or at layer 31.
  const row = x1 - x0 + 3, plane = row * (y1 - y0 + 3)
  const solid = new Uint8Array(plane * (z1 - z0 + 3)), cells = new Int32Array(keys.length)
  let faces = 6 * keys.length
  for (let n = 0; n < keys.length; n++) {
    const key = keys[n], column = key >>> 5
    const i = column % nx - x0 + 1 + (Math.floor(column / nx) - y0 + 1) * row + ((key & 31) - z0 + 1) * plane
    const neighbours = solid[i-1] + solid[i+1] + solid[i-row] + solid[i+row] + solid[i-plane] + solid[i+plane]
    faces -= neighbours * 2
    solid[i] = 1
    cells[n] = i
  }

  // Work close to the origin while rounding the corners and measuring volume.
  const cx = (x0 + x1 + 1) * .5, cy = (y0 + y1 + 1) * .5, cz = (z0 + z1 + 1) * .5
  const center = new T.Vector3(cx * dx - wall.width / 2, cy * dy, -cz * dz)
  const position = new Float32Array(faces * 18), normal = new Float32Array(position.length)
  const color = new Float32Array(position.length)
  const first = new Int32Array(solid.length), tint = new Float32Array(solid.length)
  let cursor = 0
  function corner(i: number, face: boolean) {
    // Every incident triangle must use exactly the same deformed position.
    // A convex edge retreats into the solid, a re-entrant one into the void.
    if (!first[i]) {
      const z = Math.floor(i / plane) + z0 - 1
      const y = Math.floor(i % plane / row) + y0 - 1, x = i % row + x0 - 1
      let ax = 0, ay = 0, az = 0, count = 0
      for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let h = 0; h < 2; h++) {
        if (!solid[i - h - j * row - k * plane]) continue
        ax += 1 - 2 * h; ay += 1 - 2 * j; az += 1 - 2 * k; count++
      }
      const bevel = count === 4 ? 0 : .14 * Math.sign(4 - count) / Math.min(count, 8 - count)
      const hash = y * (nx + 1) + x
      const grainX = grain(hash, z, seed + 3), grainY = grain(hash, z, seed + 4)
      const outer = !mortar && (z === 0 || z === nz)
      const ridge = outer ? (y & 1 ? .056 : -.056) * (z ? 1 : -1) : 0
      position[cursor] = (x - cx + ax * bevel + (grainX - .5) * .17) * dx
      position[cursor+1] = (y - cy + ay * bevel + (grainY - .5) * .17) * dy
      position[cursor+2] = -(z - cz + az * bevel + ridge + (grain(hash, z, seed + 5) - .5) * (outer ? .05 : .18)) * dz
      tint[i] = .76 + .42 * grainX + (grainY > .91 ? .21 : 0) + ridge * 1.6
      first[i] = cursor + 1
    } else {
      const p = first[i] - 1
      position[cursor] = position[p]; position[cursor+1] = position[p+1]; position[cursor+2] = position[p+2]
    }
    const light = tint[i]
    color[cursor] = light * (mortar ? .47 : face ? .66 : .45)
    color[cursor+1] = light * (mortar ? .397 : face ? .21 : .112)
    color[cursor+2] = light * (mortar ? .309 : face ? .086 : .043)
    cursor += 3
  }
  function quad(i: number, u: number, v: number, face = false) {
    corner(i, face); corner(i + u, face); corner(i + u + v, face)
    corner(i, face); corner(i + u + v, face); corner(i + v, face)
  }
  for (let n = 0; n < cells.length; n++) {
    const i = cells[n], z = keys[n] & 31
    if (!solid[i-1]) quad(i, row, plane)
    if (!solid[i+1]) quad(i + 1, plane, row)
    if (!solid[i-row]) quad(i, plane, 1)
    if (!solid[i+row]) quad(i + row, 1, plane)
    if (!solid[i-plane]) quad(i, 1, row, z === 0)
    if (!solid[i+plane]) quad(i + plane, row, 1, z === nz - 1)
  }

  // Accumulate the signed tetrahedra and flat normals together. Closed
  // internal cavities have opposite winding and subtract from the volume.
  let six = 0
  for (let i = 0; i < position.length; i += 9) {
    const x = position[i], y = position[i+1], z = position[i+2]
    const ax = position[i+3] - x, ay = position[i+4] - y, az = position[i+5] - z
    const bx = position[i+6] - x, by = position[i+7] - y, bz = position[i+8] - z
    const u = ay*bz - az*by, v = az*bx - ax*bz, w = ax*by - ay*bx
    six += x*u + y*v + z*w
    const inv = 1 / Math.sqrt(u*u + v*v + w*w)
    for (let j = i; j < i + 9; j += 3) {
      normal[j] = u * inv; normal[j+1] = v * inv; normal[j+2] = w * inv
    }
  }
  const volume = keys.length * dx * dy * dz
  const scale = Math.cbrt(6 * volume / six)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3))
  geometry.setAttribute('color', new T.BufferAttribute(color, 3))
  geometry.computeBoundingBox()
  const box = geometry.boundingBox!, offset = box.getCenter(new T.Vector3())
  center.add(offset)
  for (let i = 0; i < position.length; i += 3) {
    position[i] = (position[i] - offset.x) * scale
    position[i+1] = (position[i+1] - offset.y) * scale
    position[i+2] = (position[i+2] - offset.z) * scale
  }
  // Match the final Float32 positions exactly, including their outer extrema.
  box.max.sub(offset).multiplyScalar(scale)
  box.max.set(Math.fround(box.max.x), Math.fround(box.max.y), Math.fround(box.max.z))
  box.min.copy(box.max).negate()
  geometry.boundingSphere = box.getBoundingSphere(new T.Sphere())
  return { geometry, center, volume }
}
