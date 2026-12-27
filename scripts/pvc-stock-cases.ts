import assert from 'node:assert/strict'
import * as T from 'three'
import {FreePVC} from '../remake/free-pvc'
import {loosePipe} from '../remake/installation'
import {cutList,cutMessage,stockLength,sleeveHalf,type CutList} from '../remake/pvc-stock'
import {pipeZ} from '../remake/route'
import {buildTool} from '../remake/tools'
import type {Work} from '../remake/work'

const point=(x:number,y=0)=>new T.Vector3(x,y,pipeZ)
const near=(a:number,b:number,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<tolerance,a+' expected '+b)
function checkCuts(plan:CutList,total:number,count:number){
  near(plan.total,total)
  assert.equal(plan.cuts.length,count)
  assert.equal(plan.joints.length,count-1)
  let length=0
  for(const [i,piece] of plan.cuts.entries()){
    assert.ok(piece>0&&piece<=3+1e-8,'Invalid 3 m section')
    length+=piece
    if(i<count-1)near(length,plan.joints[i])
  }
  near(length,total)
  near(plan.offcut,3*count-total)
}

// Inspect real vertices, independent of the stored bill of materials. Each
// sleeve must straddle the join and leave the 16.5 mm bore unobstructed.
function sockets(group:T.Group,plan:CutList,origin:T.Vector3,straight=Infinity){
  const mesh=group.children.find(c=>c.userData.stock)
  assert.ok(mesh instanceof T.Mesh)
  assert.deepEqual(mesh.userData.stock,plan)
  const p=mesh.geometry.getAttribute('position')
  const sleeves=plan.joints.map(()=>({min:Infinity,max:-Infinity,bore:false}))
  assert.ok(mesh.geometry.getAttribute('normal').array.every(Number.isFinite))
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)-origin.x
    if(x>=straight)continue
    const radius=Math.hypot(p.getY(i)-origin.y,p.getZ(i)-origin.z)
    assert.ok(radius>.00824&&radius<.012,'Blocked bore or oversize coupling')
    const index=plan.joints.findIndex(at=>Math.abs(at-x)<sleeveHalf+.00001)
    if(radius>.01001)assert.ok(index>=0,'Socket outside cut')
    if(index<0)continue
    const seat=sleeves[index]
    const dx=x-plan.joints[index]
    if(radius>.011){
      seat.min=Math.min(seat.min,dx)
      seat.max=Math.max(seat.max,dx)
    }
    if(Math.abs(dx)<.003&&radius<.00826)seat.bore=true
  }
  for(const seat of sleeves){
    assert.ok(seat.min<-.023&&seat.max>.023,'Missing socket shoulder')
    assert.ok(seat.bore,'Missing bore through socket')
  }
}

export function pvcStockCases(){
  assert.equal(stockLength,3)
  for(const [length,pieces] of [[2.999,1],[3,1],[3.001,2],[6,2],[6.001,3],[7.36,3]]){
    const path=[point(0),point(length)]
    const plan=cutList(path)
    checkCuts(plan,length,pieces)
    assert.ok(plan.cuts.at(-1)!>=.115-1e-8,'Tiny terminal sliver')
    if(length===3||length===7.36)sockets(loosePipe(path,false),plan,path[0])
    if(length===7.36){
      assert.deepEqual(plan.joints,[3,6])
      assert.match(cutMessage(plan),/3000.*3000.*1360.*2 coupling/)
    }
  }

  // A 90 mm radius turn crosses the nominal 3 m saw cut. Keep the entire
  // coupling on the preceding straight, including after two save cycles.
  const path=Array.from({length:736},(_,i)=>point(-1.6+.004*i,.6))
  for(let i=1;i<=36;i++){
    const angle=Math.PI*i/72
    path.push(point(1.34+.09*Math.sin(angle),.69-.09*Math.cos(angle)))
  }
  for(let i=1;i<=120;i++)path.push(point(1.43,.69+.004*i))
  const plan=cutList(path)
  checkCuts(plan,2.94+36*.18*Math.sin(Math.PI/144)+.48,2)
  assert.ok(plan.joints[0]+sleeveHalf<=2.94,'Rigid sleeve overlaps bend')
  const root=new T.Group(),objects=new T.Group()
  root.add(objects)
  const wall={root,objects,spec:{id:4,width:4,height:2.8,depth:.2},body:{contactDepth:()=>.04}}
  const pvc=new FreePVC({world:{walls:[wall],plan:{}},outlets:[],boxes:{items:[],refresh(){}},
    fixings:{serialize:()=>[]}} as unknown as Work)
  const saved=[{id:4,back:false,xy:path.flatMap(p=>[p.x,p.y]),links:[null,null],pipeId:11,crew:true,secured:false}]
  for(let i=0;i<2;i++){
    pvc.restore(JSON.parse(JSON.stringify(i?pvc.save():saved)))
    assert.deepEqual(pvc.save(),saved)
    assert.equal(objects.children.length,1,'Duplicate installed conduit after reload')
    sockets(pvc.pipes[0].group,plan,path[0],2.939)
  }
  pvc.restore([])

  // The straight seat can be more than half a metre behind the nominal
  // cut. A long gradual bend still cannot take a rigid sleeve.
  const sweep=[point(0)]
  for(let i=0;i<=300;i++){
    const angle=i*.006
    sweep.push(point(2.35+.6*Math.sin(angle),.6*(1-Math.cos(angle))))
  }
  const longBend=cutList(sweep)
  checkCuts(longBend,2.35+300*1.2*Math.sin(.003),2)
  assert.ok(longBend.joints[0]+sleeveHalf<=2.35,'Socket fell on long curve instead of earlier straight')
  sockets(loosePipe(sweep,false),longBend,sweep[0],2.349)

  const {root:held,left,right,stock}=buildTool('pvc')
  assert.ok(stock&&left)
  const box=new T.Box3().setFromObject(held,true)
  near(box.min.x,-1.5,.0004)
  near(box.max.x,1.5,.0004)
  near(box.max.y-box.min.y,.020,.0001)
  near(box.min.z,0,.0001)
  for(const hand of [left,right]){
    near(hand.p.y,0)
    near(hand.p.z,.010)
    near(hand.thickness,.010)
  }
  assert.ok(left.p.x<0&&right.p.x>0)
  const p=new T.Vector3(),inside=new Set<number>()
  stock.traverse(child=>{
    if(!(child instanceof T.Mesh))return
    const pos=child.geometry.getAttribute('position')
    for(let i=0;i<pos.count;i++){
      p.fromBufferAttribute(pos,i).applyMatrix4(child.matrixWorld)
      const radius=Math.hypot(p.y,p.z-.010)
      assert.ok(radius>.00824&&radius<.0101,'Invalid held PVC bore')
      if(Math.abs(p.x)>1.49&&radius<.00826)inside.add(Math.sign(p.x))
    }
  })
  assert.equal(inside.size,2,'Both ends must be hollow')
  console.log('PVC stock passed 3 m cuts, sleeve geometry, bend clearance, two reloads and held dimensions.')
}
