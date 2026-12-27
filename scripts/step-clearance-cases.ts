import assert from 'node:assert/strict'
import {blockedStep} from '../remake/step-clearance'
import {initialPlan,toLocal,type Solid} from '../remake/plan'

const floor={...initialPlan,walls:[]}
const deck:Solid={x:0,z:0,w:.54,d:.70,top:.78,platform:true}
const diagonal={...deck,yaw:Math.PI/4}
const post={x:.39,z:.32,w:.08,d:.08,top:.8}
const near=(x:number,y:number)=>assert.ok(Math.abs(x-y)<1e-8,x+' expected '+y)

export function stepClearanceCases(){
  // World bounds overlap but a local axis separates the corners. Check
  // both argument orders so neither pair of separating axes can be omitted.
  assert.equal(blockedStep(diagonal,floor,[post]),undefined)
  assert.equal(blockedStep(post,floor,[diagonal]),undefined)
  const corner={...post,z:.05}
  assert.ok(blockedStep(diagonal,floor,[corner]))
  assert.ok(blockedStep(corner,floor,[diagonal]))
  assert.equal(blockedStep(diagonal,floor,[corner],undefined,corner),undefined)
  assert.ok(blockedStep(diagonal,floor,[corner],undefined,{...corner}))
  assert.equal(blockedStep(deck,floor,[{...deck,top:.01}]),undefined)

  for(const yaw of [0,.53,-1.2,Math.PI/2,Math.PI]){
    const c=Math.cos(yaw),s=Math.sin(yaw)
    const world=(u:number,v:number)=>({x:.4+c*u+s*v,z:-.2-s*u+c*v})
    const box={...deck,...world(0,0),yaw}
    const obstacle={...post,...world(.27+.04+.036,0),yaw}
    assert.equal(blockedStep(box,floor,[obstacle]),undefined)
    assert.ok(blockedStep(box,floor,[{...obstacle,...world(.27+.04+.035,0)}]))
    assert.equal(blockedStep(box,floor,[],world(.27+.18,.35+.18)),undefined)
    const playerHit=blockedStep(box,floor,[],world(.27+.16,.35+.16))
    assert.ok(playerHit)
    near(playerHit.x,world(.27,.35).x)
    near(playerHit.z,world(.27,.35).z)

    const wall={...initialPlan.walls[0],...world(0,0),yaw}
    const plan={...floor,walls:[wall]}
    for(const side of [-1,1]){
      const at=(gap:number)=>({...box,...world(0,(side<0?-wall.depth:0)+side*(.35+gap))})
      assert.equal(blockedStep(at(.05),plan,[]),undefined)
      const marker=blockedStep(at(.049),plan,[])
      assert.ok(marker)
      const local=toLocal(wall,marker.x,marker.z)
      near(local.x,0)
      near(local.z,side<0?-wall.depth:0)
    }
  }

  const reach=(.27+.35)/Math.SQRT2
  for(const axis of ['x','z'] as const)for(const side of [-1,1]){
    const limit=axis==='x'?4.96:3.96
    const inside={...diagonal,[axis]:side*(limit-reach)}
    assert.equal(blockedStep(inside,floor,[]),undefined)
    const marker=blockedStep({...inside,[axis]:inside[axis]+side*.001},floor,[])
    assert.ok(marker)
    near(marker[axis],limit*side)
  }
  assert.ok(blockedStep({...deck,yaw:NaN},floor,[]))
  console.log('Rotated ladder footprint, both wall faces, player corners, floor bounds and obstruction markers passed.')
}
