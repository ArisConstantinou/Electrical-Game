import {isGPU,type GameRenderer} from './graphics'
import * as T from 'three'
import {clone} from 'three/addons/utils/SkeletonUtils.js'
import {shareCrewSkin} from './crew-batch'

export const apprenticeNames=['Mike','Alex','Leo'] as const
const helmets=[0xffb413,0xe9efe9,0xf3631e],lenses=[0x304450,0x184548,0x413837]
const skin:[number,number,number][]=[[1,.985,.965],[.71,.66,.63],[1.08,1.025,.98]]
const stubble=[.31,.04,.68]
// At most three PNG URLs live for the lifetime of this document. All sites
// and saved shifts reuse the same portraits.
const photos:string[]=[]
const {abs}=Math
const {smoothstep}=T.MathUtils

// Keep the same skin, bone weights, reflective trim and material instances.
// Each worker has a small private set of vertex colours for the head and PPE.
export class CrewIdentity {
  private variants=apprenticeNames.map(()=>new Map<T.BufferGeometry,T.BufferGeometry>())
  constructor(private renderer:GameRenderer){}
  dress(model:T.Object3D,id:number){
    const variants=this.variants[id]
    model.traverse(o=>{
      if(!(o instanceof T.Mesh)||Array.isArray(o.material))return
      const m=o.material,face=m.name.startsWith('Skin')&&o instanceof T.SkinnedMesh
      const tint=m.name==='Vented HDPE shell'?helmets[id]:m.name==='Wraparound safety lenses'?lenses[id]:null
      if(!face&&tint===null)return
      const key:T.BufferGeometry=o.geometry
      let g=variants.get(key)
      if(!g){
        if(!key.hasAttribute('color'))return
        g=key.clone()
        const p=g.getAttribute('position'),c=g.getAttribute('color')
        const dye=tint===null?new T.Color(...skin[id]):new T.Color(tint)
        for(let i=0;i<c.count;i++){
          let light=1
          if(face){
            // Feather stubble along the actual scanned chin and jawline.
            const x=abs(p.getX(i)),y=p.getY(i),z=p.getZ(i)
            const jaw=1-smoothstep(y,1.53+x*.7,1.552+x*.7)
            light-=stubble[id]*jaw*(1-smoothstep(z,-.115,-.064))*smoothstep(y,1.505,1.535)
          }
          c.setXYZ(i,c.getX(i)*dye.r*light,c.getY(i)*dye.g*light,c.getZ(i)*dye.b*light)
        }
        variants.set(key,g)
      }
      o.geometry=g
    })
  }
  portrait(id:number):string|undefined{return photos[id]}

  // The three headshots are rendered once, during loading. No live cameras
  // or extra render loops are needed while the order panel is open.
  async prepare(source:T.Object3D,active:()=>boolean){
    if(apprenticeNames.every((_,i)=>photos[i]))return
    const r=this.renderer,size=isGPU(r)?256:224,scene=new T.Scene()
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=size
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    if(!ctx)return
    const camera=new T.PerspectiveCamera(29,1,.05,4)
    camera.position.set(0,1.645,-1.075)
    camera.lookAt(0,1.558,-.074)
    const key=new T.DirectionalLight(0xffe6ce,3.05)
    key.position.set(-.83,2.52,-1.38)
    key.target.position.set(0,1.57,0)
    key.castShadow=true
    key.shadow.mapSize.set(512,512)
    Object.assign(key.shadow.camera,{left:-.42,right:.42,bottom:-.42,top:.42,near:.1,far:3})
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.normalBias=.001
    const rim=new T.DirectionalLight(0x9cdbff,3.3)
    rim.position.set(1,.55,.72)
    scene.add(key,key.target,rim,new T.HemisphereLight(0xe4f4ff,0xffd0a6,1.45))
    const target=new T.WebGLRenderTarget(size,size,{samples:4,colorSpace:T.SRGBColorSpace})
    const previous=r.getRenderTarget(),clear=r.getClearColor(new T.Color()),alpha=r.getClearAlpha()
    const image=ctx.createImageData(size,size)
    // Read each frame into its own buffer before drawing the next head.
    // No continuation may change the live camera target or clear colour.
    const transfers:Promise<void>[]=[]
    const encode=async(id:number,read:Promise<ArrayLike<number>>)=>{
      const pixels=await read
      if(!active())return
      if(isGPU(r))image.data.set(pixels)
      else{
        const data=pixels as Uint8Array
        for(let y=0;y<size;y++){
          const start=(size-y-1)*size*4
          image.data.set(data.subarray(start,start+size*4),y*size*4)
        }
      }
      ctx.putImageData(image,0,0)
      // toBlob snapshots the canvas now and encodes the same lossless PNG
      // asynchronously. A CPU-backed canvas avoids a second GPU readback.
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
      if(blob&&active()&&!photos[id])photos[id]=URL.createObjectURL(blob)
    }
    try{
      r.setClearColor(0,0)
      for(let id=0;id<apprenticeNames.length;id++){
        if(!active())return
        const model=clone(source)
        shareCrewSkin(model)
        this.dress(model,id)
        model.rotation.y=[-.43,.23,.47][id]
        model.getObjectByName('head')!.rotation.y=[.18,-.15,-.20][id]
        scene.add(model)
        try{
          r.setRenderTarget(target)
          r.render(scene,camera)
          const read=isGPU(r)?r.readRenderTargetPixelsAsync(target,0,0,size,size)
            :r.readRenderTargetPixelsAsync(target,0,0,size,size,new Uint8Array(size*size*4))
          transfers.push(encode(id,read))
        }finally{
          scene.remove(model)
          const skins=new Set<T.Skeleton>()
          model.traverse(o=>{if(o instanceof T.SkinnedMesh)skins.add(o.skeleton)})
          for(const s of skins)s.dispose()
        }
      }
    }finally{
      r.setRenderTarget(previous as T.WebGLRenderTarget|null);r.setClearColor(clear,alpha)
      try{await Promise.all(transfers)}
      finally{target.dispose();key.dispose()}
    }
  }
  dispose(){
    for(const set of this.variants)for(const geometry of set.values())geometry.dispose()
  }
}
