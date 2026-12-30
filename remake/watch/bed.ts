import * as T from 'three'
import {dbBottom,dbHalf,dbPorts,inletDepth} from '../db-spec'
import {bedding,panelBed,sandFinish,type DepthReader} from '../mortar'
import {pairMid} from './ring'
import type {Outlet} from '../plan'

export type BedSite={id:number,outlet:Outlet,ports:string[]}
type Cast={
  position:Float32Array,normal:Float32Array,color:Float32Array,index:Uint16Array|Uint32Array,
  x:number,y:number,angle:number
}
export type PackedBed={id:number,pieces:Cast[]}

// One mesh generator for the normal fallback and the preparation worker.
// The larger DB has four returns, with actual bores at all six adapters.
export function makeBed(site:BedSite,read:DepthReader){
  const g=new T.Group()
  if(site.id){
    const bed=bedding(site.outlet,read,site.ports)
    if(site.id===12||site.id===13){
      // Split the shared mortar bed at the midpoint. The second cavity
      // remains open when only the first case has been pressed in.
      const edge=pairMid-site.outlet.x,pos=bed.geometry.attributes.position
      for(let i=0;i<pos.count;i++)if(pos.getX(i)/edge>1)pos.setX(i,edge)
      bed.geometry.computeVertexNormals()
    }
    g.add(bed)
  }else{
    const {x:ox,y:oy}=site.outlet,{PI,sin,cos}=Math
    const sides=[[-dbHalf,0,PI/2],[dbHalf,0,-PI/2],[0,dbBottom,0],[0,-dbBottom,PI]]
    for(const [i,[x,y,a]] of sides.entries()){
      const depth=(u:number,v:number)=>read(ox+x+cos(a)*u-sin(a)*v,oy+y+sin(a)*u+cos(a)*v)
      const bed=panelBed(2*(i<2?dbBottom:dbHalf),127+41*i,depth,i===3?dbPorts:[],inletDepth)
      bed.position.set(x,y,0);bed.rotation.z=a
      g.add(bed)
    }
  }
  return g
}
export function packBed(site:BedSite,read:DepthReader,transfer:Transferable[]):PackedBed{
  const pieces=makeBed(site,read).children.map(o=>{
    const mesh=o as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
    const g=mesh.geometry,a=g.attributes
    const position=a.position.array as Float32Array,normal=a.normal.array as Float32Array
    const color=a.color.array as Float32Array,index=g.index!.array as Uint16Array|Uint32Array
    for(const v of [position,normal,color,index])transfer.push(v.buffer as ArrayBuffer)
    mesh.material.dispose();g.dispose()
    return {position,normal,color,index,x:o.position.x,y:o.position.y,angle:o.rotation.z}
  })
  return {id:site.id,pieces}
}
export function unpackBed(data:PackedBed){
  const root=new T.Group()
  for(const p of data.pieces){
    const g=new T.BufferGeometry()
    for(const name of ['position','normal','color'] as const)g.setAttribute(name,new T.BufferAttribute(p[name],3))
    g.setIndex(new T.BufferAttribute(p.index,1))
    const material=new T.MeshStandardMaterial({color:0x9b9386,vertexColors:true,
      roughness:data.id?.86:.89,side:data.id?T.DoubleSide:T.FrontSide})
    sandFinish(material)
    const mesh=new T.Mesh(g,material)
    mesh.name=data.id?'Hand-packed mortar · surveyed wall void':'DB-01 · hand packed mortar'
    mesh.position.set(p.x,p.y,0);mesh.rotation.z=p.angle
    mesh.castShadow=mesh.receiveShadow=true;root.add(mesh)
  }
  return root
}
