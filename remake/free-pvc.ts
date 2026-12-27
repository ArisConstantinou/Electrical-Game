import * as T from 'three'
import {cutList,cutMessage} from './pvc-stock'
import {BendStock} from './bend-stock'
import {finishPlaced,loosePipe} from './installation'
import {pipeZ,pipeRadius,clearance,distanceToRun} from './route'
import {snapPipe,tracePipe,obstruction,type XY} from './tracing'
import {widthOf} from './plan'
import {covers,inThroat,lead,ports,type Box,type Links,type Port} from './ports'
import type {Aim,Wall} from './world'
import type {Work} from './work'
import {occupiedByFixture} from './house/renovation'
import {crewTrace} from './crew-pipe'
import {pipeBed} from './mortar'
import {Film} from './slurry'
import {floorRoute,floorTail,floorMeshPath,type FloorLinks,type FloorRoute,type FloorRun} from './floor-route'

type Pipe={floor?:FloorRun,stock:ReturnType<typeof cutList>,id:number,wall:Wall,back:boolean,path:T.Vector3[],group:T.Group,length:number,age:number,links:Links,crew:boolean,secured:boolean,beds?:Film[]}
type End={wall:Wall,back:boolean,point:T.Vector3,box?:Box}
export type SavedPVC={floor?:boolean,id:number,back:boolean,xy:number[],links?:Links,pipeId?:number,crew?:boolean,secured?:boolean}
function dispose(obj:T.Object3D){
  obj.removeFromParent()
  obj.traverse(c=>{
    if(c instanceof T.Mesh){
      c.geometry.dispose()
      for(const m of Array.isArray(c.material)?c.material:[c.material])m.dispose()
    }
  })
}
const invert=(wall:Wall,back:boolean)=>back?-wall.spec.depth-pipeZ:pipeZ
const pointOf=(p:T.Vector3)=>[p.x,p.y]
const supportCount=(pipe:Pipe)=>Math.max(1,Math.min(3,Math.ceil(pipe.length/.32)))
const bucket=(u:number,v:number)=>u*512+v
// Spatial bins avoid testing every sample of an installed pipe during A*.
function occupied(paths:T.Vector3[][],radius=.012){
  const bins=new Map<number,T.Vector3[]>()
  for(const path of paths)for(const p of path){
    const x=Math.floor(p.x/.04),y=Math.floor(p.y/.04)
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
      const key=bucket(i,j)
      let list=bins.get(key)
      if(!list)bins.set(key,list=[])
      list.push(p)
    }
  }
  return (x:number,y:number)=>{
    const pts=bins.get(bucket(Math.floor(x/.04),Math.floor(y/.04)))
    return !!pts?.some(p=>(p.x-x)**2+(p.y-y)**2<radius**2)
  }
}

// Small push-in clips locate the tube against the surviving web. Keep
// each clip in the open volume and the stem against its measured backing.
function clips(group:T.Group,wall:Wall,path:T.Vector3[],back:boolean,length:number){
  const count=Math.ceil(length/.39)
  const mat=new T.MeshStandardMaterial({color:0x9ba3a0,metalness:.34,roughness:.5})
  const profile=[[10,-5],[10.75,-5],[11.25,-4.4],[11.25,4.4],[10.75,5],[10,5],[10,-5]]
    .map(([r,y])=>new T.Vector2(r/1000,y/1000))
  const facing=back?1:-1
  let cursor=1,travel=path[1].distanceTo(path[0])
  for(let i=0;i<count;i++){
    const goal=(i+.5)/count*length
    while(cursor<path.length-2&&travel<goal){
      cursor++;travel+=path[cursor].distanceTo(path[cursor-1])
    }
    const p=path[cursor],dir=path[cursor+1].clone().sub(path[cursor-1]).normalize()
    const d=wall.body.contactDepth(p.x,p.y,back)
    if(!Number.isFinite(d)||d>=wall.spec.depth-.0001||d<clearance)continue
    const ring=new T.Mesh(new T.LatheGeometry(profile,40),mat)
    ring.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir)
    ring.position.copy(p)
    ring.name='PVC retaining band'
    const span=d+pipeZ-.010
    const pin=new T.Mesh(new T.CylinderGeometry(.0028,.0032,span,16),mat)
    pin.rotation.x=Math.PI/2
    pin.position.copy(p);pin.position.z+=facing*(.010+span/2)
    pin.name='Clip foot'
    ring.castShadow=ring.receiveShadow=pin.castShadow=pin.receiveShadow=true
    group.add(ring,pin)
  }
}

