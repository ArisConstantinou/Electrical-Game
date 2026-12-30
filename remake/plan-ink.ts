import {cases,type BoxRow} from './box-row'
import {rooms,villaLayout} from './villa'
import type {Plan,WallPlan} from './plan'
import type {Cabinet} from './distribution'
import {dbHalf,dbBottom,dbPorts} from './db-spec'
import {circuitColor,planRoutes,type PlanFixing} from './plan-layout'
import type {SprayJob,Stamp} from './spray-orders'
import {occupiedByFixture} from './house/renovation'

type XY={x:number,y:number}
type Pen=CanvasRenderingContext2D
const paper='#13384a',light='#e3f7f6',pale='#a3c6d1'
const paint=(n:number)=>'#'+circuitColor(n).toString(16).padStart(6,'0')
const metres=(n:number)=>n.toFixed(2)+' m'
// The utility room's permanent installation doesn't move with the pencil.
// Retain the occupied samples at just the current zoom of each wall.
const fixtures=new WeakMap<WallPlan,{scale:number,pixels:number[]}>()
function fixtureMask(wall:WallPlan,k:number){
  const cached=fixtures.get(wall)
  if(cached?.scale===k)return cached.pixels
  const pixels:number[]=[]
  for(let i=0;i<wall.width*k;i+=1.25)for(let j=0;j<wall.height*k;j+=1.25)
    if(occupiedByFixture(i/k-wall.width/2,j/k))pixels.push(i,j)
  fixtures.set(wall,{scale:k,pixels})
  return pixels
}
function line(p:Pen,x:number,y:number,u:number,v:number,ink:string,width=1){
  p.beginPath();p.moveTo(x,y);p.lineTo(u,v)
  p.lineWidth=width;p.strokeStyle=ink;p.stroke()
}
function label(p:Pen,x:number,y:number,value:string,ink=light,align:CanvasTextAlign='center'){
  p.fillStyle=ink;p.textAlign=align;p.textBaseline='middle'
  p.fillText(value,x,y)
}
function canvasPen(canvas:HTMLCanvasElement){
  const w=canvas.clientWidth,h=canvas.clientHeight
  const p=canvas.getContext('2d')!
  if(canvas.width!==w*2||canvas.height!==h*2){canvas.width=w*2;canvas.height=h*2}
  p.setTransform(2,0,0,2,0,0)
  p.fillStyle=paper;p.fillRect(0,0,w,h)
  p.font='bold 12px Consolas, monospace'
  p.lineJoin=p.lineCap='round'
  return {p,w,h}
}

type Segment={x:number,y:number,u:number,v:number}
function gap(s:Segment,x:number,y:number){
  const dx=s.u-s.x,dy=s.v-s.y
  const t=Math.max(0,Math.min(1,((x-s.x)*dx+(y-s.y)*dy)/(dx*dx+dy*dy)))
  return Math.hypot(x-s.x-t*dx,y-s.y-t*dy)
}

