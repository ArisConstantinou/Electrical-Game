import type {Bond} from './fracture'
import * as T from 'three'
import {SiteKit,sequence} from './site-kit'
import {Plan,WallPlan} from './plan'

type Part={wall:WallPlan,mesh:T.Mesh,indices:Uint32Array,original:Uint32Array}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const unit=(t:number)=>Math.max(0,Math.min(1,t))
function grain(x:number,seed:number){
  let n=Math.imul(x,0x45d9f3b)^Math.imul(seed,0x9e3779b9)
  n=Math.imul(n^(n>>>16),0x7feb352d)
  return ((n^(n>>>15))>>>0)/2147483648-1
}
function band(t:number,seed:number){
  const n=Math.floor(t),u=t-n
  return mix(grain(n,seed),grain(n+1,seed),u*u*(3-2*u))
}
// Each margin is a single continuous profile. Smaller spalls break up the
// long trowel strokes without a random keep/discard decision per triangle.
function profile(t:number,seed:number){
  return .068*band(t*3.1,seed)+.025*band(t*8.6,seed+1)+.014*band(t*21,seed+2)
    +.007*band(t*47,seed+3)+.003*band(t*95,seed+4)
}
function join(a:number,b:number){
  const d=Math.max(0,.096-Math.abs(a-b))
  return Math.max(a,b)+d*d/.384
}

type ChaseDistance=(x:number,y:number)=>number
function finishedFields(w:WallPlan,shape:ChaseDistance){
  const chased=w.id===1
  const pitch=chased?.008:.015
  const nx=2*Math.ceil(w.width/(2*pitch)),ny=2*Math.ceil(w.height/(2*pitch))
  const dx=w.width/nx,dy=w.height/ny
  const rough=new Float32Array((nx+1)*(ny+1)).fill(-.00045)
  const paint=rough.slice()
  // The distance to the nearest edge cannot change faster than the distance
  // travelled. Only evaluate the fine samples inside blocks touching a chase.
  // Both layers use the same samples and hammer blows never call shape again.
  const span=6,reach=.5*(span-1)*Math.hypot(dx,dy)+.024
  for(let row=1;row<ny;row+=span)for(let col=1;col<nx;col+=span){
    const endX=Math.min(nx,col+span),endY=Math.min(ny,row+span)
    const center=chased?shape((col+endX-1)*dx*.5-w.width/2,(row+endY-1)*dy*.5):1
    const near=Math.abs(center)<=reach
    for(let j=row;j<endY;j++)for(let i=col;i<endX;i++){
      const k=j*(nx+1)+i
      if(!near){
        paint[k]=rough[k]=center<0?-.05:.05
        continue
      }
      const x=i*dx-w.width/2,y=j*dy,d=shape(x,y)
      // Correlated chips on both courses with a sharper, slightly wider loss
      // at the white edge. Leave the undisturbed paint plane smooth.
      const flake=.005*band(x*27+y*13,57)+.004*band(y*52-x*29,13)+.003*grain(k,76)
      const lip=.006+.002*band(x*37+y*39,19)+.0015*grain(k,52)
      rough[k]=d-flake
      paint[k]=d-flake-lip
    }
  }
  return {nx,ny,rough,paint}
}

const rows=38
type Band={position:Float32Array,normal:Float32Array,color:Float32Array,uv:Float32Array,index:Uint32Array,bins?:Map<number,number[]>}

// Cache only bands reached by tools. Replacing a chipped band also discards its
// lookup, so the tested triangles are the same ones currently drawn.
const bin=(v:number)=>Math.floor(v/.024)
function sampleFront(band:Band,x:number,y:number){
  const {position:p,index}=band
  if(!band.bins){
    const bins=band.bins=new Map<number,number[]>()
    for(let i=0;i<index.length;i+=3){
      const a=3*index[i],b=3*index[i+1],c=3*index[i+2]
      const x0=bin(Math.min(p[a],p[b],p[c])),x1=bin(Math.max(p[a],p[b],p[c]))
      const y0=bin(Math.min(p[a+1],p[b+1],p[c+1])),y1=bin(Math.max(p[a+1],p[b+1],p[c+1]))
      for(let u=x0;u<=x1;u++)for(let v=y0;v<=y1;v++){
        const key=u*256+v,list=bins.get(key)
        if(list)list.push(i)
        else bins.set(key,[i])
      }
    }
  }
  const candidates=band.bins.get(bin(x)*256+bin(y))
  if(!candidates)return 0
  let front=0
  for(let n=0;n<candidates.length;n++){
    const i=candidates[n],a=3*index[i],b=3*index[i+1],c=3*index[i+2]
    const bx=p[b]-p[a],by=p[b+1]-p[a+1],cx=p[c]-p[a],cy=p[c+1]-p[a+1]
    const det=bx*cy-by*cx
    if(!det)continue
    const px=x-p[a],py=y-p[a+1]
    const u=(px*cy-py*cx)/det,v=(py*bx-px*by)/det
    if(u>=0&&v>=0&&u+v<=1)front=Math.max(front,(1-u-v)*p[a+2]+u*p[b+2]+v*p[c+2])
  }
  return front
}

