import * as T from 'three'
import {terrainAxis as coarse,terrainHeight as original} from './landscape'
import {solidLocal,type Solid} from './plan'

type Patch={mesh:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>,i:number,j:number,nx:number,nz:number,triangles:Uint32Array}
export type EarthSave={cuts:number[],load:number}
export type GroundTile={key:number,position:Float32Array,index:Uint32Array}
const {abs,min,max,hypot,floor,ceil,sin,cos}=Math
const block=6,span=coarse.length-1,tiles=span/block,slab=(x:number,z:number)=>abs(x)<=5&&abs(z)<=4
const axis:number[]=[],start:number[]=[],coarseAt:number[]=[]
// Refinement always lands on an original vertex at a coarse boundary.
// Adjacent tiles share their edge samples, even at the edge of a deep cut.
for(let i=0;i<span;i++){
  const width=coarse[i+1]-coarse[i]
  const n=abs(coarse[i])>27?1:ceil(width/.083)
  start.push(axis.length)
  for(let j=0;j<n;j++){axis.push(coarse[i]+width*j/n);coarseAt.push(i)}
}
start.push(axis.length);axis.push(coarse[span]);coarseAt.push(span)
const side=axis.length,keyOf=(i:number,j:number)=>i+j*side
const tileOf=(i:number,j:number)=>floor(coarseAt[i]/block)+floor(coarseAt[j]/block)*tiles
function cell(x:number){
  let a=0,b=side-1
  while(a+1<b){
    const c=(a+b)>>1
    if(axis[c]<=x)a=c
    else b=c
  }
  return a
}
function area(i:number,j:number){
  // Each sample contributes a third of each of the six incident triangles.
  const l=axis[i]-axis[i-1],r=axis[i+1]-axis[i],f=axis[j]-axis[j-1],b=axis[j+1]-axis[j]
  return (l*f+r*b+2*(l*b+r*f))/6
}
const groundIndex=(i:number,j:number)=>6*(i+j*span)
const grit=(i:number,j:number)=>.5+.5*sin(i*78.23+j*31.37+3.1*cos(j*37.812-i*32.87))
const editable=(x:number,z:number)=>max(abs(x),abs(z))<=22.6&&(abs(x)>5.11||abs(z)>4.11)

export class Earth {
  private patches=new Map<number,Patch>()
  private changes=new Map<number,number>()
  private dirty=new Set<number>()
  private baseIndex:Uint32Array
  private originalCover:(()=>void)[]=[]
  private cover:((x:number,z:number,r:number)=>void)[]=[]
  private land:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
  private solids:Solid[]
  revision=0
  changed?:(tile:GroundTile)=>void

  constructor(private root:T.Group,solids:Solid[]){
    this.land=root.getObjectByName('Cyprus · vineyard foothills') as typeof this.land
    this.baseIndex=new Uint32Array(this.land.geometry.index!.array)
    this.solids=solids
  }

