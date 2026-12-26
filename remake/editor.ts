import './editor.css'
import { checkPlan, clamp, toLocal, type Plan, type WallPlan, type Outlet } from './plan'
import { dimensions, route } from './route'

type Tool = 'select' | 'wall' | 'point' | 'start'
type Selection = { kind: 'wall' | 'point', index: number } | { kind: 'start' } | null
type Snapshot = { plan: Plan, selection: Selection }
type Pos = { x: number, z: number }
type Handle = 'move' | 'left' | 'right' | 'rotate' | 'pan' | 'draw' | 'face' | 'aim'
type Gesture = {
  id: number, before: Snapshot, handle: Handle, origin: Pos, pan: Pos, moved: boolean
}

const orange = '#ff743c', paper = '#f3eddb', mint = '#9bdbc3', ink = '#112322'
const rad = Math.PI / 180
const round = (v: number) => Math.round(v * 100) / 100
const degrees = (a: number) => Math.round((a / rad % 360 + 360) % 360) % 360
const number = (i: number) => String(i + 1).padStart(2, '0')
const time = (h: number) => [Math.floor(Math.round(h*60)/60),Math.round(h*60)%60].map(n=>String(n).padStart(2,'0')).join(':')
const dist = (a: Pos, b: Pos) => Math.hypot(a.x-b.x, a.z-b.z)
const local = (wall: WallPlan, p: Pos) => toLocal(wall,p.x,p.z)
function world(w: WallPlan, x: number, z: number): Pos {
  const c=Math.cos(w.yaw), s=Math.sin(w.yaw)
  return {x:w.x+x*c+z*s, z:w.z-x*s+z*c}
}
// Match the six columns and four props in site-frame.ts.
const supports = [-1,1].flatMap(sign => [
  ...[-3.8,0,3.8].map(z=>({x:4.8*sign,z,size:.4})),
  ...[3.4,4.4].map(x=>({x:x*sign,z:sign<0?2.3:-3,size:.14}))
])

// Only retain layout fields. In particular, imported player data must not supply runtime properties.
function copy(p: Plan): Plan {
  return {
    name:p.name,sun:p.sun,spawn:{x:p.spawn.x,z:p.spawn.z,yaw:p.spawn.yaw},
    walls:p.walls.map(({id,x,z,width,height,depth,yaw})=>({id,x,z,width,height,depth,yaw})),
    outlets:p.outlets.map(({wall,x,y,gang,rise,run})=>({wall,x,y,gang,rise,run})),
  }
}

// Preserve automatic routes on old layouts. If a gesture temporarily pushes a
// bend against an edge, use the pre-drag lengths when moving back into space.
function fitChase(o:Outlet,w:WallPlan,source:Outlet=o){
  const {rise,run}=dimensions({...o,rise:source.rise,run:source.run},w)
  if(source.rise!==undefined)o.rise=rise
  if(source.run!==undefined)o.run=run
}

const mm=(v:number)=>Math.round(v*1000)/1000
function chaseFields(o:Outlet,w:WallPlan){
  const {rise,run}=dimensions(o,w)
  const start=o.x+.014,limit=w.width/2-.028
  return `<div class="wh-fields wh-chase">
    <label>Chase rise · m<input type="number" step=".001" data-field="rise" min=".15" max="${mm(Math.min(w.height-.036,2.4)-o.y)}" value="${mm(rise)}"></label>
    <label>Run · m<input type="number" step=".001" data-field="run" min="${mm(-limit-start)}" max="${mm(limit-start)}" value="${mm(run)}"></label>
    <button type="button" data-action="auto-route" title="Reset chase dimensions" ${o.rise===undefined&&o.run===undefined?'disabled':''}>Auto</button>
  </div><div class="wh-run-hint">− Left · 0 Straight up · + Right</div>`
}

function chaseLine(o:Outlet,w:WallPlan){
  const points=route(o,w)
  // Only discard collinear subdivisions. Keep the actual sampled arc.
  return points.filter((p,i)=>{
    const a=points[i-1],b=points[i+1]
    return !a||!b||Math.abs((p.x-a.x)*(b.y-p.y)-(p.y-a.y)*(b.x-p.x))>1e-12
  }).map(p=>`${p.x+w.width/2},${w.height-p.y}`).join(' ')
}

function issue(p: Plan): string {
  const error = checkPlan(p)
  if (error) return error
  if (supports.some(s=>Math.abs(p.spawn.x-s.x)<s.size/2+.25 && Math.abs(p.spawn.z-s.z)<s.size/2+.25))
    return 'Move the starting point clear of the supports.'
  return ''
}