class Skin{
  private readonly bands=new Map<number,Band>()
  readonly nx:number
  readonly ny:number
  readonly dx:number
  readonly dy:number
  readonly field:Float32Array
  readonly painted:boolean
  constructor(readonly wall:WallPlan,plan:Plan,readonly finish:boolean,wear:number,fields?:ReturnType<typeof finishedFields>){
    const w=wall,half=w.width/2,H=w.height,seed=w.id*93,hero=w.id===1
    this.painted=!!fields
    this.nx=fields?.nx??2*Math.ceil(w.width/.021)
    this.ny=fields?.ny??2*Math.ceil(H/.021)
    this.dx=w.width/this.nx
    this.dy=H/this.ny
    if(fields){this.field=finish?fields.paint:fields.rough;return}
    const {nx,ny,dx,dy}=this
    this.field=new Float32Array((nx+1)*(ny+1))
    const outlets=plan.outlets.filter(o=>o.wall===w.id)
    const margin=(t:number,key:number,base:number)=>{
      const d=base+profile(t,seed+key)-.061
      const worn=.061+.5*(d+Math.sqrt(d*d+.0012))+.003*band(t*49,seed+key+5)
      const retreat=.038+.022*band(t*2.35,seed+key+6)+.012*band(t*10,seed+key+7)
        +.007*band(t*34,seed+key+8)+.003*band(t*60,seed+key+9)
      return finish?Math.max(.019,worn-Math.max(.009,retreat)):worn
    }
    const floor=[],ceiling=[]
    for(let i=0;i<=nx;i++){
      const x=i*dx-half
      floor.push(margin(x,0,.098+.05*Math.sin(2*x+seed)))
      ceiling.push(margin(x,10,.175+.092*Math.sin(2.6*x+w.id*.44)))
    }
    for(let j=0;j<=ny;j++){
      const y=j*dy
      const left=margin(y,20,hero?Math.max(.7-y*.28,.44+.1*Math.sin(y*4)):.15+wear*.19)
      const right=margin(y,30,hero?.26+.18*Math.sin(y*1.9):.13+wear*.08)
      for(let i=0;i<=nx;i++){
        const x=i*dx-half
        let d=join(Math.max(left-half-x,right-half+x),Math.max(floor[i]-y,ceiling[i]-H+y))
        // Preserve the clear working area, with radiused rather than square corners.
        for(const o of outlets){
          const a=Math.abs(o.x-x)-.26,b=Math.abs(o.y+.205-y)-.445
          d=Math.min(d,Math.hypot(Math.max(0,a),Math.max(0,b))-.036-(finish?.028:0))
        }
        // A single outside row also gives the outer perimeter a closed return.
        this.field[j*(nx+1)+i]=i&&j&&i<nx&&j<ny?d:-.00045
      }
    }
  }

  strip(b:Bond){
    let changed=false
    for(let j=1;j<this.ny;j++)for(let i=1;i<this.nx;i++){
      const k=j*(this.nx+1)+i
      if(this.field[k]<=0||b.solid(Math.floor(i*b.nx/this.nx),Math.floor(j*b.ny/this.ny)))continue
      this.field[k]=-.01
      this.dirty(j)
      changed=true
    }
    return changed
  }

  chip(x:number,y:number,r:number){
    const {dx,dy,nx,ny,field}=this
    const u=x+this.wall.width/2,R=r+(this.finish?(this.painted?.031:.036):.024)
    const reach=R+.019
    const changed:number[]=[]
    let removed=false
    for(let j=Math.max(1,Math.floor((y-reach)/dy));j<=Math.min(ny-1,(y+reach)/dy);j++){
      for(let i=Math.max(1,Math.floor((u-reach)/dx));i<=Math.min(nx-1,(u+reach)/dx);i++){
        const k=j*(nx+1)+i,d=Math.hypot(i*dx-u,j*dy-y)-R+.0025*grain(k,this.wall.id)
        if(d>=field[k])continue
        if(d<=0&&field[k]>0)removed=true
        changed.push(k,d)
      }
    }
    if(!removed)return false
    for(let i=0;i<changed.length;i+=2){
      field[changed[i]]=changed[i+1]
      this.dirty(Math.floor(changed[i]/(nx+1)))
    }
    return true
  }

