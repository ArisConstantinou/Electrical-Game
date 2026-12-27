import assert from 'node:assert/strict'
import * as T from 'three'
import {cutBlock} from '../remake/clay-scrap'
import {shadeSupply,type Supply} from '../remake/dressing'
import {SlabShade} from '../remake/slab-shade'
import {makeStepFrame} from '../remake/step-frame'
import {release} from '../remake/site-kit'

const down=new T.Vector3(0,-1,0)
const probe=new T.Raycaster()

// A real ray from the hose should miss the patch. For this test use the
// unmodified triangle raycast to measure the opacity at the floor instead.
function sample(shadow:SlabShade,x:number,z:number){
  if(!shadow.visible)return 0
  shadow.updateWorldMatrix(true,false)
  const hits:T.Intersection[]=[]
  probe.set(new T.Vector3(x,1,z),down)
  T.Mesh.prototype.raycast.call(shadow,probe,hits)
  const {color,position}=shadow.geometry.attributes
  const p=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
  let max=0
  for(const hit of hits){
    const f=hit.face!
    assert.ok(Math.abs(hit.point.y-.00065)<.00001,'Contact lies flat on the screed')
    a.fromBufferAttribute(position,f.a);b.fromBufferAttribute(position,f.b);c.fromBufferAttribute(position,f.c)
    if(T.Triangle.getBarycoord(shadow.worldToLocal(hit.point),a,b,c,p))
      max=Math.max(max,p.x*color.getW(f.a)+p.y*color.getW(f.b)+p.z*color.getW(f.c))
  }
  return max
}

export function groundingCases(items:Supply[]){
  for(const {root,shadow} of items){
    assert.ok(shadow.visible&&shadow.count===1&&!shadow.material.depthWrite)
    assert.ok(shadow.geometry.drawRange.count<=shadow.geometry.index!.count)
    probe.set(new T.Vector3(root.position.x,1,root.position.z),down)
    assert.equal(probe.intersectObject(shadow).length,0)
  }
  const coil=items.find(s=>s.kind==='coil')!,centre=coil.root.position
  assert.equal(sample(coil.shadow,centre.x,centre.z),0,'Open coil centre')
  assert.ok(sample(coil.shadow,centre.x+.247,centre.z)>.5,'Shade beneath coil')
  const brick=items.find(s=>s.kind==='brick')!,{root,shadow}=brick
  const position=root.position.clone(),q=root.quaternion.clone()
  const publish=()=>{root.updateWorldMatrix(true,false);shadeSupply(brick)}
  root.position.set(0,brick.width/2,.27)
  root.rotation.set(0,.27,Math.PI/2,'YXZ')
  publish()
  assert.ok(sample(shadow,0,.27)>.5,'Contact after rolling onto side')
  assert.equal(sample(shadow,position.x,position.z),0,'Old position is clear')
  root.position.y+=.035
  publish()
  const partial=sample(shadow,0,.27)
  assert.ok(partial>.1&&partial<.5,'Lifting gives a gradual fade')
  root.position.y+=.30
  publish()
  assert.ok(!shadow.visible)
  root.position.copy(position);root.quaternion.copy(q);publish()

  const frame=makeStepFrame()
  frame.root.position.set(.35,0,-.7)
  frame.root.rotation.y=.716
  for(const t of [0,.38,1]){
    frame.open(t);frame.groundFeet()
    const shade=frame.root.children.find(o=>o instanceof SlabShade)!
    const feet=frame.root.children.filter(o=>o.name==='Self-levelling rubber soles')
    assert.equal(feet.length,2)
    for(const foot of feet)for(const x of [-.235,.235]){
      const p=foot.localToWorld(new T.Vector3(x,-.007,0))
      assert.ok(Math.abs(p.y)<.00001&&sample(shade,p.x,p.z)>.55,'Shade follows moving feet')
    }
    assert.ok(sample(shade,.35,-.7)<.2,'No opaque rectangle below platform')
  }
  frame.root.position.y=.4
  frame.groundFeet()
  assert.ok(!frame.root.children.find(o=>o instanceof SlabShade)!.visible,'No floating ladder shade')
  release(frame.root)

  const material=new T.MeshBasicMaterial({side:T.DoubleSide})
  for(const [cells,length] of [[5,.207],[4,.161],[3,.137]]){
    const {core,skin}=cutBlock(length,cells)
    const meshes=[core,skin].map(g=>new T.Mesh(g,material))
    for(const m of meshes){
      m.geometry.computeBoundingBox()
      const box=m.geometry.boundingBox!
      assert.ok(box.min.y>=0&&box.max.y<=.10101&&box.min.z>=-length/2-.00001&&box.max.z<=length/2+.00001)
    }
    for(let i=0;i<cells;i++)for(const y of [.028,.073]){
      const x=(i-(cells-1)/2)*.04
      probe.set(new T.Vector3(x,y,.4),new T.Vector3(0,0,-1))
      assert.equal(probe.intersectObjects(meshes).length,0,'Hollow bores are open at both ends')
      probe.ray.origin.x+=.020
      assert.ok(probe.intersectObjects(meshes).length>=2,'The dividing webs have two surfaces')
    }
    skin.dispose();core.dispose()
  }
  material.dispose()
  console.log('Slab shading passed for tipped stock, the open coil, all four folding soles and the hollow clay web geometry.')
}
