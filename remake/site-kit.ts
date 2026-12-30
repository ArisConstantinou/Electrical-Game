import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

import type {Solid} from './plan'
export type {Solid} from './plan'

export const assets = import.meta.env.BASE_URL + 'assets/'
export type Point = [number, number, number]
export type PieceBounds={box:T.Box3,start:number,end:number,section?:string}
export function sequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** Metric UVs are baked before batching. Every board gets its own cut from the scan. */
export class SiteKit {
  readonly textures = new Map<string, T.Texture>()
  readonly pending: Promise<void>[] = []
  readonly solids: Solid[] = []
  // Optional tags let a replay articulate part of a static batch without
  // adding any draw calls to the regular site.
  section?:string
  private chunks = new Map<T.MeshStandardMaterial, T.BufferGeometry[]>()
  private random = sequence(9562)
  readonly root = new T.Group()
  readonly soft = new T.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64)
  private shadeMatrices: T.Matrix4[] = []
  disposed = false

  constructor() {
    this.root.name = 'Cyprus · open concrete frame'
    for (let i = 0; i < 4096; i++) {
      const r2 = ((i % 64 - 31.5) ** 2 + ((i >> 6) - 31.5) ** 2) / 1024
      const pixels = this.soft.image.data as Uint8Array
      pixels.set([255, 255, 255, 175 * Math.pow(Math.max(0, 1 - r2), 3)], i * 4)
    }
    this.soft.magFilter = this.soft.minFilter = T.LinearFilter
    this.soft.needsUpdate = true
  }

  texture(file: string, color = true) {
    const cached = this.textures.get(file)
    if (cached) return cached
    let texture!: T.Texture
    this.pending.push(new Promise<void>((ok, fail) => {
      texture = new T.TextureLoader().load(assets + 'site-materials/' + file, () => {
        if (this.disposed) texture.dispose()
        ok()
      }, undefined, fail)
    }))
    texture.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace
    texture.wrapS = texture.wrapT = T.RepeatWrapping
    texture.anisotropy = 16
    this.textures.set(file, texture)
    return texture
  }

  material(name: string, tint: T.ColorRepresentation, roughness: number, tile = 1, image?: string,
    normal?: string, strength = 1, metalness = 0) {
    const m = new T.MeshStandardMaterial({
      name, color: tint, vertexColors: true, roughness, metalness,
      map: image ? this.texture(image) : null,
      normalMap: normal ? this.texture(normal, false) : null,
      normalScale: new T.Vector2(strength, strength)
    })
    m.userData.tile = tile
    return m
  }

  add(geometry: T.BufferGeometry, material: T.MeshStandardMaterial, value = 1) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    if (!g.hasAttribute('color')) {
      const colors = new Float32Array(g.getAttribute('position').count * 3)
      colors.fill(value)
      g.setAttribute('color', new T.BufferAttribute(colors, 3))
    }
    if(this.section)g.userData.section=this.section
    const parts = this.chunks.get(material)
    if (parts) parts.push(g)
    else this.chunks.set(material, [g])
  }

  block(mat: T.MeshStandardMaterial, at: Point, size: Point, radius = 0, rot?: Point, light = 1) {
    const [w, h, d] = size
    const g = radius ? new RoundedBoxGeometry(w,h,d,radius>.002?3:2,radius) : new T.BoxGeometry(w, h, d)
    if (mat.map) {
      const uv = g.attributes.uv, tile = mat.userData.tile, dx = this.random(), dy = this.random()
      for (let i = 0; i < uv.count; i++) {
        const axis = Math.floor(i * 3 / uv.count)
        uv.setXY(i, dx + uv.getX(i) * (axis === 0 ? d : w) / tile, dy + uv.getY(i) * (axis === 1 ? d : h) / tile)
      }
    }
    if (rot) g.applyQuaternion(new T.Quaternion().setFromEuler(new T.Euler(...rot, 'YXZ')))
    this.add(g.translate(...at), mat, light)
  }

  rod(mat: T.MeshStandardMaterial, from: Point, to: Point, radius: number, segments = 8, end = radius) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to)
    const v = b.clone().sub(a), len = v.length()
    const g = new T.CylinderGeometry(end,radius,len,Math.max(segments,radius>=.02?28:radius>.005?16:8))
    if (mat.map) {
      const uv = g.attributes.uv
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, uv.getX(i) * radius * 2 * Math.PI / mat.userData.tile, uv.getY(i) * len / mat.userData.tile)
    }
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()))
    const mid = a.lerp(b, .5)
    this.add(g.translate(mid.x, mid.y, mid.z), mat)
  }

  contact(x: number, y: number, z: number, width: number, length: number, angle = 0) {
    const mat = new T.Matrix4().makeRotationY(angle).multiply(new T.Matrix4().makeRotationX(-Math.PI / 2))
    this.shadeMatrices.push(mat.scale(new T.Vector3(width, length, 1)).setPosition(x, y + .0013, z))
  }

  flush(shadows = true) {
    for (const [material, parts] of this.chunks) {
      const mesh = new T.Mesh(mergeGeometries(parts), material)
      // Preserve the component bounds after batching. Tool contact can
      // test only the concrete member or prop that the ray actually meets.
      let first=0
      mesh.userData.pieces=parts.map(part=>{
        const start=first
        first+=part.getAttribute('position').count
        part.computeBoundingBox()
        return {box:part.boundingBox!,start,end:first,section:part.userData.section as string|undefined}
      })
      mesh.name = material.name
      mesh.castShadow = mesh.receiveShadow = shadows
      this.root.add(mesh)
      parts.forEach(g => g.dispose())
    }
    this.chunks.clear()
    if (this.shadeMatrices.length) {
      const m = new T.MeshBasicMaterial({ color: 0x2a211d, map: this.soft, transparent: true, depthWrite: false, opacity: .73 })
      const shades = new T.InstancedMesh(new T.PlaneGeometry(), m, this.shadeMatrices.length)
      shades.name = 'Ambient contact · slab'
      shades.raycast = () => {}
      this.shadeMatrices.forEach((v, i) => shades.setMatrixAt(i, v))
      this.root.add(shades)
      this.shadeMatrices.length = 0
    }
  }

  dispose() {
    this.disposed = true
    this.root.removeFromParent()
    release(this.root)
    for (const t of this.textures.values()) t.dispose()
    this.soft.dispose()
  }
}

export function release(o: T.Object3D) {
  const resources = new Set<T.BufferGeometry | T.Material | T.Texture | T.InstancedMesh>()
  o.traverse(child => {
    if (!(child instanceof T.Mesh)) return
    if (child instanceof T.InstancedMesh) resources.add(child)
    resources.add(child.geometry)
    for (const mat of Array.isArray(child.material) ? child.material : [child.material]) {
      resources.add(mat)
      for (const t of Object.values(mat)) if (t instanceof T.Texture) resources.add(t)
    }
  })
  for (const resource of resources) resource.dispose()
}