// Geometry and badges are stable as selection changes. Use this same
// layout for hover, touch and drawing, including the small returns at doors.
export function roomLayout(plan:Plan,w:number,h:number){
  const segments=plan.walls.map(wall=>{
    const dx=Math.cos(wall.yaw)*wall.width/2,dz=-Math.sin(wall.yaw)*wall.width/2
    return {wall,a:wall.x-dx,b:wall.z-dz,c:wall.x+dx,d:wall.z+dz}
  })
  const xs=segments.flatMap(s=>[s.a,s.c]),zs=segments.flatMap(s=>[s.b,s.d])
  const left=Math.min(...xs),top=Math.min(...zs),right=Math.max(...xs),bottom=Math.max(...zs)
  const villa=villaLayout(plan)
  const radius=villa?11:h<195||w<235?11:13,step=radius+10
  const pad=2*(step+radius+3)
  const k=Math.max(1,Math.min((w-pad)/Math.max(.5,right-left),(h-pad)/Math.max(.5,bottom-top)))
  const x=(a:number)=>w/2+k*(a-(left+right)/2),z=(a:number)=>h/2+k*(a-(top+bottom)/2)
  const lines=segments.map(s=>({wall:s.wall,x:x(s.a),y:z(s.b),u:x(s.c),v:z(s.d)}))
  const names=villa?rooms.map(([name,u,v])=>({name,x:x(u),y:z(v),half:Math.min(name.length*3.65,k*(name.startsWith('Bed')?1.19:.90))})):[]
  const badges:(XY&{id:number,mx:number,my:number})[]=[]
  for(const s of lines){
    const mx=(s.x+s.u)/2,my=(s.y+s.v)/2
    const a=Math.sin(s.wall.yaw),b=Math.cos(s.wall.yaw)
    const offsets=[step,-step,step+17,-step-17,step+34,-step-34,step+51,-step-51]
    if(villa&&s.wall.depth<.2)offsets.reverse().sort((a,b)=>Math.abs(a)-Math.abs(b))
    search:for(const d of offsets){
      for(const slide of [0,12,-12,24,-24,36,-36,48,-48]){
        const x=mx-a*d+b*slide,y=my-b*d-a*slide
        const margin=radius+2
        if(x<margin||x>w-margin||y<margin||y>h-margin||badges.some(q=>Math.hypot(x-q.x,y-q.y)<radius*2+4))continue
        if(lines.some(l=>gap(l,x,y)<radius+4))continue
        if(names.some(q=>Math.abs(x-q.x)<q.half+radius+2&&Math.abs(y-q.y)<radius+8))continue
        badges.push({x,y,id:s.wall.id,mx,my})
        break search
      }
    }
  }
  return {lines,badges,x,z,radius,width:w,height:h,names}
}
export type RoomLayout=ReturnType<typeof roomLayout>
export function pickWall(layout:RoomLayout,x:number,y:number,touch=false){
  let nearest=touch?23:16,id:number|undefined
  for(const s of layout.lines){
    const d=gap(s,x,y)
    if(d<nearest){nearest=d;id=s.wall.id}
  }
  for(const q of layout.badges){
    const d=Math.hypot(x-q.x,y-q.y)
    if(d<=layout.radius||d<nearest){nearest=d;id=q.id}
  }
  return id
}

export function roomInk(canvas:HTMLCanvasElement,layout:RoomLayout,current:number,hover:number|undefined,
    draft:PlanFixing[],player:{x:number,z:number,yaw:number},back:boolean){
  const {p,w,h}=canvasPen(canvas)
  const {lines,badges}=layout
  for(let i=14;i<w;i+=24)line(p,i,0,i,h,'#25485a',.6)
  for(let i=14;i<h;i+=24)line(p,0,i,w,i,'#25485a',.6)
  const color=(id:number)=>id===hover?'#54ffea':id===current?'#ffcd58':light
  for(const s of lines){
    const {wall,x,y,u,v}=s,hot=wall.id===hover,active=wall.id===current
    const ink=color(wall.id)
    if(active||hot)line(p,x,y,u,v,ink+'42',16)
    line(p,x,y,u,v,paper,10)
    line(p,x,y,u,v,!hot&&!active&&wall.height<1?'#96b8c2':ink,active||hot?7:wall.depth>=.399?6:wall.depth<=.101?2.5:4)
    if(active){
      // A tick on the selected face flips with the front/rear button.
      const d=back?-10:10
      const a=(x+u)/2,b=(y+v)/2
      line(p,a,b,a+Math.sin(wall.yaw)*d,b+Math.cos(wall.yaw)*d,ink,3)
    }
    for(const f of draft)if(f.wall===wall.id){
      const t=.5+f.x/wall.width
      p.fillStyle=paint(f.circuit)
      p.beginPath();p.arc(x+(u-x)*t,y+(v-y)*t,4,0,Math.PI*2);p.fill()
      p.strokeStyle=paper;p.lineWidth=1;p.stroke()
    }
  }
  const px=layout.x(player.x),py=layout.z(player.z)
  const ax=Math.min(w-11,Math.max(11,px)),ay=Math.min(h-11,Math.max(11,py))
  p.save();p.translate(ax,ay);p.rotate(-player.yaw)
  p.beginPath();p.moveTo(0,-12);p.lineTo(8,8);p.lineTo(0,5);p.lineTo(-8,8);p.closePath()
  p.fillStyle='#56bdff';p.fill();p.strokeStyle=light;p.lineWidth=1.5;p.stroke();p.restore()
  if(!layout.names.length&&ax===px&&ay===py&&!badges.some(q=>Math.hypot(q.x-px,q.y-py-20)<27)&&!lines.some(l=>gap(l,px,py+20)<14))
    label(p,px,py+20,'YOU','#a5dfff')
  for(const q of badges)line(p,q.mx,q.my,q.x,q.y,color(q.id),1.2)
  for(const q of layout.names){
    const name=q.half<22&&q.name.startsWith('Bed')?q.name.replace('Bedroom','Bed'):q.name
    const overlap=Math.abs(q.x-ax)<q.half+9&&Math.abs(q.y-ay)<14
    const y=overlap?q.y+(ay>=q.y?-15:15):q.y
    if(badges.some(b=>Math.abs(b.x-q.x)<q.half+layout.radius&&Math.abs(b.y-y)<layout.radius+6))continue
    p.fillStyle=paper;p.fillRect(q.x-q.half,y-7,2*q.half,14)
    p.fillStyle=light;p.textAlign='center';p.textBaseline='middle'
    p.fillText(name,q.x,y,2*q.half)
  }
  p.font='bold '+(layout.radius+1)+'px "Segoe UI",sans-serif'
  for(const {x,y,id} of badges){
    const ink=id===current?'#ffcd58':color(id),active=id===current||id===hover
    p.fillStyle=active?ink:'#204b60'
    p.beginPath();p.arc(x,y,layout.radius,0,Math.PI*2);p.fill()
    p.lineWidth=1.4;p.strokeStyle=id===current?'#ffcd58':ink;p.stroke()
    label(p,x,y,String(id),active?paper:light)
  }
}

