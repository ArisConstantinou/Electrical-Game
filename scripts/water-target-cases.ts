import * as T from 'three'
import {WaterTargets} from '../remake/water-targets'
import {prepareSkinBounds,SkinBounds} from '../remake/skin-bounds'
import {RippleBounds,Water} from '../remake/water'
import type {Wall} from '../remake/world'

function check(ok:unknown,reason:string):asserts ok{
  if(!ok)throw Error(reason)
}

export function waterTargetCases(){
  const rings=Array.from({length:8},(_,i)=>new T.Vector3(0,0,1-.12*i))
  const envelope=new RippleBounds()
  check(envelope.slope(rings,1)<.09,'Stationary ripple envelope still sums every peak')
  for(const speed of [0,.03,.19]){
    rings.forEach((v,i)=>{v.x=i*speed;v.y=Math.sin(i)*speed})
    for(const time of [1,1.076,1.4,2.1]){
      const limit=envelope.slope(rings,time)
      for(let x=-.6;x<1.6;x+=.02)for(let y=-.6;y<.6;y+=.03){
        let value=.004
        for(const a of rings){
          const age=time-a.z,r=Math.hypot(x-a.x,y-a.y)
          value+=.045*Math.max(0,1-age)*Math.max(0,1-8*Math.abs(r-.76*age))
        }
        check(value<=limit+1e-6,'Crop misses a live reflected ripple')
      }
    }
  }
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),hose=new WaterTargets(scene,camera)
  const water=new Water(scene),jet=new T.Ray(new T.Vector3(0,1.3,0),new T.Vector3(0,0,-1))
  const point=new T.Vector3()
  const stock=new T.MeshStandardMaterial({color:0xf87415,roughness:.8})
  const box=new T.BoxGeometry(.4,.4,.4)
  const station=new T.Group(),mixer=new T.Mesh(box,stock)
  station.name='Mortar station'
  station.add(mixer);mixer.position.set(0,1.3,-3.3)
  const cameraTool=new T.Mesh(box,stock)
  cameraTool.position.set(0,1.3,-.6)
  camera.add(cameraTool)
  const brick=new T.Group(),plaster=new T.Group()
  for(const root of [brick,plaster]){
    const face=new T.Mesh(box,stock)
    face.position.set(0,1.3,-.7);root.add(face)
  }
  scene.add(camera,station,brick,plaster)
  hose.reset([{body:{group:brick}} as Wall],plaster)
  const shoot=(range=4.2)=>{
    scene.updateMatrixWorld(true)
    return hose.hit(jet,jet.at(range,point))
  }
  check(!shoot(1.7)&&!hose.atStation,'A nearer wall or floor did not shield a machine')
  check(shoot()&&hose.atStation&&Math.abs(point.z+3.1)<.00001,'Camera tool or masonry intercepted the mixer')
  const prop=new T.InstancedMesh(box,stock,2),matrix=new T.Matrix4()
  prop.setMatrixAt(0,matrix.makeTranslation(2,1.3,-1))
  prop.setMatrixAt(1,matrix.makeTranslation(0,1.3,-2))
  scene.add(prop)
  let hit=shoot()
  check(hit&&!hose.atStation&&Math.abs(point.z+1.8)<.00001,'Prop did not shield mixer')
  hit.wet(point,9)
  check(prop.material!==stock&&mixer.material===stock,'Shared material wetted another prop')
  let drops=0
  prop.setMatrixAt(1,matrix.makeTranslation(.58,1.3,-2))
  hose.update(.09,p=>{
    check(Math.abs(p.x-.58)<.001,'Drop did not follow moving instance')
    drops++
  })
  check(drops>0,'Missing delayed drips')
  scene.remove(prop)
  hose.update(.02,water.drip)
  check(prop.material===stock,'Detached prop retained its film')

  // A deforming sleeve crossing the beam. Rest-pose bounds miss the translated
  // triangle. The retained material and drops must follow the hit bone.
  // Cross a coarse span and several fine bounds, including after a pose change.
  const g=new T.PlaneGeometry(.5,.4,33,23),n=g.attributes.position.count
  const weights=new Float32Array(4*n)
  for(let i=0;i<n;i++)weights[4*i]=1
  g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(4*n),4))
  g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4))
  const sleeve=new T.SkinnedMesh(g,stock),bone=new T.Bone()
  sleeve.add(bone);sleeve.bind(new T.Skeleton([bone]))
  bone.position.set(0,1.3,-1.7)
  const worker=new T.Group()
  worker.name='Site apprentice 1'
  worker.add(sleeve);scene.add(worker)
  prepareSkinBounds(worker)
  check(!shoot(1.6),'Hose hit a sleeve beyond its endpoint')
  const bounds=new SkinBounds()
  check(bounds.worldBox(sleeve)?.containsPoint(bone.position),'Live sleeve bounds missed translated pose')
  hit=shoot()
  check(hit&&!hose.atStation&&Math.abs(point.z+1.7)<.00001,'Missed animated apprentice')
  const nozzle=new T.Vector3(.13,1.3,-.36)
  water.update(.02,nozzle,point,null,hit)
  check(sleeve.material===stock,'Wet before the jet arrived')
  for(let i=0;i<5;i++){
    water.update(.05,nozzle,point,null,hit)
    hose.update(.05,water.drip)
  }
  check(sleeve.material!==stock&&mixer.material===stock,'Could not wet just the apprentice')
  const shader={...T.ShaderLib.standard,uniforms:{...T.ShaderLib.standard.uniforms}}
  sleeve.material.onBeforeCompile(shader as Parameters<T.Material['onBeforeCompile']>[0],{} as T.WebGLRenderer)
  const centres=shader.uniforms.hoseCentres.value as Float32Array
  check(centres[3]>.3&&shader.fragmentShader.includes('roughnessFactor=mix(roughnessFactor'),'Missing surface response')
  bone.position.x=.74
  check(shoot()&&hose.atStation,'Stale worker pose blocked the mixer')
  check(!bounds.worldBox(sleeve)?.containsPoint(new T.Vector3(0,1.3,-1.7)),'Stale mirror bounds after arm moved')
  hose.update(.06,water.drip)
  check(Math.abs(centres[0]-.74)<.001,'Wet patch slipped off moving sleeve')
  for(let i=0;i<500;i++)hose.update(.1,water.drip)
  check(sleeve.material===stock,'Apprentice never dried')

  // A fixed kit batch between the station and the worker. Count instance
  // reads to distinguish actual reuse from repeating a successful raycast.
  const kit=new T.Group(),panel=new T.InstancedMesh(box,stock,1)
  panel.setMatrixAt(0,matrix.makeTranslation(0,1.3,-2.55))
  const read=panel.getMatrixAt.bind(panel)
  let reads=0
  panel.getMatrixAt=(i,out)=>{reads++;return read(i,out)}
  kit.add(panel)
  scene.add(kit,worker)
  hose.prepare([kit])
  const panelHit=()=>shoot()&&!hose.atStation&&Math.abs(point.z+2.35)<.00001
  check(panelHit()&&reads>0,'Missing fixed prop between worker and station')
  const sampled=reads
  check(panelHit()&&reads===sampled,'Repeated sight line rescanned a fixed prop')
  check(!shoot(1.7),'Cached fixed contact leaked past a nearer endpoint')
  bone.position.x=0
  check(shoot()&&Math.abs(point.z+1.7)<.00001,'Cached prop hid a crossing apprentice')
  bone.position.x=.74
  check(panelHit()&&reads===sampled,'Departing worker left stale occlusion')
  panel.layers.set(1)
  check(shoot()&&hose.atStation,'Hidden fixed prop shielded the mixer')
  panel.layers.set(0)
  jet.origin.x=.08
  station.position.z=2.2
  check(shoot()&&hose.atStation,'A moving station failed to intercept a new sight line')
  station.position.z=0
  check(panelHit()&&Math.abs(point.x-.08)<.00001,'Short miss was reused after station moved away')
  const tool=new T.Mesh(box,stock)
  kit.add(tool)
  tool.position.set(0,1.3,-1)
  check(shoot()&&Math.abs(point.z+.8)<.00001,'New child was treated as fixed scenery')
  tool.position.x=1
  check(panelHit(),'A moving tool was cached with the fixed kit')
  const shell=new T.Mesh(box.toNonIndexed(),stock)
  shell.geometry.computeBoundingBox()
  shell.userData.pieces=[{start:0,end:shell.geometry.attributes.position.count,box:shell.geometry.boundingBox}]
  const helmet=shell.clone()
  helmet.position.set(0,1.3,-1.2)
  worker.add(helmet)
  check(shoot()&&Math.abs(point.z+1)<.00001,'Water missed a cloned helmet')
  helmet.position.x=.6
  check(panelHit(),'Moving the helmet left a stale hose target')
  kit.position.x=1
  check(shoot()&&hose.atStation,'Moving an entire kit left a stale hose target')
  kit.position.x=0
  check(panelHit(),'Returning a kit did not restore contact')
  shell.geometry.dispose()
  panel.dispose()
  hose.dispose();water.dispose()
  prop.dispose();box.dispose();sleeve.skeleton.dispose();g.dispose();stock.dispose()
  console.log('Hose targets passed fixed reuse, live occlusion, moving skin, instance, jet delay, local finish, runoff and drying.')
}
