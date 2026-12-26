import * as T from 'three'
import type { Wall } from './world'

type SavedFixing = { wall: number, x: number, y: number, z: number, driven: boolean }
type Fixing = SavedFixing & { group: T.Group }

// Profiles in millimetres. Positive Z faces the worker, zero is the actual
// brick contact, which varies slightly across the hand-laid wall.
function turned(profile: [number, number][]) {
  return new T.LatheGeometry(profile.map(([r, z]) => new T.Vector2(r, z)), 24)
    .rotateX(Math.PI / 2)
}

function part(group: T.Group, name: string, geometry: T.BufferGeometry, color: number, metalness = 0) {
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({
    color, metalness, roughness: metalness ? .36 : .7
  }))
  mesh.name = name
  mesh.receiveShadow = true
  group.add(mesh)
}

function seatScrew(group: T.Group) {
  part(group, 'Countersunk washer', turned([
    [6, 1.1], [9.5, 0], [10, .3], [10, 1.1], [9.5, 1.5], [6.8, 3.6],
    [5.9, 3.6], [3.6, 1.1], [6, 1.1]
  ]), 0x9ea9b0, .65)
  // The slot goes through the cap to a dark floor so the recess has
  // physical side walls and remains legible from an oblique angle.
  const cap = new T.Shape()
  cap.absarc(0, 0, 5.25, 0, Math.PI * 2, false)
  const cross = new T.Path()
  cross.moveTo(-.8, -3.4)
  for (const [x, y] of [[.8,-3.4],[.8,-.8],[3.4,-.8],[3.4,.8],[.8,.8],[.8,3.4],
    [-.8,3.4],[-.8,.8],[-3.4,.8],[-3.4,-.8],[-.8,-.8]]) cross.lineTo(x, y)
  cross.closePath()
  cap.holes.push(cross)
  part(group, 'Cross recess', new T.CircleGeometry(4, 24).translate(0, 0, 1.3), 0x22262b)
  part(group, 'Zinc screw', new T.ExtrudeGeometry(cap, {
    curveSegments: 12, depth: 1.55, bevelThickness: .2, bevelSize: .18, bevelSegments: 2
  }).rotateZ(.33).translate(0, 0, 1.65), 0xd8dfe2, .68)
}

function onFace(wall: Wall, x: number, y: number, z: number) {
  return Math.abs(x) <= wall.spec.width / 2 - .01 && y >= .01 && y <= wall.spec.height - .01 &&
    z >= -.018 && z <= .018
}

export class Fixings {
  private readonly items: Fixing[] = []

  reset() {
    for (const { group } of this.items) {
      group.removeFromParent()
      for (const part of group.children) if (part instanceof T.Mesh) {
        part.geometry.dispose()
        part.material.dispose()
      }
    }
    this.items.length = 0
  }

  private add(wall: Wall, { x, y, z, driven }: SavedFixing) {
    const group = new T.Group()
    group.name = 'Wall fixing'
    group.position.set(x, y, z)
    group.scale.setScalar(.001)
    part(group, 'Nylon wall plug', turned([
      [3,-32],[4.8,-29],[5.5,-21],[4.8,-21],[5.5,-12],[4.8,-12],[5.4,0],
      [7,0],[7.3,.5],[6.9,1],[3.6,1],[2.7,.1],[2.7,-9],[0,-9]
    ]), 0x2098c8)
    if (driven) seatScrew(group)
    wall.objects.add(group)
    this.items.push({ wall: wall.spec.id, x, y, z, driven, group })
  }

  act(tool: string, wall: Wall, local: T.Vector3): string {
    const { x, y, z } = local
    let nearest: Fixing | undefined
    let radius = tool === 'driver' ? .036 : .024
    for (const item of this.items) {
      if (item.wall !== wall.spec.id) continue
      const distance = Math.hypot(item.x - x, item.y - y)
      if (distance < radius) { nearest = item; radius = distance }
    }
    if (tool === 'driver') {
      if (!nearest || Math.abs(z - nearest.z) > .042) return 'Drill a pilot hole first.'
      if (nearest.driven) return 'Screw already seated.'
      seatScrew(nearest.group)
      nearest.driven = true
      return 'Screw and washer seated.'
    }
    if (tool !== 'drill') return ''
    if (nearest) return nearest.driven ? 'Screw already seated.' : 'Plug fitted. Use the driver.'
    if (!onFace(wall, x, y, z) || !wall.body.hit(local, .006, 2.4)) return 'Aim at solid masonry.'
    this.add(wall, { wall: wall.spec.id, x, y, z, driven: false })
    return 'Pilot drilled. Plug fitted.'
  }

  near(wall:Wall,x:number,y:number,back:boolean,radius:number){
    for(const item of this.items){
      if(item.wall!==wall.spec.id||(item.z< -wall.spec.depth/2)!==back)continue
      if((item.x-x)**2+(item.y-y)**2<radius*radius)return true
    }
    return false
  }

  serialize(): SavedFixing[] {
    return this.items.map(({ wall, x, y, z, driven }) => ({ wall, x, y, z, driven }))
  }

  restore(walls: Wall[], data: SavedFixing[] = []) {
    this.reset()
    if (!Array.isArray(data)) return
    // World.load restores the masonry edits separately. Never hit it again.
    for (const item of data) {
      const wall = walls.find(w => w.spec.id === item?.wall)
      if (wall && typeof item.driven === 'boolean' &&
        [item.x, item.y, item.z].every(Number.isFinite) && onFace(wall, item.x, item.y, item.z))
        this.add(wall, item)
    }
  }
}