export function faceFrame(wall:WallPlan,back:boolean,w:number,h:number){
  const k=Math.min((w-54)/wall.width,(h-40)/wall.height)
  const cx=w/2+6,floor=(h+k*wall.height)/2-2,dir=back?-1:1
  const x=(a:number)=>cx+k*dir*a,y=(a:number)=>floor-k*a
  return {k,x,y,back,left:cx-wall.width*k/2,right:cx+wall.width*k/2,floor,top:y(wall.height),
    local:(u:number,v:number)=>({x:dir*(u-cx)/k,y:(floor-v)/k})}
}
// Two connected pipes share one stamp. Use the same key for the drawing,
// the height picker and the pointer hit test, even as the crew finishes.
export function sentBoxes(orders:SprayJob[],wall:number,back:boolean,complete:(id:number)=>boolean){
  const boxes=new Map<number,Stamp&{circuit:number,status:string,via:NonNullable<PlanFixing['via']>}>()
  for(const job of orders){
    if(job.wall!==wall||job.back!==back||job.circuit===undefined)continue
    const status=complete(job.id)?'Fitted':job.paused?'Paused':job.owner>=0?'Assigned':'Queued'
    for(const box of job.ends??[])if(box&&!boxes.has(box.run))
      boxes.set(box.run,{...box,circuit:job.circuit,status,via:job.floor?'floor' as const:job.over?'over' as const:'wall' as const})
  }
  return [...boxes.values()]
}
export function pickFixing(frame:ReturnType<typeof faceFrame>,u:number,v:number,touch:boolean,
    draft:PlanFixing[],sent:ReturnType<typeof sentBoxes>){
  const distance=(p:XY)=>Math.hypot(frame.x(p.x)-u,frame.y(p.y)-v)
  let gap=touch?21:16
  let hit:PlanFixing|ReturnType<typeof sentBoxes>[number]|undefined
  for(const box of [...sent,...draft]){
    const d=Math.min(...cases(box,frame.back).map(distance))
    if(d<=gap){gap=d;hit=box}
  }
  return hit
}
function symbol(p:Pen,x:number,y:number,gang:number,ink:string,selected:boolean,built=false,scale=1){
  p.save()
  p.translate(x,y);p.scale(scale,scale);p.translate(-x,-y)
  const half=gang===1?8:13
  p.fillStyle=selected?ink:paper
  p.strokeStyle=ink;p.lineWidth=1.8
  p.beginPath();p.roundRect(x-half,y-7,half*2,14,2);p.fill();p.stroke()
  const stroke=selected?paper:ink
  for(let i=0;i<gang;i++){
    const u=x+(gang===1?0:i?6:-6)
    p.strokeStyle=stroke;p.lineWidth=1.3
    p.beginPath();p.arc(u,y,3.8,0,2*Math.PI);p.stroke()
    line(p,u-1.6,y,u+1.6,y,stroke)
  }
  if(built)label(p,x+half+8,y,'✓','#a1f2c2')
  if(selected){
    p.strokeStyle=light;p.lineWidth=1.2
    p.beginPath();p.roundRect(x-half-3,y-10,half*2+6,20,4);p.stroke()
  }
  p.restore()
}

