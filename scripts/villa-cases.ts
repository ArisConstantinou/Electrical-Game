import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {Bond,Surface} from '../remake/fracture'
import {releaseCourses} from '../remake/bearing'
import {Physics} from '../remake/physics'
import {Masonry} from '../remake/masonry'
import {wallSeed} from '../remake/wall-sections'
import {Player,checkPlan} from '../remake/plan'
import {villaPlan,rooms,spans,stockRack,headerPlans} from '../remake/villa'
import {CrewPath} from '../remake/crew-path'
import {roomLayout,pickWall} from '../remake/plan-ink'

function headerCases(){
  const headers=headerPlans(villaPlan),space=new Physics(villaPlan,[],()=>0)
  assert.equal(headers.length,9)
  assert.equal(new Set([...villaPlan.walls,...headers.map(h=>h.spec)].map(w=>w.id)).size,35)
  for(const [index,{spec,base}] of headers.entries()){
    const s=spans[index]
    assert.ok(Math.abs(base+spec.height-s.top)<1e-8)
    const frame=space.frame(spec,base)
    const floor=frame.hit(new Vector3(0,-base+.03,.25),new Vector3(),.008,.01,-base+.04)
    assert.equal(floor,-base,'chips must fall to the slab below the lintel')
    assert.equal(frame.hit(new Vector3(0,.01,-spec.depth/2),new Vector3(),.008,.01,.03),0)
    const {width,height,depth,id}=spec
    const body=new Masonry(width,height,depth,wallSeed(id))
    try{
      body.contacts=frame
      for(const back of [false,true]){
        const x=back?-.13:.13,y=.137
        const original=body.contactDepth(x,y,back)
        let removed=0
        for(let i=0;i<8&&!removed;i++){
          const hit=new Vector3(x,y,back?original-depth:-original)
          removed+=body.hit(hit,.038,1,undefined,{head:'flat',back,angle:0})
        }
        assert.ok(removed>0,'unbreakable lintel infill '+id)
        const edits=JSON.parse(JSON.stringify(body.serialize()))
        assert.ok(edits.columns.length)
        body.restore(edits)
        assert.deepEqual(body.serialize(),edits)
      }
    }finally{body.dispose()}
  }
}

function supportCases(){
  for(const depth of [.1,.4]){
    const b=new Bond(.62,.85,depth,261)
    const slice=(y:number,x0:number,end:number,mask=b.full)=>{
      const crushed:number[]=[]
      for(let x=x0;x<end;x++){
        b.detach(x,y,mask)
        crushed.push((y*b.nx+x)*32)
      }
      return releaseCourses(b,{crushed,detached:[]})
    }
    const bed=b.course-1
    assert.equal(slice(bed,0,b.nx,1).length,0,'rear clay still carries a shallow chase')
    assert.equal(slice(bed,25,50).length,0,'half a staggered bed can still carry its brick')
    const pieces=slice(bed,50,75)
    assert.equal(pieces.length,1,'remove just the unseated centre brick')
    assert.ok(b.solid(0,bed+1)&&b.solid(30,2*b.course),'supported neighbours must remain')
    const g=new Surface(b).loose(pieces[0])
    assert.ok(g.groups.every(group=>group.count>0)&&Number.isFinite(g.boundingSphere?.radius))
    g.dispose()
    const released=[...slice(bed,0,25),...slice(bed,75,b.nx)]
    assert.ok(released.some(p=>p.y+p.h===b.ny),'loss of the remaining supports must reach the top')
    const saved=b.serialize(),copy=new Bond(.62,.85,depth,261)
    assert.ok(saved.emptyRuns?.length)
    copy.restore(JSON.parse(JSON.stringify(saved)))
    for(let x=0;x<b.nx;x++){
      assert.ok(copy.solid(x,0),'slab or lintel supports the base')
      for(let y=bed;y<b.ny;y++)assert.equal(copy.solid(x,y),0,'no floating clay after reload')
    }
  }
}

export function villaCases(){
  supportCases()
  headerCases()
  assert.equal(checkPlan(villaPlan),'')
  assert.equal(villaPlan.walls.filter(w=>w.depth===.4).length,17)
  assert.equal(villaPlan.walls.filter(w=>w.depth===.1).length,9)
  assert.equal(spans.filter(s=>!s.sill).length,5)
  const map=roomLayout(villaPlan,504,264)
  assert.equal(map.badges.length,villaPlan.walls.length)
  for(const b of map.badges)assert.equal(pickWall(map,b.x,b.y),b.id)
  const nav=new CrewPath(villaPlan,[{...stockRack,w:.2096,d:3,top:.0272,movable:true}])
  assert.ok(nav.open(1.32,-3),'second apprentice can kneel at the north box')
  for(const [name,x,z] of rooms){
    let a={x:0,z:0}
    for(let i=0;i<12&&Math.hypot(x-a.x,z-a.z)>.02;i++){
      const next=nav.waypoint(a,{x,z},[])
      assert.ok(next&&nav.clear(a,next,[]),name)
      a=next
    }
    assert.ok(Math.hypot(x-a.x,z-a.z)<.02,name)
  }
  for(const s of spans.filter(s=>!s.sill)){
    const p=new Player()
    p.x=s.x-(s.alongZ?.7:0);p.z=s.z-(s.alongZ?0:.7)
    p.yaw=s.alongZ?-Math.PI/2:Math.PI
    for(let i=0;i<28;i++)p.step(1/60,1,0,false,false,false,villaPlan,[],()=>0)
    assert.ok((s.alongZ?p.x-s.x:p.z-s.z)>.4,'blocked door '+s.wall)
  }
  const inner=new Bond(1,2.8,.1,123),outer=new Bond(1,2.575,.4,123)
  assert.equal(inner.solid(0,4),inner.perforated)
  assert.equal(inner.solid(0,8),inner.full)
  assert.equal(inner.solid(0,12),inner.perforated)
  assert.equal(outer.solid(4,4),outer.solid(4,27))
  assert.equal(outer.solid(6,4),outer.full)
  const x=4.5*outer.dx-.5,y=11.5*outer.dy
  for(let i=0;i<3;i++)outer.hit(new Vector3(x,y,-outer.depthAt(x,y)),.027,1.93)
  assert.ok(outer.depthAt(x,y)>.03&&outer.depthAt(x,y)<.4)
  assert.ok(outer.visibleAir(4,27)>0)
  const replay=new Bond(1,2.575,.4,123)
  replay.restore(JSON.parse(JSON.stringify(outer.serialize())))
  assert.equal(replay.depthAt(x,y),outer.depthAt(x,y))
  assert.equal(replay.visibleAir(4,27),outer.visibleAir(4,27))
  console.log('Villa: 26 walls, six destinations, five doors, map picks, vertical and horizontal air cells and strike replay passed.')
}