  get edited(){return this.changes.size>0}
  height(x:number,z:number){
    if(slab(x,z))return 0
    if(!this.patches.size||max(abs(x),abs(z))>24)return original(x,z)
    const i=cell(x),j=cell(z),patch=this.patches.get(tileOf(i,j))
    if(!patch)return original(x,z)
    const u=(x-axis[i])/(axis[i+1]-axis[i]),v=(z-axis[j])/(axis[j+1]-axis[j])
    const k=(i-patch.i)+(j-patch.j)*patch.nx
    const p=patch.mesh.geometry.attributes.position
    const a=p.getY(k),b=p.getY(k+1),c=p.getY(k+patch.nx),d=p.getY(k+patch.nx+1)
    return u+v<=1?a+u*(b-a)+v*(c-a):d+(1-u)*(c-d)+(1-v)*(b-d)
  }
  depth(x:number,z:number){return slab(x,z)?0:original(x,z)-this.height(x,z)}
  // Stable partition for the contact world. Only the cells adjacent
  // to a shovel change need their Rapier triangle mesh replaced.
  *collisionTiles(){
    for(let j=0;j<span;j+=block)for(let i=0;i<span;i+=block){
      if(coarse[i]>25||coarse[i+block]<-25||coarse[j]>25||coarse[j+block]<-25)continue
      const key=i/block+j/block*tiles,p=this.patches.get(key)
      if(p){yield this.collision(key,p);continue}
      const count=block+1,position=new Float32Array(count*count*3),index=new Uint32Array(block*block*6)
      let k=0,t=0
      for(let v=j;v<=j+block;v++)for(let u=i;u<=i+block;u++,k++){
        position.set([coarse[u],original(coarse[u],coarse[v]),coarse[v]],k*3)
        if(u===i+block||v===j+block)continue
        index.set([k,k+count,k+1,k+count,k+count+1,k+1],t);t+=6
      }
      yield {key,position,index}
    }
  }
  private collision(key:number,p:Patch){
    const g=p.mesh.geometry
    // Physics uses the welded height field, including along texture seams.
    return {key,position:(g.attributes.position.array as Float32Array).subarray(0,p.nx*p.nz*3),index:p.triangles}
  }
  private touch(i:number,j:number,amount:number){
    const index=keyOf(i,j)
    if(abs(amount)<1e-10)this.changes.delete(index)
    else this.changes.set(index,amount)
    for(let v=j-1;v<=j;v++)for(let u=i-1;u<=i;u++)this.dirty.add(tileOf(u,v))
  }
  issue(x:number,z:number,margin=.04){
    if(!editable(x,z))return slab(x,z)||abs(x)<=5.11&&abs(z)<=4.11?'Concrete slab · aim at the soil':'Stay inside the site'
    for(const s of this.solids){
      if(s.held||s.top<-.65||abs(x-s.x)>s.w+s.d+margin||abs(z-s.z)>s.w+s.d+margin)continue
      const p=solidLocal(s,x,z)
      if(abs(p.x)<s.w/2+margin&&abs(p.z)<s.d/2+margin)return 'Choose clear soil'
    }
    return ''
  }
  // With no load take one scoop. With a load distribute exactly that
  // volume, widening the footprint as loose spoil builds up.
  move(x:number,z:number,load=0){
    if(this.issue(x,z))return 0
    const raise=load>0
    const centre=this.height(x,z)
    // Shave the sides as well as the bottom once the cut is past the
    // boots. Distribute the same shovel volume over the wider opening.
    const deep=raise?0:T.MathUtils.smoothstep(this.depth(x,z),.16,.62)
    const r=raise?.36+min(1.35,max(0,-this.depth(x,z))*.91):.39+.077*deep
    const samples:{i:number,j:number,w:number,d:number}[]=[]
    let volume=0
    for(let j=cell(z-r);axis[j]<=z+r;j++)for(let i=cell(x-r);axis[i]<=x+r;i++){
      const a=axis[i],b=axis[j],distance=hypot(a-x,b-z)
      if(distance>=r||this.issue(a,b,.015))continue
      const d=this.changes.get(keyOf(i,j))??0
      const level=original(a,b)+d-centre
      const grain=grit(i,j)
      const fall=1-T.MathUtils.smoothstep(distance/r,raise?.06:.42+.18*deep,.93+.07*grain)
      const factor=raise?T.MathUtils.clamp(1-level*3,.3,2):T.MathUtils.clamp(1+level*3,.28,1.52)
      const w=fall*factor*(.91+.18*grain)
      samples.push({i,j,w,d});volume+=w*area(i,j)
    }
    if(volume<.001)return 0
    const amount=raise?load:min(.024,volume*.157)
    for(const {i,j,w,d} of samples)this.touch(i,j,d+(raise?1:-1)*amount*w/volume)
    this.flush()
    this.updateCover(x,z,r+.21)
    return amount
  }

