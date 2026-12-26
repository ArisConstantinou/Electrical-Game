import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {WorkerRig} from '../remake/rig'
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
    rig.group.traverseVisible(o=>{if(o instanceof T.SkinnedMesh)skins.push(o)})
    assert.ok(skins.some(s=>!Array.isArray(s.material)&&s.material.name==='Scanned graphite work glove'))
    assert.ok(skins.some(s=>s.name.includes('sleeves')&&s.name.includes('cuffs')))
    const pos=v(),span=v()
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
          tool:id,distance:use?reach:2,time:f/60,moving:f>=28&&f<37?.65:0,crouch:use?.42:0,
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
    for(const id of ['pvc','hammer','grinder','shovel','box','level']){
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
      for(const d of [.45,.65,.85,1.05,1.18,1.29,1.37,1.56,2]){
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
          const depth=(-pos.z-shift)*(1+.85*shift)
          const x=(pos.x+eye.x*(pos.z-eye.z))*e[0]/depth
          const y=(pos.y+eye.y*(pos.z-eye.z))*e[5]/depth
          assert.ok(Math.max(Math.abs(x),Math.abs(y))>1.01,'Visible shoulder seam '+[d,yaw,pitch,x,y])
        }
        checks++
      }
    }
    clearanceCases(rig,camera)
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