const paths = {
  cancel:'M20 12H4m7-7-7 7 7 7', undo:'M9 4 3 10l6 6M4 10h10a6 6 0 0 1 0 12',
  redo:'m15 4 6 6-6 6m5-6H10a6 6 0 0 0 0 12', apply:'M6 4v16l13-8z',
  load:'M5 10V4h5l2 3h7v3M2 12h20l-3 8H5z', save:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  select:'M5 3 20 13l-7 1-3 7z', wall:'M2 5h20v14H2zM2 12h20M12 5v7m-5 0v7m10-7v7',
  point:'M5 4h14l2 2v12l-2 2H5l-2-2V6zm4 6v3m6-3v3',
  start:'M4 20 12 3l8 17-8-4z', rotate:'M20 7a9 9 0 1 0 1 8m-1-13v6h-6',
  delete:'M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 5v5m4-5v5',
  plus:'M4 12h16M12 4v16', minus:'M4 12h16',
  fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6', sun:'M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
}
const icon = (name:keyof typeof paths) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
const button = (action:keyof typeof paths, label:string, text='') =>
  `<button type="button" data-action="${action}" title="${label}" aria-label="${label}">${icon(action)}${text?`<span>${text}</span>`:''}</button>`

export function openEditor(host:HTMLElement, plan:Plan, apply:(plan:Plan)=>void, cancel:()=>void, storeProject?:(plan:Plan)=>boolean):()=>void {
  const root = document.createElement('div')
  root.className = 'wh-editor'
  root.tabIndex = -1
  root.innerHTML = `
    <header>
      ${button('cancel','Close editor')}
      <label class="wh-title"><span>Layout editor</span><input aria-label="Site name" data-field="name" maxlength="48" placeholder="Site name" autocomplete="off"></label>
      <div class="wh-group">${button('undo','Undo (Ctrl Z)')}${button('redo','Redo (Ctrl Y)')}</div>
      ${button('apply','Play layout','Play')}
    </header>
    <div class="wh-board">
      <nav aria-label="Drawing tools">
        <div class="wh-group">${button('select','Select (V)','Select')}${button('wall','Add wall (W)','Wall')}${button('point','Add work point (P)','Point')}${button('start','Place start (S)','Start')}</div>
        <label><span>Snap</span><select data-field="snap" aria-label="Snap to grid">
          <option value=".05">0.05 m</option><option value=".1" selected>0.10 m</option><option value=".25">0.25 m</option><option value=".01">0.01 m</option>
        </select></label>
      </nav>
      <div class="wh-sheet">
        <canvas aria-label="Site plan. Drag a wall, point or start marker. Drag empty space to pan." tabindex="0"></canvas>
        <div class="wh-group wh-zoom">${button('minus','Zoom out')}${button('fit','Fit site')}${button('plus','Zoom in')}</div>
      </div>
      <div class="wh-status" role="status"><span></span><output></output></div>
    </div>
    <aside aria-label="Layout properties">
      <div class="wh-scroll">
        <section class="wh-properties"></section>
        <section class="wh-light">
          <label>${icon('sun')} Sunlight <output></output>
            <input data-field="sun" aria-label="Sunlight time" type="range" min="6" max="18" step=".25">
          </label>
        </section>
        <section class="wh-list"></section>
      </div>
      <footer>${storeProject?'<button data-action="store" title="Save this layout on this device by site name">Save project</button>':''}
      ${button('load','Load JSON','Load JSON')}${button('save','Save JSON','Save JSON')}
      <input type="file" accept=".json,application/json" hidden></footer>
    </aside>`
  host.append(root)
  const find = <T extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<T>(selector)!
  const canvas = find<HTMLCanvasElement>('canvas')
  const ctx=canvas.getContext('2d')!
  const props=find('.wh-properties'), list=find('.wh-list'), scroll=find('.wh-scroll')
  const status=find('.wh-status span'), coordinates=find<HTMLOutputElement>('.wh-status output')
  const nameInput=find<HTMLInputElement>('[data-field=name]'), sunlight=find<HTMLInputElement>('[data-field=sun]')
  const fileInput=find<HTMLInputElement>('[type=file]'), snapInput=find<HTMLSelectElement>('[data-field=snap]')
  const controller = new AbortController()
  const {signal} = controller
  let p=copy(plan), selection:Selection=null, tool:Tool='select'
  let gesture:Gesture|null=null, editing:Snapshot|null=null
  let width=0, height=0, scale=1, zoom=1, pan={x:0,z:0}, notice=''
  const history:Snapshot[]=[], future:Snapshot[]=[]
  const snapshot = ():Snapshot=>({plan:copy(p),selection})
  const snap = (v:number)=>round(Math.round(v/+snapInput.value)*+snapInput.value)
  const point = ()=>selection?.kind==='point' ? p.outlets[selection.index] : undefined
  const wallFor = (o:Outlet)=>p.walls.find(w=>w.id===o.wall)!
  const wall = ()=>selection?.kind==='wall'?p.walls[selection.index]:point()?wallFor(point()!):undefined
  const pointLimit=(w:WallPlan)=>Math.floor((w.width/2-.13)*100)/100
  const pointTop=(w:WallPlan)=>Math.floor(Math.min(1.95,w.height-.2)*100)/100
  const fixPoint=(o:Outlet,w:WallPlan,source:Outlet=o)=>{
    o.x=clamp(o.x,-pointLimit(w),pointLimit(w))
    o.y=clamp(o.y,.32,pointTop(w))
    fitChase(o,w,source)
  }
  const screen=(q:Pos)=>({x:width/2+pan.x+q.x*scale,z:height/2+pan.z+q.z*scale})
  const site=(q:Pos)=>({x:(q.x-width/2-pan.x)/scale,z:(q.z-height/2-pan.z)/scale})
  const pixel=(ev:MouseEvent)=>{
    const r=canvas.getBoundingClientRect()
    return {x:ev.clientX-r.left,z:ev.clientY-r.top}
  }
  const pin = (o:Outlet)=>screen(world(wallFor(o),o.x,17/scale))
  const grip = (w:WallPlan, side:'left'|'right'|'rotate')=>screen(side==='rotate'
    ?world(w,0,-w.depth-32/scale):world(w,(side==='left'?-1:1)*w.width/2,-w.depth/2))

  function draw() {
    const c=ctx
    const base=screen({x:0,z:0}), left=base.x-5*scale, top=base.z-4*scale
    const line=(x:number,y:number,a:number,b:number,color:string,size=1)=>{
      c.strokeStyle=color;c.lineWidth=size;c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.stroke()
    }
    const label=(text:string,x:number,z:number,color:string)=>{
      c.font='600 12px ui-monospace, Consolas, monospace';c.textAlign='center';c.textBaseline='middle'
      c.fillStyle=color;c.fillText(text,x,z)
    }
    const dot=(q:Pos,r:number,fill:string,stroke:string)=>{
      c.beginPath();c.arc(q.x,q.z,r,0,Math.PI*2);c.fillStyle=fill;c.fill()
      c.strokeStyle=stroke;c.lineWidth=1.5;c.stroke()
    }
    c.fillStyle='#102321';c.fillRect(0,0,width,height)
    c.fillStyle='#19312d';c.fillRect(left,top,10*scale,8*scale)
    const grid=scale>80?.1:scale>32?.25:1
    for(let i=0;i<2;i++){
      const origin=i?base.z:base.x, length=i?height:width
      for(let j=Math.ceil(-origin/(grid*scale));j<(length-origin)/(grid*scale);j++){
        const step=j*grid, at=Math.floor(origin+step*scale)+.5
        const color=step===0?'#41685c':Number.isInteger(step)?'#315046':'#233e37'
        if(i)line(0,at,width,at,color)
        else line(at,0,at,height,color)
      }
    }
    c.strokeStyle='#739082';c.lineWidth=1.25;c.strokeRect(left,top,10*scale,8*scale)
    const ruler=(x:number,z:number,angle:number,m:number)=>{
      c.save();c.translate(x,z);c.rotate(angle)
      const half=m*scale/2
      for(const sign of [-1,1]){
        const end=sign*half
        line(sign*34,0,end,0,'#779888');line(end-4,4,end+4,-4,'#abd0b9')
        line(end,6,end,14,'#779888')
      }
      label(m.toFixed(2)+' m',0,0,'#b1cebf');c.restore()
    }
    if(scale*8>90){ruler(base.x,top-18,0,10);ruler(left-18,base.z,-Math.PI/2,8)}
    for(const s of supports){
      const q=screen(s), h=s.size*scale/2
      c.fillStyle='#789087';c.fillRect(q.x-h,q.z-h,h*2,h*2)
      line(q.x-h,q.z-h,q.x+h,q.z+h,ink);line(q.x+h,q.z-h,q.x-h,q.z+h,ink)
    }
    const active=wall()
    for(const [i,w] of p.walls.entries()){
      const center=screen(w), selected=w===active, half=w.width*scale/2, d=Math.max(3,w.depth*scale)
      c.save();c.translate(center.x,center.z);c.rotate(-w.yaw)
      c.fillStyle=selected?'#ffd3a6':'#d7dcce'
      c.shadowColor='#0009';c.shadowBlur=6;c.shadowOffsetY=3
      c.fillRect(-half,-d,2*half,d)
      c.shadowColor='transparent'
      c.save();c.beginPath();c.rect(-half,-d,2*half,d);c.clip()
      for(let u=-half-d;u<half;u+=6)line(u,0,u+d,-d,selected?'#b77249':'#86988a')
      c.restore()
      c.strokeStyle=selected?orange:paper;c.lineWidth=1.25;c.strokeRect(-half,-d,2*half,d)
      line(-half,0,half,0,selected?orange:mint,3)
      if(half>32){
        c.save();c.translate(0,-d-(selected&&selection?.kind==='wall'?55:13))
        if(Math.cos(w.yaw)<-.001)c.rotate(Math.PI)
        const id='W'+number(i)
        label(half>57?`${id} · ${w.width.toFixed(2)} m`:id,0,0,selected?'#ffb88d':'#bed0c2')
        c.restore()
      }
      c.restore()
      if(selected && selection?.kind==='wall'){
        const rot=grip(w,'rotate')
        line(center.x-Math.sin(w.yaw)*d,center.z-Math.cos(w.yaw)*d,rot.x,rot.z,orange,1.5)
        for(const side of ['left','right'] as const){
          const q=grip(w,side)
          c.fillStyle=ink;c.fillRect(q.x-5,q.z-5,10,10);c.strokeStyle=orange;c.lineWidth=2;c.strokeRect(q.x-5,q.z-5,10,10)
        }
        dot(rot,6,orange,ink)
      }
    }
    const start=screen(p.spawn)
    c.save();c.translate(start.x,start.z);c.rotate(-p.spawn.yaw)
    const radius=clamp(scale*1.6,26,130)
    const cone=c.createRadialGradient(0,0,0,0,0,radius)
    cone.addColorStop(0,'#8eeeb058');cone.addColorStop(1,'#8eeeb000')
    c.fillStyle=cone;c.beginPath();c.moveTo(0,0);c.arc(0,0,radius,-2.16,-.98);c.closePath();c.fill()
    dot({x:0,z:0},14,ink,selection?.kind==='start'?orange:mint)
    c.fillStyle=selection?.kind==='start'?orange:mint
    c.beginPath();c.moveTo(0,-10);c.lineTo(7,7);c.lineTo(0,4);c.lineTo(-7,7);c.closePath();c.fill();c.restore()
    for(const [i,o] of p.outlets.entries()){
      const q=pin(o), at=screen(world(wallFor(o),o.x,0)), selected=point()===o
      line(q.x,q.z,at.x,at.z,orange,2)
      dot(q,10,selected?orange:ink,orange)
      label(String(i+1),q.x,q.z+1,selected?ink:'#ffb486')
    }
  }

  function resize() {
    width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight)
    const dpr=Math.min(window.devicePixelRatio || 1, 2)
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr)
    ctx.setTransform(dpr,0,0,dpr,0,0)
    scale=Math.max(3,Math.min((width-66)/10,(height-66)/8))*zoom
    draw()
  }
  function magnify(factor:number, center:Pos={x:width/2,z:height/2}) {
    const next=clamp(zoom*factor,.5,5)
    pan={x:(pan.x+width/2-center.x)*next/zoom+center.x-width/2,z:(pan.z+height/2-center.z)*next/zoom+center.z-height/2}
    scale*=next/zoom;zoom=next
    draw()
  }
  function updateStatus(){
    const error=issue(p)
    const hints={
      select:selection?.kind==='wall'?'Drag the squares to resize or the circle to rotate.':selection?.kind==='point'?'Drag the point on the plan or the wall elevation.':'Drag to move. Pan on empty space.',
      wall:'Tap to place a wall or drag from end to end.',
      point:'Tap a wall to add a work point on its green edge.',
      start:'Tap to place the start or drag to set the view.'
    }
    status.textContent=notice || error || hints[tool]
    status.classList.toggle('wh-error',!!(notice||error))
    if(storeProject)find<HTMLButtonElement>('[data-action=store]').disabled=!!error
    for(const action of ['apply','save'])find<HTMLButtonElement>(`[data-action=${action}]`).disabled=!!error
    find<HTMLButtonElement>('[data-action=undo]').disabled=!history.length
    find<HTMLButtonElement>('[data-action=redo]').disabled=!future.length
  }

  function drawChase(o:Outlet,w:WallPlan,path:SVGPolylineElement,marker:HTMLElement,face:HTMLElement){
    path.setAttribute('points',chaseLine(o,w))
    // On a wide wall the full height of a short chase can be smaller than
    // the pin. Move just the number below it and keep the hit area in place.
    const {rise,run}=dimensions(o,w)
    if(Math.hypot(run*face.clientWidth/w.width,rise*face.clientHeight/w.height)<17){
      marker.dataset.short=marker.textContent!
    }else delete marker.dataset.short
  }
  function preview(o:Outlet,w:WallPlan){
    const path=props.querySelector<SVGPolylineElement>('.wh-routes .wh-selected')
    if(path)drawChase(o,w,path,find('.wh-face [aria-pressed=true]'),find('.wh-face'))
  }

  function render() {
    const w=wall(), o=point()
    nameInput.value=p.name;sunlight.value=String(p.sun);find('.wh-light output').textContent=time(p.sun)
    for(const b of root.querySelectorAll<HTMLButtonElement>('nav button'))b.setAttribute('aria-pressed',String(b.dataset.action===tool))
    canvas.style.cursor=tool==='select'?'grab':'crosshair'
    const field=(key:string,label:string,v:number,min:number,max:number,step=.01)=>
      `<label>${label}<input type="number" data-field="${key}" value="${round(v)}" min="${min}" max="${max}" step="${step}"></label>`
    const location=(q:Plan['spawn'],x:number,z:number)=>
      field('x','X · m',q.x,-x,x)+field('z','Z · m',q.z,-z,z)+field('yaw','Angle · °',degrees(q.yaw),-360,360,1)
    if(w){
      const index=p.walls.indexOf(w)
      const title=o?`Point ${number(p.outlets.indexOf(o))}`:`Wall ${number(index)}`
      const fields=o?
        `<label>Gang<select data-field="gang"><option value="1">Single</option><option value="2" ${o.gang===2?'selected':''}>Double</option></select></label>`+
        field('x','Offset · m',o.x,-pointLimit(w),pointLimit(w))+field('y','Height · m',o.y,.32,pointTop(w)):
        field('width','Length · m',w.width,.45,10)+field('height','Height · m',w.height,.6,2.8)+field('depth','Depth · m',w.depth,.1,.32)+location(w,5,4)
      props.innerHTML=`<div class="wh-row"><h2>${title}</h2>${o?`<button data-wall="${index}">Wall ${number(index)}</button>`:button('rotate','Rotate wall 90°','90°')}${button('delete',o?'Delete point':'Delete wall and its points')}</div>
        <div class="wh-fields">${fields}</div>
        ${o?chaseFields(o,w):''}
        <div class="wh-row wh-elevation-title">Front elevation <button data-action="add-point">+ Add point</button></div>
        <div class="wh-elevation"><div class="wh-face" style="aspect-ratio:${w.width/w.height}">
          <svg class="wh-routes" aria-hidden="true" viewBox="0 0 ${w.width} ${w.height}" preserveAspectRatio="none"></svg>
        </div></div>`
      const face=find('.wh-face')
      const routes=face.querySelector('svg')!
      const box=face.parentElement!
      face.style.width=`min(100%, ${box.clientHeight*w.width/w.height}px)`
      for(const [i,pt] of p.outlets.entries()){
        if(pt.wall!==w.id)continue
        const path=document.createElementNS('http://www.w3.org/2000/svg','polyline')
        path.setAttribute('vector-effect','non-scaling-stroke')
        if(pt===o){path.classList.add('wh-selected');routes.append(path)}
        else routes.prepend(path)
        const b=document.createElement('button')
        b.type='button';b.dataset.pin=String(i)
        b.setAttribute('aria-label',`Edit point ${number(i)}`)
        b.setAttribute('aria-pressed',String(o===pt));b.textContent=String(i+1)
        b.style.left=(.5+pt.x/w.width)*100+'%';b.style.top=(1-pt.y/w.height)*100+'%'
        drawChase(pt,w,path,b,face)
        face.append(b)
      }
    } else if(selection?.kind==='start'){
      props.innerHTML=`<div class="wh-row"><h2>Start position</h2>${button('rotate','Rotate view 90°','90°')}</div>
        <div class="wh-fields">${location(p.spawn,4.8,3.8)}</div><p>Drag the start marker to move. Use Start and drag towards the view you want.</p>`
    } else {
      props.innerHTML=`<h2>Ground floor</h2>
      <dl><div><dt>Area</dt><dd>80 m²</dd></div><div><dt>Walls</dt><dd>${number(p.walls.length-1)}</dd></div><div><dt>Points</dt><dd>${number(p.outlets.length-1)}</dd></div></dl>
      <p>Choose Wall to draw a partition. Place work points on its front edge, then set the starting view.</p>`
    }
    list.innerHTML=`<h3>Work order</h3>`+p.outlets.map((pt,i)=>
      `<button data-point="${i}" aria-pressed="${pt===o}"><b>${number(i)}</b>${pt.gang===1?'Single':'Double'}<span>W${number(p.walls.indexOf(wallFor(pt)))} · ${pt.y.toFixed(2)} m</span></button>`
    ).join('')+`<h3>Site elements</h3><button data-action="spawn" aria-pressed="${selection?.kind==='start'}">${icon('start')}Start<span>${degrees(p.spawn.yaw)}°</span></button>`+
      p.walls.map((item,i)=>`<button data-wall="${i}" aria-pressed="${item===w&&!o}">${icon('wall')}Wall ${number(i)}<span>${item.width.toFixed(2)} m</span></button>`).join('')
    updateStatus();draw()
  }

  function commit(before:Snapshot) {
    if(JSON.stringify(before.plan)!==JSON.stringify(p)){
      history.push(before);if(history.length>80)history.shift()
      future.length=0
    }
    updateStatus()
  }
  function choose(s:Selection) {
    selection=s;tool='select';notice='';scroll.scrollTop=0;render()
  }
  function restore(from:Snapshot[],to:Snapshot[]){
    const target=from.pop()
    if(!target)return
    to.push(snapshot());p=target.plan;choose(target.selection)
  }
  function remove() {
    const before=snapshot()
    if(selection?.kind==='wall'){
      const [old]=p.walls.splice(selection.index,1)
      p.outlets=p.outlets.filter(o=>o.wall!==old.id)
    }else if(selection?.kind==='point')p.outlets.splice(selection.index,1)
    else return
    commit(before);choose(null)
  }
  function rotate(){
    const q=selection?.kind==='start'?p.spawn:wall()
    if(!q||point())return
    const before=snapshot()
    q.yaw=(degrees(q.yaw)+90)%360*rad
    commit(before);render()
  }
  function addPoint(w:WallPlan, offset=0){
    if(p.outlets.length>=36){notice='The maximum is 36 work points.';updateStatus();return}
    const o:Outlet={wall:w.id,x:snap(offset),y:1.32,gang:1}
    fixPoint(o,w)
    const available=()=>p.outlets.every(pt=>pt.wall!==o.wall||Math.hypot(o.x-pt.x,o.y-pt.y)>=.27)
    const x=o.x
    for(let i=1;!available()&&i<=34;i++){
      o.x=clamp(round(x+Math.ceil(i/2)*.3*(i%2?1:-1)),-pointLimit(w),pointLimit(w))
    }
    if(!available()){
      o.x=x
      for(let y=.32;y<=pointTop(w)&&!available();y+=.05)o.y=round(y)
    }
    if(!available()){notice='Choose a spot at least 27 cm from another point.';updateStatus();return}
    const before=snapshot()
    p.outlets.push(o);commit(before);choose({kind:'point',index:p.outlets.length-1})
  }

  function save() {
    if(issue(p))return
    const a=document.createElement('a')
    a.download=(p.name.trim().replace(/[^\p{L}\d_-]+/gu,'-')||'layout')+'.json'
    a.href=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  fileInput.onchange=async()=>{
    const file=fileInput.files?.[0]
    if(!file)return
    fileInput.value=''
    try{
      if(file.size>256*1024){notice='Choose a layout JSON file under 256 KB.';updateStatus();return}
      const data:Plan=JSON.parse(await file.text())
      if(signal.aborted)return
      const error=issue(data)
      if(error){notice=error;updateStatus();return}
      const before=snapshot()
      p=copy(data);pan={x:0,z:0};zoom=1;resize();commit(before);choose(null)
    } catch {notice='This file is not a valid layout JSON.';updateStatus()}
  }
  root.onclick=ev=>{
    const b=(ev.target as Element).closest('button')
    if(!b||gesture)return
    const {action,wall:wi,point:pi,pin:oi}=b.dataset
    notice=''
    if(wi!==undefined)choose({kind:'wall',index:+wi})
    else if(pi!==undefined||oi!==undefined)choose({kind:'point',index:Number(pi??oi)})
    else switch(action){
      case 'select':case 'wall':case 'point':case 'start': tool=action;render();break
      case 'undo': restore(history,future);break
      case 'redo': restore(future,history);break
      case 'delete':remove();break
      case 'rotate':rotate();break
      case 'auto-route':{
        const o=point()
        if(o){
          const before=snapshot()
          delete o.rise;delete o.run
          commit(before);render()
        }
        break
      }
      case 'add-point':if(wall())addPoint(wall()!);break
      case 'spawn':choose({kind:'start'});break
      case 'fit':pan={x:0,z:0};zoom=1;resize();break
      case 'plus':magnify(1.3);break
      case 'minus':magnify(1/1.3);break
      case 'store':
        if(!issue(p)&&storeProject){
          const saved=storeProject(copy(p))
          status.textContent=saved?'Project saved on this device.':'Could not save on this device. Use Save JSON.'
          status.classList.toggle('wh-error',!saved)
        }
        break
      case 'save':save();break
      case 'load':fileInput.click();break
      case 'cancel':cancel();break
      case 'apply':if(!issue(p))apply(copy(p));break
    }
  }
  root.oninput=ev=>{
    const input=ev.target as HTMLInputElement
    const key=input.dataset.field
    if(key==='rise'||key==='run'){
      const o=point(),w=wall()
      if(o&&w){
        const v=input.valueAsNumber
        preview(Number.isFinite(v)?{...o,[key]:v}:o,w)
      }
      return
    }
    if(key!=='name'&&key!=='sun')return
    editing??=snapshot();notice=''
    if(key==='name')p.name=input.value
    else{p.sun=+input.value;find('.wh-light output').textContent=time(p.sun)}
    updateStatus()
  }
  function endEdit(){
    if(editing){const before=editing;editing=null;commit(before)}
  }
  root.onchange=ev=>{
    const input=ev.target as HTMLInputElement
    const key=input.dataset.field
    if(!key||key==='snap')return
    if(key==='name'||key==='sun'){endEdit();return}
    if(!input.value||!Number.isFinite(+input.value)){render();return}
    const quantize=key==='rise'||key==='run'?mm:round
    const v=key==='gang'?+input.value:quantize(clamp(+input.value,+input.min,+input.max))
    const before=snapshot(), o=point(), w=wall()
    notice=''
    if(o){
      if(key==='gang')o.gang=v===2?2:1
      if(key==='x'||key==='y'||key==='rise'||key==='run'){
        o[key]=v
        fitChase(o,wallFor(o))
      }
    }else if(w){
      if(key==='yaw')w.yaw=v*rad
      if(key==='x'||key==='z'||key==='width'||key==='depth'||key==='height')w[key]=v
      for(const pt of p.outlets)if(pt.wall===w.id)fixPoint(pt,w)
    }else if(selection?.kind==='start'){
      if(key==='yaw')p.spawn.yaw=v*rad
      if(key==='x'||key==='z')p.spawn[key]=v
    }
    commit(before);render()
  }

  function hitWall(q:Pos, margin:number) {
    let hit=-1, best=margin
    p.walls.forEach((w,i)=>{
      const v=local(w,q)
      const d=Math.hypot(Math.max(0,Math.abs(v.x)-w.width/2),Math.max(0,v.z,-v.z-w.depth))
      if(d<=best){best=d;hit=i}
    })
    return hit
  }
  function begin(ev:PointerEvent){
    const target=ev.target as HTMLElement
    if(gesture||!ev.isPrimary||ev.button!==0)return
    if(target!==canvas&&target.dataset.pin===undefined)return
    ev.preventDefault();endEdit();notice=''
    const origin=pixel(ev), at=site(origin), before=snapshot()
    const margin=ev.pointerType==='touch'?17:11
    let handle:Handle='move'
    if(target.dataset.pin!==undefined){
      handle='face'
      selection={kind:'point',index:Number(target.dataset.pin)}
    }else if(tool==='point'){
      const index=hitWall(at,Math.max(20,margin)/scale)
      if(index===-1){notice='Tap directly on a wall to add a point.';updateStatus();return}
      const w=p.walls[index]
      addPoint(w,local(w,at).x);return
    }else if(tool==='wall'){
      if(p.walls.length>=24){notice='The maximum is 24 walls.';updateStatus();return}
      let id=1;while(p.walls.some(w=>w.id===id))id++
      const x=clamp(snap(at.x),-5,5),z=clamp(snap(at.z),-4,4)
      p.walls.push({id,x,z,width:2,height:2.8,depth:.2,yaw:0})
      selection={kind:'wall',index:p.walls.length-1}
      handle='draw'
    }else if(tool==='start'){
      p.spawn.x=clamp(snap(at.x),-4.8,4.8);p.spawn.z=clamp(snap(at.z),-3.8,3.8)
      selection={kind:'start'};handle='aim'
    }else{
      const w=wall()
      const gripHit=w&&selection?.kind==='wall'&&(['left','right','rotate'] as const).find(side=>dist(grip(w,side),origin)<=margin)
      const pi=p.outlets.findIndex(o=>dist(pin(o),origin)<=margin+1)
      const wi=hitWall(at,margin/scale)
      if(gripHit)handle=gripHit
      else if(pi>=0)selection={kind:'point',index:pi}
      else if(dist(screen(p.spawn),origin)<=margin+4)selection={kind:'start'}
      else if(wi>=0)selection={kind:'wall',index:wi}
      else{handle='pan';selection=null}
    }
    gesture={id:ev.pointerId,before,handle,origin,pan,moved:false}
    root.setPointerCapture(ev.pointerId)
    if(handle!=='face'){scroll.scrollTop=0;canvas.focus({preventScroll:true})}
    tool='select';render()
  }
  function drag(ev:PointerEvent){
    const g=gesture
    if(g&&g.id!==ev.pointerId)return
    if(!g&&ev.target!==canvas)return
    const px=pixel(ev), at=site(px)
    coordinates.value=`X ${snap(at.x).toFixed(2)}   Z ${snap(at.z).toFixed(2)} m`
    if(!g||(!g.moved&&dist(g.origin,px)<4))return
    g.moved=true
    const delta={x:px.x-g.origin.x,z:px.z-g.origin.z}, first=site(g.origin)
    const w=wall(), o=point(), old=g.before.plan
    if(g.handle==='pan'){
      pan={x:g.pan.x+delta.x,z:g.pan.z+delta.z}
    }else if(selection?.kind==='start'){
      if(g.handle==='aim'){
        p.spawn.yaw=Math.atan2(-delta.x,-delta.z)
      }else{
        p.spawn.x=clamp(snap(old.spawn.x+delta.x/scale),-4.8,4.8)
        p.spawn.z=clamp(snap(old.spawn.z+delta.z/scale),-3.8,3.8)
      }
    }else if(w&&o&&selection?.kind==='point'){
      if(g.handle==='face'){
        const rect=find('.wh-face').getBoundingClientRect()
        o.x=snap(((ev.clientX-rect.left)/rect.width-.5)*w.width)
        o.y=snap((1-(ev.clientY-rect.top)/rect.height)*w.height)
      }else{
        o.x=snap(old.outlets[selection.index].x+local(w,at).x-local(w,first).x)
      }
      fixPoint(o,w,old.outlets[selection.index])
      const marker=find(`[data-pin="${selection.index}"]`)
      marker.style.left=(.5+o.x/w.width)*100+'%';marker.style.top=(1-o.y/w.height)*100+'%'
      preview(o,w)
      const lengths=dimensions(o,w)
      for(const field of ['rise','run'] as const)find<HTMLInputElement>(`[data-field="${field}"]`).value=String(mm(lengths[field]))
    }else if(w&&selection?.kind==='wall'){
      const start=old.walls[selection.index]
      if(g.handle==='draw'){
        const ax=clamp(snap(first.x),-5,5), az=clamp(snap(first.z),-4,4)
        const dx=clamp(snap(at.x),-5,5)-ax, dz=clamp(snap(at.z),-4,4)-az
        const angle=Math.atan2(-dz,dx), cardinal=Math.round(angle/(Math.PI/2))*Math.PI/2
        w.yaw=Math.abs(angle-cardinal)<5*rad?cardinal:angle
        w.width=clamp(snap(Math.hypot(dx,dz)),.45,10)
        w.x=clamp(round(ax+Math.cos(w.yaw)*w.width/2),-5,5)
        w.z=clamp(round(az-Math.sin(w.yaw)*w.width/2),-4,4)
      }else if(g.handle==='rotate'){
        w.yaw=Math.round(Math.atan2(w.x-at.x,w.z-at.z)/(5*rad))*5*rad
      }else if(g.handle==='left'||g.handle==='right'){
        const sign=g.handle==='left'?-1:1
        w.width=clamp(snap(start.width+sign*(local(start,at).x-local(start,first).x)),.45,10)
        const q=world(start,sign*(w.width-start.width)/2,0)
        w.x=clamp(round(q.x),-5,5);w.z=clamp(round(q.z),-4,4)
        p.outlets.forEach((pt,i)=>{
          if(pt.wall!==w.id)return
          pt.x=round(old.outlets[i].x-sign*(w.width-start.width)/2)
          fixPoint(pt,w,old.outlets[i])
        })
      }else{
        w.x=clamp(snap(start.x+delta.x/scale),-5,5)
        w.z=clamp(snap(start.z+delta.z/scale),-4,4)
      }
    }
    updateStatus();draw()
  }
  function finish(revert:boolean){
    const g=gesture
    if(!g)return
    gesture=null
    if(root.hasPointerCapture(g.id))root.releasePointerCapture(g.id)
    if(revert){p=g.before.plan;selection=g.before.selection;pan=g.pan}
    else commit(g.before)
    render()
  }
  root.onpointerdown=begin
  root.onpointermove=drag
  root.onpointerup=ev=>{if(gesture?.id===ev.pointerId){drag(ev);finish(false)}}
  root.onpointercancel=root.onlostpointercapture=ev=>{if(gesture?.id===ev.pointerId)finish(true)}
  canvas.onpointerleave=()=>{coordinates.value=''}
  canvas.onwheel=ev=>{
    ev.preventDefault()
    if(!gesture)magnify(Math.exp(clamp(-ev.deltaY*.0015,-.4,.4)),pixel(ev))
  }
  window.addEventListener('keydown',ev=>{
    if(ev.target instanceof HTMLInputElement||ev.target instanceof HTMLSelectElement){
      if(ev.key==='Enter'||ev.key==='Escape'){ev.preventDefault();ev.target.blur()}
      return
    }
    const key=ev.key.toLowerCase(), mod=ev.ctrlKey||ev.metaKey
    if(key==='escape'){
      if(gesture)finish(true)
      else if(tool!=='select'||selection)choose(null)
      else cancel()
    }else if(gesture||ev.altKey)return
    else if(mod&&key==='s')save()
    else if(mod&&(key==='z'||key==='y')){
      if(ev.shiftKey||key==='y')restore(future,history)
      else restore(history,future)
    }else if(mod)return
    else if(key==='delete'||key==='backspace')remove()
    else if(key==='r')rotate()
    else if(['v','w','p','s'].includes(key)){
      tool=({v:'select',w:'wall',p:'point',s:'start'} as const)[key as 'v'|'w'|'p'|'s'];notice='';render()
    }else return
    ev.preventDefault()
  },{signal})
  window.addEventListener('blur',()=>finish(true),{signal})
  const observer=new ResizeObserver(()=>{resize();if(wall())render()})
  observer.observe(canvas)
  resize();render();root.focus({preventScroll:true})
  return ()=>{controller.abort();observer.disconnect();root.remove()}
}