  private refine(key:number):Patch{
    const x=(key%tiles)*block,z=floor(key/tiles)*block
    const i=start[x],j=start[z],nx=start[x+block]-i+1,nz=start[z+block]-j+1
    const old=this.land.geometry.index!
    for(let b=z;b<z+block;b++){
      const offset=groundIndex(x,b)
      old.array.fill(0,offset,offset+block*6)
      old.addUpdateRange(offset,block*6)
    }
    old.needsUpdate=true
    const g=new T.PlaneGeometry(1,1,nx-1,nz-1)
    // Use a single draw and duplicate only the projection coordinates
    // of this edited tile. The other two planes cover near-vertical soil.
    const triangles=new Uint32Array(g.index!.array)
    g.setIndex(new T.BufferAttribute(triangles.slice(),1))
    for(const name of ['position','normal','color','uv']){
      const n=name==='uv'?2:3
      g.setAttribute(name,new T.BufferAttribute(new Float32Array(nx*nz*n*3),n))
    }
    const mesh=new T.Mesh(g,this.land.material)
    mesh.name='Turned earth · '+key
    mesh.castShadow=mesh.receiveShadow=true
    mesh.renderOrder=1
    this.root.add(mesh)
    const tile={i,j,nx,nz,mesh,triangles}
    this.patches.set(key,tile)
    return tile
  }
  private project(tile:Patch){
    const g=tile.mesh.geometry,index=g.index!,tri=tile.triangles
    const {position:p,normal,color,uv}=g.attributes,n=tile.nx*tile.nz
    // Compute smooth lighting on the welded grid first. Choose one mapping
    // per triangle. All three of its corners must use the same plane.
    index.array.set(tri)
    g.computeVertexNormals()
    for(let i=0;i<n;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
      const band=.9+.07*sin(13*y+3*x+.56*z)+.045*sin(37*y-7*z)
      for(let j=1;j<=2;j++){
        const k=i+n*j
        p.setXYZ(k,x,y,z)
        normal.setXYZ(k,normal.getX(i),normal.getY(i),normal.getZ(i))
        color.setXYZ(k,band*color.getX(i),band*color.getY(i),band*color.getZ(i))
        const u=j===1?z:x
        uv.setXY(k,u*.64,(y+.035*sin(8*u))*.64)
      }
    }
    for(let k=0;k<tri.length;k+=3){
      const a=tri[k],b=tri[k+1],c=tri[k+2]
      const x=p.getX(b)-p.getX(a),y=p.getY(b)-p.getY(a),z=p.getZ(b)-p.getZ(a)
      const u=p.getX(c)-p.getX(a),v=p.getY(c)-p.getY(a),w=p.getZ(c)-p.getZ(a)
      const nx=abs(y*w-z*v),ny=abs(z*u-x*w),nz=abs(x*v-y*u)
      if(ny>=max(nx,nz))continue
      const d=nx>nz?n:2*n
      index.array[k]=a+d;index.array[k+1]=b+d;index.array[k+2]=c+d
    }
    index.needsUpdate=normal.needsUpdate=true
  }
  private flush(){
    this.revision++
    const base=this.land.geometry.attributes
    for(const key of this.dirty){
      const tile=this.patches.get(key)??this.refine(key)
      const {i,j,nx,nz,mesh}=tile,g=mesh.geometry,{position,color,uv}=g.attributes
      let k=0
      for(let v=j;v<j+nz;v++)for(let u=i;u<i+nx;u++,k++){
        const x=axis[u],z=axis[v],d=this.changes.get(keyOf(u,v))??0,y=original(x,z)+d
        const l=coarseAt[u],b=coarseAt[v],a=l+b*(span+1)
        const tx=(x-coarse[l])/(coarse[l+1]-coarse[l]),tz=(z-coarse[b])/(coarse[b+1]-coarse[b])
        const interpolate=(array:T.BufferAttribute|T.InterleavedBufferAttribute,c:number)=>{
          const p=array.getComponent(a,c),q=array.getComponent(a+1,c),r=array.getComponent(a+span+1,c),s=array.getComponent(a+span+2,c)
          return tx+tz<=1?p+tx*(q-p)+tz*(r-p):s+(1-tx)*(r-s)+(1-tz)*(q-s)
        }
        const disturbed=T.MathUtils.smoothstep(abs(d),0,.072)
        const layer=.86+.18*grit(u,v)+.08*sin(y*19+x*3+z)
        const shade=layer*(d<0?.85-.38*T.MathUtils.smoothstep(-d,.07,.63):1.02)
        const blend=(c:number,soil:number)=>T.MathUtils.lerp(interpolate(base.color,c),soil*shade,disturbed)
        position.setXYZ(k,x,y,z)
        color.setXYZ(k,blend(0,.71),blend(1,.43),blend(2,.27))
        uv.setXY(k,interpolate(base.uv,0),interpolate(base.uv,1))
      }
      position.needsUpdate=color.needsUpdate=uv.needsUpdate=true
      this.project(tile);g.computeBoundingBox();g.computeBoundingSphere()
      this.changed?.(this.collision(key,tile))
    }
    this.dirty.clear()
  }
  // Grass blades have five vertices. Move or bury a whole blade,
  // stone or shrub at once so the old surface can't hang over a hole.
  private bindCover(){
    const point=new T.Vector3(),m=new T.Matrix4()
    for(const o of this.root.children){
      if(o instanceof T.InstancedMesh&&/^(Gravel ·|Dry scrub ·)/.test(o.name)){
        const attr=o.instanceMatrix,rest=attr.array.slice()
        this.originalCover.push(()=>{attr.array.set(rest);attr.needsUpdate=true;o.computeBoundingSphere()})
        this.cover.push((x,z,r)=>{
          let changed=false
          for(let k=0;k<o.count;k++){
            const offset=k*16,px=rest[offset+12],pz=rest[offset+14]
            if(abs(px-x)>r||abs(pz-z)>r)continue
            const d=this.depth(px,pz)
            m.fromArray(rest,offset)
            if(abs(d)>.035)m.makeScale(0,0,0).setPosition(px,this.height(px,pz),pz)
            else m.elements[13]-=d
            o.setMatrixAt(k,m);changed=true
          }
          if(changed){attr.needsUpdate=true;o.computeBoundingSphere()}
        })
      }else if(o instanceof T.Mesh&&/^(Dry verge ·|Ambient contact · timber|Ground contact · limestone)/.test(o.name)){
        const attr=o.geometry.attributes.position as T.BufferAttribute
        const rest=attr.array.slice(),step=o.name.startsWith('Dry verge')?5:1
        this.originalCover.push(()=>{attr.array.set(rest);attr.needsUpdate=true;o.geometry.computeBoundingSphere()})
        this.cover.push((x,z,r)=>{
          let changed=false
          for(let k=0;k<attr.count;k+=step){
            point.fromArray(rest,k*3)
            if(abs(point.x-x)>r||abs(point.z-z)>r)continue
            const d=this.depth(point.x,point.z)
            for(let u=k;u<k+step;u++){
              if(step>1&&abs(d)>.012)attr.setXYZ(u,point.x,point.y-d,point.z)
              else attr.setY(u,rest[u*3+1]-d)
            }
            changed=true
          }
          if(changed){attr.needsUpdate=true;o.geometry.computeBoundingSphere()}
        })
      }
    }
  }
  private updateCover(x:number,z:number,r:number){
    if(!this.cover.length)this.bindCover()
    for(const move of this.cover)move(x,z,r)
  }
  save(load:number):EarthSave{
    const cuts:number[]=[]
    for(const [k,d] of this.changes)cuts.push(k,Math.round(d*1e7))
    return {cuts,load}
  }
  restore(data?:EarthSave){
    this.changed=undefined
    if(this.patches.size){
      const index=this.land.geometry.index!
      index.array.set(this.baseIndex);index.clearUpdateRanges();index.needsUpdate=true
      for(const {mesh} of this.patches.values()){mesh.removeFromParent();mesh.geometry.dispose()}
      this.patches.clear();this.changes.clear()
      for(const reset of this.originalCover)reset()
      this.originalCover=[];this.cover=[];this.revision++
    }
    const cuts=data?.cuts
    if(!Array.isArray(cuts)||cuts.length%2||cuts.length>side*side*2)return
    for(let n=0;n<cuts.length;n+=2){
      const k=cuts[n],d=cuts[n+1]
      if(!Number.isSafeInteger(k)||k<0||k>=side*side||!Number.isSafeInteger(d)||!d)continue
      const i=k%side,j=floor(k/side)
      if(editable(axis[i],axis[j]))this.touch(i,j,d/1e7)
    }
    this.flush()
    if(this.edited)this.updateCover(0,0,24)
  }
  // Refresh late-arriving plants on a saved site.
  plantsReady(){
    if(!this.edited)return
    for(const reset of this.originalCover)reset()
    this.cover=[];this.originalCover=[]
    this.updateCover(0,0,24)
  }
}