type Frame=ReturnType<typeof faceFrame>
type Panel=Pick<Cabinet,'x'|'y'|'placed'|'run'|'pipes'|'ties'>
export function panelRect(f:Frame,d:Panel){
  const half=Math.max(14,dbHalf*f.k),height=Math.max(8,dbBottom*f.k)
  return {x:f.x(d.x),y:f.y(d.y),half,height}
}

// A small section of slab under the baseline makes the elbows and two free
// mouths readable without moving the datum or the box hit targets.
function slabTrace(p:Pen,f:Frame,a:XY,b:XY|undefined,ink:string,weight:number){
  const u=f.x(a.x),v=f.floor+12
  p.save()
  p.beginPath()
  p.moveTo(u,f.y(a.y))
  if(b){
    const end=f.x(b.x),r=Math.min(7,Math.abs(end-u)/3),sign=Math.sign(end-u)
    p.lineTo(u,v-r);p.quadraticCurveTo(u,v,u+sign*r,v)
    p.lineTo(end-sign*r,v);p.quadraticCurveTo(end,v,end,v-r)
    p.lineTo(end,f.y(b.y))
  }else p.lineTo(u,v)
  p.strokeStyle=paper;p.lineWidth=weight+2;p.stroke()
  p.strokeStyle=ink;p.lineWidth=weight;p.stroke()
  if(!b){
    p.fillStyle=paper;p.strokeStyle='#ffda83';p.lineWidth=2
    p.beginPath();p.arc(u,v+1,3.55,0,Math.PI*2);p.fill();p.stroke()
  }
  p.restore()
}

function drawPanel(p:Pen,f:Frame,d:Panel,inspect:boolean){
  const {x,y,half,height}=panelRect(f,d)
  const colour=d.placed?'#a1f2c2':'#ffda83'
  p.save()
  for(let i=0;i<dbPorts.length;i++){
    const u=x+dbPorts[i]/dbHalf*half
    const fitted=i<d.pipes
    p.setLineDash(fitted?[]:[3,3])
    line(p,u,y+height,u,f.floor+4,fitted?colour:'#e9c783',fitted?1.6:1)
    p.setLineDash([])
    if(fitted)line(p,u-1.1,f.floor+4,u+1.1,f.floor+4,colour,1.8)
  }
  if(inspect){
    p.strokeStyle=light;p.lineWidth=1.5
    p.strokeRect(x-half-3,y-height-3,2*half+6,2*height+6)
  }
  p.fillStyle=inspect?colour:paper;p.strokeStyle=colour;p.lineWidth=1.7
  p.beginPath();p.roundRect(x-half,y-height,2*half,2*height,2);p.fill();p.stroke()
  label(p,x,y,'DB',inspect?paper:colour)
  p.restore()
}

