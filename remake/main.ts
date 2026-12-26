import './style.css'
import './home.css'
import './dock.css'
import {openViewer} from './viewer'
import {openBenchmark} from './benchmark'
import * as T from 'three'
import {World} from './world'
import {CrewOrders} from './crew-orders'
import {Work,tools,keys,steps,Job,Stroke} from './work'
import {SiteSound} from './sound'
import {openEditor} from './editor'
import {checkPlan,clamp,Plan,initialPlan,finishedPlan} from './plan'
import {Input,el} from './input'
import type {Edits} from './fracture'

type Mode='transition'|'home'|'play'|'pause'|'inventory'|'help'|'editor'|'complete'|'assign'|'details'|'viewer'|'benchmark'|'settings'
const slot='wire.hillside.shift.2'+(import.meta.env.DEV&&location.search.includes('inspect=1')?'.inspection':'')
type Save={v:1,boxes?:ReturnType<Work['boxes']['save']>,gang?:1|2,pipes?:ReturnType<Work['pvc']['save']>,selected?:number,low?:boolean,crew?:number,owners?:number[],sprayJobs?:CrewOrders['sprayJobs'],finishedLines?:CrewOrders['finishedLines'],autoSpray?:boolean,mixer?:ReturnType<World["station"]["save"]>,hammer?:number[],observe?:boolean,guided?:boolean,films?:(number[]|null)[],plan:Plan,jobs:Job[],fixings:ReturnType<Work['fixings']['serialize']>,paint:Stroke[],chips:[number,number,number,number][],damage:Edits[],portions:number,removed:number,tool:string,pose:number[]}
const fmt=(h:number)=>[Math.floor(h),Math.round((h%1)*60)].map(n=>String(n).padStart(2,'0')).join(':')
const set=(key:string,value:string)=>{if(el(key).textContent!==value)el(key).textContent=value}
const hide=(id:string,value:boolean)=>{const node=el(id);if(node.hidden!==value)node.hidden=value}
const when=(id:string,f:(e:MouseEvent)=>void)=>{el(id).onclick=f}
function failure(error:unknown){el('load').hidden=false;set('loadText','Could not initialise the site. '+String(error));console.error(error)}

