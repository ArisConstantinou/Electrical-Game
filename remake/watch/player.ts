import * as T from 'three'
import {apprenticeNames} from '../crew-identity'
import {prepareScene} from '../first-frame'
import {firstFrame} from '../graphics'
import {duringStartup} from '../startup'
import type {World} from '../world'
import type {SiteSound} from '../sound'
import {equipment} from './equipment'
import {buildInstallation} from './installation'
import {points,runs,datum,finishPlane,onWall,bore} from './ring'
import {barrowAt,stops,collecting,siteAt,showAt,pickAt,pickEnd} from './barrow-round'
import {duration as baseDuration,frame,chapters as installationChapters,progress,conduits,fittings,chasing,countdown,bindings,guides,draws,stockPlan,assembly,finish,motorStart,motorEnd,type Frame} from './sequence'
import {ObserverCamera,cameras,overviewAt,extraViews} from './camera'
import {moveDrum,securing,handwheel,moveStock,takeWheel} from './handling'
import {workerView} from './worker-view'
import {RoleControl,instruction} from './role-control'
import {roles,manualDesk,telemetry,workDesk} from './work-desk'
import {cableAt,cableStart,signalAt,type CableState} from './cable-pull'
import {calls} from './crew-calls'
import type {Grip} from '../tools'
import './watch.css'

const duration=showAt(baseDuration)
const chapters=installationChapters.map(([at,name]):[number,string]=>[showAt(at),name])
chapters.push([pickAt,'Bring the barrow'],[pickAt+stops[0].park,'Pick up large bricks'],[pickAt+8.54,'Throw into barrow'],
  ...stops.slice(1).map((s):[number,string]=>[pickAt+s.from,s.label]))
