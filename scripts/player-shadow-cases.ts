import * as T from 'three'
import {Player} from '../remake/plan'
import type {Wall} from '../remake/world'
import {HammerContact} from '../remake/contact'
import type {WorkingTool} from '../remake/tools'
import {tools} from '../remake/work'
import type {WorkerRig} from '../remake/rig'

// Use the actual deformed vertices and the same directional projection as
// the sunlight. A head attached directly to view pitch will fail these
// samples even though the bounding box of the whole caster looks plausible.
export function playerShadowCases(rig:WorkerRig,camera:T.PerspectiveCamera){
  const found=camera.getObjectByName('Operator · body shadow')
  if(!(found instanceof T.SkinnedMesh)||!found.castShadow||found.material.colorWrite||found.material.depthWrite)
    throw Error('Expected a separate depth-only actor with no colour or depth writes to the main camera')
  const body=found
  const old=camera.position.clone(),orientation=camera.quaternion.clone()
  const original=rig.shadowActive,visible=rig.group.visible
  const p=new Player(),v=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3()
  const vertices=Array.from({length:body.geometry.attributes.position.count},()=>new T.Vector3())
  const bounds=new T.Box3(),ray=new T.Ray(),lit=new T.Vector3(.26,.35,1).normalize()
  function pose(){
    camera.position.set(p.x,p.eye,p.z)
    camera.rotation.set(p.pitch,p.yaw,0,'YXZ')
    rig.poseShadow(p)
    camera.updateMatrixWorld(true)
    if(!body.visible)throw Error('Missing actor during play')
    bounds.makeEmpty()
    for(let i=0;i<vertices.length;i++)
      bounds.expandByPoint(body.getVertexPosition(i,vertices[i]).applyMatrix4(body.matrixWorld))
  }
  function inShade(x:number,y:number,z:number){
    const tri=body.geometry.index!
    ray.origin.set(x,y,z).addScaledVector(lit,-1)
    ray.direction.copy(lit)
    for(let i=0;i<tri.count;i+=3){
      const hit=ray.intersectTriangle(vertices[tri.getX(i)],vertices[tri.getX(i+1)],vertices[tri.getX(i+2)],false,v)
      if(hit&&ray.origin.distanceTo(hit)<2)return true
    }
    return false
  }
  try{
    rig.shadowActive=true
    const input={tool:'trowel',time:1,grounded:true,moving:0,crouch:0,use:false,pulse:0,charge:0,
      tilt:0,roll:0,distance:Infinity,loaded:true}
    for(let i=0;i<4;i++)rig.update(.09,input)
    pose()
    if(!inShade(0,1.71,.075)||!inShade(0,1.31,.08)||!inShade(.125,.22,.07))
      throw Error('Incomplete standing silhouette')
    const arm=rig as unknown as {arms:{wrist:T.Vector3}[]}
    for(const [i,name] of ['CuffR','CuffL'].entries()){
      body.getObjectByName(name)!.localToWorld(a.set(0,1,0))
      b.copy(arm.arms[i].wrist).applyMatrix4(camera.matrixWorld)
      if(a.distanceTo(b)>.0001)throw Error('Shadow cuff missed '+name)
    }
    const elbow=body.getObjectByName('CuffL')!.position
    if(elbow.y>p.eye-.39||elbow.x<-.43)throw Error('Resting sleeve flared away from the torso')
    rig.group.visible=false
    p.x=2;p.z=-1.9;p.y=.2;p.yaw=.91;p.pitch=-1.28
    pose()
    if(Math.abs(bounds.min.y-p.y)>.005||Math.abs(bounds.max.y-(p.y+1.77))>.06)
      throw Error('Looking down lifted the soles or moved the head')
    p.crouch=1
    pose()
    if(Math.abs(bounds.min.y-p.y)>.005||bounds.max.y>p.y+1.22||bounds.max.y<p.y+1.10)
      throw Error('Crouch did not lower the player shadow to eye height')
    p.vx=2.8;p.stride=-Math.PI*.25;p.crouch=0
    pose()
    body.getObjectByName('ShoeR')!.getWorldPosition(a)
    body.getObjectByName('ShoeL')!.getWorldPosition(b)
    if(a.y-b.y<.07)throw Error('Shadow shoes failed to alternate')
    p.grounded=false;p.y=.54
    pose()
    if(bounds.min.y<p.y+.03)throw Error('Shadow legs remained planted in the air')
    rig.group.visible=true
    heldShadowCases(rig,camera,body)
    // At the player's collision radius, check the skinned silhouette
    // against a real slab, including a grazing approach from either side.
    const wall={root:new T.Group(),spec:{id:1,x:0,z:0,yaw:0,width:6,height:3,depth:.2},
      body:{contactDepth:()=>0}} as unknown as Wall
    const joints=body.geometry.getAttribute('skinIndex')
    const names=vertices.map((_,i)=>body.skeleton.bones[joints.getX(i)].name)
    const upper=vertices.map((_,i)=>i).filter(i=>/^(Helmet|Work shirt|Shoulder|Upper sleeve|Cuff)/.test(names[i]))
    if(!upper.length)throw Error('Missing upper-body shadow vertices')
    Object.assign(p,new Player(),{z:.235})
    const side={...wall,root:new T.Group(),spec:{...wall.spec,id:2,yaw:Math.PI/2}}
    side.root.rotation.y=side.spec.yaw
    side.root.updateMatrixWorld(true)
    const walls=[wall]
    let poses=0
    function nearWall(tool:string,yaw:number,pitch:number,crouch:number){
      p.yaw=yaw;p.pitch=pitch;p.crouch=crouch
      camera.position.set(p.x,p.eye,p.z)
      camera.rotation.set(pitch,yaw,0,'YXZ')
      camera.updateMatrixWorld(true)
      const dir=camera.getWorldDirection(a),distance=-p.z/dir.z
      const point=dir.clone().multiplyScalar(distance).add(camera.position)
      const contactPose=new HammerContact()
      contactPose.solve(camera,walls,{wall,world:point,local:point,distance,back:false},1,true,.05,false,0,0)
      const use={...input,tool,distance,contactPose,wallYaw:0,wallDistance:distance,crouch,use:true}
      for(let i=0;i<4;i++)rig.update(.11,use)
      camera.updateMatrixWorld(true)
      pose()
      for(const i of upper){
        const {x,z}=vertices[i]
        if(!(z>=-.002&&(walls.length===1||x>=-.002)))
          throw Error('Shadow inside wall '+[tool,yaw,pitch,crouch,names[i],x,z])
      }
      poses++
    }
    try{
      rig.clearance.bind(walls,[],[],()=>0)
      for(const [tool] of tools)for(const yaw of [0,-.8,.8,1.22,-1.22])
        for(const pitch of [0,-.52,.52])for(const crouch of [0,1])nearWall(tool,yaw,pitch,crouch)
      p.z=.23
      nearWall('shovel',1.27,1.1,0)
      p.x=p.z=.235
      walls.push(side)
      rig.clearance.bind(walls,[],[],()=>0)
      for(const [tool] of tools)for(const pitch of [0,.52])nearWall(tool,.25,pitch,0)
    }finally{rig.clearance.bind([],[],[])}
    console.log(poses,'close-wall body shadows cleared masonry.')
    rig.shadowActive=false
    rig.poseShadow(p)
    if(body.visible)throw Error('Caster visible during the menu')
    console.log('Operator sun silhouette passed head, chest, legs, wrists, pitch, crouch, gait, jump and menu.')
  }finally{
    camera.position.copy(old);camera.quaternion.copy(orientation)
    rig.group.visible=visible;rig.shadowActive=original;rig.poseShadow(p)
    camera.updateMatrixWorld(true)
  }
}