  // A replay works against the same surface the player sees. Retain the
  // original field and its depth strips so a seek can put all the plaster
  // back without creating impact records in the player's save.
  timedChase(beats:readonly CoatBeat[]){
    const original=this.field.slice(),bands=new Map(this.bands),cut=new Set<number>()
    let cursor=0
    return (time:number)=>{
      let end=cursor
      while(end>0&&beats[end-1].at>time)end--
      while(end<beats.length&&beats[end].at<=time)end++
      if(cursor===end)return false
      let changed=false
      if(end<cursor){
        if(!Array.from(cut).some(i=>i>=end&&i<cursor)){cursor=end;return false}
        this.field.set(original)
        this.bands.clear()
        for(const [id,band] of bands)this.bands.set(id,band)
        cursor=0
        changed=true
      }
      while(cursor<end){
        const {x,y,r}=beats[cursor++]
        if(this.chip(x,y,r)){cut.add(cursor-1);changed=true}
      }
      return changed
    }
  }
  frontAt(x:number,y:number){
    if(Math.abs(x)>this.wall.width/2+.002||y<-.002||y>this.wall.height+.002)return 0
    // A lip can overhang the seam between two strips by up to 1.6 mm.
    const bottom=Math.floor((y-.002)/(rows*this.dy))*rows
    const top=Math.floor((y+.002)/(rows*this.dy))*rows
    let front=0
    for(let start=bottom;start<=top;start+=rows){
      const band=this.bands.get(start)
      if(band)front=Math.max(front,sampleFront(band,x,y))
    }
    return front
  }

  private dirty(row:number){
    // Include the neighbouring rows that share edge normals or transition fans.
    for(const j of [row-5,row+5])this.bands.delete(Math.floor(j/rows)*rows)
  }

  // Flood from the four attached margins. A detached piece of render cannot
  // remain suspended across a cut, even when it touches at just one corner.
  private release(){
    const {field,nx,ny}=this,stride=nx+1
    const kept=new Uint8Array(field.length),queue=new Int32Array(field.length)
    let n=0
    const add=(k:number)=>{if(!kept[k]&&field[k]>0){kept[k]=1;queue[n++]=k}}
    for(let i=1;i<nx;i++){add(i+stride);add(i+(ny-1)*stride)}
    for(let j=1;j<ny;j++){add(j*stride+1);add(j*stride+nx-1)}
    // A chase can enclose a sound patch still bonded to the masonry.
    if(this.painted)for(let k=0;k<field.length;k++)if(field[k]>.018)add(k)
    for(let i=0;i<n;i++){
      const k=queue[i]
      add(k-1);add(k+1);add(k-stride);add(k+stride)
    }
    for(let k=0;k<field.length;k++)if(!kept[k]&&field[k]>0){
      field[k]=-.005
      this.dirty(Math.floor(k/stride))
    }
  }

  // Keep a single draw and raycast target per layer. Cache strips of rows so
  // a blow only remeshes nearby cells, including any dislodged fragments.
  geometry(){
    this.release()
    let vertices=0,count=0
    for(let j=0;j<this.ny;j+=rows){
      if(!this.bands.has(j))this.bands.set(j,this.build(j,Math.min(j+rows,this.ny)))
      const band=this.bands.get(j)!
      vertices+=band.position.length/3
      count+=band.index.length
    }
    const geo=new T.BufferGeometry(),data=new Uint32Array(count)
    const position=new Float32Array(vertices*3),normal=new Float32Array(vertices*3)
    const color=new Float32Array(vertices*3),uv=new Float32Array(vertices*2)
    let offset=0,i=0
    for(let j=0;j<this.ny;j+=rows){
      const band=this.bands.get(j)!
      position.set(band.position,offset*3);normal.set(band.normal,offset*3)
      color.set(band.color,offset*3);uv.set(band.uv,offset*2)
      for(const id of band.index)data[i++]=offset+id
      offset+=band.position.length/3
    }
    geo.setAttribute('position',new T.BufferAttribute(position,3))
    geo.setAttribute('normal',new T.BufferAttribute(normal,3))
    geo.setAttribute('uv',new T.BufferAttribute(uv,2))
    geo.setAttribute('color',new T.BufferAttribute(color,3))
    geo.setIndex(new T.BufferAttribute(data,1))
    return {geo,data}
  }