chapters.sort(([a],[b])=>a-b)
const {clamp}=T.MathUtils
const fmt=(t:number)=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
const speeds=[.5,1,1.5,2,4]
const symbols={
  play:'M7 4v16l13-8z',pause:'M6 4h4v16H6zM14 4h4v16h-4z',
  replay:'M3 11a9 9 0 1 1 2.6 7M3 4v7h7',
  exit:'M6 6l12 12M6 18 18 6',
  back:'M11 5l-7 7 7 7M20 5l-7 7 7 7',next:'M4 5l7 7-7 7M13 5l7 7-7 7',
  volume:'M3 10v4h4l5 4V6l-5 4zM16 8q4 4 0 8M19 5q7 7 0 14',
  muted:'M3 10v4h4l5 4V6l-5 4zM16 9l6 6m-6 0 6-6',
  camera:'M3 6h12v12H3zM15 10l6-3v10l-6-3z'
}
function icon(key:keyof typeof symbols){
  const solid=key==='play'||key==='pause'
  return '<svg viewBox="0 0 24 24" fill="'+(solid?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+symbols[key]+'"/></svg>'
}
const button=(id:string,label:string,key:keyof typeof symbols)=>'<button data-id="'+id+'" aria-label="'+label+'" title="'+label+'">'+icon(key)+'</button>'
function miniMap(world:World){
  const xy=(v:T.Vector3)=>[(v.x+2.7)*21+1,(v.z+3.1)*21+1].join(',')
  let svg='<svg class="room-map" viewBox="0 0 116 141" role="img" aria-label="Living room ring and separate distribution board">'
  for(const {spec:w} of world.walls){
    if(w.id===9||w.id===10)continue
    svg+='<path d="M'+xy(onWall(w,-w.width/2,0))+' L'+xy(onWall(w,w.width/2,0))+'" stroke="#b3c9c0" stroke-width="2.6"/>'
  }
  for(const run of runs){
    const path=run.path.filter((_,i,list)=>i===0||i===list.length-1||i%8===0)
    svg+='<polyline data-run="'+run.id+'" points="'+path.map(xy).join(' ')+'" fill="none"/>'
  }
  for(const p of points){
    const [x,y]=xy(p.centre).split(',').map(Number)
    svg+=p.id?'<circle data-fixture="'+p.id+'" cx="'+x+'" cy="'+y+'" r="3.5"/>':
      '<rect data-fixture="0" x="'+(x-4)+'" y="'+(y-5)+'" width="8" height="10" rx="1"/><text x="'+(x+10)+'" y="'+(y+3)+'">DB</text>'
  }
  for(let i=0;i<3;i++)svg+='<circle class="crew-dot" r="3.2"/>'
  return svg+'</svg>'
}

function controls(world:World){
  const root=document.createElement('section')
  root.id='watch';root.setAttribute('aria-label','Living room · apprentice replay')
  root.innerHTML='<div class="watch-look" aria-label="Drag to look around"></div>'+
    '<header><div class="watch-title"><b>Living room</b><span data-id="counts"></span></div>'+roles+
    '<label class="watch-camera">'+icon('camera')+'<select aria-label="Camera" title="Drag to look · WASD to move · E up · Q down" data-id="camera">'+cameras.map((s,i)=>'<option value="'+i+'">'+s+'</option>').join('')+'</select></label>'+
    button('exit','Back to main menu','exit')+'</header>'+telemetry+
    '<aside><button data-id="plan" title="Toggle room view (M)" aria-label="Toggle room view">'+miniMap(world)+'</button></aside>'+
    '<div class="watch-pins" hidden>'+points.map(p=>'<button data-id="pin'+p.id+'" title="Inspect '+p.name+'" class="'+p.kind+'">'+(p.id?p.light?p.name:p.id:'DB')+'</button>').join('')+'</div>'+
    '<div class="watch-materials" data-id="stock" hidden></div>'+
    '<output data-id="countdown" aria-live="polite"></output>'+
    '<section class="watch-desk">'+manualDesk+'<div class="watch-team">'+apprenticeNames.map((name,i)=>
      '<button data-id="worker'+i+'" title="Follow '+name+'"><i></i><b>'+name+'</b><span>Ready</span></button>').join('')+'</div>'+
    '<div class="watch-rail"><input data-id="timeline" type="range" min="0" max="'+duration+'" step="0.01" value="0" aria-label="Timeline">'+
    chapters.slice(1).map(([time])=>'<i style="left:'+100*time/duration+'%"></i>').join('')+'</div>'+
    '<div class="watch-actions">'+button('play','Pause','pause')+button('replay','Replay from start','replay')+
    button('back','Back 5 seconds','back')+button('next','Forward 5 seconds','next')+
    '<output data-id="time"></output><select aria-label="Jump to stage" data-id="chapter">'+
    chapters.map(([at,name])=>'<option value="'+at+'">'+name+'</option>').join('')+'</select>'+
    '<select aria-label="Playback speed" data-id="speed">'+speeds.map(s=>'<option value="'+s+'" '+(s===1?'selected':'')+'>'+s+'×</option>').join('')+'</select>'+
    button('volume','Sound','volume')+'</div></section>'
  document.getElementById('app')!.append(root)
  return root
}

export async function startWatch(world:World,sound:SiteSound,onExit:()=>void,manual=false){
  const previousCrew=world.crew.operators.length,siteHour=world.site.lighting.hour
  // Use consistent daylight when comparing two positions on the timeline.
  // Bake the matching reflection before revealing even a paused deep link.
  const daylight=(hour:number)=>{
    world.site.setSun(hour)
    world.site.update(.2,world.time)
  }
  const scene=world.scene,originalFov=world.camera.fov
  const hidden=scene.children.filter(o=>o.visible&&[
    'Site wheelbarrow','Spilled mortar','Aluminium platform ladder','Window bay · first fix supplies','Pipe bundle','Conduit coil','Tool bag','Brick','Loose PVC'
  ].includes(o.name))
  for(const node of hidden)node.visible=false
  world.rig.group.visible=false;world.rig.shadowActive=false
  world.crew.setCount(3)
  // Swept volume of the standing and crouched poses. A vest or a face
  // must not disappear when a close camera looks down at the floor.
  const bounds=new Map<T.SkinnedMesh,T.Sphere>()
  for(const worker of world.crew.operators)worker.model.traverse(o=>{
    if(o instanceof T.SkinnedMesh){
      bounds.set(o,o.boundingSphere)
      o.boundingSphere=new T.Sphere(new T.Vector3(0,.92,0),1.24)
    }
  })
  const views=world.crew.operators.map(w=>workerView(w.model))
  const art=new T.Group()
  art.name='Living room · independent first fix'
  scene.add(art)
  const kit=equipment(world),fit=buildInstallation(world,art,kit.tray),ui=controls(world)
  ui.style.visibility='hidden'
  const get=<E extends HTMLElement=HTMLElement>(id:string)=>ui.querySelector<E>('[data-id="'+id+'"]')!
  const timeline=get<HTMLInputElement>('timeline'),camera=get<HTMLSelectElement>('camera')
  const chapter=get<HTMLSelectElement>('chapter'),speed=get<HTMLSelectElement>('speed')
  const count=get('countdown'),play=get('play'),volume=get('volume')
  const pins=ui.querySelector<HTMLElement>('.watch-pins')!,rack=get('stock')
  const markers=points.map(p=>get('pin'+p.id)),project=new T.Vector3()
  const dots=Array.from(ui.querySelectorAll<SVGCircleElement>('.crew-dot'))
  const routes=Array.from(ui.querySelectorAll('[data-run]')),fixtures=Array.from(ui.querySelectorAll('[data-fixture]'))
  const labels=apprenticeNames.map((_,i)=>get('worker'+i).querySelector('span')!)
  let time=0,previous=-1,t=0,last=-1,rate=1,playing=true,scrub=false,dirty=true,ready=false,raf=0,ended=false,muted=!sound.enabled
  let before=0,crew:Frame[]=[],marks:number[]=[],activeChapter=-1
  const events=new AbortController(),signal=events.signal
  const control=new RoleControl()
  let cable:CableState|undefined,ownGrips:readonly Grip[]|undefined
  let voiceTurn='',spoken=new Set<string>(),resample=true
  const view=new ObserverCamera(world.camera,ui.querySelector('.watch-look')!,signal,()=>{dirty=true;request()})
  const desk=workDesk(ui,signal,control,asWorker,resume=>{
    if(resume&&time<duration){
      if(!playing)before=0
      playing=true
      if(!muted)sound.unlock()
    }
    resample=dirty=true;request()
  })
  function asWorker(id:number){
    control.handOver(id,cable);desk.choose()
    view.takeOver(control.active)
    if(control.active)view.choose(0)
    labels.forEach((l,i)=>l.parentElement!.title=(control.active?'Play as ':'Follow ')+apprenticeNames[i])
    speed.disabled=control.active
    speed.value=control.active?'1':String(rate)
    view.resize(ui);resample=dirty=true;before=0
    if(ready&&!muted)sound.unlock()
    request()
  }
  function observe(mode:number){
    if(control.active)asWorker(-1)
    view.choose(mode)
  }
  const changed=(node:Element,value:string)=>{if(node.textContent!==value)node.textContent=value}
  // Lay out neighbours along each wall in screen space. Moving labels
  // apart must never change the real 16 mm gap between the switch rims.
  function positionPins(){
    const [top,bottom]=view.pinBounds
    const xy=points.map(p=>{
      project.copy(p.centre).setY(.33).project(world.camera)
      const x=(1+project.x)*innerWidth/2,y=(1-project.y)*innerHeight/2
      const dx=p.id===7?-17:p.id===16?12:0
      const dy=p.id===11?-8:p.id===10?5:p.lamp?p.back?-42:30:0
      return {x:x+dx-Math.sin(p.w.yaw)*17,y:clamp(y+dy-Math.cos(p.w.yaw)*17,top,bottom)}
    })
    for(const [a,b] of [[1,14],[3,15],[11,10],[10,9],[4,5],[5,6]])xy[b].y=Math.max(xy[b].y,xy[a].y+28)
    xy[16].y=Math.min(xy[7].y-28,Math.max(xy[6].y+28,xy[16].y))
    xy[8].x=Math.min(xy[8].x,xy[7].x-29)
    xy[12].x=Math.max(xy[12].x,xy[7].x+31)
    xy[13].x=xy[12].x+35
    for(const [i,p] of xy.entries()){
      markers[i].style.left=p.x+'px';markers[i].style.top=p.y+'px'
    }
  }
  let layoutPins=true
  const update=()=>{
    const s=progress(t)
    desk.render(t,crew[control.worker],cable,playing,time>=duration)
    count.hidden=t>=countdown
    if(!count.hidden)changed(count,String(Math.ceil(countdown-t)))
    changed(get('counts'),collecting(time)?fit.bricks.loaded(time)+'/'+fit.bricks.total+' bricks in barrow':t>=cableStart?s.tails/2+'/'+runs.length+' cables · Isolated':t>=finish?'Ring closed · 3 light boxes · Isolated':
      t>=securing?s.tied+'/'+runs.length+' pipes secured · Isolated':
      t>=assembly?s.pipes+'/'+runs.length+' pipes · 6 DB entries':
      s.boxes+'/10 doubles · '+s.switches+'/3 switches · '+s.lampBoxes+'/3 light boxes')
    rack.hidden=t<assembly||(t>=securing&&view.mode!==extraViews.stock)||view.overhead
    if(!rack.hidden){
      const available=stockPlan.available(t),length=available.reduce((n,a)=>n+a.length,0)
      changed(rack,available.length?'Offcuts · '+available.length+' kept · '+length.toFixed(2)+' m':'PVC · factory ends')
    }
    pins.hidden=!view.overhead
    get('plan').setAttribute('aria-pressed',String(view.overhead))
    if(view.overhead){
      if(layoutPins)positionPins()
      for(const p of points)markers[p.id].classList.toggle('done',t>=fittings[p.id].level)
    }
    layoutPins=!view.overhead
    changed(get('time'),fmt(time)+' / '+fmt(duration))
    if(!scrub)timeline.value=String(time)
    timeline.style.setProperty('--pos',100*time/duration+'%')
    timeline.setAttribute('aria-valuetext',fmt(time)+' of '+fmt(duration))
    const i=chapters.reduce((n,[v],j)=>time>=v?j:n,0)
    if(i!==activeChapter){activeChapter=i;chapter.selectedIndex=i}
    if(camera.selectedIndex!==view.mode)camera.selectedIndex=view.mode
    const action=playing?'Pause':time>=duration?'Replay':'Play'
    if(play.title!==action){play.innerHTML=icon(playing?'pause':'play');play.title=action;play.setAttribute('aria-label',action)}
    const audio=muted?'Unmute':'Mute'
    if(volume.title!==audio){volume.title=audio;volume.setAttribute('aria-label',audio);volume.innerHTML=icon(muted?'muted':'volume')}
    for(const [j,l] of labels.entries()){
      changed(l,crew[j]?.label??'Ready')
      l.parentElement!.classList.toggle('selected',control.active?control.worker===j:view.mode===j+1)
      const dot=dots[j],p=crew[j]?.body
      dot.style.display=p?'':'none'
      if(p){dot.setAttribute('cx',String(1+(p.x+2.7)*21));dot.setAttribute('cy',String(1+(p.z+3.1)*21))}
    }
    fixtures.forEach((v,j)=>v.classList.toggle('done',t>=fittings[j].level))
    routes.forEach((v,j)=>{
      v.classList.toggle('done',t>=conduits[j].seat)
      v.classList.toggle('pulling',cable?.pair.id===j)
    })
  }
  const sources={
    get hammering(){return crew.some(a=>a.action==='chisel'&&!a.repositioning||a.action==='drill')},
    hammerSource(i:number){const a=crew[i];return a?.action==='chisel'&&!a.repositioning?a.pose?.target:a?.action==='drill'?a.focus:undefined}
  }
  function speak(){
    if(!cable)return
    const cue=signalAt(cable),turn=cable.pair.id+'/'+cable.index
    if(turn!==voiceTurn){voiceTurn=turn;spoken.clear()}
    if(!cue||spoken.has(cue.call))return
    const own=crew[control.worker]
    // A player's call coincides with their first movement on this grip.
    if(cue.worker===control.worker&&cue.call!=='Give straight'&&own){
      const cue=instruction(own,t)
      if(!cue.key||!control.keys.has(cue.key)||control.needsRelease(cue))return
    }
    const pace=[.928,1.08,1.006][cue.worker]
    if(sound.speak(cue.call,calls[cue.call],pace))spoken.add(cue.call)
  }
  function audio(dt:number){
    if(muted||!playing||scrub||document.hidden){sound.stop();return}
    speak()
    if(control.active){
      const cue=instruction(crew[control.worker],t)
      if(time===previous||cue.key&&(!control.keys.has(cue.key)||control.needsRelease(cue))){
        if(!cable)sound.stop()
        return
      }
    }
    const p=world.camera.position
    sound.update(dt,crew[2]?.action==='water'?'hose':'',t>=motorStart&&t<motorEnd,{x:p.x,z:p.z,yaw:world.camera.rotation.y},sources)
    if(previous<0||time<=previous||time-previous>.5)return
    if(fit.bricks.impact(previous,time))sound.effect('crewCrumble',.44)
    if(t<=last)return
    for(const a of chasing)if(t>=a.at&&last<a.end&&a.beats!.some(b=>b.at>last&&b.at<=t))sound.effect('crewCrumble')
    for(const f of fittings)for(const id of ['bed','fit','level'] as const){
      if(f[id]>last&&f[id]<=t)sound.effect(id==='bed'?'trowel':id==='fit'?'box':'level',.52)
    }
    for(const r of conduits)for(const [at,key] of [[r.start+.9,'cutter'],[r.start+2.34,'spring'],[r.start+4,'spring'],[r.seat,'pipes']] as const){
      if(at>last&&at<=t)sound.effect(key,.58)
    }
    for(const b of bindings)for(const {twist} of b.rows)if(t>=twist&&last<twist)sound.effect('cutter',.27)
    if(t>=finish&&last<finish)sound.effect('done')
  }
  function draw(dt=0){
    dirty=false
    t=siteAt(time)
    if(time!==previous||resample){
      resample=false
      if(t!==last)marks=fit.seek(t)
      cable=cableAt(t)
      const offset=control.alignment(cable)
      if(offset!==undefined)cable=cableAt(t,offset)
      const pickup=fit.bricks.collect(time)
      crew=pickup?pickup.map(c=>c.f):t>=countdown?apprenticeNames.map((_,i)=>frame(i,t,world.walls,offset)):[]
      const grips=kit.seek(t,crew,time)
      fit.bricks.seek(t,time,pickup)
      for(let i=0;i<3;i++){
        const grip=pickup?.[i].grip
        const hands=grip?[grip]:grips[i],own=control.worker===i
        world.crew.sample(i,time,crew[i]??null,hands)
        if(own)ownGrips=hands
        views[i].pose(crew[i],own)
      }
    }
    view.view(t,crew,dt,time)
    if(control.active&&crew.length)views[control.worker].view(world.camera,crew[control.worker],ownGrips,desk.pan,desk.pitch)
    world.site.update(dt,time,world.camera)
    world.draw()
    update()
    if(ready)audio(dt)
    last=t;previous=time
  }
  function request(){
    if(ready&&!ended&&!raf&&!document.hidden)raf=requestAnimationFrame(loop)
  }
  function advance(seconds:number){
    const read=(at:number)=>{
      const stamp=siteAt(at),id=control.worker
      return stamp<countdown?undefined:fit.bricks.collect(at)?.[id].f??frame(id,stamp)
    }
    time=Math.min(duration,control.active?control.advance(time,Math.min(seconds,duration-time),read):time+seconds*rate)
    if(control.active&&control.keys.size)resample=dirty=true
    if(time>=duration){playing=false;control.release()}
  }
  function loop(now:number){
    raf=0
    if(ended||document.hidden)return
    // Each pose is a function of absolute time. Account for slow frames
    // during the countdown and playback. Only camera and audio smoothing
    // need a bounded delta. Pausing, seeking and hiding reset the clock.
    const elapsed=before?Math.max(0,now-before)/1000:0
    before=now
    if(!manual&&playing&&!scrub&&elapsed){
      // Never spend a missed frame on the next action while in control.
      advance(control.active?Math.min(elapsed,.13):elapsed)
    }
    if(dirty||time!==previous||view.moving)draw(Math.min(.12,elapsed))
    if(!manual&&playing&&!scrub||view.moving||dirty)request()
    else before=0
  }
  function seek(at:number){
    if(!Number.isFinite(at))return
    sound.stop();desk.releaseAll();control.reset()
    voiceTurn='';spoken.clear();resample=true
    time=clamp(at,0,duration)
    if(time===duration)playing=false
    before=0;dirty=true;request()
  }
  function toggle(){
    if(time>=duration){replay();return}
    playing=!playing;desk.releaseAll();before=0;dirty=true;request()
    if(!muted&&playing)sound.unlock()
    else sound.stop()
  }
  function replay(){playing=true;view.choose(0);if(!muted)sound.unlock();seek(0)}
  // The hidden bundle and bag below the window must not lift the bit.
  const restoreMovables=world.crew.space.suspendMovables()
  function quit(){
    if(ended)return
    ended=true;events.abort();cancelAnimationFrame(raf);sound.stop()
    ui.remove()
    for(const [mesh,sphere] of bounds)mesh.boundingSphere=sphere
    views.forEach(v=>v.restore())
    restoreMovables()
    world.crew.setCount(0);world.crew.setCount(previousCrew)
    for(const node of hidden)node.visible=true
    kit.restore();fit.restore();view.restore()
    world.camera.fov=originalFov;world.camera.updateProjectionMatrix()
    daylight(siteHour)
    onExit()
  }
  const namesIndex=(name:string|null)=>apprenticeNames.findIndex(n=>n.toLowerCase()===name?.toLowerCase())
  const params=new URLSearchParams(location.search)
  const direct=params.get('watch')==='living-room'
  const start=direct?Number(params.get('t')):0
  const at=Number.isFinite(start)?clamp(start,0,duration):0
  const lens=direct?params.get('view'):null
  playing=at<duration&&!(direct&&params.get('paused')==='1')
  // Only uncover the spray marks after the daylight and the first
  // crew poses have rendered. Cold shader compilation belongs to loading,
  // never to the three visible countdown beats.
  try{
    daylight(16.75)
    await duringStartup(prepareScene(world,()=>{
      // Prepare the broken clay, mixer view and moving mortar under
      // the loading screen. First-use shader compilation during the cut
      // can otherwise skip a whole return stroke on a cold renderer.
      for(const sample of [countdown+1.87,chapters[2][0]+.1,takeWheel+1.3]){
        if(sample<=at)continue
        time=sample
        draw()
      }
      time=Math.max(countdown,at)
      draw()
    }),'frame',20000)
    time=at
    if(lens==='room')view.choose(5)
    else if(lens==='db')view.choose(4)
    else if(lens&&/^\d+$/.test(lens))view.choose(Number(lens))
    else if(lens){
      const point=points.find(p=>p.name.toLowerCase()===lens.toLowerCase())
      if(point)view.choose(point.id?6+point.id:4)
      else if(Object.hasOwn(extraViews,lens))view.choose(extraViews[lens as keyof typeof extraViews])
    }
    const actor=direct?namesIndex(params.get('as')):-1
    if(actor>=0)asWorker(actor)
    draw()
    await firstFrame(world.renderer)
  }catch(error){
    quit()
    throw error
  }
  get('play').onclick=toggle;get('replay').onclick=replay;get('exit').onclick=quit
  get('back').onclick=()=>seek(time-5);get('next').onclick=()=>seek(time+5)
  get('volume').onclick=()=>{
    muted=!muted
    if(!muted){sound.enabled=true;sound.unlock()}else sound.stop()
    dirty=true;request()
  }
  labels.forEach((_,i)=>get('worker'+i).onclick=()=>control.active?asWorker(i):view.choose(view.mode===i+1?0:i+1))
  const map=()=>observe(view.overhead?(t>=overviewAt?4:0):5)
  get('plan').onclick=map
  markers.forEach((v,i)=>v.onclick=()=>view.choose(i?6+i:4))
  camera.onchange=()=>{observe(camera.selectedIndex);camera.blur()}
  chapter.onchange=()=>{view.choose(0);seek(Number(chapter.value));chapter.blur()}
  speed.onchange=()=>{rate=Number(speed.value);speed.blur()}
  timeline.onpointerdown=e=>{scrub=true;if(e.isTrusted)timeline.setPointerCapture(e.pointerId);sound.stop()}
  timeline.oninput=()=>seek(timeline.valueAsNumber)
  timeline.onpointerup=timeline.onpointercancel=timeline.onlostpointercapture=()=>{if(scrub){scrub=false;seek(timeline.valueAsNumber)}}
  timeline.onchange=()=>seek(timeline.valueAsNumber)
  ui.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.target instanceof HTMLSelectElement)return
    e.preventDefault()
    const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY
    seek(time+clamp(delta*(e.deltaMode===1?.7:.022),-10,10))
  },{passive:false,signal})
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.metaKey||e.ctrlKey)return
    if(e.target instanceof HTMLSelectElement&&e.code!=='Escape')return
    const keys:Record<string,()=>void>={
      Space:toggle,KeyP:toggle,KeyR:replay,KeyM:map,Escape:quit,Home:()=>seek(0),End:()=>seek(duration),
      ArrowLeft:()=>seek(time-(e.shiftKey?.25:5)),ArrowRight:()=>seek(time+(e.shiftKey?.25:5)),
      Digit0:()=>observe(0),Digit1:()=>observe(1),Digit2:()=>observe(2),Digit3:()=>observe(3)
    }
    if(!keys[e.code])return
    e.preventDefault();e.stopImmediatePropagation()
    if(!e.repeat||e.code.startsWith('Arrow'))keys[e.code]()
  },{signal,capture:true})
  const refresh=()=>{before=0;dirty=true;if(document.hidden){desk.releaseAll();sound.stop()}else request()}
  window.addEventListener('resize',()=>{layoutPins=true;view.resize(ui);refresh()},{signal})
  document.addEventListener('visibilitychange',refresh,{signal})
  ui.addEventListener('pointerdown',()=>{if(!muted)sound.unlock()},{signal,once:true})
  ui.style.visibility=''
  ready=true
  request()
  return {
    quit,seek,toggle,replay,
    advance(ms:number){
      if(!Number.isFinite(ms)||ms<0)return
      if(playing&&!scrub)advance(ms/1000)
      draw(Math.min(ms/1000,.1))
    },
    state:()=>({mode:'watch',time,siteTime:t,duration,playing,rate:control.active?1:rate,
      role:control.active?apprenticeNames[control.worker]:null,
      input:control.active?{...instruction(crew[control.worker],t),release:control.needsRelease(instruction(crew[control.worker],t))}:null,
      cable:cable?{id:cable.pair.id,label:cable.pair.label,giver:apprenticeNames[cable.pair.giver],puller:apprenticeNames[cable.pair.puller],
        start:showAt(cable.pair.start),end:showAt(cable.pair.end),length:cable.pair.length,metres:cable.metres,
        phase:cable.phase,stroke:cable.index+1,count:cable.pair.count,skew:cable.skew,effort:cable.effort,drag:cable.drag,
        lubricated:cable.lubed,signal:signalAt(cable)?.call}:null,
      brickCleanup:{start:pickAt,end:pickEnd,total:fit.bricks.total,loaded:fit.bricks.loaded(time),cart:barrowAt(time)},stage:chapters[activeChapter][1],camera:control.active?'First person':cameras[view.mode],overhead:view.overhead,
      axes:'metres, +Y up, -Z north',eye:world.camera.position.toArray(),countdown:Math.max(0,countdown-t),marks,
      ...progress(t),laserHeight:progress(t).laser?datum:null,
      finishPlane,offcuts:stockPlan.available(t).map(r=>({mm:Math.round(r.length*1000),bell:r.bell})),
      guides:guides.map(g=>({wall:g.point.w.id,coats:3,base:g.lo,top:g.hi})),
      mixer:(()=>{const r=moveDrum(t);return {...handwheel(t),axle:[r.ax,r.az],yaw:r.yaw,tilt:r.tilt,wheels:[r.spin(-1),r.spin(1)]}})(),
      materials:moveStock(t),
      fixtures:points.map(p=>({id:p.name,kind:p.kind,entries:p.entries,wall:p.w.id,back:p.back,centre:p.centre.toArray(),chased:t>=chasing[p.id].end&&(!p.back||t>=bore.through),
        ties:bindings[p.id].rows.filter(r=>t>=r.twist).length,cableSets:draws.filter(d=>d.point===p.id&&t>=d.end).length,
        bedded:t>=fittings[p.id].bed,fitted:t>=fittings[p.id].fit,levelled:t>=fittings[p.id].level})),
      links:runs.map(r=>({from:r.a.name,to:r.b.name,fromEntry:r.ai,toEntry:r.bi,ring:r.ring,length:r.length,bells:stockPlan.plans[r.id].joints.length,reused:stockPlan.plans[r.id].saved,placed:t>=conduits[r.id].seat,secured:t>=conduits[r.id].secure})),
      apprentices:crew.map((a,i)=>({name:apprenticeNames[i],action:a.action,label:a.label,repositioning:!!a.repositioning,tool:a.pose?.tool??(['drill','tie','level','join'].includes(a.action)?a.action:undefined),feet:a.feet,...a.body}))})
  }
}
