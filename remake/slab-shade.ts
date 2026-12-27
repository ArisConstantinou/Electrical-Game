import * as T from 'three'

// Near-contact occlusion in the skylight, including parts of the room that
// receive no direct sun. Render only on the slab, before puddles. Each pad
// has a tight core and a much wider penumbra; neither replaces the sun map.
const {sin,cos,abs,min,max,PI}=Math
const falloff=[[0,.60],[.055,.43],[.16,.27],[.34,.14],[.62,.052],[1,0]]
const inward=[...falloff].reverse()
const corners=Array.from({length:16},(_,i)=>{
  const angle=(Math.floor(i/4)+i%4/3)*PI/2
  return [i>=4&&i<12?-1:1,i>=8?-1:1,cos(angle),sin(angle)]
})
const circle=Array.from({length:48},(_,i)=>[cos(i*PI/24),sin(i*PI/24)])
const slab=.00065

export class SlabShade extends T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>{
  private readonly points:T.BufferAttribute
  private readonly tint:T.BufferAttribute
  private readonly indices:T.BufferAttribute
  private vertices=0
  private indexCount=0
  private readonly bounds=new T.Box3()
  private readonly point=new T.Vector3()

  // One rounded rectangle uses 96 vertices. An open annulus uses 576.
  constructor(pads:number){
    const geometry=new T.BufferGeometry(),capacity=pads*corners.length*falloff.length
    super(geometry,new T.MeshBasicMaterial({color:0x100b08,vertexColors:true,
      fog:false,toneMapped:false,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}))
    this.name='Ambient contact · slab'
    this.raycast=()=>{}
    this.renderOrder=-3
    this.matrixAutoUpdate=false
    this.points=new T.BufferAttribute(new Float32Array(capacity*3),3).setUsage(T.DynamicDrawUsage)
    this.tint=new T.BufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage)
    this.indices=new T.BufferAttribute(new Uint16Array(capacity*6),1).setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('position',this.points)
    geometry.setAttribute('color',this.tint)
    geometry.setIndex(this.indices)
    geometry.boundingBox=this.bounds
    geometry.boundingSphere=new T.Sphere()
    geometry.setDrawRange(0,0)
    this.visible=false
  }

  begin(){
    this.vertices=this.indexCount=0
    this.bounds.makeEmpty()
  }
  private vertex(x:number,z:number,weight:number){
    // A long bundle can straddle the slab edge. Its unsupported end
    // must not stamp a horizontal strip across the lower terrain.
    x=T.MathUtils.clamp(x,-4.994,4.994)
    z=T.MathUtils.clamp(z,-3.994,3.994)
    this.bounds.expandByPoint(this.point.set(x,slab,z))
    this.points.setXYZ(this.vertices,x,slab,z)
    this.tint.setXYZW(this.vertices++,1,1,1,weight)
  }
  private triangle(a:number,b:number,c:number){
    this.indices.setX(this.indexCount++,a).setX(this.indexCount++,b).setX(this.indexCount++,c)
  }
  private link(size:number){
    const start=this.vertices-size
    for(let i=0;i<size;i++){
      const a=start+i,b=start+(i+1)%size
      this.triangle(a-size,b,a)
      this.triangle(a-size,b-size,b)
    }
  }

  pad(x:number,z:number,width:number,depth:number,yaw:number,reach:number,strength=1,
    gap=0,tiltX=0,tiltZ=0){
    const c=cos(yaw),s=sin(yaw),radius=min(.012,width*.32,depth*.32)
    const start=this.vertices
    for(const [distance,alpha] of falloff){
      const r=radius+reach*distance
      for(const [sx,sz,nx,nz] of corners){
        const u=(width/2-radius)*sx,v=(depth/2-radius)*sz
        const localX=u+nx*r,localZ=v+nz*r
        const lift=max(0,gap+(u+nx*radius)*tiltX+(v+nz*radius)*tiltZ)
        const light=1-T.MathUtils.smoothstep(lift,0,.065)
        this.vertex(x+c*localX+s*localZ,z+c*localZ-s*localX,strength*alpha*light)
      }
      if(distance)this.link(corners.length)
      else for(let j=2;j<corners.length;j++)this.triangle(start,start+j,start+j-1)
    }
  }

  // Rounded loads such as a builder's pail or a raked heap. Keep the
  // penumbra the same distance from the edge even on a narrow ellipse.
  ellipse(x:number,z:number,rx:number,rz:number,reach:number,strength=1){
    const start=this.vertices
    for(const [distance,alpha] of falloff){
      for(const [u,v] of circle)
        this.vertex(x+u*(rx+distance*reach),z+v*(rz+distance*reach),strength*alpha)
      if(distance)this.link(circle.length)
      else for(let j=2;j<circle.length;j++)this.triangle(start,start+j,start+j-1)
    }
  }

  ring(x:number,z:number,inner:number,outer:number,reach:number,weight:number){
    for(const sign of [-1,1]){
      for(const [distance,alpha] of sign<0?inward:falloff){
        const r=sign<0?inner-distance*reach:outer+distance*reach
        for(const [dx,dz] of circle)this.vertex(x+dx*r,z+dz*r,weight*alpha)
        if(distance<1||sign>0)this.link(circle.length)
      }
    }
  }

  // Positions are authored in floor coordinates, even when a load is
  // tipped over. Cancel the parent rotation rather than rotating the floor.
  end(parent?:T.Matrix4){
    this.visible=this.indexCount>0
    if(!this.visible)return
    if(parent)this.matrix.copy(parent).invert()
    this.matrixWorldNeedsUpdate=true
    this.bounds.getBoundingSphere(this.geometry.boundingSphere!)
    this.geometry.setDrawRange(0,this.indexCount)
    this.points.needsUpdate=this.tint.needsUpdate=this.indices.needsUpdate=true
  }

  // Project the face that actually bears the weight, including when a
  // block comes to rest on its end. Fade a rising edge before lift-off.
  box(m:T.Matrix4,width:number,height:number,depth:number,reach:number){
    const e=m.elements
    let x=0,y=4,z=8
    if(abs(e[1])>abs(e[5])&&abs(e[1])>abs(e[9])){
      x=4;y=0
      ;[width,height]=[height,width]
    }else if(abs(e[9])>abs(e[5])){
      z=4;y=8
      ;[depth,height]=[height,depth]
    }
    const sign=Math.sign(e[y+1]),side=height*.5*sign
    const u=e[12]-side*e[y],v=e[14]-side*e[y+2],h=e[13]-side*e[y+1]
    const tx=e[x+1],tz=e[z+1]
    if(h-.5*(abs(tx)*width+abs(tz)*depth)>.065)return
    const dir=Math.sign(e[x]*e[z+2]-e[x+2]*e[z])
    this.pad(u,v,width*Math.hypot(e[x],e[x+2]),depth*Math.hypot(e[z],e[z+2]),
      Math.atan2(-e[x+2],e[x]),reach,1,h,tx,tz*dir)
  }

  dispose(){
    this.geometry.dispose()
    this.material.dispose()
  }
}
