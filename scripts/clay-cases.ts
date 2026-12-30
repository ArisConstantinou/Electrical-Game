import assert from 'node:assert/strict'
import {DoubleSide,Mesh,MeshBasicMaterial,Raycaster,Vector3} from 'three'
import {Bond,Surface,type Strike,type Loss} from '../remake/fracture'
import {forecast} from '../remake/impact.worker'

// Cast into the rendered jamb along each tube and around its rim. Test
// both the initial mesh and the fine mesh installed after a strike.
function jambCases(){
  const b=new Bond(1,1,.10,261)
  const material=new MeshBasicMaterial({side:DoubleSide})
  for(const fine of [false,true]){
    const surface=new Surface(b)
    for(let row=0;row<2;row++)for(let i=0;i<3;i++)surface.patch(row*b.across+i,fine)
    const mesh=new Mesh(surface.geometry(),material)
    for(const j of [5.3,13.7,22.3,30.7])for(const k of [4.35,11.65]){
      const at=new Vector3(-.4998,(j+b.shiftY(0,j))*b.dy,-k*b.dz+b.offset(0,j,k))
      const stop=new Raycaster(at,new Vector3(1,0,0)).intersectObject(mesh,false)[0]
      assert.ok(stop&&stop.distance>.29&&stop.distance<.32,'open tube must terminate in the first head joint')
      for(let n=0;n<48;n++){
        const a=n*Math.PI/24
        const hit=new Raycaster(at,new Vector3(0,Math.sin(a),Math.cos(a))).intersectObject(mesh,false)[0]
        assert.ok(hit&&hit.distance>.0165&&hit.distance<.0215,'partition bore is out of round')
      }
    }
    mesh.geometry.dispose()
  }
  const restored=new Bond(1,1,.1,261)
  restored.restore({columns:[[12*b.nx+5,b.perforated&~3]],fatigue:[],blows:4})
  assert.equal(restored.course,18)
  assert.equal(restored.solid(5,12)&3,0)
  assert.equal(restored.serialize().ch02,false)
  restored.restore(b.serialize())
  assert.equal(restored.course,36)
  assert.ok(!restored.mortar(12,17)&&!restored.mortar(12,18))
  // A staggered run used to leave one end of every other thermal
  // course open. Check the actual return between the internal webs.
  const outer=new Bond(1,1,.4,261)
  for(const fine of [false,true]){
    const surface=new Surface(outer)
    for(let row=0;row<4;row++)for(const col of [0,outer.across-1]){
      surface.patch(row*outer.across+col,fine)
    }
    const mesh=new Mesh(surface.geometry(),material)
    for(const dir of [-1,1])for(const j of [9,28,45,64])for(let k=2;k<outer.nz;k+=4){
      const at=new Vector3(-dir*.53,j*outer.dy,-k*outer.dz)
      const hit=new Raycaster(at,new Vector3(dir,0,0)).intersectObject(mesh,false)[0]
      assert.ok(hit&&Math.abs(hit.distance-.03)<.0001,'thermal reveal open between webs')
    }
    mesh.geometry.dispose()
  }
  material.dispose()
}