async function main(){
  await new Promise<void>(r=>requestAnimationFrame(()=>r()))
  const beforeProgress=T.DefaultLoadingManager.onProgress
  T.DefaultLoadingManager.onProgress=(url,loaded,total)=>{
    beforeProgress?.(url,loaded,total)
    const progress=Math.floor(loaded*100/total)+'%'
    set('loadRatio',progress)
    el('begin').style.setProperty('--progress',progress)
  }
  const world=new World(el('view') as HTMLCanvasElement)
  const sound=new SiteSound()
  let observe=false
  let mode:Mode='home',last=performance.now(),messageTime=0,ended=false,entered=false
  const report=(msg:string)=>{if(!msg)return;set('message',msg);el('message').hidden=false;messageTime=1.6}
  const work=new Work(world,report,id=>sound.effect(id))
  const orders=new CrewOrders(work)
  const p=world.player
  const manual=import.meta.env.DEV&&location.search.includes('inspect=1')&&location.search.includes('manual=1')
  const input=new Input(()=>mode==='play',(x,y)=>world.look(x,y),key,pause,report,!manual)
  const mouseKey=slot+'.keepMouse'
  try{input.autoLock=localStorage.getItem(mouseKey)!=='off'}catch{}
  let disposeEditor:(()=>void)|undefined
  // A visit never writes the shift slot. Keep a separate in-memory snapshot
  // for each room, and a separate explicit save for each one.
  const keyFor=(house:boolean)=>slot+(house?'.house':'')
  const visits=new Map<boolean,Save>(),saves=new Map<boolean,Save>()
  for(const house of [false,true])try{
    const s:Save=JSON.parse(localStorage.getItem(keyFor(house))??'null')
    if(s?.v===1&&!checkPlan(s.plan)&&s.damage.length===s.plan.walls.length&&s.jobs.length===s.plan.outlets.length&&s.pose.every(Number.isFinite)&&!!s.plan.finished===house)saves.set(house,s)
  }catch{}
  function capture():Save{
    return {v:1,boxes:work.boxes.save(),gang:work.boxes.gang,pipes:work.pvc.save(),observe,selected:work.selected,low:input.low,crew:world.crewSize,owners:[...orders.owners],sprayJobs:orders.sprayJobs,finishedLines:orders.finishedLines,autoSpray:orders.autoSpray,mixer:world.station.save(),hammer:[work.blade,work.roll,work.tilt,+work.pointed],guided:work.guided,films:work.jobs.map((_,i)=>work.beds.get(i)?.save()??null),plan:world.plan,portions:world.station.servings,damage:world.walls.map(w=>w.body.serialize()),paint:work.paint,fixings:work.fixings.serialize(),chips:world.coat.chips,jobs:work.jobs,removed:work.removed,tool:work.tool,pose:[p.x,p.y,p.z,p.yaw,p.pitch]}
  }
  function save(){
    const house=!!world.plan.finished
    try{
      const data=JSON.stringify(capture());localStorage.setItem(keyFor(house),data);saves.set(house,JSON.parse(data))
      return true
    }catch{return false}
  }
  function load(plan:Plan,s?:Save,start=true,gesture?:MouseEvent){
    if(checkPlan(plan))throw Error(checkPlan(plan))
    work.fixings.reset()
    world.crewSize=s?.crew??(plan.finished?0:world.plan.finished?1:world.crewSize)
    world.load(plan,s?.damage)
    work.fixings.restore(world.walls,s?.fixings)
    for(const chip of s?.chips??[])world.coat.chip(...chip)
    work.guided=s?.guided??false
    work.reset(s?.jobs,s?.paint,s?.removed,s?.films)
    orders.autoSpray=s?.autoSpray??true
    orders.reset(s?s.owners??[]:undefined,s?.sprayJobs,s?.finishedLines)
    work.boxes.gang=s?.gang===2?2:1
    work.boxes.restore(s?.boxes)
    work.pvc.restore(s?.pipes)
    if(s){world.station.servings=s.portions??8;[p.x,p.y,p.z,p.yaw,p.pitch]=s.pose}
    if(s?.mixer)world.station.restore(s.mixer)
    if(s?.selected!==undefined&&work.jobs[s.selected]){work.selected=s.selected;work.drawGuide()}
    const [blade,roll,tilt,pointed]=s?.hammer??[.05,0,0,0]
    Object.assign(work,{blade,roll,tilt,pointed:!!pointed})
    input.low=s?.low??false;p.crouch=+input.low;el('crouch').classList.toggle('on',input.low)
    ended=work.done;entered=true
    equip(s?.tool??'hammer');observe=s?.observe??!!plan.finished
    if(start)play(gesture)
  }
  function roomLabel(){
    return world.plan.finished?'Back to site':'Finished house'
  }
  async function switchRoom(gesture?:MouseEvent){
    if(mode==='transition')return
    if(work.settling){play(gesture);report('Finish the mortar throw before switching rooms');return}
    const house=!!world.plan.finished
    visits.set(house,structuredClone(capture()))
    const back=visits.get(!house)
    // Paint the transition before meshing the other room. Keep all input
    // suspended until its geometry, materials and player pose are ready.
    change('transition')
    set('loadText',house?'Returning to the site…':'Opening the finished house…')
    el('load').hidden=false
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
    try{
      load(back?.plan??(house?initialPlan:finishedPlan),back,false)
      await world.ready
      play(gesture)
      world.rig.group.visible=!observe
      hud(0)
      el('load').hidden=true
    }catch(error){failure(error)}
  }
  let hideDock=false,aimDot=false,crewClock=0
  const updating=()=>mode==='play'||mode==='details'||mode==='assign'||mode==='inventory'
  const inGame=()=>el('app').classList.contains('onsite')
  const syncLayout=()=>{
    const app=el('app'),expanded=inGame()&&mode!=='play'
    app.classList.toggle('open',expanded)
    el('hud').hidden=!inGame()||hideDock&&!expanded
    el('paintMode').hidden=expanded||observe||work.tool!=='spray'
    el('assignSpray').hidden=expanded||observe||orders.pendingSpray===undefined
    el('observe').hidden=expanded||!observe
    el('returnSite').hidden=expanded||!observe||!world.plan.finished
    el('reticle').hidden=mode!=='play'||!aimDot||observe||hideDock
    el('sheet').hidden=mode==='details'
    el('briefing').hidden=mode!=='details'
    for(const [id,pane] of [['order','details'],['case','inventory'],['crewOrders','assign'],['pause','pause']]){
      el(id).setAttribute('aria-expanded',String(mode===pane))
    }
    const canvas=world.renderer.domElement
    if(canvas.clientWidth!==world.renderer.getSize(viewSize).x||canvas.clientHeight!==viewSize.y)world.resize()
    if(expanded&&!updating())world.renderer.render(world.scene,world.camera)
  }
  const viewSize=new T.Vector2()
  window.addEventListener('resize',()=>{if(inGame()&&!updating())world.renderer.render(world.scene,world.camera)})
  let frameId=0,disposeExtra:(()=>void)|undefined
  function change(m:Mode){
    disposeExtra?.();disposeExtra=undefined
    const onSite=m==='help'?inGame():['play','pause','assign','inventory','complete','details'].includes(m)
    mode=m
    el('app').classList.toggle('onsite',onSite)
    if(updating()&&!manual&&!frameId)frameId=requestAnimationFrame(loop)
    if(!updating()&&frameId){cancelAnimationFrame(frameId);frameId=0}
    el('viewer').hidden=m!=='viewer'
    el('benchmark').hidden=m!=='benchmark'
    el('panel').hidden=!['inventory','pause','complete','help','assign','settings','details'].includes(m)
    el('home').hidden=m!=='home'&&m!=='settings'
    el('home').inert=m==='settings'
    el('editor').hidden=m!=='editor'
    if(m!=='play'){
      input.unlock();input.clear();work.cancel();work.boxes.show(null);sound.stop()
    }
    syncLayout()
    crewClock=0
    last=performance.now()
  }
  function play(gesture?:MouseEvent|KeyboardEvent){
    const entering=mode!=='play'
    entered=true;change('play');sound.unlock();world.view()
    el('message').hidden=true
    hud(0)
    if(entering)input.enterPlay(gesture)
  }
  const crewButtons=Array.from(el('crewSelect').querySelectorAll<HTMLButtonElement>('[data-crew]'))
  function refreshCrew(){
    for(const button of crewButtons)button.setAttribute('aria-pressed',String(Number(button.dataset.crew)===world.crewSize))
    set('crewTotal',world.crewSize===1?'1 apprentice':world.crewSize+' apprentices')
  }
  const projectsKey=slot+'.projects'
  const placeholder=el('projects').firstElementChild!
  function projects(){
    const layouts=new Map<string,Plan>()
    try{
      const data:Plan[]=JSON.parse(localStorage.getItem(projectsKey)??'[]')
      if(Array.isArray(data))for(const plan of data)if(!checkPlan(plan)&&!plan.finished)layouts.set(plan.name.trim(),plan)
    }catch{}
    return layouts
  }
  function storeProject(plan:Plan){
    if(plan.finished||checkPlan(plan))return false
    const layouts=projects()
    layouts.set(plan.name.trim(),plan)
    try{
      localStorage.setItem(projectsKey,JSON.stringify([...layouts.values()]))
      return true
    }catch{return false}
  }
  function refreshProjects(){
    const list=el('projects')
    list.replaceChildren()
    const saved=saves.get(!!world.plan.finished)
    function add(label:string,open:(e:MouseEvent)=>void){
      const button=document.createElement('button')
      button.textContent=label;button.onclick=open;list.append(button)
    }
    if(saved)add(saved.plan.name+' · Saved shift',e=>load(saved.plan,structuredClone(saved),true,e))
    for(const plan of projects().values())add(plan.name+' · Edit',()=>edit(plan))
    set('projectCount',list.childElementCount+' saved')
    if(!list.childElementCount)list.append(placeholder)
  }
  function home(){
    change('home')
    el('resume').hidden=!saves.has(!!world.plan.finished)
    set('taskTitle',world.plan.finished?'Inspect the finished utility room.':'Install the wall boxes and conduit.')
    refreshCrew()
    refreshProjects()
    set('switchRoom',roomLabel())
    const brief=world.plan.finished?'Explore the exposed conduit and switchgear. Pick up your tools to work on the left wall.':'Chisel your route, seat and level the boxes in mortar, then fit PVC inside the chase.'
    set('brief',brief+(input.desktopMouse&&input.autoLock?' Press M to free the mouse.':''))
    set('jobName',world.plan.name)
    set('launchLabel',world.plan.finished?'Continue visit':entered?'Continue':'Start')
    work.guides.visible=false
    world.home(world.time)
  }
  function edit(plan=world.plan,importFile=false){
    const from=mode
    change('editor')
    const close=()=>{disposeEditor?.();disposeEditor=undefined}
    let applyGesture:MouseEvent|undefined
    disposeEditor=openEditor(el('editor'),plan,plan=>{close();load(plan,undefined,true,applyGesture)},()=>{close();from==='home'?home():pause()},storeProject)
    if(importFile)el('editor').querySelector<HTMLButtonElement>('[data-action="load"]')?.click()
    el('editor').querySelector<HTMLButtonElement>('[data-action="apply"]')?.addEventListener('click',e=>{applyGesture=e})
  }
  function panel(title:string,html:string){
    el('sheet').innerHTML='<div class="over">WIRE THE HOUSE &nbsp; / &nbsp; FIRST FIX</div><h2>'+title+'</h2>'+html
    el('sheet').scrollTop=0
  }
  function pause(){setup(false)}
  function setup(fromHome:boolean){
    change(fromHome?'settings':'pause')
    panel(fromHome?'Settings':'Take a break',`<div class="rows">
    <label>Sun <output id="hour">${fmt(world.plan.sun)}</output><input type="range" min="6" max="18" step=".25" value="${world.plan.sun}" id="sun"></label>
    <label>Look sensitivity<input type="range" min=".25" max="2.5" step=".05" value="${input.sensitivity}" id="sensitivity"></label>
    <label ${input.desktopMouse?'':'hidden'}>Keep mouse in game<input id="lockMouse" type="checkbox" ${input.autoLock?'checked':''}></label>
    <label>Apprentices <output id="crewSize">${world.crewSize}</output><input type="range" min="0" max="3" id="crewCount" value="${world.crewSize}"></label>
    <label>Ultra graphics<input id="ultra" type="checkbox" ${world.ultra?'checked':''}></label>
    <label>Aiming dot<input id="aimDot" type="checkbox" ${aimDot?'checked':''}></label>
    <label>Work guides<input id="guide" type="checkbox" ${work.guided?'checked':''}></label>
    <label>Sound<input id="volume" type="checkbox" ${sound.enabled?'checked':''}></label>
    </div>`+(fromHome?'<div class="actions"><button id="back" class="primary">Back</button></div>':`<div class="toolgrid">
    <button id="team">Crew assignments</button><button id="visit">${roomLabel()}</button>
    <button id="inspectRoom">${observe?'Pick up tools':'Look around'}</button>
    <button id="save">Save shift</button><button id="plan">Site editor</button><button id="keys">Controls</button>
    <button id="restart">Restart shift</button><button id="mainMenu">Main menu</button><button id="full">Fullscreen</button>
    </div><div class="actions"><button id="back" class="primary">Resume ↗</button><button id="tools">Tools</button></div>`))
    el('sun').oninput=e=>{const h=+(e.target as HTMLInputElement).value;world.plan.sun=h;set('hour',fmt(h));world.site.setSun(h);if(!fromHome)world.renderer.render(world.scene,world.camera)}
    el('sensitivity').oninput=e=>input.sensitivity=+(e.target as HTMLInputElement).value
    el('crewCount').oninput=e=>{orders.resize(+(e.target as HTMLInputElement).value);set('crewSize',String(world.crewSize))}
    el('ultra').onchange=()=>{world.ultra=!world.ultra;world.resize();if(!fromHome)world.renderer.render(world.scene,world.camera)}
    el('aimDot').onchange=()=>{aimDot=!aimDot}
    el('guide').onchange=()=>work.toggleGuide()
    el('volume').onchange=toggleSound
    el('lockMouse').onchange=e=>{
      input.autoLock=(e.target as HTMLInputElement).checked
      try{localStorage.setItem(mouseKey,input.autoLock?'on':'off')}catch{}
    }
    if(fromHome){when('back',home);return}
    el('plan').hidden=!!world.plan.finished
    when('team',assignments);when('visit',switchRoom)
    when('inspectRoom',e=>{observe=!observe;play(e)})
    when('save',()=>set('save',work.settling?'Resume to finish casting':save()?'Shift saved ✓':'Save unavailable'))
    when('back',play);when('tools',inventory);when('keys',help);when('plan',()=>edit())
    when('restart',e=>{if(el('restart').textContent!=='Confirm restart'){set('restart','Confirm restart');return}load(world.plan,undefined,true,e)})
    when('mainMenu',home);when('full',fullscreen)
  }
  function fullscreen(){
    if(document.fullscreenElement)void document.exitFullscreen()
    else document.documentElement.requestFullscreen?.().catch(()=>report('Fullscreen unavailable'))
  }
  function help(){
    const from=mode;change('help')
    panel('Site controls',`<div class="rows">${[
      ['Walk / run','WASD · Shift'],['Look','Mouse · arrow keys'],['Lock / free mouse','M · Esc releases'],['Visual guides','H'],['Put tools away','I'],['Crouch / jump','C · Space'],
      ['Use tool','Left hold or E'],['Tools','Q · wheel'],['Crew assignments','J'],['Spray a box · 1G / 2G','3 then N'],['Send crew manually','K'],['Work details','Tab'],['Hide / show controls','U'],['Find work point','T'],['Next tool for job','X'],
      ['Adjust tool','R · [ ] · , .'],['Flat / point chisel','Z'],['Pause / resume','Esc · P'],['Fullscreen','F']
    ].map(a=>'<div>'+a[0]+'<kbd>'+a[1]+'</kbd></div>').join('')}</div>
    <p>Press 3 to spray. Tap Mark box or press N once for a single box or twice for a double. Click the wall to stamp it, then draw a line starting or ending at the box. Idle apprentices take separate strokes automatically. Mark both ends to connect two boxes. A line by itself requests a chase. Open Crew to recall work or turn off automatic assignment. Press K to send someone manually.</p>
    <p>Chisel a recess at least 38 mm deep. Press 5 and aim the outline. R switches 1G and 2G. Click when green to seat the box. Click a loose box again to lift it. H shows the work orders.</p>
    <p>Press L for PVC. Click a box or a chase end, then the other end on the same face. A box can also fit over a loose pipe end. Aim for 32 mm depth along its full width. R cancels the start or lifts the pipe under the crosshair.</p>
    <p>Finished house is optional. Switch rooms on the pause menu. Use Save shift in each room to keep your work after a reload.</p>
    <p>On supported desktops, starting or resuming play keeps the mouse in the game by default. M toggles mouse lock. Esc or Alt releases it. Press P to pause and turn off Keep mouse in game for future sessions. Hold Alt to reposition a free cursor. Left click or E works at the crosshair.</p>
    <p>On touch, walk with the left pad. Drag the view to look. Hold USE and slide to work. Open Work and tap Find work point to turn to the next task. Tap Adjust to rotate the hammer bit or hold it to swap bits.</p>
    <p>Shovel sand into the mixer, then add cement from the open sack. Add water with the hose and collect the mixed mortar with the trowel.</p>
    <button id="return" class="primary">Back</button>`)
    when('return',()=>from==='home'?home():pause())
  }
  function crewLines(){
    return orders.status().map(s=>{
      const queue=orders.queue(s.id)
      const point=s.point>=0?s.point:queue[0]
      const text=s.spray!==undefined||point===undefined?s.label:
        'Point '+(point+1)+' · '+(s.point>=0?s.label:'Assigned')
      const queued=queue.length+orders.sprayJobs.filter(job=>job.owner===s.id).length-1
      return 'A'+(s.id+1)+' · '+text+(queued>0?' · '+queued+' queued':'')
    }).join('\n')||'No apprentices on site'
  }
  function updateRoster(){
    set('roster',crewLines())
    const list=el('sprayTasks')
    for(const row of Array.from(list.children))if(!orders.sprayJobs.some(job=>row.id==='line'+job.id))row.remove()
    for(const job of orders.sprayJobs){
      const id='line'+job.id
      if(!document.getElementById(id)){
        const row=document.createElement('div')
        row.id=id
        row.innerHTML='<div><strong id="taskName'+job.id+'"></strong><small id="progress'+job.id+'"></small></div><button>Recall</button>'
        row.querySelector('button')!.onclick=()=>{if(orders.sprayJobs.find(j=>j.id===job.id)?.paused)orders.resumeSpray(job.id);else orders.cancelSpray(job.id);updateRoster();hud(0)}
        list.append(row)
      }
      const label=job.stamp?'Box '+job.ends?.[0]?.gang+'G':job.ends?'Box + PVC':'Chase'
      const button=document.getElementById(id)!.querySelector('button')!
      const action=job.paused?'Resume':'Recall'
      if(button.textContent!==action)button.textContent=action
      set('taskName'+job.id,label+(job.paused?' · Paused':job.owner<0?' · Waiting':' · A'+(job.owner+1)))
      set('progress'+job.id,'Wall '+job.wall+(job.back?' · Rear':'')+' · '+Math.floor(100*orders.sprayProgress(job))+'%')
    }
    hide('sendCrew',orders.pendingSpray===undefined)
    work.jobs.forEach((j,i)=>{
      const step=el('jobStatus'+i)
      set(step.id,j.secured?'Inspected ✓':steps[Math.floor(work.progress(i))][1])
      const control=step.parentElement?.nextElementSibling
      if(j.secured&&control instanceof HTMLSelectElement)control.disabled=true
    })
  }
  function dispatchSpray(e?:MouseEvent){
    input.cancelUse()
    work.cancel()
    const previous=orders.count
    const result=orders.assignSpray()
    if(mode==='assign'&&previous!==orders.count)assignments()
    if(mode==='assign')updateRoster()
    else if(mode!=='play')play(e)
    report(result)
    hud(0)
  }
  function assignments(){
    change('assign')
    const staff=orders.status()
    panel('Crew assignments',`<div class="crewStaff">
      <label>Apprentices <output id="teamCount">${orders.count}</output><input id="staff" type="range" min="0" max="3" value="${orders.count}"></label>
      <section id="roster"></section>
      <label class="autoAssign">Auto-assign spray marks<input type="checkbox" id="autoSpray" ${orders.autoSpray?'checked':''}></label>
    </div>
    <button class="primary" id="sendCrew">Assign latest spray mark · K</button>
    <div id="sprayTasks" class="ordersList"></div>
    <p>Press 3 to spray. N marks a box. Draw a line to the box for a full installation. A line alone orders a chase.</p>
    <div class="over">Planned installations</div>
    <div class="actions crewActions"><button id="delegate">Assign all</button><button id="recall">Take back all</button></div>
    <div class="ordersList">${work.jobs.map((j,i)=>{
      const o=work.outlets[i]
      const text='Point '+(i+1)+' · '+o.gang+'G · Wall '+o.wall
      const control=j.secured?'<b>✓</b>':'<select aria-label="'+text+'" data-job="'+i+'">'+
        ['Me',...staff.map(s=>'Apprentice '+(s.id+1))].map((name,k)=>'<option value="'+(k-1)+'" '+(orders.owners[i]===k-1?'selected':'')+'>'+name+'</option>').join('')+'</select>'
      return '<div><div><strong>'+text+'</strong><small id="jobStatus'+i+'"></small></div>'+control+'</div>'
    }).join('')}</div>
    <p>Planned jobs include the box, mortar, levelling and recessed PVC.</p>
    <button class="primary" id="teamResume">Resume work</button>`)
    updateRoster()
    el('autoSpray').onchange=e=>{orders.autoSpray=(e.target as HTMLInputElement).checked}
    el('staff').oninput=e=>set('teamCount',(e.target as HTMLInputElement).value)
    el('staff').onchange=e=>{orders.resize(+(e.target as HTMLInputElement).value);assignments()}
    when('delegate',()=>{orders.distribute(true);assignments()})
    when('recall',()=>{orders.distribute(false);assignments()})
    when('sendCrew',dispatchSpray)
    el('sheet').querySelectorAll<HTMLSelectElement>('[data-job]').forEach(s=>s.onchange=()=>{
      orders.assign(Number(s.dataset.job),Number(s.value))
      updateRoster()
    })
    when('teamResume',play)
  }
  function inventory(){
    change('inventory')
    panel('Tool case','<div class="toolgrid">'+tools.map(([id,n,d],i)=>'<button data-equip="'+id+'" class="'+(id===work.tool?'active':'')+'"><b>'+keys[i]+' · '+n+'</b>'+d+'</button>').join('')+'</div><button id="return">Close</button>')
    el('sheet').querySelectorAll<HTMLButtonElement>('[data-equip]').forEach(b=>b.onclick=e=>{play(e);equip(b.dataset.equip!)})
    when('return',play)
  }
  function finish(){
    ended=true;change('complete');sound.effect('done')
    panel('First fix complete',`<p>${work.jobs.length} installations inspected. The back boxes are bedded and level, and the PVC is bedded inside the chases.</p>
    <div class="rows"><div>Excavated material <b>${(work.removed*1000).toFixed(2)} L</b></div></div>
    <div class="actions"><button id="back" class="primary">Free work</button><button id="plan">Site editor</button></div>`)
    when('back',play)
    if(world.plan.finished){set('plan','Back to site');when('plan',switchRoom)}
    else when('plan',()=>edit())
  }
  function equip(id:string){
    const i=tools.findIndex(t=>t[0]===id);if(i<0)return
    input.cancelUse()
    observe=false;work.equip(id)
    set('toolName',tools[i][1])
  }
  function details(){
    change('details')
    el('briefing').scrollTop=0
    hud(0)
  }
  function toggleDock(){
    hideDock=!hideDock
    syncLayout()
  }
  function changeSpray(){
    if(mode!=='play'||work.tool!=='spray'||observe)return
    input.cancelUse();work.cancel()
    work.sprayMode=work.sprayMode===0?1:work.sprayMode===1?2:0
    report(work.sprayMode?work.sprayMode+'G · Click to mark the box':'Trace a line on the wall')
    hud(0)
  }
  function key(code:string){
    const id=keys.indexOf(code.replace(/^(Digit|Key)/,''))
    if(id>=0){observe=false;equip(tools[id][0]);return}
    switch(code){
      case 'Tab':details();break
      case 'KeyU':toggleDock();break
      case 'KeyK':dispatchSpray();break
      case 'KeyN':changeSpray();break
      case 'KeyJ':assignments();break
      case 'KeyQ':observe=false;inventory();break
      case 'KeyI':observe=!observe;work.cancel();input.clear();break
      case 'KeyP':pause();break
      case 'KeyC':el('crouch').click();break
      case 'KeyF':fullscreen();break
      case 'KeyX':if(!work.done)equip(steps[work.stage][0]);break
      case 'KeyT':if(work.tool!=='pvc'&&!work.pvc.start)work.focus();break
      case 'KeyH':work.toggleGuide();report(work.guided?'Visual guides on':'Visual guides off');break
      case 'Next':case 'Prev':equip(tools[(tools.findIndex(t=>t[0]===work.tool)+(code==='Next'?1:tools.length-1))%tools.length][0]);break
      case 'KeyZ':if(!observe&&work.tool==='hammer')work.pointed=!work.pointed;break
      case 'KeyR':
        if(observe)break
        if(work.tool==='box'){report(work.changeBox());break}
        if(work.tool==='pvc'||(work.freePipe&&work.pvc.start)){report(work.pvc.adjust(work.contact));break}
        if(work.tool==='hammer'){work.roll=(work.roll+Math.PI/4)%Math.PI}
        else if(work.tool==='spray')work.spray=work.spray===0xf75722?0x008cd7:0xf75722
        break
      case 'BracketRight':case 'BracketLeft':if(!observe&&work.tool==='hammer')work.tilt=clamp(work.tilt+(code==='BracketRight'?.2:-.2),-1,1);break
      case 'Period':case 'Comma':if(!observe&&work.tool==='hammer')work.blade=clamp(work.blade+(code==='Period'?.005:-.005),.01,.05);break
      case 'Cancel':work.cancel();break
    }
  }
  function toggleSound(){
    sound.enabled=!sound.enabled
    if(sound.enabled)sound.unlock()
    document.querySelectorAll('.audio').forEach(b=>b.textContent=sound.enabled?'Sound on':'Sound off')
  }
  function hud(dt:number){
    const t=work.tool,paintReady=orders.pendingSpray!==undefined&&!(t==='spray'&&input.held)
    hide('paintMode',t!=='spray'||mode!=='play'||observe)
    if(t==='spray'){
      set('paintLabel',work.sprayMode?work.sprayMode+'G box':'Mark box')
      const pressed=String(!!work.sprayMode)
      if(el('paintMode').getAttribute('aria-pressed')!==pressed)el('paintMode').setAttribute('aria-pressed',pressed)
    }
    hide('assignSpray',!paintReady||mode!=='play'||observe)
    hide('observe',!observe||mode!=='play')
    hide('returnSite',!observe||!world.plan.finished||mode!=='play')
    hide('reticle',mode!=='play'||!aimDot||observe||hideDock)
    hide('charge',!work.charge)
    if(work.charge)(el('charge').lastElementChild as HTMLElement).style.left=(100*work.charge)+'%'
    if(messageTime>0&&(messageTime-=dt)<=0)el('message').hidden=true
    crewClock-=dt
    if(dt&&crewClock>0)return
    crewClock=.15
    const assigned=orders.assigned
    hide('crewCountBadge',!assigned)
    if(assigned)set('crewCountBadge',String(assigned))
    if(mode==='assign')updateRoster()
    if(mode!=='details')return
    const n=work.selected,stage=work.stage
    set('crewStatus',crewLines())
    set('showPlan',work.guided?'Hide work guides · H':'Show work guides · H')
    hide('focusJob',work.done)
    const [needed,title,desc]=steps[stage]
    const i=tools.findIndex(a=>a[0]===needed)
    set('phase',work.done?'FREE WORK':'POINT '+String(n+1).padStart(2,'0')+' / '+String(work.jobs.length).padStart(2,'0')+'   ·   '+work.outlets[n].gang+'G')
    const free=t==='hammer'&&!work.guided
    set('next',free?'Free chiselling':title)
    const mouse=input.locked?'M free mouse':'M lock mouse'
    set('instruction',free?'Hold to chisel · 5 boxes · L PVC · H plan'+(input.desktopMouse?' · '+mouse:''):needed&&t!==needed?keys[i]+' · '+tools[i][1]+'   /   '+desc:desc)
    if(work.freeBox){
      set('phase','FREE WORK   ·   '+work.boxGang+'G')
      set('next',work.boxes.over?'Fitted box':'Choose a recess')
      set('instruction',work.boxes.over?'L connects PVC · Click to lift an unconnected box.':'Chisel 38 mm deep · Click when green · R changes size.')
    }
    const liftPipe=t==='pvc'?'R to lift':'L then R to lift'
    if(work.freePipe){
      set('phase','FREE ROUTE   ·   20 MM PVC')
      set('next',work.pvc.start?'Choose the other end':'Choose a starting point')
      set('instruction',work.pvc.start?'Click a box or the other chase end · R to cancel.':'Click a box or a 32 mm deep chase · '+liftPipe+'.')
    }
    set('feedback',work.readout())
    set('setting',t==='hammer'?(work.pointed?'Point':Math.round(work.blade*1000)+' mm')+' · '+Math.round(work.roll*180/Math.PI)+'° · R rotate · Z bit':t==='trowel'?world.station.servings+' portions · release in green':tools.find(q=>q[0]===t)![2])
    if(t==='spray')set('setting','N · Mark 1G or 2G box · R · Colour · K · Assign manually')
    if(work.freeBox)set('setting',work.boxes.items.length+' fitted · R for '+(work.boxGang===2?'1G':'2G'))
    if(work.freePipe)set('setting',work.pvc.pipes.length+' fitted · '+(work.pvc.start?'R to cancel':liftPipe))
    el('bar').style.width=100*(work.freeBox?work.boxes.fraction:work.freePipe?(work.pvc.start?.5:0):work.total)+'%'
  }
  function step(dt:number){
    if(!updating())return
    world.look(input.axis('ArrowRight','ArrowLeft')*dt*1.35,input.axis('ArrowDown','ArrowUp')*dt*1.0)
    const f=input.axis('KeyW','KeyS')+input.padY,r=input.axis('KeyD','KeyA')+input.padX
    const grounded=p.grounded
    const count=Math.ceil(dt*120)
    for(let i=0;i<count;i++)p.step(dt/count,f,r,input.keys.has('ShiftLeft'),input.low,i===0&&input.jump,world.plan,world.site.solids,(x,z)=>world.site.ground(x,z),input.held?.3:1)
    if(!grounded&&p.grounded)sound.effect('land')
    world.view()
    const inspect=observe&&!work.casting
    const a=inspect?null:world.aim()
    if(!inspect)work.sense(a,dt,input.held)
    else{work.contact=null;work.reach='';world.barrier=null}
    const power=work.tool==='hammer'||work.tool==='grinder'||work.tool==='drill'||work.tool==='driver'
    const trigger=power&&!observe&&work.cooldown<=dt&&(input.held||input.pressed)
    const moving=clamp(Math.hypot(p.vx,p.vz)/2.58,0,1)
    const pose=(use:boolean)=>world.rig.update(dt,{seat:work.pvc.seat,sand:world.station.loaded,wallDistance:a?.distance,wallYaw:a?.wall.spec.yaw,tool:work.tool,contactPose:work.hammer,moving,crouch:p.crouch,use,pulse:work.pulse,distance:a?.distance??world.barrier?.distance??Infinity,time:world.time,charge:work.charge,grounded:p.grounded,roll:work.roll,tilt:work.tilt,bladeWidth:work.blade,pointed:work.pointed,sprayColor:work.spray,level:work.active.angle,flick:work.flick,windup:work.windup,loaded:work.loaded,placed:work.freeBox?!!work.boxes.over:work.active.placed,gang:work.boxGang})
    // Power tools settle against the scene before any cut or fixing can
    // modify geometry. A released bit can keep spinning without doing work.
    if(!inspect&&power)pose(trigger)
    work.update(dt,!observe&&input.held,!observe&&input.pressed,!observe&&input.released,!power||world.rig.atSurface)
    if(!inspect&&!power)pose(work.working||(!observe&&work.cooldown<=0&&(input.held||input.pressed)))
    if(observe){work.boxes.show(null);work.guides.visible=false;world.rig.group.visible=false}
    work.afterPose()
    orders.update(dt)
    let spray:T.Vector3|null=null
    if(!observe&&work.tool==='hose'&&input.held&&work.cooldown<=0){
      const ray=world.ray.ray
      const floor=ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),0),new T.Vector3())
      const waterDistance=Math.min(4.2,a?.distance??Infinity,world.ray.far)
      spray=floor&&floor.distanceTo(ray.origin)<waterDistance?floor:ray.at(waterDistance,new T.Vector3())
    }
    world.water.update(dt,world.rig.tipWorld(new T.Vector3()),spray)
    world.station.update(dt)
    sound.update(dt,moving,p.grounded,trigger||work.working?work.tool:'',world.station.running,p,orders,work.working)
    input.consume();hud(dt)
    if(mode==='play'&&work.done&&!ended)finish()
    world.render(dt)
  }
  when('crewOrders',e=>mode==='assign'?play(e):assignments())
  when('case',e=>mode==='inventory'?play(e):inventory())
  when('order',e=>mode==='details'?play(e):details())
  when('pause',e=>mode==='pause'?play(e):pause())
  when('paintMode',changeSpray)
  when('assignSpray',dispatchSpray)
  when('hideDock',e=>{if(mode!=='play'){hideDock=true;play(e)}else toggleDock()})
  when('workTeam',assignments)
  when('showPlan',()=>{work.toggleGuide();hud(0)})
  when('focusJob',e=>{play(e);work.focus();if(!work.done)equip(steps[work.stage][0])})
  when('workResume',play);when('fold',play)
  when('observe',()=>{observe=false;input.clear()})
  when('switchRoom',switchRoom);when('returnSite',switchRoom)
  when('begin',play);when('resume',e=>{
    const saved=saves.get(!!world.plan.finished)
    if(saved)load(saved.plan,structuredClone(saved),true,e)
  })
  when('help',help);when('design',()=>edit(world.plan.finished?initialPlan:world.plan))
  when('settings',()=>setup(true))
  when('performance',()=>{change('benchmark');disposeExtra=openBenchmark(el('benchmark'),world,home)})
  when('models',()=>{change('viewer');disposeExtra=openViewer(el('viewer'),world.renderer,world.scene.environment,home,sound)})
  when('newSite',()=>edit({...initialPlan,name:'New site',walls:initialPlan.walls.slice(0,1),outlets:initialPlan.outlets.slice(0,1)}))
  when('loadLevel',()=>edit(initialPlan,true))
  for(const button of crewButtons)button.onclick=()=>{orders.resize(Number(button.dataset.crew));refreshCrew()}
  document.querySelector<HTMLButtonElement>('.audio')!.onclick=toggleSound
  window.addEventListener('keydown',e=>{
    if(e.repeat||e.defaultPrevented)return
    if(inGame()&&mode!=='play'&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      if(mode==='details'&&(e.code==='Escape'||e.code==='Tab')){e.preventDefault();play(e);return}
      if(e.code==='KeyK'&&mode==='assign'){dispatchSpray();return}
      if(e.code==='KeyQ'&&mode!=='inventory'){inventory();return}
      if(e.code==='KeyJ'&&mode!=='assign'){assignments();return}
      if(e.code==='KeyP'&&mode!=='pause'){pause();return}
      if(e.code==='KeyU'){play(e);toggleDock();return}
    }
    if((mode==='settings'||mode==='benchmark')&&e.code==='Escape')home()
    else if(mode==='assign'&&(e.code==='Escape'||e.code==='KeyJ'))play(e)
    else if(mode==='inventory'&&(e.code==='KeyQ'||e.code==='Escape'))play(e)
    else if(mode==='pause'&&(e.code==='KeyP'||e.code==='Escape'))play(e)
    else if(mode==='help'&&e.code==='Escape')el('return').click()
  })
  const frames:number[]=[]
  await world.ready
  T.DefaultLoadingManager.onProgress=beforeProgress
  // Upload the two distinct hammer meshes and compile the debris and
  // glove materials under the loading screen, before the first strike.
  world.view()
  world.rig.update(0,{tool:'hammer',contactPose:work.hammer,distance:Infinity,moving:0,crouch:0,
    grounded:true,use:false,pulse:0,charge:0,time:0,roll:0,tilt:0})
  world.walls[0]?.body.prepareDebris()
  const prop=world.crew.firstHammer
  if(prop){world.camera.add(prop);prop.position.z=-1.05}
  try{world.renderer.render(world.scene,world.camera)}
  finally{if(prop){prop.removeFromParent();prop.position.z=0}}
  home();equip('hammer');world.render(0)
  el('begin').removeAttribute('disabled')
  el('load').hidden=true
  const state=()=>({mode,observe,mouseLocked:input.locked,apprentices:orders.status(),owners:orders.owners,sprayMode:work.sprayMode,autoSpray:orders.autoSpray,sprayPending:orders.pendingSpray,sprayJobs:orders.sprayJobs.map(({id,owner,wall,back,cursor,points,ends,stamp,pipeId})=>({id,owner,wall,back,cursor,total:points.length/2,ends,stamp,pipeId})),controlsHidden:hideDock,house:!!world.plan.finished,site:world.plan.name,axes:'metres, +Y up, -Z initial forward',player:{x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,grounded:p.grounded,crouch:p.crouch},tool:work.tool,using:work.working,feedback:work.readout(),aim:work.contact?.local.toArray(),wall:work.contact?.wall.spec.id,workPoint:work.selected,casting:work.casting,mortarLitres:work.jobs.map((_,i)=>work.beds.get(i)?.litres??0),stage:work.stage,task:steps[work.stage],clear:work.fit,chases:work.runs.map(r=>({fraction:r.fraction,minDepth:r.min})),jobs:work.jobs,removed:work.removed,marks:work.paint.length,freeBoxes:work.boxes.save(),boxGang:work.boxGang,freePVC:work.pvc.pipes.map(p=>({id:p.id,secured:p.secured,links:p.links,wall:p.wall.spec.id,back:p.back,length:p.length,start:p.path[0].toArray(),end:p.path.at(-1)!.toArray()})),pipeStart:work.pvc.start?.point.toArray(),station:world.station.save(),wallCount:world.walls.length,graphics:{quality:world.ultra?'Ultra':'Standard',drawingBuffer:[world.renderer.domElement.width,world.renderer.domElement.height],shadowSize:world.site.shadowSize,antialias:world.renderer.getContext().getContextAttributes()?.antialias,draws:world.renderer.info.render.calls,triangles:world.renderer.info.render.triangles,textures:world.renderer.info.memory.textures,frames:frames.slice(-60)}})
  Object.assign(window,{render_game_to_text:()=>JSON.stringify(state()),advanceTime:(ms:number)=>{for(let i=0;i<Math.ceil(ms*60/1000);i++)step(1/60)}})
  if(import.meta.env.DEV&&location.search.includes('inspect=1'))Object.assign(window,{siteTest:{world,work,orders,input,step,load,sound,state}})
  function loop(now:number){
    frameId=0
    if(!updating())return
    const dt=(now-last)/1000;last=now
    if(dt>0){frames.push(dt*1000);if(frames.length>120)frames.shift()}
    step(clamp(dt,.001,.1))
    if(updating()&&!frameId)frameId=requestAnimationFrame(loop)
  }
}
main().catch(failure)
