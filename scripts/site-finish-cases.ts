import assert from 'node:assert/strict'
import * as T from 'three'
import {batchCrewHammer} from '../remake/crew-batch'
import {BendStock} from '../remake/bend-stock'
import {loosePipe} from '../remake/installation'
import type {Wall} from '../remake/world'
import {SlabShade} from '../remake/slab-shade'
import {finishes} from '../remake/surface'
import type {Station} from '../remake/station'
import {inspectionFinish,standardToolFinish,toolTexture} from '../remake/tool-finish'

export function checkToolFinish(id:string,root:T.Group,kit:Set<T.Texture>){
  const textures=new Set<T.Texture>()
  let worn=0
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    const m=o.material
    assert(m instanceof T.MeshStandardMaterial)
    const tile=toolTexture(m)
    if(m.transparent||m.emissive.getHex()||m.map&&id!=='pvc'||finishes.get(m)?.kind==='bubble')
      assert(!tile,id+' applied paint wear to a label, lens, lamp or working load')
    if(!tile)return
    assert(standardToolFinish(m)&&finishes.get(m)?.kind==='tool')
    assert(tile.generateMipmaps&&tile.wrapS===T.RepeatWrapping&&tile.wrapT===T.RepeatWrapping)
    textures.add(tile);kit.add(tile)
    worn++
  })
  assert.equal(textures.size,1,id+' needs a single shared wear texture')
  if(id!=='hammer')return
  const hammer=root.clone()
  batchCrewHammer(hammer)
  let merged=0
  hammer.traverse(o=>{
    if(!(o instanceof T.Mesh))return
    if(!o.geometry.hasAttribute('crewFinish'))return
    assert.equal(finishes.get(o.material)?.kind,'crew')
    assert(textures.has(toolTexture(o.material)!),'Lost the wear map while merging the apprentice hammer')
    assert.equal(o.geometry.attributes.position.count,o.geometry.attributes.crewFinish.count)
    merged++
  })
  assert(merged>0&&merged<worn/2,'Apprentice hammer no longer grouped by moving subassembly')
  const shell=root.getObjectByName('Isolated D frame')!
  const piece=shell.children.find(o=>o instanceof T.Mesh&&standardToolFinish(o.material))
  assert(piece instanceof T.Mesh)
  const copy=inspectionFinish(piece.material)
  assert(copy instanceof T.MeshStandardMaterial&&standardToolFinish(copy)&&copy!==piece.material)
  copy.dispose()
}

// In an open groove the PVC sees the sky. A lip on just one side should
// shade that flank without changing the bore, hanging stock or floor runs.
function pipeLightCases(){
  for(const rear of [false,true]){
    const z=rear?-.1815:-.0185
    const path=[.3,.4,.5,.6].map(y=>new T.Vector3(0,y,z))
    const shape=(face:string,floor=false)=>{
      const wall={spec:{width:3,height:2.8},body:{contactDepth:(x:number,_y:number,back:boolean)=>{
        assert.equal(back,rear)
        return (face==='narrow'||(face==='left'&&x<0)) ? .001 : .12
      }}} as unknown as Wall
      return (loosePipe(path,rear,floor,face==='air'?undefined:wall).children[0] as T.Mesh).geometry
    }
    const clean=shape('air'),open=shape('wide'),half=shape('left'),deep=shape('narrow'),floor=shape('narrow',true)
    const rgb=(g:T.BufferGeometry)=>g.attributes.color.array
    assert.deepEqual(rgb(clean),rgb(open))
    assert.deepEqual(rgb(clean),rgb(floor))
    assert.deepEqual(clean.attributes.position.array,deep.attributes.position.array)
    assert.deepEqual(clean.index!.array,deep.index!.array)
    const pos=clean.attributes.position
    let l=0,r=0,n=0
    for(let i=0;i<pos.count;i++){
      if(Math.abs(pos.getY(i)-.4)>.0001||Math.abs(pos.getX(i))<.0098)continue
      const j=3*i
      const shade=rgb(half)[j]/rgb(open)[j]
      if(pos.getX(i)<0)l+=shade
      else r+=shade
      assert(rgb(deep)[j]<rgb(half)[j])
      n++
    }
    assert(n>=2&&l<r*.8,'The brick reveal must darken its own side of the pipe')
    for(const g of [clean,open,half,deep,floor])g.dispose()
  }
}

export function checkStationFinish(s:Station){
  pipeLightCases()
  const station=s.trackedCasters
  station.updateMatrixWorld(true)
  const at=(name:string)=>{
    const m=station.getObjectByName(name)
    assert(m instanceof T.Mesh,name+' not in the live station')
    return m
  }
  for(const name of ['Drum · worn enamel','Drum · abraded steel','Scuffed builders’ pail']){
    const m=at(name)
    assert(m.castShadow&&m.receiveShadow)
    assert(m.material.map&&m.material.bumpMap===m.material.roughnessMap)
    assert(m.material.bumpMap&&m.material.bumpMap!==m.material.map)
    assert(m.geometry.attributes.uv.array.every(Number.isFinite))
  }
  for(const name of ['Scuffed builders’ pail','Sand · shovel furrow','Folded cement bags']){
    const b=new T.Box3().setFromObject(at(name),true)
    assert(Math.abs(b.min.y)<.001,name+' is off the screed')
  }
  const ray=new T.Raycaster(new T.Vector3(-.791,1.3,2.857),new T.Vector3(0,-1,0))
  assert.equal(ray.intersectObject(station,true)[0].object,at('Open cement sack'))
  const floor=at('Ambient contact · slab')
  assert(floor instanceof SlabShade&&floor.visible)
  for(const o of [floor,at('Mixer · spilled sand and dry mortar')])
    assert.equal(ray.intersectObject(o).length,0,'Dressing intercepted the shovel')
  const fill=at('Mortar pail · trowelled surface')
  let previous=.27
  for(let i=8;i>=0;i--){
    s.servings=i;s.update(0)
    assert.equal(fill.visible,!!i)
    if(!i)break
    const b=new T.Box3().setFromObject(fill,true)
    assert(b.min.y>.018&&b.max.y<previous&&b.max.y-b.min.y>.006)
    previous=b.min.y
  }
  s.reset()
  const stock=new BendStock(),scene=new T.Scene()
  for(const n of [1,3,36,2,0]){
    stock.set(scene,n)
    const rack=scene.getObjectByName('Prepared PVC · 20 mm elbows')
    assert(rack instanceof T.InstancedMesh&&rack.visible===!!n&&rack.count===n)
    const shade=rack.children[0]
    assert(shade instanceof SlabShade&&shade.visible===!!n)
    if(n)assert(shade.geometry.drawRange.count<=shade.geometry.index!.count)
  }
  console.log('Station finishes passed: open sack, pail levels, stock contact and front/rear PVC shading.')
}