export function clayCases(){
  jambCases()
  for(const side of [-1,1])for(const head of ['poll','peen','flat'] as const){
    const b=new Bond(1,1,.4,261)
    const point=new Vector3(side*.5,.34,-.20)
    const strike={head,angle:0,back:side>0,side}
    for(let n=0;n<3;n++){
      const before=b.endDepth(side,point.y,point.z)
      point.x=side*(.5-before)
      const loss:Loss={crushed:[],detached:[]}
      const volume=b.hit(point,head==='peen'?.027:.04,head==='flat'?1:1.55,loss,undefined,strike)
      assert.ok(volume>0&&b.endDepth(side,point.y,point.z)>before,'strike must advance from the jamb')
      for(const key of [...loss.crushed,...loss.detached]){
        assert.ok((key&31)>8&&(key&31)<24,'end hit must spare both outer faces')
        assert.ok(Math.abs((key>>>5)%b.nx-(side>0?b.nx-1:0))<24,'end hit crossed the unit')
      }
    }
    const restored=new Bond(1,1,.4,261)
    restored.restore(JSON.parse(JSON.stringify(b.serialize())))
    assert.equal(restored.endDepth(side,point.y,point.z),b.endDepth(side,point.y,point.z))
  }
  for(const depth of [.1,.4])for(const back of [false,true]){
    function split(head:Strike['head'],r:number,e:number,angle=0){
      const w=new Bond(1,1,depth,261)
      const point=new Vector3(21.5*w.dx-.5,5*w.dy,w.offset(21,5,back?w.nz:0)-(back?depth:0))
      const strike={head,angle,back},loss:Loss={crushed:[],detached:[]}
      let volume=w.hit(point,r,e,loss,undefined,strike)
      if(head==='peen'||head==='poll')assert.ok(volume>0,'first hand blow must visibly chip clay')
      else assert.ok(w.fatigue.size)
      const saved=w.serialize(),copy=new Bond(1,1,depth,261)
      copy.restore(JSON.parse(JSON.stringify(saved)))
      for(let i=1;i<6&&!loss.detached.length;i++){
        volume+=w.hit(point,r,e,loss,undefined,strike)
        copy.hit(point,r,e,undefined,undefined,strike)
      }
      assert.deepEqual(copy.serialize(),w.serialize())
      const keys=[...loss.crushed,...loss.detached]
      assert.ok(loss.detached.length>0)
      assert.equal(new Set(keys).size,keys.length)
      assert.ok(Math.abs(volume-keys.length*w.dx*w.dy*w.dz)<1e-10)
      for(const key of keys){
        const layer=back?w.nz-1-(key&31):key&31
        assert.ok(layer<(w.upright?4:8),'one break cannot jump the factory void')
        assert.equal(w.solid((key>>>5)%w.nx,Math.floor((key>>>5)/w.nx))&(1<<(key&31)),0)
      }
      const span=(v:number[])=>Math.max(...v)-Math.min(...v)
      return {n:keys.length,x:span(keys.map(k=>(k>>>5)%w.nx)),y:span(keys.map(k=>Math.floor((k>>>5)/w.nx)))}
    }
    const peen=split('peen',.027,1.93),poll=split('poll',.042,1.52)
    const flat=split('flat',.038,1),turned=split('flat',.038,1,Math.PI/2)
    assert.ok(poll.n>peen.n&&flat.n>split('point',.014,1).n)
    assert.ok(turned.y>flat.y&&turned.x<flat.x)
    assert.ok(depth===.4?flat.y>flat.x:flat.x>flat.y)
  }
  const facade=new Bond(1,1,.4,261)
  assert.ok(facade.foam(35)&&facade.foam(36)&&!facade.foam(34))
  assert.ok(!new Bond(1,1,.1,261).foam(35))
  // A light tap can strip a thin bed without pulverising adjacent clay.
  function tap(j:number){
    const w=new Bond(1,1,.4,261)
    const p=new Vector3(21.5*w.dx-.5,j*w.dy,w.offset(21,j,0))
    const volume=w.hit(p,.006,1,undefined,undefined,{head:'point',angle:0,back:false})
    assert.equal(w.mortarVolume,0)
    return volume
  }
  assert.ok(tap(36)>0)
  assert.equal(tap(26),0)
  const b=new Bond(1,1,.4,261),point=new Vector3(21.5*b.dx-.5,5*b.dy,0)
  const strike:Strike={head:'flat',angle:Math.PI/2,back:false}
  for(let i=0;i<2;i++)b.hit(point,.038,1,undefined,undefined,strike)
  const data={id:1,field:b,point,radius:.038,variants:1,strike}
  let count=0
  forecast(structuredClone(data),result=>{
    b.hit(point,.038,1,undefined,undefined,strike)
    for(const patch of result.patches){
      assert.ok(b.patchState(patch.tile,patch.state))
      count++
    }
  })
  assert.ok(count)
  console.log('Spall: both faces, two hollow profiles, point, rotated blade, peen, poll, replay and worker patches passed.')
}
