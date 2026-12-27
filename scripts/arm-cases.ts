import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {WorkerRig} from '../remake/rig'
import {pencilRotation,writingTilt} from '../remake/clipboard-grip'
import {ClipboardTurn} from '../remake/clipboard-turn'
import {carryMotionCases} from './carry-motion-cases'
import {hammerFeedCases} from './hammer-feed-cases'
import {hammerEdgeCases} from './hammer-edge-cases'
import {playerShadowCases} from './player-shadow-cases'
import {cutterPoseCases} from './cutter-pose-cases'
import {walkingClearanceCases} from './walking-clearance-cases'
import {clearanceCases} from './clearance-cases'
import {HammerContact} from '../remake/contact'
import type {WorkingTool,ToolInput} from '../remake/tools'
import {tools} from '../remake/work'

// Decode the original skeleton, skin weights and geometry. No network, disk
// fixtures or image decoders are required to test the rig under Node.
const nodeModule=(name:string)=>import('node:'+name)
async function worker(){
  const {execFileSync}=await nodeModule('child_process')
  const glb=Uint8Array.from(execFileSync('git',['show','HEAD:public/assets/worker/worker.glb'],{maxBuffer:24<<20}))
  const length=new DataView(glb.buffer).getUint32(12,true)
  const json=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+length)))
  json.materials=json.materials.map(({name}:{name:string})=>({name}))
  delete json.images;delete json.textures
  const body=new TextEncoder().encode(JSON.stringify(json))
  if(body.length>length)throw Error('GLB metadata exceeds the original JSON chunk')
  glb.fill(32,20,20+length);glb.set(body,20)
  return new GLTFLoader().parseAsync(glb.buffer,'')
}

type Arm={upper:T.Bone,fore:T.Bone,hand:T.Bone,upperLength:number,foreLength:number,handNeutral:T.Quaternion,
  fingers:Map<string,{b:T.Bone}>}
type RigProbe={arms:Arm[],current:WorkingTool}
const v=()=>new T.Vector3()

