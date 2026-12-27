import * as T from 'three'

const pages=['work','crew','plan','settings'] as const
export type PageName=typeof pages[number]
export function leafIndex(page:string|undefined){
  return Math.max(0,pages.findIndex(p=>p===page))
}
const bands=[0xe9b341,0x52a890,0x65aedd]
const paper=[0xfff6df,0xfffaeb,0xfff7e6]
export const strips=52,across=24
const back=new T.Vector3()

// One continuous surface per turned leaf. Start under the clip jaw, run
// up to the wood's top arris, wrap around it and hang down the back.
// Each subsequent sheet folds over the one already on the back.
export function foldedPoint(out:T.Vector3,w:number,h:number,inset:number,start:number,u:number,t:number,k:number){
  const edge=(u-.5)*(w-2*inset)+.00125*(k-1)
  const top=h*.5+.00165+.00115*Math.sin((u*2.7+.05*k)*Math.PI)
  const radius=.00645+.00042*Math.cos(Math.PI*2*u)
  // At the crown a looser outer fold runs up and away from the viewer.
  // Stepping it back also accounts for the perspective from below.
  // A short landscape page needs a closer fold to leave enough length
  // hanging down the back. Keep the radius clear of the wooden edge.
  const spread=T.MathUtils.clamp((h-.040)/.118,.65,1)
  const up=.0009+k*.00515*spread,away=.00045+k*.005*spread,lip=top+up
  let y=start,z=-.00032-.00023*k
  if(t<.12)y+=(top-start)*t/.12
  else if(t<.23){
    const v=(t-.12)/.11
    y=top+up*v
    z-=away*v
  }else if(t<.65){
    const a=Math.PI*(t-.23)/.42
    y=lip+radius*Math.sin(a)
    z-=away+radius*(1-Math.cos(a))
  }else{
    const v=(t-.65)/.35
    y=lip-v*Math.max(.019,h-2*inset-(top-start)-Math.hypot(up,away)-Math.PI*radius)
    z-=away+2*radius+.006*v+.006*Math.sin(Math.PI*v)+.002*v*Math.cos(u*7+k)
  }
  return out.set(edge,y,z)
}

export class TurnedSheets {
  readonly root=new T.Group()
  private leaves:T.Group[]=[]
  private folded:Float32Array[]=[]
  private carried=new Set<number>()
  private width=0
  private height=0
  private inset=0
  private header=0
  constructor(){
    this.root.name='Clipboard · folded pages'
    for(let i=0;i<3;i++){
      const leaf=new T.Group()
      leaf.name=pages[i]+' · folded behind clamp'
      // The short coloured index on the crown identifies each leaf from
      // the front even when it is below the next one.
      for(const ribbon of [false,true]){
        const n=ribbon?6:across
        const geometry=new T.PlaneGeometry(1,1,n,strips)
        const colours=new T.BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3)
        for(let j=0;j<=strips;j++)for(let q=0;q<=n;q++){
          const t=ribbon?.245+.19*j/strips:j/strips
          // Soft occlusion in the crease and a much narrower grazing edge.
          // Keep the result readable on both the GL and GPU light paths.
          const crease=.35*Math.exp(-(((t-.09)/.11)**2))
          const ridge=.68*Math.exp(-(((t-.399)/.030)**2))
          const rim=.23*Math.exp(-(((t-.317)/.046)**2))
          const v=Math.max(.09,.84-crease-ridge+rim)*(1-.026*i)
          colours.setXYZ(j*(n+1)+q,v,v*.988,v*.963)
        }
        geometry.setAttribute('color',colours)
        const surface=new T.MeshStandardMaterial({color:ribbon?bands[i]:paper[i],
          side:T.DoubleSide,vertexColors:true,roughness:.93,toneMapped:false})
        const mesh=new T.Mesh(geometry,surface)
        mesh.castShadow=!ribbon;mesh.receiveShadow=true
        leaf.add(mesh)
      }
      leaf.visible=false
      this.leaves.push(leaf)
      this.root.add(leaf)
    }
  }
  fit(w:number,h:number,inset:number,header:number){
    if(w===this.width&&h===this.height&&this.inset===inset&&this.header===header)return
    this.width=w;this.height=h;this.inset=inset;this.header=header
    for(const [k,leaf] of this.leaves.entries())for(const [ribbon,piece] of leaf.children.entries()){
      const geo=(piece as T.Mesh<T.PlaneGeometry>).geometry
      const pos=geo.attributes.position,n=geo.parameters.widthSegments
      for(let j=0;j<=strips;j++)for(let i=0;i<=n;i++){
        const u=ribbon?.046+k*.087+.059*i/n:i/n
        const t=ribbon?.245+.19*j/strips:j/strips
        foldedPoint(back,w,h,inset,h/2-header,u,t,k)
        if(ribbon){
          const a=Math.PI*(t-.23)/.42
          back.y+=.00015*Math.sin(a)
          back.z+=.00015*Math.cos(a)
        }
        pos.setXYZ(j*(n+1)+i,back.x,back.y,back.z)
      }
      if(!ribbon)this.folded[k]=new Float32Array(pos.array)
      pos.needsUpdate=true
      geo.computeVertexNormals()
      geo.computeBoundingSphere()
    }
  }
  // A direct jump can turn a sheaf of two or three pages. Travel behind
  // the printed face, then separate into the original curved outlines.
  carry(lower:number,upper:number,shape:T.PlaneGeometry,over:number){
    const {position,normal}=shape.attributes
    for(let i=lower+1;i<upper;i++){
      const leaf=this.leaves[i],mesh=leaf.children[0] as T.Mesh<T.PlaneGeometry>
      const pos=mesh.geometry.attributes.position
      const a=this.folded[lower],b=this.folded[i]
      const gap=(i-lower)*.0004*(1-over)
      for(let j=0;j<a.length;j++)
        pos.array[j]=position.array[j]+over*(b[j]-a[j])-normal.array[j]*gap
      pos.needsUpdate=true
      mesh.geometry.computeVertexNormals()
      mesh.frustumCulled=false
      leaf.visible=true
      leaf.children[1].visible=over>.995
      this.carried.add(i)
    }
  }
  show(count:number){
    for(const i of this.carried){
      const leaf=this.leaves[i],mesh=leaf.children[0] as T.Mesh<T.PlaneGeometry>
      const pos=mesh.geometry.attributes.position
      pos.array.set(this.folded[i])
      pos.needsUpdate=true
      mesh.geometry.computeVertexNormals()
      mesh.frustumCulled=true
      leaf.children[1].visible=true
    }
    this.carried.clear()
    this.leaves.forEach((g,k)=>g.visible=k<count)
  }
}