  private build(start:number,stop:number){
    const {field:f,nx,ny,dx,dy,finish,wall}=this,stride=nx+1,half=wall.width/2
    const pos:number[]=[],uv:number[]=[],colors:number[]=[],active:number[]=[],halo:number[]=[]
    let indices=active
    const margin=new Set<number>()
    const first=Math.max(0,start-2),last=Math.min(ny,stop+2)
    const ids=new Int32Array((last-first+1)*stride),crossings=new Map<number,number>()
    const next=new Map<number,number>(),prev=new Map<number,number>()
    const scale=this.painted&&finish?.65:1.26
    const vertex=(x:number,y:number,z:number,shade:number,drop=0)=>{
      pos.push(x,y,z)
      uv.push((x+drop*.71)/scale,(y+drop*.94)/scale)
      colors.push(shade,shade*.993,shade*.975)
      return pos.length/3-1
    }
    const face=(x:number,y:number,d:number,key:number)=>{
      const sand=grain(key,wall.id)
      const rim=unit(1-d/.009)
      if(this.painted){
        const gap=Math.min(y,wall.height-y,half-Math.abs(x))
        let ambient=1-.39*Math.exp(-gap/.093)
        if(wall.id===1){
          // Diffuse occlusion in the mounting gaps behind the two appliances.
          const occlusion=(cx:number,cy:number,rx:number,ry:number)=>{
            const dx=Math.max(0,Math.abs(x-cx)-rx),dy=Math.max(0,Math.abs(y-cy)-ry)
            return Math.exp(-(dx*dx+dy*dy)/.012)
          }
          ambient*=1-.56*occlusion(1.65,1.92,.166,.39)-.69*occlusion(-1.85,.424,.247,.40)
        }
        const z=finish?.030:.016
        const shade=finish?.994+.006*sand:.96+.072*sand
        return vertex(x,y,z-rim*.00062,ambient*(shade-rim*(finish?.078:.18)))
      }
      const ambient=.58+.42*unit(Math.min(y,wall.height-y,half-Math.abs(x))/.145)
      const relief=.00077*Math.sin(14*x+6*y+wall.id)+.00031*Math.sin(37*y-19*x)
      const z=(finish?.024:.0156)+relief+sand*(finish?.00016:.00053)-rim*.00085
      return vertex(x,y,z,ambient*(.99+sand*(finish?.025:.065)-rim*.1))
    }
    const grid=(k:number)=>{
      if(ids[k-first*stride])return ids[k-first*stride]-1
      const id=face(k%stride*dx-half,Math.floor(k/stride)*dy,f[k],k)
      ids[k-first*stride]=id+1
      return id
    }
    const crossing=(a:number,b:number)=>{
      const key=Math.min(a,b)*2+ +(Math.abs(a-b)>1)
      const cached=crossings.get(key)
      if(cached!==undefined)return cached
      const t=Math.max(.055,Math.min(.945,f[a]/(f[a]-f[b])))
      const x=mix(a%stride,b%stride,t)*dx-half,y=mix(Math.floor(a/stride),Math.floor(b/stride),t)*dy
      const id=face(x,y,0,key)
      crossings.set(key,id)
      return id
    }
    // March the signed boundary, sharing intersections between neighbouring
    // cells. In a saddle case the two positive corners stay disconnected.
    const cell=(a:number)=>{
      const q=[a,a+1,a+stride+1,a+stride],ring:number[]=[]
      let exit=-1,enter=-1
      const connect=(u:number,v:number)=>{next.set(u,v);prev.set(v,u);if(indices===halo)margin.add(u)}
      const split=(f[q[0]]>0)===(f[q[2]]>0)&&(f[q[1]]>0)===(f[q[3]]>0)&&(f[q[0]]>0)!==(f[q[1]]>0)
      for(let n=0;n<4;n++){
        const u=q[n],v=q[(n+1)%4]
        if(split){
          if(f[u]>0){
            const b=crossing(u,v),c=crossing(u,q[(n+3)%4])
            indices.push(grid(u),b,c);connect(b,c)
          }
          continue
        }
        if(f[u]>0)ring.push(grid(u))
        if((f[u]>0)!==(f[v]>0)){
          const id=crossing(u,v)
          ring.push(id)
          if(f[u]>0)exit=id
          else enter=id
        }
      }
      for(let i=2;i<ring.length;i++)indices.push(ring[0],ring[i-1],ring[i])
      if(exit>=0)connect(exit,enter)
    }
    // Use one quad per two-by-two block away from the fracture. Split its
    // shared edges where a neighbouring block still uses the fine grid.
    const full=(k:number,d:number)=>f[k]>0&&f[k+d]>0&&f[k+d*2]>0
    for(let j=first;j<last;j+=2)for(let i=0;i<nx;i+=2){
      indices=j>=start&&j<stop?active:halo
      const a=j*stride+i,b=a+2,c=b+stride*2,d=a+stride*2
      if(!full(a,1)||!full(a+stride,1)||!full(d,1)){
        if(f[a]<=0&&f[b]<=0&&f[c]<=0&&f[d]<=0&&f[a+1]<=0&&f[d+1]<=0&&
          f[a+stride]<=0&&f[a+stride+1]<=0&&f[b+stride]<=0)continue
        cell(a);cell(a+1);cell(a+stride);cell(a+stride+1)
        continue
      }
      const bottom=!full(a-stride,1)||!full(a-2*stride,1)
      const right=!full(b+1,stride)||!full(b+2,stride)
      const top=!full(d+stride,1)||!full(d+2*stride,1)
      const left=!full(a-1,stride)||!full(a-2,stride)
      if(!(bottom||right||top||left)){
        indices.push(grid(a),grid(b),grid(c),grid(a),grid(c),grid(d))
        continue
      }
      const m=grid(a+stride+1)
      const fan=(u:number,v:number,split:boolean)=>{
        if(split)indices.push(grid(u),grid((u+v)/2),m,grid((u+v)/2),grid(v),m)
        else indices.push(grid(u),grid(v),m)
      }
      fan(a,b,bottom);fan(b,c,right);fan(c,d,top);fan(d,a,left)
    }
    // Roll the broken lip into the backing. Limit the roll by both adjoining
    // segments so tight notches cannot produce crossed strips or long spikes.
    const returns=new Map<number,number>()
    for(const [a,b] of next){
      if(!prev.has(a))continue
      const p=prev.get(a)!,x=pos[a*3],y=pos[a*3+1],z=pos[a*3+2]
      const ax=x-pos[p*3],ay=y-pos[p*3+1],bx=pos[b*3]-x,by=pos[b*3+1]-y
      const la=Math.hypot(ax,ay),lb=Math.hypot(bx,by)
      const r=Math.min(this.painted?.00095:.0016,.28*la,.28*lb)
      const u=x+r*(ay/la+by/lb)*.5,v=y-r*(ax/la+bx/lb)*.5
      const light=colors[a*3],back=finish?.013:-.015
      const lip=vertex(u,v,z-.0018,light*.87,.002)
      vertex(u,v,back,light*(finish?.49:.37),z-back)
      returns.set(a,lip)
    }
    for(const [a,b] of next){
      if(!returns.has(a)||!returns.has(b))continue
      indices=margin.has(a)?halo:active
      const p=returns.get(a)!,q=returns.get(b)!
      indices.push(a,p,b,p,q,b,p,p+1,q,p+1,q+1,q)
    }
    const g=new T.BufferGeometry()
    const position=new Float32Array(pos)
    g.setAttribute('position',new T.BufferAttribute(position,3))
    g.setIndex(active.concat(halo))
    g.computeVertexNormals()
    const normal=g.attributes.normal.array as Float32Array
    return {position,normal,color:new Float32Array(colors),uv:new Float32Array(uv),index:new Uint32Array(active)}
  }
}