export function wallInk(canvas:HTMLCanvasElement,plan:Plan,wall:WallPlan,back:boolean,
    draft:PlanFixing[],selection:number,orders:SprayJob[],complete:(id:number)=>boolean,inspectRun?:number,panels:Panel[]=[]){
  const {p,w,h}=canvasPen(canvas)
  const frame=faceFrame(wall,back,w,h)
  const {x,y,k,left,right,top,floor}=frame
  const slab=panels.length||draft.some(a=>a.wall===wall.id&&!!a.back===back&&a.via==='floor')||
    orders.some(a=>a.wall===wall.id&&a.back===back&&a.floor)
  p.fillStyle='#19465a';p.fillRect(left,top,right-left,floor-top)
  for(let i=0;i<wall.width*10;i++){
    const u=left+i*k/10
    line(p,u,top,u,floor,i%5?'#265267':'#396577',i%5?.6:1)
  }
  for(let i=0;i<wall.height*10;i++){
    const v=y(i/10)
    line(p,left,v,right,v,i%5?'#265267':'#396577',i%5?.6:1)
    if(i>0&&i%5===0&&v-top>12&&k>=38)label(p,left-5,v,(i/10).toFixed(1),pale,'right')
  }
  p.strokeStyle=pale;p.lineWidth=1;p.strokeRect(left,top,right-left,floor-top)
  const cx=(left+right)/2,faceName='W'+wall.id+'  /  '+(back?'REAR':'FRONT')
  if(slab){
    p.fillStyle='#102e3e';p.fillRect(left,floor,right-left,19)
    line(p,left,floor,right,floor,pale,1)
    label(p,cx,top-9,faceName+' · '+wall.width.toFixed(2)+' × '+metres(wall.height),pale)
  }else{
    line(p,left,floor,right,floor,light,2)
    for(const u of [left,right])line(p,u,floor+5,u,floor+15,pale)
    if(right-left>78){
      line(p,left,floor+11,cx-32,floor+11,pale)
      line(p,cx+32,floor+11,right,floor+11,pale)
    }
    label(p,cx,floor+12,metres(wall.width))
    label(p,cx,top-9,faceName+'  ·  '+metres(wall.height)+' HIGH',pale)
  }
  if(plan.finished&&wall.id===1&&!back){
    p.fillStyle='#a2b3b4'
    const mask=fixtureMask(wall,k)
    for(let i=0;i<mask.length;i+=2)p.fillRect(left+mask[i],floor-mask[i+1],1.5,1.5)
  }
  const face=(f:{wall:number,back?:boolean})=>f.wall===wall.id&&!!f.back===back
  const onWall=draft.filter(face),selected=onWall.find(f=>f.id===selection)
  // Wide walls compress a column on narrow displays. Shrink the glyphs
  // around their centres without changing the editable positions or hit area.
  const all:XY[]=onWall.flatMap(a=>cases(a,back))
  for(const job of orders)if(face(job))for(const b of job.ends??[])if(b)all.push(...cases(b,back))
  const size=(f:XY)=>{
    let scale=1
    for(const a of all){
      const dx=Math.abs(f.x-a.x)*k,dy=Math.abs(f.y-a.y)*k
      if(dx+dy>.01)scale=Math.min(scale,Math.max(dx/34,dy/23))
    }
    return Math.max(.34,scale)
  }
  const rowSymbol=(b:BoxRow,ink:string,active:boolean,built=false)=>{
    if(!b.attached?.length){symbol(p,x(b.x),y(b.y),b.gang,ink,active,built,size(b));return}
    const row=cases(b,back),v=y(b.y),last=row.at(-1)!
    line(p,x(b.x),v,x(last.x),v,ink)
    for(const a of row){
      const half=(a.gang===1?.037:.072)*k
      const scale=Math.min(1,half/(a.gang===1?8:13))
      symbol(p,x(a.x),v,a.gang,ink,active,built&&a===last,scale)
    }
    if(active){
      p.strokeStyle=light;p.lineWidth=1
      const start=x(b.x)-(b.gang===1?.037:.072)*k-4
      p.strokeRect(start,v-11,x(last.x)+(last.gang===1?.037:.072)*k+4-start,22)
    }
  }
  // The actual centres may be only four screen pixels apart. Draw a
  // separate enlarged detail when the paper has an unused side margin.
  function detail(b:BoxRow,ink:string){
    const space=w-right-16
    if(space<76||!b.attached?.length)return
    const row=cases(b,back),widths=row.map(a=>a.gang===1?18:30)
    const total=widths.reduce((sum,n)=>sum+n,0)+5*(row.length-1)
    const scale=Math.min(1.35,(space-4)/total)
    if(scale<.48)return
    const mid=right+8+space/2
    p.save()
    p.font='bold 11px Consolas, monospace'
    label(p,mid,h/2-24,'JOINED',ink)
    const width=Math.abs(row.at(-1)!.x-b.x)+(b.gang===1?.037:.072)+(row.at(-1)!.gang===1?.037:.072)
    label(p,mid,h/2+24,Math.round(width*1000)+' mm',pale)
    p.translate(mid,h/2);p.scale(scale,scale)
    let u=-total/2
    for(const [i,a] of row.entries()){
      if(i)for(const y of [-3,3])line(p,u-6,y,u+1,y,ink,2)
      symbol(p,u+widths[i]/2,0,a.gang,ink,false)
      u+=widths[i]+5
    }
    p.restore()
  }
  // Sent boxes can be inspected without moving their physical installation.
  const drawn=new Set<number>()
  const jobs=orders.filter(face).map(job=>({job,done:complete(job.id)}))
  for(const {job,done} of jobs){
    const ink=done?'#a1f2c2':'#9db8c6'
    if(job.floor?.kind==='pipe'){
      const a=job.points
      slabTrace(p,frame,{x:a[0],y:a[1]},job.floor.to?{x:a.at(-2)!,y:a.at(-1)!}:undefined,ink,2)
      continue
    }
    p.beginPath()
    for(let i=0;i<job.points.length;i+=2){
      const u=x(job.points[i]),v=y(job.points[i+1])
      if(job.floor?.kind==='drops'&&i&&Math.abs(job.points[i]-job.points[i-2])>.025)p.moveTo(u,v)
      else p.lineTo(u,v)
    }
    p.strokeStyle=ink;p.lineWidth=2;p.stroke()
  }
  for(const {job,done} of jobs){
    const ink=done?'#a1f2c2':'#9db8c6'
    for(const b of job.ends??[])if(b&&!drawn.has(b.run)){
      const inspecting=b.run===inspectRun
      rowSymbol(b,inspecting?light:ink,inspecting,done)
      if(inspecting)detail(b,light)
      drawn.add(b.run)
    }
  }
  if(selected){
    p.setLineDash([3,4])
    line(p,x(selected.x),top,x(selected.x),floor,'#fff5cd')
    line(p,left,y(selected.y),right,y(selected.y),'#fff5cd')
    p.setLineDash([])
  }
  const trace=(points:XY[],ink:string)=>{
    p.beginPath()
    for(const v of points)p.lineTo(x(v.x),y(v.y))
    p.strokeStyle=ink;p.lineWidth=2.75;p.stroke()
  }
  const routes=planRoutes(plan,onWall)
  for(const route of routes){
    const ink=paint(route.circuit)
    if(route.floor?.kind==='drops')continue
    if(route.floor){
      slabTrace(p,frame,route.points[0],route.to===undefined?undefined:route.points.at(-1),ink,2.4)
      continue
    }
    trace(route.points,ink)
    if(route.to===undefined){
      const last=route.points.at(-1)!
      const dx=last.x===route.points[0].x?4:0,dy=dx?0:4
      line(p,x(last.x)-dx,y(last.y)-dy,x(last.x)+dx,y(last.y)+dy,ink,2)
    }
  }
  const circuits=new Set<number>()
  const labels:XY[]=[]
  // Keep the circuit number off the pipe, especially a short side feed
  // from the middle box in a vertical stack.
  const crossesLine=(u:number,v:number)=>routes.some(r=>r.points.some((b,i)=>{
    if(!i)return false
    const a=r.points[i-1]
    return Math.min(x(a.x),x(b.x))<u+12&&Math.max(x(a.x),x(b.x))>u-12&&
      Math.min(y(a.y),y(b.y))<v+9&&Math.max(y(a.y),y(b.y))>v-9
  }))
  for(const f of onWall.sort((a,b)=>Number(a===selected)-Number(b===selected))){
    const ink=paint(f.circuit)
    rowSymbol(f,ink,f===selected)
    if(f===selected)detail(f,ink)
  }
  for(const f of onWall.reverse()){
    if(circuits.has(f.circuit))continue
    for(const [dx,dy] of [[32,0],[-32,0],[0,-21],[0,21]]){
      const u=x(f.x)+dx,v=y(f.y)+dy
      if(u<13||u>w-13||v<top+8||v>floor-8||crossesLine(u,v)||
        labels.some(b=>Math.abs(b.x-u)<24&&Math.abs(b.y-v)<16)||
        all.some(b=>Math.abs(x(b.x)-u)<27&&Math.abs(y(b.y)-v)<18))continue
      p.fillStyle=paper
      p.fillRect(u-10,v-7,20,14)
      label(p,u,v,'C'+f.circuit,light)
      labels.push({x:u,y:v})
      circuits.add(f.circuit)
      break
    }
  }
  for(const d of panels)drawPanel(p,frame,d,inspectRun===d.run)
  if(!panels.length&&!onWall.length&&!drawn.size&&right-left>192){
    label(p,cx,(top+floor)/2,'Tap the wall to place a box',light)
  }
}