// Recreate Three's depth submission, including the per-mesh shadow hook.
// Compare independently transformed glove, tool and cuff coordinates, not
// merely the screen rig's sockets. The real cutting point must not move.
function heldShadowCases(rig:WorkerRig,camera:T.PerspectiveCamera,body:T.SkinnedMesh){
  const probe=rig as unknown as {current:WorkingTool,arms:{
    wrist:T.Vector3,upper:T.Bone,fore:T.Bone,hand:T.Bone,upperLength:number,foreLength:number
  }[]}
  const sun=new T.OrthographicCamera(-3,3,3,-3,.1,80)
  sun.position.set(6,4,8)
  sun.lookAt(0,0,0)
  sun.updateMatrixWorld(true)
  const glove=rig.group.getObjectByName('Skinned work gloves and sleeves')!
    .getObjectsByProperty('castShadow',true).find(o=>o.visible&&o instanceof T.SkinnedMesh)
  if(!(glove instanceof T.SkinnedMesh)||glove.material.name!=='Scanned graphite work glove')
    throw Error('Missing glove shadow')
  const delta=new T.Matrix4(),grip=new T.Matrix4(),inverse=new T.Matrix4()
  function depth(mesh:T.Mesh,out:T.Matrix4){
    mesh.modelViewMatrix.multiplyMatrices(sun.matrixWorldInverse,mesh.matrixWorld)
    // WebGLShadowMap r185 passes the mesh itself in slot two. The
    // declaration calls this argument a Scene.
    Reflect.apply(mesh.onBeforeShadow,mesh,[{},mesh,camera,sun,mesh.geometry,mesh.material,null])
    return out.multiplyMatrices(sun.matrixWorld,mesh.modelViewMatrix).multiply(inverse.copy(mesh.matrixWorld).invert())
  }
  const p=new Player(),a=new T.Vector3(),b=new T.Vector3(),tip=new T.Vector3(),normal=new T.Vector3()
  const arms=['R','L'].map(side=>({
    upper:body.getObjectByName('Upper sleeve'+side)!,
    fore:body.getObjectByName('Cuff'+side)!
  }))
  const shirt=body.getObjectByName('Work shirt')!,rest=new T.Quaternion(),level=[0,0]
  function length(measured:number,expected:number,label:string){
    if(!(Math.abs(measured-expected)<.00001))throw Error('Stretched '+label+' '+measured+' vs '+expected)
  }
  let cases=0
  for(const [tool] of tools)for(const crouch of [0,1]){
    p.crouch=crouch
    for(const distance of [Infinity,.35,.61,.92,1.24]){
      for(const pitch of [-1.17,-.55,-.26,0,.25,.71,1.15,1.47])for(const yaw of [-.7,0,.73]){
        p.pitch=pitch;p.yaw=yaw
        camera.position.set(p.x,p.eye,p.z)
        camera.rotation.set(pitch,yaw,0,'YXZ')
        camera.updateMatrixWorld(true)
        const contactPose=new HammerContact(),use=distance<Infinity
        normal.set(0,0,1).transformDirection(camera.matrixWorldInverse)
        contactPose.solve(camera,[],null,1,use,.05,false,0,0,use?{distance,normal}:null)
        const input={tool,distance,contactPose,time:1,grounded:true,moving:0,crouch,use,pulse:0,charge:0,tilt:0,roll:0}
        for(let i=0;i<4;i++)rig.update(.11,input)
        camera.updateMatrixWorld(true)
        rig.poseShadow(p)
        camera.updateMatrixWorld(true)
        const item=probe.current,label=[tool,crouch,distance,pitch,yaw].join('/')
        length(shirt.scale.y,.659-.137*crouch,'spine '+label)
        if(tool==='shovel'&&distance===Infinity&&yaw===0){
          if(pitch===0){
            rest.copy(shirt.quaternion)
            arms.forEach(({upper},i)=>level[i]=upper.position.y)
          }else if(pitch===1.47){
            if(rest.angleTo(shirt.quaternion)<.05||arms.some(({upper},i)=>upper.position.y-level[i]<.10))
              throw Error('Shoulders or chest stayed down on overhead lift '+label)
          }
        }
        if(tool==='hammer'&&-contactPose.position.z>contactPose.reach+.00001)
          throw Error('Hammer beyond physical reach '+label)
        const actual=rig.tipWorld(tip)
        depth(glove,grip)
        let parts=0
        item.root.traverseVisible(mesh=>{
          if(!(mesh instanceof T.Mesh)||!mesh.castShadow)return
          parts++
          depth(mesh,delta)
          if(delta.elements.some((n,i)=>!(Math.abs(n-grip.elements[i])<.00001)))
            throw Error('Shadow broke the grip '+label)
        })
        if(!parts||!(a.copy(actual).applyMatrix4(grip).distanceTo(actual)<.00001))
          throw Error('Missing shadow or shifted tool tip '+label)
        for(const [i,{upper,fore}] of arms.entries()){
          a.copy(probe.arms[i].wrist).applyMatrix4(camera.matrixWorld).applyMatrix4(grip)
          fore.localToWorld(b.set(0,1,0))
          if(!(a.distanceTo(b)<.00001))throw Error('Detached shadow cuff '+label)
          upper.localToWorld(a.set(0,1,0))
          fore.getWorldPosition(b)
          if(!(a.distanceTo(b)<.00001))throw Error('Split elbow '+label)
          // Check both the light caster and the separately skinned first-person bones in world space.
          length(upper.getWorldPosition(a).distanceTo(b),.309,'upper sleeve '+label)
          length(fore.localToWorld(a.set(0,1,0)).distanceTo(b),.266,'cuff '+label)
          const arm=probe.arms[i]
          arm.fore.getWorldPosition(b)
          length(arm.upper.getWorldPosition(a).distanceTo(b),arm.upperLength,'upper arm '+label)
          length(arm.hand.getWorldPosition(a).distanceTo(b),arm.foreLength,'forearm '+label)
          if(pitch<=.25&&fore.position.y>p.eye-.06)throw Error('Elbow at face height '+label)
          if(i===1&&!item.left&&fore.localToWorld(b.set(0,1,0)).y>p.eye-.58)
            throw Error('Spare glove lifted by the camera '+label)
          if(tool==='hammer'&&distance===Infinity&&pitch<=0&&fore.position.y>p.eye-.19)
            throw Error('Hammer carried at head height '+label)
        }
        cases++
      }
    }
  }
  console.log(cases,'tool shadow poses passed across',tools.length,'tools, both wrists and fixed tips.')
}
