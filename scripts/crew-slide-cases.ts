import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Crew} from '../remake/crew'
import {sideHandleAngle} from '../remake/contact'
import {Dressing} from '../remake/dressing'
import {initialPlan} from '../remake/plan'
import {sprayPose} from '../remake/spray-orders'
import type {Aim} from '../remake/world'

const nodeModule=(name:string)=>import('node:'+name)

// Keep the actual apprentice skeleton and joint lengths. Texture decoding is
// unnecessary for these world-space checks and the authoring tree is sparse.
export async function apprentice(){
  const {execFileSync}=await nodeModule('child_process')
  const glb=Uint8Array.from(execFileSync('git',['show','HEAD:public/assets/worker/worker-apprentice-lod.glb'],{maxBuffer:24<<20}))
  const length=new DataView(glb.buffer).getUint32(12,true)
  const json=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+length)))
  json.materials=json.materials.map(({name}:{name:string})=>({name}))
  delete json.images;delete json.textures
  const body=new TextEncoder().encode(JSON.stringify(json))
  if(body.length>length)throw Error('Apprentice metadata exceeds its GLB header')
  glb.fill(32,20,20+length);glb.set(body,20)
  return new GLTFLoader().parseAsync(glb.buffer,'')
}

export async function crewSlideCases(){
  const assert=await nodeModule('assert/strict')
  const source=await apprentice()
  const original=GLTFLoader.prototype.loadAsync,doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const scene=new T.Scene(),player=new T.Vector3(4,0,3)
  let team:Crew|undefined
  try{
    // Equipment decals are independent of the arm and grip transforms.
    const noop=()=>{}
    const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    GLTFLoader.prototype.loadAsync=async()=>source
    const spec={...initialPlan.walls[0],x:-2.2,z:-1.26,yaw:0,width:4}
    const root=new T.Group()
    root.position.set(spec.x,0,spec.z)
    const pose=(x:number,y:number,d=0)=>{
      const local=new T.Vector3(x,y,-d)
      return sprayPose({wall:{root,spec},local,world:root.localToWorld(local.clone()),back:false} as Aim)
    }
    team=new Crew(scene,{...initialPlan,walls:[spec]})
    await team.ready
    const hammer=team.firstHammer!
    const model=scene.getObjectByName('Site apprentice 1')!
    const ankles=['contactL','contactR'].map(name=>model.getObjectByName(name)!)
    const wrists=['handL','handR'].map(name=>model.getObjectByName(name)!)
    const chest=model.getObjectByName('chest')!,pelvis=model.getObjectByName('pelvis')!
    const arms=['L','R'].map((side,i)=>({
      shoulder:model.getObjectByName('upper_arm'+side)!,elbow:model.getObjectByName('forearm'+side)!,
      upper:source.scene.getObjectByName('forearm'+side)!.position.length(),
      fore:source.scene.getObjectByName('hand'+side)!.position.length(),
      finger:model.getObjectByName('middle02'+side)!,
      // Physical centres of the auxiliary grip and rear D handle.
      centre:i?new T.Vector3(0,-.065,.713):new T.Vector3(.151*Math.sin(sideHandleAngle),-.151*Math.cos(sideHandleAngle),.409)
    }))
    const shoulder=new T.Vector3(),elbow=new T.Vector3(),knuckle=new T.Vector3(),rotation=new T.Quaternion()
    const chestHeight=1.32,overhead=2.28
    // Check the actual moving motor, battery and handle vertices against
    // the face, hard-hat brim and crown in the wearer's tilted head frame.
    const head=model.getObjectByName('head')!,point=new T.Vector3()
    const inverse=new T.Matrix4(),local=new T.Matrix4()
    function clearHead(){
      head.updateWorldMatrix(true,false)
      hammer.updateWorldMatrix(true,true)
      inverse.copy(head.matrixWorld).invert()
      hammer.traverseVisible(mesh=>{
        if(!(mesh instanceof T.Mesh))return
        local.multiplyMatrices(inverse,mesh.matrixWorld)
        const vertices=mesh.geometry.attributes.position
        for(let i=0;i<vertices.count;i++){
          const {x,y,z}=point.fromBufferAttribute(vertices,i).applyMatrix4(local)
          if(Math.abs(x)>.12||y<-.03||y>.30||Math.abs(z)>.23)continue
          if(x*x+(y-.078)**2+.67*(z-.044)**2<.097**2||
             x*x+(y-.159)**2+.41*(z-.049)**2<.106**2||
             x*x+(y-.186)**2+.73*(z-.024)**2<.109**2)
            throw Error('Hammer crossed face or helmet at '+point.toArray())
        }
      })
    }
    const posture=()=>({count:0,rise:[0,0],pitch:0})
    const ordinary=posture(),high=posture()
    function samplePosture(height:number){
      const sample=height===overhead?high:ordinary
      const y=chest.getWorldPosition(knuckle).y
      // Measure extension relative to the pelvis so standing on tiptoes
      // or inclining the entire character cannot satisfy the chest check.
      knuckle.set(0,1,0).applyQuaternion(chest.getWorldQuaternion(rotation))
        .applyQuaternion(pelvis.getWorldQuaternion(rotation).invert())
      sample.pitch+=Math.atan2(knuckle.z,knuckle.y)
      sample.count++
      for(const [k,arm] of arms.entries())sample.rise[k]+=arm.shoulder.getWorldPosition(shoulder).y-y
    }
    const tip=new T.Vector3(),prev=new T.Vector3(),hands=wrists.map(()=>new T.Vector3()),at=new T.Vector3()
    let strikes=0,steps=0,maxMiss=0,maxSpeed=0,maxHandSpeed=0
    for(const [height,side,dt] of [[chestHeight,1,1/60],[.43,-1,1/30],[overhead,1,.05],[2.33,-1,1/30]]){
      let active=false
      for(let i=0;i<30;i++){
        const p=pose(-.33+side*(i-14.5)*.038,height,i%2?.02:0)
        let elapsed=0
        for(let frame=0;frame<600&&p.phase<1;frame++){
          if(team.direct(0,p)){
            const miss=team.tipWorld(0,tip).distanceTo(p.target)
            assert.ok(miss<.0121,'Chisel enabled off the face at '+miss+' m')
            const release=p.phase>=.70
            elapsed+=dt
            p.phase=Math.min(release?1:.70,elapsed/.19)
            if(!release&&p.phase===.70){
              if(!i){
                const ladder=scene.getObjectByName('Crew ladder · '+model.name)
                const before=ladder?.visible
                team.inspectWall(()=>{
                  assert.ok(!model.visible&&!ladder?.visible)
                  assert.equal(hammer.parent,model)
                })
                assert.equal(model.visible,true)
                assert.equal(ladder?.visible,before)
                if(height===chestHeight){
                  assert.throws(()=>team!.inspectWall(()=>{throw Error('interrupted inspection')}),/interrupted inspection/)
                  assert.equal(model.visible,true)
                }
              }
              if(height>=overhead)clearHead()
              strikes++;maxMiss=Math.max(maxMiss,miss)
              if(height===chestHeight||height===overhead)samplePosture(height)
            }
          }
          team.update(dt,player)
          if(!active&&p.phase===0)continue
          assert.equal(team.firstHammer,hammer)
          assert.ok(hammer.visible&&hammer.parent===model,'Hammer dropped during a side-step')
          team.tipWorld(0,tip)
          if(active){
            maxSpeed=Math.max(maxSpeed,tip.distanceTo(prev)/dt)
            if(ankles.some(a=>a.scale.x<.99))steps++
          }
          for(let k=0;k<wrists.length;k++){
            const arm=arms[k]
            arm.shoulder.getWorldPosition(shoulder);arm.elbow.getWorldPosition(elbow);wrists[k].getWorldPosition(at)
            assert.ok(Math.abs(shoulder.distanceTo(elbow)-arm.upper)<.00001,'Upper arm stretched at '+height)
            assert.ok(Math.abs(elbow.distanceTo(at)-arm.fore)<.00001,'Forearm stretched at '+height)
            // A hand can follow a tool at constant speed while floating off it.
            // Check the middle knuckle against the handle in hammer space.
            const radius=hammer.worldToLocal(arm.finger.getWorldPosition(knuckle)).distanceTo(arm.centre)
            assert.ok(radius>.029&&radius<.038,'Glove lost its handle at '+height+' m, joint radius '+radius)
            hammer.worldToLocal(at)
            if(active)maxHandSpeed=Math.max(maxHandSpeed,at.distanceTo(hands[k])/dt)
            hands[k].copy(at)
          }
          prev.copy(tip);active=true
        }
        assert.equal(p.phase,1,'Worker stalled at height '+height+', point '+i)
      }
    }
    assert.equal(strikes,120)
    assert.equal(ordinary.count,30);assert.equal(high.count,30)
    const rise=high.rise.map((sum,k)=>sum/high.count-ordinary.rise[k]/ordinary.count)
    const extension=ordinary.pitch/ordinary.count-high.pitch/high.count
    assert.ok(rise.every(d=>d>.015),'Both shoulders must lift relative to the chest, measured '+rise)
    assert.ok(extension>.065,'High cuts did not open the chest relative to the pelvis, measured '+extension)
    console.log('Overhead shoulder lift L/R (mm)',rise.map(d=>Math.round(d*1000)),'chest extension (degrees)',Math.round(T.MathUtils.radToDeg(extension)))
    assert.ok(steps>45,'Feet never moved with the hammer engaged')
    assert.ok(maxSpeed<1.6,'Tip teleported at '+maxSpeed+' m/s')
    assert.ok(maxHandSpeed<.75,'Wrist left its grip at '+maxHandSpeed+' m/s')
    // Try the same last cut above the reach limit, without introducing
    // a walk back across the wall after the return pass.
    const beyond=pose(root.worldToLocal(prev.clone()).x,2.77)
    for(let i=0;i<150;i++){
      assert.equal(team.direct(0,beyond),false,'Unreachable target accepted an impact')
      team.update(1/60,player)
    }
    assert.equal(team.status(0),'Out of reach')
    team.direct(0,null);team.update(1/60,player)
    assert.equal(hammer.parent,null)
    console.log('Crew slide passed',strikes,'impacts across',steps,'moving frames, max miss',Math.round(maxMiss*10000)/10,'mm.')
    await windowCorner()
  }finally{
    team?.dispose()
    GLTFLoader.prototype.loadAsync=original
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
}

// The pipe stack and loose hollow bricks share the last stance by the
// window. Exercise the real footprints, including the short return.
async function windowCorner(){
  const assert=await nodeModule('assert/strict')
  const source=await apprentice()
  GLTFLoader.prototype.loadAsync=async()=>source
  const scene=new T.Scene(),dressing=new Dressing(scene)
  const team=new Crew(scene,initialPlan,[...dressing.solids,{x:2.5,z:-2.9,w:.35,d:.35,top:2.8}])
  const player=new T.Vector3(4,0,3),tip=new T.Vector3()
  try{
    await team.ready
    const hammer=team.firstHammer!
    for(const [id,a,b] of [[1,1.4,2.25],[4,-.31,.31],[4,.31,-.31],[1,2.25,1.4]]){
      const spec=initialPlan.walls[id-1],root=new T.Group()
      root.position.set(spec.x,0,spec.z)
      root.rotation.y=spec.yaw
      let active=false
      for(let i=0;i<=36;i++){
        const local=new T.Vector3(T.MathUtils.lerp(a,b,i/36),1.29,i%2?-.031:0)
        const p=sprayPose({wall:{root,spec},local,world:root.localToWorld(local.clone()),back:false} as Aim)
        for(let frame=0;frame<350&&p.phase<1;frame++){
          if(team.direct(0,p)){
            assert.ok(team.tipWorld(0,tip).distanceTo(p.target)<.0121,'Air impact beside window')
            p.phase=Math.min(1,p.phase+.25)
            active=true
          }
          team.update(.05,player)
          if(active)assert.ok(hammer.parent&&hammer.visible,'Dropped hammer beside window on wall '+id)
        }
        assert.equal(p.phase,1,'Worker stopped beside window on wall '+id+' at '+local.x)
      }
    }
    console.log('Window bay passed in both directions on wall 1 and the short return.')
  }finally{team.dispose();dressing.dispose()}
}