export async function armCases(){
  const assert=await nodeModule('assert/strict')
  const source=await worker()
  const camera=new T.PerspectiveCamera(65,16/9,.025,120)
  const original=GLTFLoader.prototype.loadAsync
  const doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const noop=()=>{}
  const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
  let rig:WorkerRig|undefined
  try{
    // The thin screen-printed label on a tool has no bearing on its socket.
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    rig=new WorkerRig(camera)
    await rig.ready
    const probe=rig as unknown as RigProbe
    assert.equal(probe.arms.length,2)
    // A rolled glove can stay exactly on its socket while wrapping the
    // barrel backwards. Measure the actual bones in the operator's view.
    function checkGrinderGrip(item:WorkingTool){
      const arm=probe.arms[0]
      const centre=item.root.localToWorld(item.right.p.clone())
      const rear=v().set(0,0,1).transformDirection(item.root.matrixWorld)
      const right=v().set(0,1,0).transformDirection(camera.matrixWorld).cross(rear).normalize()
      const top=v().crossVectors(rear,right)
      const digit=(name:string)=>arm.fingers.get(name+'.R')!.b.getWorldPosition(v()).sub(centre)
      assert.ok(arm.hand.getWorldPosition(v()).sub(centre).dot(right)>.045,'Grinder wrist must approach from the right')
      assert.ok(digit('middle.02').dot(top)<-.012,'Grinder fingers must curl beneath the barrel')
      assert.ok(digit('middle.03').dot(right)<-.025,'Grinder fingertips must reach the left side')
      assert.ok(digit('thumb.03').dot(rear)<-.018,'Grinder thumb must point toward the disc')
    }
    const skins:T.SkinnedMesh[]=[]
    function checkSpringPitch(item:WorkingTool){
      // Recover the wire centre from opposite sides of each 12-sided
      // cross section. Compare like phases one winding apart, omitting caps.
      const coil=item.root.getObjectByName('Tempered steel · continuous round wire') as T.Mesh
      const pos=coil.geometry.getAttribute('position'),sides=12,perTurn=40,cap=4
      const centres:T.Vector3[]=[],opposite=v()
      let min=Infinity,max=0
      for(let i=cap;i<(pos.count-2)/sides-cap;i++){
        const centre=v().fromBufferAttribute(pos,i*sides)
          .lerp(opposite.fromBufferAttribute(pos,i*sides+sides/2),.5)
        if(centres.length>=perTurn){
          const gap=centre.distanceTo(centres[centres.length-perTurn])-.0027
          min=Math.min(min,gap);max=Math.max(max,gap)
        }
        centres.push(centre)
      }
      assert.ok(min>0&&max<.0008,'Spring overlaps or opens at crown')
    }
    rig.group.traverseVisible(o=>{if(o instanceof T.SkinnedMesh)skins.push(o)})
    assert.ok(skins.some(s=>!Array.isArray(s.material)&&s.material.name==='Scanned graphite work glove'))
    assert.ok(skins.some(s=>s.name.includes('sleeves')&&s.name.includes('cuffs')))
    const pos=v(),span=v()
    // Exercise the real glove skin, not just the wrist sockets. A fist can
    // have zero wrist drift while the thumb is nowhere near the pencil.
    const board=new T.Group(),edge=new T.Vector3(.13,-.078,0)
    const glove=skins.find(s=>!Array.isArray(s.material)&&s.material.name==='Scanned graphite work glove')!
    const {skinIndex,skinWeight}=glove.geometry.attributes
    const digits=new Map<T.Bone,string>()
    for(const [i,arm] of probe.arms.entries()){
      for(const [id,{b}] of arm.fingers)digits.set(b,(i?'L':'R')+id.split('.')[0])
    }
    const pads=Array.from(new Set(glove.geometry.index!.array),i=>{
      let j=0
      for(let k=1;k<4;k++)if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,j))j=k
      return {i,id:digits.get(glove.skeleton.bones[skinIndex.getComponent(i,j)])}
    })
    for(const [lift,x,y,z] of [[.5,-.105,.075,.014],[1,-.091,-.185,.019],[1,-.105,.075,.014],[1,-.04,.06,.002],
      [1,0,.06,.002],[1,.063,.06,.002],[1,.1,.12,.0006],[1,.08,-.13,.0006]]){
      const tip=new T.Vector3(x,y,z)
      board.position.set(.043*(1-lift),-.39*(1-lift),-.435+.048*(1-lift))
      board.rotation.set(-.096-.54*(1-lift),-.049-.19*(1-lift),-.025-.16*(1-lift))
      const tilt=writingTilt(new T.Quaternion(),x,.26)
      rig.holdClipboard(board,edge,tip,tilt)
      camera.updateMatrixWorld(true)
      glove.skeleton.update()
      board.updateMatrixWorld(true)
      const toPage=board.matrixWorld.clone().invert().multiply(glove.matrixWorld)
      const toPencil=tilt.clone().multiply(pencilRotation).invert()
      if(x>=0){
        const wrist=probe.arms[1].hand.getWorldPosition(v()).applyMatrix4(board.matrixWorld.clone().invert()).sub(tip)
        const eraser=v().set(0,.176,0).applyQuaternion(pencilRotation).applyQuaternion(tilt)
        assert.ok(wrist.x<-.09&&wrist.y<-.10,'Writing wrist must approach from below left')
        assert.ok(eraser.x<-.012,'Eraser crossed onto the supporting hand')
      }
      const lead=tip.clone().applyMatrix4(board.matrixWorld)
      const gap=new Map<string,number>()
      const contact=new Map<string,T.Vector3>()
      for(const {i,id} of pads){
        if(!id)continue
        const p=glove.getVertexPosition(i,pos).applyMatrix4(toPage)
        let d:number
        if(id[0]==='R'){
          if(p.x>edge.x-.004)continue
          d=id==='Rthumb'?p.z:-.0086-p.z
        }else{
          assert.ok(p.z>0,'Glove through paper')
          // Compare perspective-projected heights. A pad close to the eye
          // can hide the adjacent control even when physically below it.
          if(x>=0){
            const pad=span.copy(p).applyMatrix4(board.matrixWorld)
            assert.ok(pad.y/-pad.z<lead.y/-lead.z-.028,'Glove covers the active row')
          }
          p.sub(tip).applyQuaternion(toPencil)
          if(p.y<.021||p.y>.143)continue
          // Signed distance to the closest face of the hexagonal barrel.
          d=Math.max(Math.abs(p.x),.5*Math.abs(p.x)+Math.sqrt(.75)*Math.abs(p.z))-.006*Math.sqrt(.75)
          if(d<(gap.get(id)??Infinity))contact.set(id,p.clone())
        }
        gap.set(id,Math.min(gap.get(id)??Infinity,d))
      }
      for(const id of ['Rthumb','Rindex','Rmiddle','Rring','Rlittle','Lthumb','Lindex','Lmiddle']){
        assert.ok(Math.abs(gap.get(id)??Infinity)<.001,'Clipboard contact '+id)
      }
      // Touching the shaft alone allows all three pads to be on one side,
      // or to slide back to the eraser. Check the actual pinching faces.
      assert.ok(contact.get('Lthumb')!.x<-.004&&contact.get('Lindex')!.x>.004,'Pencil pinch')
      assert.ok(Math.abs(contact.get('Lthumb')!.y-contact.get('Lindex')!.y)<.024,'Thumb too far behind writing grip')
      assert.ok(contact.get('Lmiddle')!.z<-.004,'Middle finger must cradle the opposite face')
      for(const id of ['Lindex','Lmiddle'])assert.ok(contact.get(id)!.y<.070,'Writing grip near the point')
      for(const arm of probe.arms){
        assert.ok(arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize().angleTo(new T.Quaternion())<.37,'Clipboard wrist')
      }
    }
    console.log('Clipboard grip, pencil contact and button visibility passed from the centre to the right edge.')
    // Measure both sides of the actual curled mesh, using the glove skin
    // with the lead still between the same three fingers as during writing.
    const turn=new ClipboardTurn(board,new T.MeshStandardMaterial(),new T.CanvasTexture())
    const leaf=turn as unknown as {time:number,forward:boolean,crop:T.Vector4,shape:T.PlaneGeometry}
    const verts=leaf.shape.attributes.position
    const stride=leaf.shape.parameters.widthSegments+1
    const toPage=board.matrixWorld.clone().invert().multiply(glove.matrixWorld)
    for(const [w,h,inset,top,bottom] of [[516,680,15,62,17],[352,678,9,43,12],[474,344,9,26,11]]){
      const scale=.26/Math.max(w,h*.72,360)
      leaf.crop.set(inset/w,bottom/h,1-inset/w,1-top/h)
      for(const forward of [true,false]){
        leaf.time=0;leaf.forward=forward
        let held=0,lo=Infinity,hi=-Infinity
        while(turn.active){
          turn.update(1/30,w*scale,h*scale)
          if(turn.pinch<1)continue
          const margin=turn.contact
          held++;lo=Math.min(lo,margin.y);hi=Math.max(hi,margin.y)
          let k=stride
          while(k+stride<verts.count&&!pos.fromBufferAttribute(verts,k).equals(margin))k+=stride
          assert.ok(k+stride<verts.count,'Grasp follows a real edge vertex')
          const normal=v().fromBufferAttribute(verts,k+stride).sub(span.fromBufferAttribute(verts,k-stride))
            .cross(span.set(1,0,0)).normalize()
          rig.holdClipboard(board,edge,turn.anchor,turn.tilt,turn.extend,turn.pinch)
          camera.updateMatrixWorld(true);glove.skeleton.update()
          const inv=turn.tilt.clone().multiply(pencilRotation).invert()
          const gaps=new Map<string,number>()
          let front=Infinity,back=Infinity
          for(const {i,id} of pads){
            if(!id?.startsWith('L'))continue
            const p=glove.getVertexPosition(i,pos).applyMatrix4(toPage)
            if(Math.abs(p.x)<w*scale/2&&Math.abs(p.y)<h*scale/2)assert.ok(p.z>0,'Glove intersects backing')
            if(p.x>=margin.x){
              const distance=span.subVectors(p,margin).dot(normal)
              if(id==='Lmiddle')front=Math.min(front,distance)
              if(id==='Lring')back=Math.min(back,-distance)
            }
            p.sub(turn.anchor).applyQuaternion(inv)
            if(p.y<.021||p.y>.143)continue
            const d=Math.max(Math.abs(p.x),.5*Math.abs(p.x)+Math.sqrt(.75)*Math.abs(p.z))-.006*Math.sqrt(.75)
            gaps.set(id,Math.min(gaps.get(id)??Infinity,d))
          }
          assert.ok(Math.max(Math.abs(front),Math.abs(back))<.0007,'Glove lost the turning sheet')
          for(const digit of ['Lthumb','Lindex','Lmiddle'])
            assert.ok(Math.abs(gaps.get(digit)??Infinity)<.001,'Pencil slipped during turn '+digit)
        }
        assert.ok(held>=6&&hi-lo>h*scale*.43,'Turn must carry the edge across the board')
      }
    }
    console.log('Clipboard turns kept both finger pads on the sheet and all three pencil contacts.')
    // Measure the scanned pads against the current wire or pipe radius.
    const checkTube=(item:WorkingTool,side:'R'|'L')=>{
      const grip=(side==='R'?item.right:item.left)!
      const frame=item.root.matrixWorld.clone().multiply(new T.Matrix4().compose(grip.p,grip.q,v().setScalar(1)))
      frame.invert().multiply(glove.matrixWorld)
      const gaps=new Map<string,number>()
      glove.skeleton.update()
      for(const {i,id} of pads){
        if(!id?.startsWith(side))continue
        glove.getVertexPosition(i,pos).applyMatrix4(frame)
        const radius=Math.hypot(pos.x,pos.z)
        gaps.set(id,Math.min(radius,gaps.get(id)??Infinity))
      }
      assert.equal(gaps.size,5)
      for(const [id,d] of gaps)assert.ok(Math.abs(d-grip.thickness)<.0015,id+' missed tube grip '+d)
    }
    for(let choice=0;choice<3;choice++){
      const input:ToolInput={tool:'cutter',distance:Infinity,moving:0,crouch:0,use:false,time:1,
        pulse:0,charge:0,grounded:true,tilt:0,roll:0}
      rig.update(.3,input)
      assert.equal(rig.pipeMotion.choice,2,'Cutter should default to Low brace')
      rig.pipeMotion.choice=choice;rig.update(.3,input)
      camera.updateMatrixWorld(true)
      const cutter=probe.current
      const blade=cutter.root.getObjectByName('Blade pivot')!
      const stock=cutter.root.getObjectByName('PVC-U · held length')!
      const tip=cutter.root.getObjectByName('PVC-U · offcut')!
      let snips=0
      rig.pipeMotion.onSnip=()=>{snips++}
      const checkBareCutter=()=>{
        assert.ok(!cutter.left&&!stock.visible&&!tip.visible,'Only the right hand and cutter belong in idle')
        camera.updateMatrixWorld(true)
        const wrist=probe.arms[1].hand.getWorldPosition(v()).project(camera)
        assert.ok(wrist.y<-1,'Free hand must stay below the cutter view')
      }
      checkBareCutter()
      assert.ok(!rig.prepareTool('cutter').left,'Case should show bare shears')
      rig.update(.05,{...input,use:true})
      assert.ok(blade.rotation.z>.4,'Empty squeeze should not cut')
      checkBareCutter()
      rig.update(.01,{...input,cutPipe:true})
      for(let f=1;f<=40;f++){
        rig.update(1/60,input)
        camera.updateMatrixWorld(true)
        assert.ok(cutter.left&&stock.visible&&tip.visible,'A confirmed tap should finish after release')
        const axis=v().set(0,1,0).applyQuaternion(cutter.left!.q)
        const offset=v().subVectors(stock.position,cutter.left!.p)
        assert.ok(axis.dot(offset)>.1&&offset.cross(axis).length()<1e-6,'Left glove left the stock')
        if(f===9||f===18||f===29)checkTube(cutter,'L')
        if(f<=15)assert.ok(blade.rotation.z>.5,'Blade closed during feed')
        if(f>=15&&f<=22){
          assert.equal(snips,0,'Cut sound played before separation')
          assert.ok(stock.position.distanceTo(cutter.end)<1e-6,'Cut missed the jaw seat')
          assert.ok(stock.position.equals(tip.position),'Offcut broke free too early')
        }
        if(f===25){
          assert.equal(snips,1)
          assert.ok(blade.rotation.z<.001,'Stroke must fully close the blade')
          assert.ok(stock.position.distanceTo(tip.position)>.009,'Offcut should separate')
          assert.ok(!rig.prepareTool('cutter').root.getObjectByName(stock.name),'Toolbox inherited a live cut')
        }
        for(const arm of probe.arms){
          const angle=arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize().angleTo(new T.Quaternion())
          assert.ok(T.MathUtils.radToDeg(angle)<40,'Wrist strain in cutter pose '+choice)
        }
      }
      rig.update(.15,{...input,use:true})
      checkBareCutter()
      rig.update(.15,input)
      assert.ok(blade.rotation.z>.5)
      checkBareCutter()
      assert.equal(snips,1,'Empty or held input repeated the cut sound')
      rig.update(.01,{...input,cutPipe:true});rig.update(.09,input)
      input.tool='spring'
      rig.update(.3,input);rig.pipeMotion.choice=choice;rig.update(.3,input)
      assert.ok(!stock.visible&&!tip.visible&&!cutter.left,'Tool swap left the previous cut active')
      assert.equal(snips,1,'Interrupted cut left a pending sound')
      rig.pipeMotion.onSnip=undefined
      const spring=probe.current
      const tube=spring.root.getObjectByName('PVC-U · 400 mm spring bend') as T.Mesh
      const coil=spring.root.getObjectByName('Tempered steel · continuous round wire') as T.Mesh
      const winding=coil.geometry.getAttribute('position')
      const middle=Math.floor(winding.count/2),rest=winding.getY(middle)
      const checkLoad=(loaded:boolean)=>{
        assert.equal(tube.visible,loaded)
        assert.equal(coil.visible,!loaded)
        for(const g of [spring.left!,spring.right])assert.equal(g.thickness,loaded?.010:.00785)
      }
      const vertices=tube.geometry.getAttribute('position')
      let apex=-1
      for(const bendPipe of [0,.5,1]){
        rig.update(.2,{...input,bendPipe})
        checkLoad(bendPipe>0)
        camera.updateMatrixWorld(true)
        checkTube(spring,'L');checkTube(spring,'R')
        const y=bendPipe?vertices.getY(36*49+24):0
        assert.ok(y>apex+.025,'Pipe did not rise with hands')
        apex=y
        for(const g of [spring.right,spring.left!]){
          const tangent=v().set(0,1,0).applyQuaternion(g.q)
          assert.ok(Math.abs(tangent.y-Math.sin(bendPipe*Math.PI/4))<1e-5,'Grip lost pipe tangent')
        }
        for(const arm of probe.arms){
          const angle=arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize().angleTo(new T.Quaternion())
          assert.ok(T.MathUtils.radToDeg(angle)<40,'Wrist strain in spring pose '+choice)
        }
      }
      assert.ok(Math.abs(apex-.06888)<.0001)
      rig.update(1/60,input)
      checkLoad(false)
      assert.ok(winding.getY(middle)>rest+.045,'Bare spring should relax from the bend')
      checkSpringPitch(spring)
      rig.update(1,input)
      assert.equal(winding.getY(middle),rest)
      rig.update(.3,{...input,use:true})
      checkLoad(false)
      assert.ok(winding.getY(middle)>rest+.015,'Only the wire should flex in open air')
      checkSpringPitch(spring)
    }
    console.log('Three cutter grips passed bare carry, feed, glove contact, cut, separation and recovery. Spring passed wire and PVC contact, 90 degree bend, release and dry flex.')
    let probes=0,frames=0,drift=0
    const angles:string[]=[]
    for(const [id] of tools){
      const offset:T.Vector3[]=[],peak=[0,0]
      const contactPose=new HammerContact()
      const last=id==='shovel'?175:104
      for(let f=0;f<last;f++){
        // Settle the swap, then carry, squeeze, swing and recover. Only
        // inspect the new sockets once they belong to the requested tool.
        const use=f>=38&&f<last-12
        const reach=id==='shovel'?1.26:id==='hammer'?.98:.59
        const t=(f-47)/60
        const input:ToolInput={
          tool:id,distance:use?reach:2,time:f/60,stride:f*.091,moving:f>=28&&f<37?.65:0,crouch:use?.42:0,
          use,pulse:f===42?1:0,charge:use?.53:0,grounded:true,tilt:0,roll:0,
          sand:id==='shovel'&&f>=38&&f<106,loaded:use,windup:.51,flick:use&&t>=0&&t<.56?t:-1,level:.025,
          seat:use?{progress:Math.min(1,(f-38)/21),roll:.54}:undefined
        }
        if(id==='hammer'){
          contactPose.solve(camera,[],null,1/60,use,.05,false,0,0,use?{distance:reach,normal:new T.Vector3(0,0,1)}:null)
          input.contactPose=contactPose
        }
        rig.update(1/60,input)
        camera.updateMatrixWorld(true)
        if(f<26)continue
        const item=probe.current
        assert.equal(item.root.name,'Operator / '+id)
        if(id==='spring'&&f===26)checkSpringPitch(rig.prepareTool('spring'))
        if(id==='cutter'&&f===26){
          const jaw=rig.tipWorld(v()),grip=item.root.localToWorld(item.right.p.clone())
          assert.ok(grip.z-jaw.z>.060,'Cutter must point forward')
          // A horizontal grip has almost no projected height. Measure
          // its full span in screen units, including the aspect ratio.
          const span=jaw.project(camera).sub(grip.project(camera))
          assert.ok(Math.hypot(span.x*camera.aspect,span.y)>.38,'Cutter too small in hand')
        }
        if(id==='grinder')checkGrinderGrip(item)
        for(const [i,a] of probe.arms.entries()){
          const elbow=a.fore.getWorldPosition(v()),wrist=a.hand.getWorldPosition(v())
          assert.ok(Math.abs(a.upper.getWorldPosition(v()).distanceTo(elbow)-a.upperLength)<.00001,id+' upper length')
          assert.ok(Math.abs(elbow.distanceTo(wrist)-a.foreLength)<.00001,id+' forearm length')
          const grip=i?item.left:item.right
          if(!grip)continue
          const anchor=item.root.localToWorld(grip.p.clone())
          const local=a.hand.worldToLocal(anchor)
          assert.ok(local.length()>.04&&local.length()<.155,id+' missed handle')
          offset[i]??=local
          const shift=offset[i].distanceTo(local)
          drift=Math.max(shift,drift)
          assert.ok(shift<.012,id+' slipped by '+Math.round(shift*1000)+' mm')
          const bend=T.MathUtils.radToDeg(new T.Quaternion().identity().angleTo(a.hand.quaternion.clone().multiply(a.handNeutral).normalize()))
          peak[+use]=Math.max(peak[+use],bend)
        }
        if(id==='shovel'){
          assert.ok(item.left)
          const mound=item.root.getObjectByName('Shovel · sand load')
          if(f===30||f===100||f===165)assert.equal(mound?.visible,f===100,'Shovel load sequence')
          const gap=span.subVectors(item.right.p,item.left!.p).length()
          assert.ok(gap>.28&&gap<.65,'D bar and shaft placement')
          const wrists=probe.arms.map(a=>a.hand.getWorldPosition(v()))
          assert.ok(wrists[0].distanceTo(wrists[1])>.19,'Shovel wrist separation')
        }
        for(const skin of skins){
          for(const bone of skin.skeleton.bones)assert.ok(bone.matrixWorld.elements.every(Number.isFinite),id+' bone')
          const count=skin.geometry.getAttribute('position').count
          // Sample every vertex once at rest, then stagger the sampling
          // through the entire motion to cover the actual blend weights.
          const stride=f===26?1:197
          for(let index=f%stride;index<count;index+=stride){
            skin.getVertexPosition(index,pos)
            assert.ok(Number.isFinite(pos.lengthSq()),id+' deformed skin')
            probes++
          }
        }
        frames++
      }
      assert.ok(Math.max(...peak)<40,id+' excessive wrist deflection in carry or use')
      angles.push(id+' '+peak.map(Math.round).join('/'))
    }
    // Sweep the narrow working distances and both orientations of a
    // vertical conduit. Measure the actual bones after the final solve.
    let tight=0
    for(const id of ['pvc','hammer','grinder','shovel','box','level','cutter']){
      for(const d of [.29,.42,.49,.56,.63,.74,.91,1.1]){
        for(const slope of id==='pvc'?[-Math.PI/2,-1,-.8,0,.92,Math.PI/2]:[0]){
          const contactPose=new HammerContact()
          contactPose.solve(camera,[],null,.6,true,.05,false,0,0,{distance:d,normal:new T.Vector3(0,0,1)})
          const s={tool:id,distance:d,wallDistance:d,time:1,moving:0,crouch:0,use:true,pulse:0,
            charge:0,grounded:true,tilt:0,roll:0,gang:2 as const,seat:{progress:.54,roll:slope},contactPose}
          rig.update(.3,s);rig.update(.3,s)
          camera.updateMatrixWorld(true)
          const item=probe.current
          assert.equal(item.root.name,'Operator / '+id)
          if(id==='cutter'&&d<=.675){
            assert.ok(rig.tipWorld(v()).distanceTo(v().set(0,0,-d))<.001,'Cutter seat missed aim')
          }
          if(id==='grinder')checkGrinderGrip(item)
          for(const [i,a] of probe.arms.entries()){
            const grip=i?item.left:item.right
            if(!grip)continue
            const bend=T.MathUtils.radToDeg(new T.Quaternion().angleTo(a.hand.quaternion.clone().multiply(a.handNeutral).normalize()))
            assert.ok(bend<45,id+' at '+d+' m · '+Math.round(bend)+'°')
            const anchor=item.root.localToWorld(grip.p.clone())
            const wrist=a.hand.getWorldPosition(v())
            assert.ok(wrist.distanceTo(anchor)<.155,id+' missed handle near wall')
          }
          if(id==='shovel'){
            const tip=item.root.localToWorld(v())
            assert.ok(-tip.z<d,'Shovel tip passed through wall')
          }
          tight++
        }
      }
      if(id==='grinder'){
        camera.rotation.x=T.MathUtils.degToRad(-52)
        camera.updateMatrixWorld(true)
        const s={tool:id,distance:.64,wallDistance:.64,time:2,moving:0,crouch:.4,use:true,pulse:0,
          charge:0,grounded:true,tilt:0,roll:0}
        rig.update(.3,s)
        camera.updateMatrixWorld(true)
        checkGrinderGrip(probe.current)
        camera.rotation.x=0
        camera.updateMatrixWorld(true)
      }
    }
    // Drive the equipped model from a real rotated camera instead of
    // testing only a straight-on slab. Use both signs at each elevation.
    let angled=0,peakHammer=0
    const contactPose=new HammerContact()
    for(const d of [.26,.42,.53,.74,.96,1.15]){
      for(const azimuth of [-60,-32,-5,0,5,32,60])for(const elevation of [-60,-32,-5,0,5,32,60]){
        camera.rotation.set(T.MathUtils.degToRad(elevation),-T.MathUtils.degToRad(azimuth),0,'YXZ')
        camera.updateMatrixWorld(true)
        const normal=new T.Vector3(0,0,1).transformDirection(camera.matrixWorldInverse)
        if(normal.z*d<.242)continue
        const roll=angled%4*Math.PI/4
        contactPose.solve(camera,[],null,.25,true,.05,false,roll,0,{distance:d,normal})
        const s={tool:'hammer',distance:d,wallDistance:d,time:1,moving:0,crouch:0,use:true,pulse:1,
          charge:0,grounded:true,tilt:0,roll,contactPose}
        rig.update(.3,s)
        camera.updateMatrixWorld(true)
        const hammer=probe.current
        assert.equal(hammer.root.name,'Operator / hammer')
        const shaft=new T.Vector3(0,0,-1).transformDirection(hammer.root.matrixWorld)
        if(azimuth)assert.ok(shaft.x*azimuth>0,'Installed hammer yaw reversed')
        if(elevation)assert.ok(shaft.y*elevation>0,'Installed hammer pitch reversed')
        for(const [i,arm] of probe.arms.entries()){
          const handle=i?hammer.left!:hammer.right
          const hand=arm.hand.getWorldPosition(v())
          assert.ok(hand.distanceTo(hammer.root.localToWorld(handle.p.clone()))<.155,'Lost hammer grip')
          const bend=T.MathUtils.radToDeg(new T.Quaternion().angleTo(arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize()))
          assert.ok(bend<45,'Hammer wrist '+[d,azimuth,elevation,bend])
          peakHammer=Math.max(peakHammer,bend)
        }
        angled++
      }
    }
    // A perfectly aligned grip can still expose the open shoulder end
    // of the shirt. Project the real rim vertices using the view shader.
    const sleeves=skins.find(s=>s.name.includes('sleeves'))!
    const uv=sleeves.geometry.getAttribute('uv'),rim:number[]=[]
    for(let i=0;i<uv.count;i++)if(uv.getY(i)>.5099)rim.push(i)
    assert.ok(rim.length>20)
    const framing=rig as unknown as {parallax:{value:T.Vector3},eyeAdvance:{value:number}}
    const root=new T.Group(),local=v().set(0,1.4,0)
    const wall={root,spec:{width:5,height:3,depth:.20},body:{contactDepth:()=>0}} as unknown as import('../remake/world').Wall
    let checks=0
    for(const yaw of [-65,-45,-25,0,25,45,65])for(const pitch of [-65,-45,-25,0,25,45,65]){
      for(const d of [.235,.28,.35,.45,.65,.85,1.05,1.18,1.29,1.37,1.56,2]){
        camera.rotation.set(T.MathUtils.degToRad(pitch),-T.MathUtils.degToRad(yaw),0,'YXZ')
        const ray=camera.getWorldDirection(v())
        if(Math.abs(ray.z)*d<.235)continue
        camera.position.copy(local).addScaledVector(ray,-d)
        camera.updateMatrixWorld(true)
        const hit={wall,world:local,local,distance:d,back:false}
        contactPose.solve(camera,[wall],hit,1,false,.05,false,0,0)
        rig.update(.10,{tool:'hammer',distance:d,time:1,grounded:true,moving:0,crouch:0,use:false,
          pulse:0,charge:0,tilt:0,roll:0,contactPose})
        camera.updateMatrixWorld(true)
        const mv=camera.matrixWorldInverse.clone().multiply(sleeves.matrixWorld)
        const eye=framing.parallax.value,e=camera.projectionMatrix.elements
        for(const i of rim){
          sleeves.getVertexPosition(i,pos).applyMatrix4(mv)
          const shift=framing.eyeAdvance.value
          if(-pos.z-shift<camera.near*(1+shift/eye.z))continue
          const depth=(-pos.z-shift)*(1+.85*Math.max(0,shift))
          const x=(pos.x+eye.x*(pos.z-eye.z))*e[0]/depth
          const y=(pos.y+eye.y*(pos.z-eye.z))*e[5]/depth
          assert.ok(Math.max(Math.abs(x),Math.abs(y))>1.01,'Visible shoulder seam '+[d,yaw,pitch,x,y])
        }
        checks++
      }
    }
    clearanceCases(rig,camera)
    hammerEdgeCases(rig,camera)
    walkingClearanceCases(rig,camera)
    cutterPoseCases(rig,camera)
    playerShadowCases(rig,camera)
    carryMotionCases(rig,camera)
    // Masonry uses its headless material path. The canvas stub above is
    // only for sewing the gloves and tool decals.
    const canvas=Object.getOwnPropertyDescriptor(globalThis,'document')!
    Reflect.deleteProperty(globalThis,'document')
    try{hammerFeedCases(rig,camera)}finally{Object.defineProperty(globalThis,'document',canvas)}
    // Exercise the playable ladder with the actual scanned arms, workwear
    // and boots. Check the sockets throughout each hinge motion.
    const {Ladder}=await import('../remake/ladder')
    const {Player,initialPlan}=await import('../remake/plan')
    const {stepGrip}=await import('../remake/step-frame')
    const player=new Player(),scene=new T.Scene()
    const frame=new Ladder({player,scene,camera,rig,plan:{...initialPlan,walls:[]},
      site:{solids:[]},crew:{setPlatform:()=>{},canPlacePlatform:()=>true}} as unknown as import('../remake/world').World)
    const fixture=frame as unknown as {model:T.Group,spread:number,grasp:number,progress:number}
    let locks=0,bends=0,peak=0,seams=0,maxReach=0,feet=0
    const ms=new T.Matrix4(),target=v(),q=new T.Quaternion()
    const positions=new Set<number>()
    for(const angle of [0,Math.PI/2,Math.PI,-Math.PI/2])for(const tilt of [-.35,-1.03,-1.50]){
      player.reset(initialPlan)
      player.yaw=angle
      player.x=.70*Math.sin(angle);player.z=.70*Math.cos(angle)
      frame.reset({x:0,z:0,carrying:false,across:Math.abs(Math.sin(angle))>.5})
      for(const kind of ['fold','set','up','down']){
        if(kind!=='up')frame.toggle(kind==='set')
        for(let i=0;i<94;i++){
          frame.advance(1/30,kind==='up'?1:0,0,i===0&&kind==='up',false)
          if(!frame.busy)break
          camera.position.set(player.x,player.eye,player.z)
          camera.rotation.set(tilt,angle,0,'YXZ')
          camera.updateMatrixWorld()
          frame.update(1/30)
          camera.updateMatrixWorld()
          scene.updateMatrixWorld()
          assert.equal(probe.current.root.visible,false,'Active tool visible while handling ladder')
          if(frame.phase==='carry'&&kind==='fold')break
          if(i%3!==0)continue
          ms.multiplyMatrices(camera.matrixWorldInverse,sleeves.matrixWorld)
          for(const j of rim){
            sleeves.getVertexPosition(j,pos).applyMatrix4(ms)
            if(pos.z>=-camera.near)continue
            if(Math.abs(pos.x*camera.projectionMatrix.elements[0])<-pos.z&&Math.abs(pos.y*camera.projectionMatrix.elements[5])<-pos.z){seams++;break}
          }
          if(fixture.grasp>.995){
            for(const [j,arm] of probe.arms.entries()){
              stepGrip(fixture.spread,j===0?1:-1,1,target).applyMatrix4(fixture.model.matrixWorld)
              const miss=arm.hand.getWorldPosition(pos).distanceTo(target)
              const bend=T.MathUtils.radToDeg(q.identity().angleTo(arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize()))
              maxReach=Math.max(maxReach,miss)
              peak=Math.max(peak,bend)
              if(bend>45)bends++
              locks++
            }
          }
          if(rig.boots?.root.visible){
            const legs=rig.boots as unknown as {left:{boot:T.Bone,bounds:T.Box3},right:{boot:T.Bone,bounds:T.Box3}}
            const heights=[legs.left,legs.right].map(leg=>leg.boot.position.y+leg.boot.scale.y*leg.bounds.min.y)
            const errors=heights.map(y=>Math.min(...[0,.19,.38,.57,.78].map(h=>Math.abs(h-y))))
            assert.ok(Math.min(...errors)<.00001,'Both soles left the steps')
            for(let f=0;f<2;f++)if(errors[f]<.00001)positions.add(Math.round(1000*heights[f]))
            feet++
          }
        }
        assert.equal(frame.phase,kind==='fold'?'carry':'open')
      }
    }
    assert.equal(positions.size,5)
    assert.ok(feet>500&&locks>500)
    assert.equal(seams,0,'Exposed sleeve end on ladder')
    assert.ok(maxReach<.12,'Palm lost ladder rail')
    assert.equal(bends,0,'Ladder wrist exceeded 45 degrees')
    console.log('Ladder', {locks,maxReach,bends,peak,seams,feet})

    // Keep the player's view independent of the bearing. The old aligned
    // climb cases could never see two wrists reaching for the far side.
    let turns=0,contacts=0,largestStep=0
    const lastWrist=[v(),v()]
    for(const angle of [15,35,40,45,75,90,105,135,180,225,270,315])for(const tilt of [-.5,-.88,-1.03,-1.48]){
      player.reset(initialPlan)
      player.x=player.yaw=player.z=0
      player.pitch=tilt
      camera.aspect=tilt===-1.03?987/743:21/9
      camera.updateProjectionMatrix()
      frame.reset({x:0,z:0,carrying:true,across:false})
      frame.toggle()
      frame.rotate(angle)
      assert.equal(frame.degrees,angle)
      assert.equal(frame.blocked,false)
      for(const action of ['set','fold']){
        frame.toggle()
        assert.equal(frame.phase,action)
        for(let i=0;i<90;i++){
          frame.advance(1/30,0,0,false,false)
          if(!frame.busy)break
          camera.position.set(player.x,player.eye,player.z)
          camera.rotation.set(player.pitch,player.yaw,0,'YXZ')
          camera.updateMatrixWorld()
          frame.update(1/30)
          camera.updateMatrixWorld()
          scene.updateMatrixWorld()
          ms.multiplyMatrices(camera.matrixWorldInverse,sleeves.matrixWorld)
          for(const j of rim){
            sleeves.getVertexPosition(j,pos).applyMatrix4(ms)
            if(pos.z>=-camera.near)continue
            const e=camera.projectionMatrix.elements
            assert.ok(Math.max(Math.abs(pos.x*e[0]),Math.abs(pos.y*e[5]))>=-pos.z,
              'Exposed sleeve during '+[action,angle,tilt,i])
          }
          const held=new Set<number>()
          for(const [j,arm] of probe.arms.entries()){
            arm.hand.getWorldPosition(pos)
            if(fixture.grasp>.995){
              let miss=Infinity,pair=0
              for(const x of [-1,1] as const)for(const z of [-1,1] as const){
                stepGrip(fixture.spread,x,z,target).applyMatrix4(fixture.model.matrixWorld)
                const d=pos.distanceTo(target)
                if(d<miss){miss=d;pair=2*x+z}
              }
              assert.ok(miss<.12,'Palm lost rail during '+[action,angle,tilt,i])
              held.add(pair)
              contacts++
            }
            pos.applyMatrix4(camera.matrixWorldInverse)
            assert.ok((j?-1:1)*pos.x>0,'Crossed ladder grip')
            assert.ok(q.identity().angleTo(arm.hand.quaternion.clone().multiply(arm.handNeutral).normalize())<Math.PI/4,'Bent ladder wrist')
            if(i)largestStep=Math.max(largestStep,lastWrist[j].distanceTo(pos))
            lastWrist[j].copy(pos)
          }
          if(fixture.grasp>.995)assert.equal(held.size,2,'Hands used the same rail')
          turns++
          if(frame.phase==='carry')break
        }
        assert.equal(frame.phase,action==='set'?'open':'carry')
      }
    }
    assert.ok(largestStep<.13,'Ladder wrist snapped between frames')
    console.log('Turned ladder', {turns,contacts,largestStep})

    console.log(checks,'hammer views keep the sleeve ends outside the screen.')
    console.log(angled,'aimed hammer poses, maximum wrist deflection',Math.round(peakHammer),'degrees.')
    console.log(tight+' additional wall and steep conduit poses passed.')
    console.log('Arm rig:',frames,'poses,',probes,'skinned vertices, maximum grip drift',Math.round(1000*drift*100)/100,'mm.')
    console.log('Wrist maxima in degrees (carry/use): '+angles.join(', '))
  }finally{
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
    rig?.dispose()
  }
}