export class FreePVC {
  readonly bends=new BendStock()
  takeBend(path:T.Vector3[]){return this.bends.take(this.work.world.scene,path)}
  pipes:Pipe[]=[]
  private next=1
  private casts=new Map<Pipe,{films:Film[],pending:number,age:number}>()
  get settling(){
    for(const pipe of this.casts.keys())if(!pipe.secured)return true
    return false
  }
  crewApplying(id:number){
    const pipe=this.pipes.find(p=>p.id===id)
    return !!pipe&&!pipe.secured&&this.casts.has(pipe)
  }
  start:End|null=null
  // A start pin and a warning can coexist. Keep both programs alive across
  // adjustments instead of retiring the last user of the ring on every click.
  private markers:T.Mesh<T.RingGeometry,T.MeshBasicMaterial>[]=[]
  prepareMarker(index=0){
    return this.markers[index]??=new T.Mesh(new T.RingGeometry(.012,.016,48),new T.MeshBasicMaterial({side:T.DoubleSide,depthWrite:false}))
  }
  private pin?:T.Mesh
  private warning?:T.Mesh
  private visible=true
  // Only steer the prop. The camera always belongs to the player.
  get seat(){
    const pipe=this.pipes.at(-1)
    if(!pipe||pipe.crew||pipe.age>=1)return undefined
    const p=pipe.path.at(-1)!,a=pipe.path[Math.max(0,pipe.path.length-8)]
    const localX=(pipe.back?-1:1)*(p.x-a.x)
    const roll=Math.atan2(p.y-a.y,localX)
    return {length:pipe.stock.cuts.at(-1),roll:roll>Math.PI/2?roll-Math.PI:roll< -Math.PI/2?roll+Math.PI:roll,progress:pipe.age}
  }
  constructor(private work:Work){}
  mode:'wall'|'floor'|'crew'='wall'
  dispatch?:(route:FloorRoute)=>string|undefined
  reserved?:(id:number)=>string[]
  cycle(){
    this.mode=this.mode==='wall'?'floor':this.mode==='floor'?'crew':'wall'
    this.clearMarkers()
    return this.mode==='wall'?'Wall PVC · Select a chase or box':
      this.mode==='crew'?'Apprentice · Select two boxes for floor PVC':'Floor PVC · Select two boxes'
  }
  floorBoxes(){
    const boxes:Box[]=[...this.work.boxes.items]
    // Free box IDs are positive. Negative IDs are stable plan indices.
    this.work.outlets.forEach((o,i)=>{
      if(!this.work.jobs[i]?.placed)return
      const wall=this.work.world.walls.find(w=>w.spec.id===o.wall)
      if(wall)boxes.push({...o,wall,id:-1-i,back:false,levelled:this.work.jobs[i].levelled})
    })
    return boxes
  }
  planFloor(from:number,to:number,fixed?:FloorLinks){
    const boxes=this.floorBoxes(),a=boxes.find(b=>b.id===from),b=boxes.find(b=>b.id===to)
    if(!a||!b)return {error:'Restore both boxes',route:undefined}
    return floorRoute(this.work,a,b,boxes,fixed)
  }
  private refresh(ids:Set<number>){
    this.work.boxes.refresh(ids)
    for(const id of ids)if(id<0&&this.work.jobs[-id-1]?.placed)this.work.refresh(-id-1)
  }
  planTail(from:number,port:string){
    const boxes=this.floorBoxes(),a=boxes.find(b=>b.id===from)
    return a?floorTail(this.work,a,boxes,port):{error:'Restore the box',route:undefined}
  }
  fitFloor(route:FloorRun,crew:boolean,pipeId?:number){
    const {wall,back}=route.legs[0]
    const length=this.add(wall,back,route.path,false,route.links,{crew,secured:true,pipeId},route)
    this.refresh(new Set(route.links.flatMap(l=>l?[l.box]:[])))
    return length
  }
  private floorPick(hit:Aim){
    return this.floorBoxes().find(b=>b.wall===hit.wall&&b.back===hit.back&&covers(b,hit.local,.019))
  }
  private placeFloor(hit:Aim){
    const box=this.floorPick(hit)
    if(!box)return 'Select a fitted box for the floor run'
    if(!this.start?.box){
      if(box.angle||box.levelled===false)return 'Level this box first'
      const taken=this.used(box.id).concat(this.reserved?.(box.id)??[])
      const open=ports(box).filter(p=>p.normal.y===-1&&!taken.includes(p.link.port))
      if(!open.length)return 'No free entry under this box'
      this.start={wall:box.wall,back:box.back,box,point:hit.local.clone()}
      this.pin=this.ring(box.wall,{x:box.x,y:box.y-.036},box.back,0x68ffcf)
      return 'Bottom entry · Select another box'
    }
    const {route,error}=this.planFloor(this.start.box.id,box.id)
    if(!route)return error
    if(this.mode==='crew'){
      if(!this.dispatch)return 'Crew unavailable'
      const issue=this.dispatch(route)
      if(issue)return issue
      this.clearMarkers()
      return 'Floor PVC assigned · Step aside'
    }
    this.fitFloor(route,false)
    this.clearMarkers()
    return 'Boxes connected · '+cutMessage(cutList(route.path))
  }
  private legs(p:Pipe){
    return p.floor?.legs??[p]
  }
  wallPaths(wall:Wall,back:boolean,omit?:Pipe){
    return this.pipes.flatMap(p=>p===omit?[]:this.legs(p).filter(l=>l.wall===wall&&l.back===back).map(l=>l.path))
  }
  private clearMarkers(){
    this.pin?.removeFromParent()
    this.warning?.removeFromParent()
    this.pin=this.warning=undefined
    this.start=null
  }
  private ring(wall:Wall,p:XY,back:boolean,color:number){
    const ring=this.prepareMarker(this.pin?1:0)
    ring.material.color.setHex(color)
    ring.position.set(p.x,p.y,back?-wall.spec.depth-.021:.034)
    ring.raycast=()=>{}
    ring.visible=this.visible
    wall.objects.add(ring)
    return ring
  }
  tick(dt:number,visible:boolean){
    this.visible=visible
    if(this.pin)this.pin.visible=visible
    if(this.warning)this.warning.visible=visible
    for(const [pipe,cast] of this.casts){
      for(const film of cast.films)film.tick(dt)
      if(!cast.pending&&cast.films.every(f=>!f.applying&&f.fraction===1))pipe.secured=true
      cast.age+=dt
      if(pipe.secured&&cast.age>15)this.casts.delete(pipe)
    }
    // Generate at most one mortar surface per frame across the crew,
    // while the pipe seats and the apprentice reaches for a trowel.
    // The empty films stay invisible until actual material arrives.
    let prepare=dt>0
    for(const pipe of this.pipes){
      if(prepare&&pipe.crew&&!pipe.secured&&!this.casts.has(pipe)&&
        (pipe.beds?.length??0)<supportCount(pipe)){
        this.beds(pipe,false,1)
        prepare=false
      }
      if(pipe.age>=1)continue
      pipe.age=Math.min(1,pipe.age+dt/.31)
      const t=pipe.age
      pipe.group.position.z=(pipe.back?-1:1)*.059*(1-t*t*(3-2*t))
      pipe.group.updateMatrixWorld(true)
    }
  }
  private reader(wall:Wall,back:boolean,open:Port[]=[],omit?:Pipe,draft?:Box,extra:T.Vector3[][]=[]){
    const w=wall.spec,{jobs,outlets,paths,world}=this.work
    const lines=this.wallPaths(wall,back,omit).concat(extra)
    const cases=this.work.boxes.items.filter(b=>b.wall===wall&&b.back===back)
    if(draft)cases.push(draft)
    if(!back)outlets.forEach((o,i)=>{if(o.wall===w.id&&jobs[i].pipe)lines.push(paths[i])})
    const blocked=occupied(lines)
    const boxes=back?[]:outlets.filter((o,i)=>o.wall===w.id&&jobs[i].placed)
    const mounts=this.work.fixings.serialize().filter(m=>m.wall===w.id&&(m.z< -w.depth/2)===back)
    return (x:number,y:number)=>{
      if(Math.abs(x)>w.width/2||y<0||y>w.height||blocked(x,y)||this.work.db?.occupies(wall,x,y,back,.012))return 0
      for(const b of cases){
        if(covers(b,{x,y},.002)&&!open.some(p=>p.link.box===b.id&&inThroat(p,x,y)))return 0
      }
      if(mounts.some(m=>(x-m.x)**2+(y-m.y)**2<.008**2))return 0
      if(!back){
        if(wall.frontAt?.(x,y))return 0
        if(world.plan.finished&&w.id===1&&occupiedByFixture(x,y))return 0
        if(boxes.some(o=>Math.abs(x-o.x)<widthOf(o)/2+.002&&Math.abs(y-o.y)<.04))return 0
      }
      const depth=wall.body.contactDepth(x,y,back)
      return depth>=w.depth-.0001?0:depth
    }
  }
  near(hit:Aim,r=.032){
    let closest:Pipe|undefined
    for(const pipe of this.pipes){
      for(const leg of this.legs(pipe)){
        if(leg.wall!==hit.wall||leg.back!==hit.back)continue
        const d=distanceToRun(hit.local,leg.path)
        if(d<r){r=d;closest=pipe}
      }
    }
    return closest
  }
  clashes(wall:Wall,path:T.Vector3[]){
    const test=occupied(this.wallPaths(wall,false),pipeRadius*2+.002)
    return path.some(p=>test(p.x,p.y))
  }
  boxBlocked(wall:Wall,x:number,y:number,width:number){
    return this.wallPaths(wall,false).some(path=>path.some(p=>Math.abs(p.x-x)<width/2+pipeRadius&&Math.abs(p.y-y)<.037+pipeRadius))
  }
  // A chisel corner can hit the curved outside of a pipe while the
  // crosshair still sees masonry. Query the wall-side profile per probe.
  private contacts(wall:Wall){
    const mounted=this.pipes.flatMap(pipe=>this.legs(pipe).filter(l=>l.wall===wall).map(leg=>({pipe,leg})))
    if(!mounted.length){wall.pipeDepth=undefined;return}
    const grid=new Map<number,{pipe:Pipe,p:T.Vector3,rear:boolean}[]>()
    for(const {pipe,leg} of mounted)for(const p of leg.path){
      const bx=Math.floor(p.x/.026),by=Math.floor(p.y/.026)
      for(let x=bx-1;x<=bx+1;x++)for(let y=by-1;y<=by+1;y++){
        const key=bucket(x,y)
        let bin=grid.get(key)
        if(!bin)grid.set(key,bin=[])
        bin.push({pipe,p,rear:leg.back})
      }
    }
    wall.pipeDepth=(x,y,back)=>{
      const bin=grid.get(bucket(Math.floor(x/.026),Math.floor(y/.026)))
      let depth=Infinity
      if(bin)for(const {pipe,p,rear} of bin){
        if(rear!==back)continue
        const radial=.0114**2-(x-p.x)**2-(y-p.y)**2
        if(radial>0)depth=Math.min(depth,(back?wall.spec.depth+p.z:-p.z)-Math.sqrt(radial)-(back?-1:1)*pipe.group.position.z)
      }
      return depth
    }
  }
  private add(wall:Wall,back:boolean,path:T.Vector3[],animate:boolean,links:Links,prior?:{pipeId?:number,crew?:boolean,secured?:boolean},floor?:FloorRun){
    const group=loosePipe(floor?floorMeshPath(path):path,back,!!floor,wall)
    const length=path.reduce((sum,p,i)=>i?sum+p.distanceTo(path[i-1]):0,0)
    if(!floor)clips(group,wall,path,back,length)
    finishPlaced(group,this.work.world)
    wall.objects.add(group)
    const preferred=prior?.pipeId
    const id=preferred&&Number.isSafeInteger(preferred)&&preferred>0&&!this.pipes.some(p=>p.id===preferred)?preferred:this.next
    this.next=Math.max(this.next,id+1)
    const pipe={id,wall,back,path,group,floor,stock:cutList(path),length,age:animate?0:1,links,crew:!!prior?.crew,secured:!!prior?.secured}
    this.pipes.push(pipe)
    if(pipe.secured&&!floor)this.beds(pipe,true)
    this.contacts(wall)
    if(floor?.legs[1]&&floor.legs[1].wall!==wall)this.contacts(floor.legs[1].wall)
    if(animate)this.tick(0,this.visible)
    wall.root.updateMatrixWorld(true)
    return length
  }
  // Work on an independent trace so a second operator cannot move or
  // consume the player's live endpoint selection.
  seatCrew(wall:Wall,back:boolean,points:number[],startBox?:number,endBox?:number):
    {error:string,problem?:XY,pipe?:Pipe}{
    const find=(id?:number)=>this.work.boxes.items.find(b=>b.id===id&&b.wall===wall&&b.back===back)
    const first=find(startBox),last=find(endBox)
    if(startBox!==undefined&&!first||endBox!==undefined&&!last)return {error:'Restore the box at the end of the chase'}
    const result=crewTrace(wall,back,points,first,last,id=>this.used(id).concat(this.reserved?.(id)??[]),open=>this.reader(wall,back,open))
    if(result.error)return {error:result.error,problem:result.problem}
    this.add(wall,back,result.path,true,result.links,{crew:true})
    const pipe=this.pipes.at(-1)!
    this.work.boxes.refresh(new Set(pipe.links.flatMap(link=>link?[link.box]:[])))
    return {error:'',pipe}
  }
  // Measure saddles in the pipe's tangent frame, including on the rear
  // wall. Each cast fills the actual air space above the recessed tube.
  private beds(pipe:Pipe,filled:boolean,budget=Infinity){
    const {path,wall,back,group,length}=pipe
    const count=supportCount(pipe),films=filled?[]:(pipe.beds??=[])
    const limit=Math.min(count,films.length+budget)
    const side=back?-1:1
    let k=1,travel=path[1].distanceTo(path[0])
    for(let i=films.length;i<limit;i++){
      const target=(i+.5)*length/count
      while(k<path.length-2&&travel<target){
        ++k;travel+=path[k-1].distanceTo(path[k])
      }
      const p=path[k],axis=path[k+1].clone().sub(path[k-1]).normalize()
      const nx=axis.y*side,ny=-axis.x*side
      const read=(x:number,y:number)=>wall.body.contactDepth(p.x+nx*x+axis.x*y,p.y+ny*x+axis.y*y,back)
      const width=(sign:number)=>{
        for(let r=.015;r<=.06;r+=.002)if(read(sign*r,0)<.022)return r+.003
        return .06
      }
      const mesh=pipeBed(width(-1),width(1),wall.spec.id*31+k)
      mesh.position.set(p.x,p.y,back?-wall.spec.depth:0)
      mesh.rotation.set(0,back?Math.PI:0,-Math.atan2(axis.x*side,axis.y),'YXZ')
      group.add(mesh)
      if(!filled)films.push(new Film(mesh,(x,y)=>Math.abs(x)<=pipeRadius?
        -pipeZ-Math.sqrt(pipeRadius**2-x*x):Math.min(.026,read(x,y))))
    }
    group.updateMatrixWorld(true)
    return films
  }
  secureCrew(id:number,from:T.Vector3){
    const pipe=this.pipes.find(p=>p.id===id)
    const {station}=this.work.world
    if(!pipe||pipe.secured||pipe.age<1||this.casts.has(pipe)||
      station.servings<=(this.work.casting&&this.work.loaded?1:0))return false
    const films=this.beds(pipe,false),cast={films,pending:films.length,age:0}
    pipe.beds=undefined
    this.casts.set(pipe,cast)
    const normal=new T.Vector3(0,0,pipe.back?-1:1).transformDirection(pipe.wall.root.matrixWorld)
    station.servings--
    for(const [i,film] of films.entries()){
      const point=film.aim(0,0),to=film.mesh.localToWorld(point.clone())
      this.work.throws.launch(from.clone(),to,1,i*.04,()=>{
        if(!this.casts.has(pipe))return
        this.work.fx('trowel')
        this.work.throws.splash(to,normal,5,1)
        film.deposit(point.x,point.y,1,1,0)
        cast.pending--
      })
    }
    return true
  }
  used(id:number){
    return this.pipes.flatMap(p=>p.links.flatMap(link=>link?.box===id?[link.port]:[]))
  }
  forget(box:Box){
    if(this.start?.box===box)this.clearMarkers()
  }
  // Start close enough to retrim a loose end, never cut a hole across
  // a complete run. The old pipe stays live until all its new ends pass.
  endsAt(b:Box){
    const hits:{pipe:Pipe,side:0|1}[]=[]
    for(const pipe of this.pipes){
      if(pipe.wall!==b.wall||pipe.back!==b.back)continue
      for(const side of [0,1] as const){
        if(!pipe.links[side]&&covers(b,pipe.path[side?pipe.path.length-1:0],.022))hits.push({pipe,side})
      }
    }
    return hits
  }
  boxConflict(b:Box){
    for(const pipe of this.pipes){
      if(pipe.floor){
        if(pipe.floor.legs.some(l=>l.wall===b.wall&&l.back===b.back&&l.path.some(p=>covers(b,p,.012))))return 'PVC crosses this recess · L then R to lift'
        continue
      }
      if(pipe.wall!==b.wall||pipe.back!==b.back)continue
      const first=!pipe.links[0]&&covers(b,pipe.path[0],.022),last=!pipe.links[1]&&covers(b,pipe.path.at(-1)!,.022)
      if(first&&last)return 'Keep at least one end outside the box'
      if(!first&&!last&&pipe.path.some(p=>covers(b,p,.012)))return 'PVC crosses this recess · L then R to lift'
    }
    return ''
  }
  private endpoint(wall:Wall,back:boolean,p:XY){
    const hit=this.work.boxes.items.find(b=>b.wall===wall&&b.back===back&&covers(b,p,.014))
    return hit
  }
  private options(box:Box,aim:XY,toward:XY,read:(x:number,y:number)=>number,extra:string[]=[]){
    const taken=this.used(box.id).concat(this.reserved?.(box.id)??[],extra)
    const dir=new T.Vector3(toward.x-box.x,toward.y-box.y,0).normalize()
    const pick=Math.hypot(aim.x-box.x,aim.y-box.y)
    // A centred click chooses the side facing the run. A precise click
    // near the rim gives that knockout priority, even for a return bend.
    const rank=(p:Port)=>{
      const face=lead(p,.006)
      return Math.hypot(face.x-aim.x,face.y-aim.y)-(pick<.021?.085:.018)*dir.dot(p.normal)
    }
    return ports(box).filter(p=>{
      if(taken.includes(p.link.port))return false
      for(const distance of [.01,.016,.022]){
        const v=lead(p,distance)
        for(const offset of [-.0115,0,.0115]){
          const d=read(v.x+p.normal.y*offset,v.y-p.normal.x*offset)
          if(!(d>=clearance&&Number.isFinite(d)))return false
        }
      }
      return true
    }).sort((a,b)=>rank(a)-rank(b))
  }
  private connect(start:End,goal:T.Vector3,endBox?:Box){
    const {wall,back,box}=start,{width,height}=wall.spec,z=invert(wall,back)
    const read=this.reader(wall,back)
    const first=box?this.options(box,start.point,goal,read):[undefined]
    const last=endBox?this.options(endBox,goal,start.point,read):[undefined]
    const invalid=(error:string,problem?:XY)=>({path:[] as T.Vector3[],error,problem,links:[null,null] as Links})
    if(box&&box===endBox)return invalid('Choose another box or a chase end')
    if(!first.length||!last.length)return invalid('Widen the chase beside a free box entry',!first.length?start.point:goal)
    let issue:ReturnType<typeof invalid>|undefined
    // Try preferred pairs first. This also handles a route that initially
    // turns away from the destination, and two runs entering the same box.
    for(let n=0;n<first.length+last.length-1;n++)for(let i=0;i<first.length;i++){
      if(n<i||n-i>=last.length)continue
      const a=first[i],b=last[n-i]
      const open=[a,b].filter((p):p is Port=>!!p)
      const verify=open.length?this.reader(wall,back,open):read
      const result=tracePipe(start.point,goal,width,height,read,z,a,b,verify)
      if(!result.error)return {...result,links:[a?.link??null,b?.link??null] as Links}
      issue??=invalid(result.error,result.problem)
    }
    return issue!
  }
  refit(b:Box){
    const {wall,back}=b,{width,height}=wall.spec
    const changes:{pipe:Pipe,path:T.Vector3[],links:Links}[]=[]
    const punched:string[]=[]
    const ends=this.endsAt(b)
    for(const {pipe,side} of ends){
      if(this.crewApplying(pipe.id))return {error:'Wait for the conduit mortar to settle',count:0}
      const old=side?pipe.path.slice().reverse():pipe.path
      const read=this.reader(wall,back,[],pipe,b,changes.map(c=>c.path))
      const farLink=pipe.links[side?0:1]
      const far=this.work.boxes.items.find(x=>x.id===farLink?.box)
      const farPort=far&&ports(far).find(p=>p.link.port===farLink!.port)
      // Preserve the rest of the user's run, including any bends, clips
      // and the precise knockout on an already connected distant box.
      let k=1
      while(k<old.length-1&&Math.hypot(old[k].x-b.x,old[k].y-b.y)<.155)k++
      if(old[k].distanceTo(old.at(-1)!)<.075)k=old.length-1
      const whole=k===old.length-1
      const choices=this.options(b,old[0],old[k],read,punched)
      for(const port of choices){
        const verify=this.reader(wall,back,farPort?[port,farPort]:[port],pipe,b,changes.map(c=>c.path))
        const trace=tracePipe(old[0],old[k],width,height,read,invert(wall,back),port,whole?farPort:undefined,verify)
        if(trace.error)continue
        const path=trace.path
        if(!whole){
          const end=path.at(-1)!
          if(end.distanceTo(old[k])>.006)continue
          path[path.length-1]=old[k]
          for(let j=k+1;j<old.length;j++)path.push(old[j])
        }
        if(path.some((p,i)=>i&&p.distanceTo(path[i-1])>.0041)||obstruction(path,verify))continue
        const links:Links=[...pipe.links]
        links[side]=port.link
        if(side)path.reverse()
        changes.push({pipe,path,links});punched.push(port.link.port)
        break
      }
      if(changes.length===0||changes.at(-1)!.pipe!==pipe)return {error:'Cannot seat PVC · widen beside the box or lift the pipe',count:0}
    }
    for(const {pipe,path,links} of changes){
      const index=this.pipes.indexOf(pipe)
      this.pipes.splice(index,1)
      dispose(pipe.group)
      this.casts.delete(pipe)
      this.add(wall,back,path,false,links,{pipeId:pipe.id,crew:pipe.crew,secured:pipe.secured})
      this.pipes.splice(index,0,this.pipes.pop()!)
    }
    if(this.start&&this.start.wall===wall&&this.start.back===back&&covers(b,this.start.point,.014))this.clearMarkers()
    return {error:'',count:changes.length}
  }
  place(hit:Aim){
    if(this.mode!=='wall')return this.placeFloor(hit)
    const {wall,back,local}=hit,{width,height}=wall.spec
    if(this.start&&(wall!==this.start.wall||back!==this.start.back))return 'Stay on this wall face · R cancels the start'
    const read=this.reader(wall,back),z=invert(wall,back)
    if(this.warning){this.warning.removeFromParent();this.warning=undefined}
    const box=this.endpoint(wall,back,local)
    if(!this.start){
      if(box){
        const picks=this.options(box,local,local,read)
        if(!picks.length)return 'Open a chase at a free box entry'
        this.start={wall,back,box,point:local.clone()}
        this.pin=this.ring(wall,box,back,0x68ffcf)
        return 'Box selected · click another box or the end of the chase'
      }
      const point=snapPipe(local,width,height,read,z)
      if(!point)return this.near(hit)?'PVC already here · R to lift it':'Open a wider, deeper start · 32 mm deep'
      this.start={wall,back,point}
      this.pin=this.ring(wall,point,back,0x68ffcf)
      return 'Start set · select the other end'
    }
    const result=this.connect(this.start,local,box)
    if(result.error){
      if(result.problem)this.warning=this.ring(wall,result.problem,back,0xff6223)
      return result.error
    }
    const length=this.add(wall,back,result.path,true,result.links)
    const prepared=this.takeBend(result.path)
    const linked=result.links.flatMap(link=>link?[link.box]:[])
    this.work.boxes.refresh(new Set(linked))
    this.clearMarkers()
    return (linked.length===2?'Boxes connected':linked.length?'PVC connected':'PVC seated')+' · '+(length>3?cutMessage(cutList(result.path)):Math.round(length*1000)+' mm')+(prepared?' · Prepared bend fitted':'')
  }
  adjust(hit:Aim|null){
    if(this.start){this.clearMarkers();return 'Start cleared'}
    const ray=this.work.world.ray
    let best=Math.min(hit?.distance??Infinity,this.work.world.barrier?.distance??Infinity,1.3)
    let pipe:Pipe|undefined
    if(ray?.ray)for(const p of this.pipes)if(p.floor){
      const cross=ray.intersectObject(p.group,true)[0]
      if(cross&&cross.distance<=best+.012){best=cross.distance;pipe=p}
    }
    if(!pipe){
      if(!hit||hit.distance>1.3)return 'Aim at a fitted pipe in reach'
      pipe=this.near(hit)
    }
    if(!pipe)return 'Aim at the pipe you want to lift'
    if(this.crewApplying(pipe.id))return 'Wait for the conduit mortar to settle'
    this.casts.delete(pipe)
    this.pipes.splice(this.pipes.indexOf(pipe),1)
    dispose(pipe.group)
    for(const wall of new Set(this.legs(pipe).map(l=>l.wall)))this.contacts(wall)
    this.refresh(new Set(pipe.links.flatMap(link=>link?[link.box]:[])))
    return 'PVC lifted · chase preserved'
  }
  readout(hit:Aim){
    if(this.mode!=='wall'){
      const box=this.floorPick(hit)
      if(box&&this.start?.box?.id===box.id)return 'Choose a different box'
      return (this.mode==='crew'?'Apprentice':'Floor PVC')+' · '+(this.start?'Choose second box':'Choose first box')
    }
    const pipe=this.near(hit,.018)
    if(pipe&&!this.start)return (pipe.length>3?cutMessage(pipe.stock):Math.round(pipe.length*1000)+' mm PVC')+' · '+(this.work.tool==='pvc'?'R to lift':'L then R to lift')
    const {wall,back,local:p}=hit
    if(this.start&&(this.start.wall!==wall||this.start.back!==back))return 'Return to the same face · R cancels'
    const box=this.endpoint(wall,back,p)
    if(box)return box.gang+'G · '+(this.start?.box===box?'Select a different end':this.start?'Click to connect':'Click to start here')
    const d=wall.body.contactDepth(p.x,p.y,back)
    if(!Number.isFinite(d)||d>=wall.spec.depth-.0001)return 'No backing'
    const hint=d>=clearance&&!hit.render?(this.start?'Select end':'Select start'):'Aim into the chase'
    return hint+' · '+Math.max(0,Math.round(d*1000))+' mm'
  }
  save():SavedPVC[]{
    return this.pipes.map(p=>({id:p.wall.spec.id,back:p.back,...(p.floor?{floor:true,xy:[]}:{xy:p.path.flatMap(pointOf)}),links:p.links,pipeId:p.id,crew:p.crew,secured:p.secured}))
  }
  restore(data:SavedPVC[]=[],resetting=false){
    this.clearMarkers()
    this.casts.clear();this.next=1;this.mode='wall'
    const changed=new Set(this.pipes.flatMap(p=>p.links.flatMap(l=>l?[l.box]:[])))
    for(const p of this.pipes){
      for(const leg of this.legs(p))leg.wall.pipeDepth=undefined
      if(p.group.parent)dispose(p.group)
    }
    this.pipes=[]
    for(const item of Array.isArray(data)?data:[]){
      const wall=this.work.world.walls.find(w=>w.spec.id===item?.id)
      if(!wall||typeof item.back!=='boolean')continue
      if(item.floor===true){
        const links=item.links
        if(!Array.isArray(links)||links.length!==2||!links[0]||links[1]===undefined)continue
        const {route}=links[1]===null?this.planTail(links[0].box,links[0].port):
          this.planFloor(links[0].box,links[1].box,[links[0],links[1]])
        if(route&&route.legs[0].wall===wall&&route.legs[0].back===item.back)this.fitFloor(route,!!item.crew,item.pipeId)
        continue
      }
      if(!Array.isArray(item.xy)||item.xy.length<4||item.xy.length%2||!item.xy.every(Number.isFinite))continue
      const path:T.Vector3[]=[],z=invert(wall,item.back)
      for(let i=0;i<item.xy.length;i+=2)path.push(new T.Vector3(item.xy[i],item.xy[i+1],z))
      if(path.some((p,i)=>i&&p.distanceTo(path[i-1])>.0041))continue
      const links:Links=item.links??[null,null]
      if(!Array.isArray(links)||links.length!==2||links[0]&&links[0].box===links[1]?.box)continue
      const open:Port[]=[]
      const valid=links.every((link,index)=>{
        if(link===null)return true
        const box=this.work.boxes.items.find(b=>b.id===link?.box&&b.wall===wall&&b.back===item.back)
        if(!box||this.used(box.id).includes(link.port))return false
        const p=ports(box).find(p=>p.link.port===link.port)
        if(!p||p.tip.distanceTo(path[index?path.length-1:0])>1e-6)return false
        open.push(p)
        return true
      })
      if(!valid||obstruction(path,this.reader(wall,item.back,open)))continue
      this.add(wall,item.back,path,false,links,item)
      for(const p of open)changed.add(p.link.box)
    }
    if(!resetting)this.refresh(changed)
  }
}
