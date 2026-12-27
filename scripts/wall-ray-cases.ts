import assert from 'node:assert/strict'
import * as T from 'three'
import {WallRay} from '../remake/wall-ray'
import {Masonry} from '../remake/masonry'
import {RenderCoat} from '../remake/rendercoat'
import {SiteKit} from '../remake/site-kit'
import {initialPlan} from '../remake/plan'

export function wallRayCases(){
  const fast=new WallRay(),ray=new T.Raycaster()
  let rays=0,hits=0
  function compare(mesh:T.Object3D){
    const expected=ray.intersectObject(mesh,true)[0],actual=fast.hit(ray,mesh)
    ++rays
    assert.equal(actual?.object.id,expected?.object.id)
    assert.equal(actual?.distance,expected?.distance)
    assert.equal(actual?.faceIndex,expected?.faceIndex)
    assert.equal(actual?.face?.materialIndex,expected?.face?.materialIndex)
    assert.deepEqual(actual?.point,expected?.point)
    if(actual)++hits
    return actual
  }
  // Packed WebGPU tool positions can be offset within a wider vertex.
  for(const indexed of [true,false]){
    const plane=new T.PlaneGeometry(1,1,16,16)
    const g=indexed?plane:plane.toNonIndexed(),pos=g.attributes.position
    const data=new T.InterleavedBuffer(new Float32Array(pos.count*8).fill(17),8)
    const packed=new T.InterleavedBufferAttribute(data,3,2)
    for(let i=0;i<pos.count;i++)packed.setXYZ(i,pos.getX(i),pos.getY(i),pos.getZ(i))
    g.setAttribute('position',packed)
    const tool=new T.Mesh(g,new T.MeshBasicMaterial())
    for(const z of [0,.45]){
      for(let i=0;i<packed.count;i++)packed.setZ(i,z)
      data.needsUpdate=true
      g.computeBoundingSphere()
      for(const x of [-.53,-.42,-.01,.26,.61]){
        ray.set(new T.Vector3(x,-.073,1),new T.Vector3(.08,0,-1).normalize())
        compare(tool)
      }
    }
    tool.material.dispose()
    if(!indexed)g.dispose()
    plane.dispose()
  }
  const spec={...initialPlan.walls[0],width:1.55,height:1.2,yaw:.71,x:1.12}
  const body=new Masonry(spec.width,spec.height,spec.depth,892)
  const scene=new T.Scene(),wall=body.group
  scene.add(wall)
  wall.position.set(spec.x,0,spec.z)
  wall.rotation.y=spec.yaw
  const original=SiteKit.prototype.texture
  let coat:RenderCoat
  try{
    SiteKit.prototype.texture=()=>new T.Texture()
    coat=new RenderCoat(scene,{...initialPlan,walls:[spec],outlets:[]})
  }finally{SiteKit.prototype.texture=original}
  const x=-.532,y=.519
  function sample(){
    scene.updateMatrixWorld(true)
    for(let i=0;i<32;i++){
      const a=i*.97,r=i<16?i*.006:.73
      const p=new T.Vector3(x+r*Math.sin(a),y+r*Math.cos(a),0)
      const origin=wall.localToWorld(p.clone().add(new T.Vector3(i%4?.64*Math.sin(a):0,.27*Math.cos(a),i%5?.84:-.74)))
      ray.set(origin,wall.localToWorld(p).sub(origin).normalize())
      compare(wall)
      for(const part of coat.parts)compare(part.mesh)
    }
  }
  sample()
  const positions:number[]=[]
  for(let i=-16;i<=16;i++)for(let j=-16;j<=16;j++)positions.push(x+i*.005,y+j*.005)
  // Include distant weathered clay. The very first excavation changes
  // which surface represents that area, even when its mesh stays intact.
  for(let u=-.75;u<.76;u+=.025)for(let v=.02;v<1.18;v+=.025)positions.push(u,v)
  const grid=new Float64Array(positions)
  function depths(){
    const values=body.surveyPath(grid)
    for(let i=0;i<grid.length;i+=2){
      const u=grid[i],v=grid[i+1],expected=body.depthAt(u,v)
      assert.equal(body.surveyDepth(u,v),expected,'Stale inspection near cut')
      assert.equal(values[i/2],expected,'Stale PVC survey after cut or restore')
    }
  }
  depths()
  assert.ok(coat.chip(spec.id,x,y,.048))
  let lost=0
  for(let n=0;n<3&&!lost;n++)lost=body.hit(new T.Vector3(x,y,0),.047,1)
  assert.ok(lost>0)
  sample()
  depths()
  for(let i=0;i<7;i++){
    const u=x+.013*i
    body.hit(new T.Vector3(u,y,-body.depthAt(u,y)),.035,1)
    depths()
  }
  body.restore({columns:[],fatigue:[],blows:0})
  depths()
  assert.ok(hits>40&&hits<rays)
  body.dispose();coat.dispose()

  const plane=new T.PlaneGeometry(2,2,48,48),material=new T.MeshBasicMaterial()
  const mesh=new T.Mesh(plane,material)
  ray.set(new T.Vector3(.213,.18,1),new T.Vector3(0,0,-1))
  assert.ok(compare(mesh))
  material.side=T.BackSide
  assert.equal(compare(mesh),undefined)
  material.side=T.DoubleSide
  ray.near=1.01;compare(mesh)
  ray.near=0;ray.far=.99;compare(mesh)
  ray.far=1;assert.ok(compare(mesh))
  const loose=plane.toNonIndexed(),fitting=new T.Mesh(loose,material)
  const first=compare(fitting)!.faceIndex!*3
  loose.setDrawRange(first,3)
  assert.ok(compare(fitting))
  loose.setDrawRange(first+3,3)
  assert.equal(compare(fitting),undefined)
  loose.setDrawRange(0,Infinity)
  loose.translate(4,0,0)
  assert.equal(compare(fitting),undefined)
  loose.translate(-4,0,0)
  assert.ok(compare(fitting))
  loose.dispose()
  plane.setDrawRange(3,768)
  assert.equal(compare(mesh),undefined)
  plane.setDrawRange(0,Infinity)
  plane.index!.array.fill(0)
  plane.index!.needsUpdate=true
  assert.equal(compare(mesh),undefined)
  plane.dispose();material.dispose()
  console.log('Wall aim matched Three on',rays,'rays across masonry, damaged coats, sides and clipping.')
}
