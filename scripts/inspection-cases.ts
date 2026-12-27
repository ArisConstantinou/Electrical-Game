import assert from 'node:assert/strict'
import * as T from 'three'
import {Inspection} from '../remake/inspection'
import {buildTool,previewLevel} from '../remake/tools'
import {tools} from '../remake/work'
import {checkToolFinish} from './site-finish-cases'

function checkVials(level:T.Group){
  for(const [name,x] of [['Spirit bubble',0],['Left plumb bubble',-.185],['Right plumb bubble',.185]] as const){
    const bubble=level.getObjectByName(name)!
    const mesh=bubble.children[0] as T.Mesh
    assert(mesh instanceof T.Mesh,name+' needs its own moving mesh')
    mesh.updateWorldMatrix(true,false)
    const p=new T.Vector3(),positions=mesh.geometry.attributes.position
    for(let i=0;i<positions.count;i++){
      p.fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld)
      const radius=x?Math.hypot(p.x-x,p.z-.018):Math.hypot(p.y,p.z-.018)
      assert(radius<(x?.008:.009)&&Math.abs(x?p.y:p.x)<(x?.0155:.0355),name+' left liquid')
    }
  }
}

export function inspectionCases(){
  const view=new Inspection()
  const captured=new Set<number>()
  const stage={
    setPointerCapture:(i:number)=>captured.add(i),hasPointerCapture:(i:number)=>captured.has(i),
    releasePointerCapture:(i:number)=>captured.delete(i),
    classList:{toggle(){},remove(){}},
    getBoundingClientRect:()=>({left:0,top:50,width:800,height:500})
  } as unknown as HTMLElement
  const fire=(type:string,pointerId:number,x:number,y:number,extra={})=>{
    const handler=(stage as any)['on'+type]
    handler({pointerId,clientX:x,clientY:y,button:0,preventDefault(){},...extra})
  }
  view.resize(800,500)
  view.bind(stage,()=>{})
  const doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const noop=()=>{}
  const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    const owner=new T.Group(),kit=new Set<T.Texture>()
    for(const [id] of tools){
      const tool=buildTool(id,false,owner),extent=new T.Box3().setFromObject(tool.root,true).getSize(new T.Vector3())
      checkToolFinish(id,tool.root,kit)
      assert.equal(kit.size,1,'Duplicate wear textures in the same rig')
      view.reset()
      const scale=view.diameter/extent.length()
      assert(scale>0&&Number.isFinite(scale))
      for(let i=0;i<24;i++){
        fire('pointerdown',1,400,300)
        fire('pointermove',1,456,300+(i%3)*15)
        fire('pointerup',1,456,300)
        view.constrain(extent,view.rotation)
        assert.equal(view.diameter/extent.length(),scale,id+' rescaled during rotation')
        assert(Math.abs(view.rotation.length()-1)<1e-8)
        if(id==='level'){
          previewLevel(tool.root,view.rotation)
          checkVials(tool.root)
        }
      }
      if(id==='level'){
        for(const angle of [-.9,-.05,0,.05,.9]){
          tool.action({tool:id,level:angle} as any,0)
          checkVials(tool.root)
          assert.equal(tool.root.getObjectByName('Spirit bubble')!.position.x,T.MathUtils.clamp(angle*.18,-.023,.023))
        }
      }
      const q=view.rotation.clone()
      assert(q.angleTo(new T.Quaternion())>.01)
      fire('pointerdown',1,370,310,{button:2})
      fire('pointermove',1,421,299)
      fire('pointerup',1,421,299)
      view.constrain(extent,q)
      assert.deepEqual(view.offset.toArray(),[51,-11])
      assert(q.equals(view.rotation),id+' rotated during pan')
      fire('wheel',1,500,350,{deltaY:-150,deltaMode:0})
      assert(view.zoom>1)
      assert(Math.abs((100-view.offset.x)/view.zoom-49)<1e-7)
      assert(Math.abs((50-view.offset.y)/view.zoom-61)<1e-7)
      view.reset()
      fire('pointerdown',3,300,300)
      fire('pointerdown',4,500,300)
      fire('pointermove',3,240,330)
      fire('pointermove',4,640,330)
      assert(Math.abs(view.zoom-2)<1e-8)
      assert(view.offset.distanceTo(new T.Vector2(40,30))<1e-6)
      fire('pointercancel',4,640,330)
      fire('lostpointercapture',4,640,330)
      fire('pointermove',3,265,330)
      assert(!view.rotation.equals(new T.Quaternion()))
      view.reset()
      assert.equal(view.zoom,1)
      assert.equal(view.offset.length(),0)
      assert(view.rotation.equals(new T.Quaternion()))
    }
  }finally{
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
  console.log('Inspection: '+tools.length+' tool finishes, crew batching, fixed orbit scale, mouse pan, anchored zoom, two touches, cancel, reset and all three sealed vials')
}