// Two broken layers of hand-applied render. The open band between the two
// fronts is the rough scratch coat, with the original clay visible behind.
type CoatBeat={x:number,y:number,r:number,at:number}
export class RenderCoat{
  kit=new SiteKit()
  readonly chips:[number,number,number,number][]=[]
  readonly parts:Part[]=[]
  private skins=new Map<Part,Skin>()
  private layers=new Map<number,Skin[]>()
  constructor(scene:T.Scene,plan:Plan,shape?:ChaseDistance){
    const kit=this.kit,rand=sequence(523)
    const top=shape
      ?kit.material('White lime paint',0xf3f2ef,.88,1,undefined,'plastered_wall_03-normal-512.webp',.12)
      :kit.material('Lime render',0xe8dfce,.91,1,'plastered_wall_03-albedo-512.webp','plastered_wall_03-normal-512.webp',.64)
    const rough=kit.material('Exposed scratch coat',0xc2b59d,1,1,'concrete-wall-009-albedo-1k.jpg','concrete-wall-009-normal-1k.jpg',1.08)
    top.side=rough.side=T.DoubleSide
    const clay=shape?undefined:kit.material('Fallen tile fragments',0x9b4426,.96)
    const chalk=shape?undefined:kit.material('Mortar crumbs',0xa5977b,.99)
    for(const w of plan.walls){
      const color=rand()
      if(clay&&chalk){
        const s=Math.sin(w.yaw),c=Math.cos(w.yaw)
        const point=(x:number,y:number,z:number):[number,number,number]=>[w.x+x*c+z*s,y,w.z-x*s+z*c]
        for(let i=0;i<Math.ceil(w.width*4);i++){
          const [x,,z]=point((rand()-.5)*w.width,0,.01)
          kit.contact(x,0,z,1.22,.31+rand()*.21,w.yaw)
        }
        for(let i=0;i<w.width*33;i++){
          const a=(rand()-.5)*w.width, d=.015+Math.pow(rand(),3)*.33
          const large=rand()<.043
          const r=(large?.04:.002)+Math.pow(rand(),3)*(large?.049:.023)
          const g=new T.DodecahedronGeometry(r,0)
          g.scale(.65+rand(),.22+rand()*.25,.3+rand()*.5)
          g.rotateY(rand()*6.28)
          const [x,y,z]=point(a,.28*r,d)
          kit.add(g.translate(x,y,z),rand()<.61?clay:chalk,.55+rand()*.56)
          if(r>.012)kit.contact(x,0,z,4*r,3*r)
        }
        if(w.width<.56)continue
      }
      const fields=shape?finishedFields(w,shape):undefined
      const layers:Skin[]=[]
      this.layers.set(w.id,layers)
      for(const material of [rough,top]){
        const skin=new Skin(w,plan,material===top,color,fields)
        const {geo,data}=skin.geometry()
        const mesh=new T.Mesh(geo,material)
        mesh.position.set(w.x,0,w.z)
        mesh.rotation.y=w.yaw
        mesh.castShadow=mesh.receiveShadow=true
        mesh.name=material.name
        kit.root.add(mesh)
        const part={wall:w,mesh,indices:data,original:data.slice()}
        this.parts.push(part)
        this.skins.set(part,skin)
        layers.push(skin)
      }
    }
    kit.flush()
    scene.add(kit.root)
  }
  frontAt(id:number,x:number,y:number):number{
    const layers=this.layers.get(id)
    return layers?Math.max(layers[0].frontAt(x,y),layers[1].frontAt(x,y)):0
  }
  timedChase(id:number,beats:readonly CoatBeat[]){
    const tools=Array.from(this.skins).filter(([part])=>part.wall.id===id).map(([part,skin])=>{
      const original=part.mesh.geometry,data=part.indices
      const seek=skin.timedChase(beats)
      return (time:number)=>{
        if(!seek(time))return
        if(part.mesh.geometry!==original)part.mesh.geometry.dispose()
        if(!beats.length||time<beats[0].at){
          part.indices=data
          part.mesh.geometry=original
          // The original buffers survive a rewind. In Three r185 the same
          // geometry ID can still be cached for a recently culled layer.
          // Invalidate its attribute binding before drawing it again.
          original.attributes.position.needsUpdate=true
        }else{
          const next=skin.geometry()
          part.indices=next.data
          part.mesh.geometry=next.geo
        }
      }
    })
    return (time:number)=>{for(const seek of tools)seek(time)}
  }
  unsupported(id:number,b:Bond){
    for(const [part,skin] of this.skins){
      if(part.wall.id!==id||!skin.strip(b))continue
      const {geo,data}=skin.geometry()
      part.mesh.geometry.dispose()
      part.mesh.geometry=geo
      part.indices=data
    }
  }
  chip(id:number,x:number,y:number,r:number){
    let changed=false
    for(const [part,skin] of this.skins){
      if(part.wall.id!==id||!skin.chip(x,y,r))continue
      const {geo,data}=skin.geometry()
      part.mesh.geometry.dispose()
      part.mesh.geometry=geo
      part.indices=data
      changed=true
    }
    if(changed)this.chips.push([id,x,y,r])
    return changed
  }
  dispose(){this.layers.clear();this.skins.clear();this.kit.dispose()}
}
