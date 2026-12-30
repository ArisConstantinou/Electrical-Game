import {FreeTrowel} from './free-trowel'
import {ImpactGuide} from './impact-guide'
import {SitePointer} from './site-pointer'
import {actionImage,pictogram} from './site-icons'
import {clockLabel as fmt,dayLength} from './daylight'
import {createRenderer,firstFrame,graphicsInfo,isGPU,usingWebGPU,webglURL} from './graphics'
import {duringStartup,fileProgress,showStage,StartupTimeout} from './startup'
import {prepareCase,prepareView} from './first-frame'
import {prepareWalls} from './impact'
import './style.css'
import './home.css'
import './dock.css'
import {prepareSupplies,type SupplySave} from './supplies'
import {mountLookBar} from './look-bar'
import {settingsPage} from './settings-page'
import './clipboard-management.css'
import {clipboardTabs} from './clipboard-tabs'
import {openViewer} from './viewer'
import {openBenchmark} from './benchmark'
import * as T from 'three'
import {World,type Aim} from './world'
import type {WaterImpact} from './water'
import {ShiftClock} from './shift-clock'
import {Ladder} from './ladder'
import {CrewOrders} from './crew-orders'
import {apprenticeNames} from './crew'
import {OrderPanel} from './order-panel'
import {ClipboardLook} from './clipboard-look'
import {ClipboardTool} from './clipboard-tool'
import {ToolCase} from './tool-case'
import {WorkPage} from './work-page'
import {PlanPage} from './plan-page'
import {Work,tools,keys,steps,Job,Stroke} from './work'
import {SiteSound} from './sound'
import {openEditor} from './editor'
import {villaPlan as initialPlan} from './villa'
import {checkPlan,clamp,Plan,finishedPlan} from './plan'
import {Input,el} from './input'
import type {Edits} from './fracture'

type Mode='watch'|'transition'|'home'|'play'|'commands'|'inventory'|'help'|'editor'|'complete'|'assign'|'details'|'viewer'|'benchmark'|'settings'
const slot='wire.hillside.shift.2'+(import.meta.env.DEV&&location.search.includes('inspect=1')?'.inspection':'')
type Save={v:1,skim?:ReturnType<FreeTrowel['save']>,cart?:ReturnType<World['cart']['save']>,towers?:ReturnType<World['lights']['save']>,earth?:ReturnType<World['digging']['save']>,dayMinutes?:number,db?:ReturnType<Work['db']['save']>,supplies?:SupplySave,layout?:ReturnType<PlanPage['save']>,dates?:(string|null)[],commands?:ReturnType<CrewOrders['saveCommands']>,ladder?:ReturnType<Ladder['save']>,boxes?:ReturnType<Work['boxes']['save']>,gang?:1|2,pipes?:ReturnType<Work['pvc']['save']>,selected?:number,low?:boolean,crew?:number,owners?:number[],sprayJobs?:CrewOrders['sprayJobs'],finishedLines?:CrewOrders['finishedLines'],autoSpray?:boolean,mixer?:ReturnType<World["station"]["save"]>,hammer?:number[],observe?:boolean,guided?:boolean,films?:(number[]|null)[],plan:Plan,jobs:Job[],fixings:ReturnType<Work['fixings']['serialize']>,paint:Stroke[],chips:[number,number,number,number][],damage:Edits[],headers?:ReturnType<World['headerDamage']>,portions:number,removed:number,tool:string,pose:number[]}
const set=(key:string,value:string)=>{if(el(key).textContent!==value)el(key).textContent=value}
const hide=(id:string,value:boolean)=>{const node=el(id);if(node.hidden!==value)node.hidden=value}
const when=(id:string,f:(e:MouseEvent)=>void)=>{el(id).onclick=f}
function failure(error:unknown){
  el('home').inert=true
  el('retryLoad').hidden=el('load').hidden=false
  const reason=error instanceof StartupTimeout?error.message:
    error instanceof Error&&/webgl|context/i.test(error.message)?'3D graphics are unavailable. Check hardware acceleration and try again.':
    'The site could not load. Check your connection and try again.'
  set('loadText',reason)
  console.error(error)
}

async function main(){
  // Only uncover the menu after the deferred module and CSS are both ready.
  if(!getComputedStyle(document.documentElement).getPropertyValue('--orange').trim())throw Error('Missing game styles')
  el('load').hidden=el('retryLoad').hidden=true
  document.documentElement.removeAttribute('data-boot')
  let progress=0
  const bench=import.meta.env.DEV&&location.search.includes('inspect=1')&&location.search.includes('firstUse=')?await import('./first-use-bench'):null
  const stage=(label:string,value:number)=>{
    bench?.record(label)
    progress=value
    set('launchLabel',label)
    set('loadRatio',value+'%')
    el('begin').style.setProperty('--progress',value+'%')
  }
  stage('Starting 3D',3)
  const walls=prepareWalls(import.meta.env.DEV&&location.search.includes('serialWalls=1')?[]:initialPlan.walls)
  await showStage()
  const [renderer]=await duringStartup(Promise.all([createRenderer(el('view') as HTMLCanvasElement),prepareSupplies()]),'site',30000)
  bench?.inspectRenderer(renderer)
  stage('Building site',10)
  await Promise.all([showStage(),walls.started])
  T.DefaultLoadingManager.onProgress=(url,loaded,total)=>{
    beforeProgress?.(url,loaded,total)
    stage('Loading site',fileProgress(progress,loaded,total))
  }
  let lost=false
  if(isGPU(renderer)){
    const onLost=renderer.onDeviceLost.bind(renderer)
    renderer.onDeviceLost=info=>{
      lost=true
      if((el('begin') as HTMLButtonElement).disabled){location.replace(webglURL());return}
      syncClock()
      onLost(info)
      // Do not discard an active shift by silently refreshing mid-game.
      const retry=el('retryLoad') as HTMLAnchorElement
      retry.href=webglURL()
      retry.textContent='Restart in WebGL2'
      retry.hidden=el('load').hidden=false
      set('loadText','The WebGPU device disconnected.')
    }
  }
  const world=await World.open(renderer,walls.collect)
  const preview=new URLSearchParams(location.search).get('pipe-poses')
  if(import.meta.env.DEV&&preview){
    const {comparePipes}=await import('./pipe-preview')
    await duringStartup(world.ready,'site',90000)
    hide('home',true)
    comparePipes(world,preview)
    return
  }
  const sound=new SiteSound()
  let simulatingAway=false
  let observe=false
  let mode:Mode='home',messageTime=0,ended=false,entered=false
  // Controls inherits the sheet it was opened from. Only an explicit
  // pause or a main-menu preview should draw a stationary site.
  let shift:'home'|'live'|'paused'='home'
  const settingsOpen=()=>mode==='settings'||mode==='help'
  const liveSettings=()=>settingsOpen()&&shift==='live'
  const look=mountLookBar(world,()=>{
    if(settingsOpen())world.site.update(0,world.time,world.camera)
  })
  const report=(msg:string)=>{if(!msg)return;pictogram(el('message'),actionImage(msg),msg);el('message').hidden=false;messageTime=1.6}
  for(const button of document.querySelectorAll('#hud button'))button.removeAttribute('title')
  for(const [id,image,label] of [
    ['ladderRotate','rotate','Rotate'],['ladderBack','cancel','Cancel'],['climbAction','climb','Climb ladder'],
    ['observe','use','Pick up tools'],['returnSite','site','Back to site'],['jump','jump','Jump'],['crouch','crouch','Crouch']
  ])pictogram(el(id),image,label)
  world.digging.sound=()=>{if(!simulatingAway&&!document.hidden)sound.effect('shovel')}
  world.cart.report=report
  world.cart.sound=world.digging.sound
  const soilHint=document.createElement('span')
  soilHint.id='soilHint';soilHint.hidden=true
  el('siteActions').prepend(soilHint)
  const siteClock=document.createElement('time')
  siteClock.id='siteClock'
  siteClock.title='Site time · change in Settings'
  el('dock').append(siteClock)
  const skim=new FreeTrowel(world)
  const impactGuide=new ImpactGuide(el('scene'))
  const bits=document.createElement('div')
  bits.id='bitControls';bits.hidden=true
  bits.setAttribute('role','group');bits.setAttribute('aria-label','Demolition hammer')
  el('scene').append(bits)
  const bitButton=(icon:string,label:string,code:string)=>{
    const b=document.createElement('button')
    b.type='button';pictogram(b,icon,label)
    b.onclick=()=>{if(mode==='play'&&work.tool==='hammer'&&!bits.hidden&&!input.held)key(code)}
    bits.append(b)
    return b
  }
  const bitTip=bitButton('spike','Fit pointed bit','KeyZ')
  const narrower=bitButton('slim','Narrow chisel','Comma')
  const wider=bitButton('wide','Widen chisel','Period')
  const upBit=bitButton('leanUp','Tilt up','BracketRight')
  const downBit=bitButton('leanDown','Tilt down','BracketLeft')
  const disableBit=(button:HTMLButtonElement,value:boolean)=>{
    if(button.disabled!==value)button.disabled=value
  }
  world.cart.blade=skim
  const work=new Work(world,report,id=>{if(!simulatingAway&&!document.hidden)sound.effect(id)})
  world.rig.pipeMotion.onSnip=()=>sound.effect('cutter')
  const orders=new CrewOrders(work)
  // Leave fresh lines available for wall selection. Existing shifts keep
  // their saved preference and J still offers instant automatic dispatch.
  orders.autoSpray=false
  const ladder=new Ladder(world)
  const p=world.player
  const manual=import.meta.env.DEV&&location.search.includes('inspect=1')&&location.search.includes('manual=1')
  const input=new Input(()=>mode==='play',(x,y)=>world.look(x,y),key,openSettings,report,!manual)
  let prior:{tool:string,sprayMode:0|1|2|3,observe:boolean}|undefined
  const readingClipboard=()=>mode==='commands'||mode==='assign'||mode==='details'||settingsOpen()&&shift!=='home'
  const frozenShift=()=>settingsOpen()&&shift==='home'||shift==='paused'&&readingClipboard()
  let quickPause=false
  const paper=el('crewPlan')
  const soundKey=slot+'.sound'
  try{sound.enabled=localStorage.getItem(soundKey)!=='off'}catch{}
  const pointer=new SitePointer(input,()=>clipboardLook.active)
  const clipboardLook=new ClipboardLook(el('scene'),input,()=>readingClipboard()&&!paper.hidden)
  const clipboard=new ClipboardTool(paper,clipboardLook)
  clipboard.sound(sound.enabled)
  const resumeFromMenu=(e:Event)=>play(e instanceof MouseEvent||e instanceof KeyboardEvent?e:undefined)
  const toolCase=new ToolCase(el('toolCase'),world,{
    equip:(id,e)=>{equip(id);resumeFromMenu(e)},
    close:resumeFromMenu,
    clipboard:details
  })
  const schedule=new WorkPage(el('crewPlan'),work,{
    close:resumeFromMenu,flip:crewPage,
    planProgress:()=>sheet.progress(),
    guides:()=>{work.toggleGuide();hud(0)},
    changed:()=>hud(0),
    find:(i,e)=>{
      if(!work.jobs[i]||work.jobs[i].secured)return
      work.selected=i
      work.drawGuide()
      observe=false
      resumeFromMenu(e)
      work.focus(i)
      equip(steps[work.stage][0])
    }
  })
  // P is a single toggle even when a crew order or a fixing has focus.
  // Intercept it before those pages' own navigation handlers.
  window.addEventListener('keydown',e=>{
    if(e.target instanceof HTMLButtonElement&&e.target.hasAttribute('data-mute')&&(e.key==='Enter'||e.code==='Space')){
      if(e.repeat)e.preventDefault()
      e.stopImmediatePropagation() // Native activation, never the focused crew order.
      return
    }
    if(e.code!=='KeyP'||e.altKey||e.metaKey||e.ctrlKey||e.defaultPrevented||!readingClipboard()||paper.hidden)return
    if(e.target instanceof HTMLElement&&e.target.matches('textarea,input[type=text],[contenteditable=true]'))return
    e.preventDefault();e.stopImmediatePropagation()
    if(!e.repeat)toggleShift(e)
  },true)
  const planner=new OrderPanel(orders,{
    playing:()=>mode==='play',
    available:handsAvailable,
    edit:()=>change('commands'),
    draw:(e,spray)=>{
      prior={tool:work.tool,sprayMode:work.sprayMode,observe}
      if(spray){work.sprayMode=0;equip('spray')}
      else observe=true
      play(e)
    },
    putAway:()=>{
      if(!prior)return
      if(work.tool!==prior.tool)equip(prior.tool)
      work.sprayMode=prior.sprayMode;observe=prior.observe;prior=undefined
    },
    resume:play,manage:assignments,work:details
  })
  const sheet=new PlanPage(el('crewPlan'),orders,{
    work:details,crew:crewPage,close:resumeFromMenu,
    issued:(e,n)=>{
      ended=false
      observe=false
      resumeFromMenu(e)
      report(n+' '+(n===1?'box':'boxes')+' marked · Crew dispatched')
    }
  })
  paper.addEventListener('click',e=>{
    const button=(e.target as Element).closest('button')
    if(!button)return
    if(button.hasAttribute('data-open-plan'))showPlan()
    else if(button.hasAttribute('data-open-work'))details()
    else if(button.hasAttribute('data-open-crew'))crewPage()
    else if(button.hasAttribute('data-open-settings'))settingsTab()
    else if(button.hasAttribute('data-toggle-shift'))toggleShift(e)
    else if(button.hasAttribute('data-mute'))setSound(!sound.enabled)
  })
  const mouseKey=slot+'.confinePointer'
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
    return {v:1,skim:skim.save(),cart:world.cart.save(),towers:world.lights.save(),earth:world.digging.save(),dayMinutes:world.dayMinutes,db:work.db.save(),supplies:world.supplies?.save(),layout:sheet.save(),dates:schedule.save(),commands:orders.saveCommands(),ladder:ladder.save(),boxes:work.boxes.save(),gang:work.boxes.gang,pipes:work.pvc.save(),observe,selected:work.selected,low:input.low,crew:world.crewSize,owners:[...orders.owners],sprayJobs:orders.sprayJobs,finishedLines:orders.finishedLines,autoSpray:orders.autoSpray,mixer:world.station.save(),hammer:[work.blade,work.roll,work.tilt,+work.pointed,+work.poll],guided:work.guided,films:work.jobs.map((_,i)=>work.beds.get(i)?.save()??null),plan:world.plan,portions:world.station.servings,damage:world.walls.map(w=>w.body.serialize()),headers:world.headerDamage(),paint:work.paint,fixings:work.fixings.serialize(),chips:world.coat.chips,jobs:work.jobs,removed:work.removed,tool:work.tool,pose:ladder.savePose()}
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
    clock.sync('off',false)
    planner.reset()
    work.fixings.reset()
    world.crewSize=s?.crew??(plan.finished?0:world.plan.finished?1:world.crewSize)
    if(s)world.dayMinutes=dayLength(s.dayMinutes)
    world.load(plan,s?.damage,s?.supplies,s?.earth,s?.cart,s?.headers)
    world.lights.restore(s?.towers)
    work.fixings.restore(world.walls,s?.fixings)
    for(const chip of s?.chips??[])world.coat.chip(...chip)
    work.guided=s?.guided??false
    work.reset(s?.jobs,s?.paint,s?.removed,s?.films)
    skim.reset(s?.skim)
    work.db.restore(s?.db)
    schedule.reset(s?.dates)
    sheet.reset(s?.layout)
    orders.autoSpray=s?.autoSpray??false
    orders.reset(s?s.owners??[]:undefined,s?.sprayJobs,s?.finishedLines)
    work.boxes.gang=s?.gang===2?2:1
    work.boxes.restore(s?.boxes)
    work.pvc.restore(s?.pipes)
    if(s){world.station.servings=s.portions??8;[p.x,p.y,p.z,p.yaw,p.pitch]=s.pose}
    ladder.reset(s?.ladder)
    if(s?.mixer)world.station.restore(s.mixer)
    orders.restoreCommands(s?.commands)
    if(s?.selected!==undefined&&work.jobs[s.selected]){work.selected=s.selected;work.drawGuide()}
    work.poll=!!s?.hammer?.[4]
    work.strikeTime=-1
    const [blade,roll,tilt,pointed]=s?.hammer??[.05,0,0,0]
    Object.assign(work,{blade,roll,tilt,pointed:!!pointed})
    input.low=s?.low??false;p.crouch=+input.low;el('crouch').classList.toggle('on',input.low)
    ended=work.done&&sheet.dispatchedComplete;entered=true
    equip(s?.tool??'hammer');observe=s?.observe??!!plan.finished
    if(start)play(gesture)
  }
  function roomLabel(){
    return world.plan.finished?'Back to site':'Visit finished house'
  }
  async function switchRoom(gesture?:MouseEvent){
    if(mode==='transition')return
    if(work.settling){play(gesture);report(world.digging.busy||world.digging.climbing?'Finish moving soil first':'Finish the mortar throw before switching rooms');return}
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
  let hideDock=false,aimDot=false,crewClock=0,trayReady=false
  const updating=()=>mode==='play'||mode==='commands'||mode==='details'||mode==='assign'||mode==='inventory'||settingsOpen()
  const inGame=()=>el('app').classList.contains('onsite')
  const syncLayout=()=>{
    impactGuide.hide()
    bits.hidden=true
    const app=el('app'),expanded=inGame()&&mode!=='play'
    app.classList.toggle('open',expanded)
    el('siteActions').hidden=mode!=='play'||hideDock||planner.active
    // Keep a single viewport and clamp height across all four sheets.
    // The title-screen settings have no in-game dock or active shift.
    el('hud').hidden=!inGame()||settingsOpen()&&shift==='home'||hideDock&&!expanded
    el('paintMode').hidden=planner.active||expanded||observe||work.tool!=='spray'
    el('floorMode').hidden=planner.active||expanded||observe||work.tool!=='pvc'
    el('observe').hidden=expanded||!observe
    el('returnSite').hidden=expanded||!observe||!world.plan.finished
    el('reticle').hidden=mode!=='play'||!aimDot||observe||hideDock
    el('case').setAttribute('aria-expanded',String(mode==='inventory'))
    el('crewOrders').setAttribute('aria-expanded',String(mode==='details'||mode==='assign'||planner.active))
    el('openSettings').setAttribute('aria-expanded',String(settingsOpen()&&shift!=='home'))
    const canvas=world.renderer.domElement
    if(mode!=='home'&&(canvas.clientWidth!==world.renderer.getSize(viewSize).x||canvas.clientHeight!==viewSize.y))world.resize()
    if(expanded&&!updating())world.draw()
  }
  const viewSize=new T.Vector2()
  window.addEventListener('resize',()=>{if(inGame()&&!updating())world.draw()})
  let frameId=0,disposeExtra:(()=>void)|undefined
  const clock=new ShiftClock(advanceAway)
  let suspended=false
  function syncClock(){
    const active=!manual&&!lost&&updating()
    const hidden=document.hidden||suspended
    const draw=active&&!hidden
    const frozen=frozenShift()
    clock.sync(!active?'off':frozen?'paused':'live',hidden||!document.hasFocus())
    if(draw&&!frameId)frameId=requestAnimationFrame(loop)
    if(!draw&&frameId){cancelAnimationFrame(frameId);frameId=0}
    if(hidden)sound.stop()
  }
  // Input releases the player's keys and tools first. The crew keeps its orders.
  document.addEventListener('visibilitychange',syncClock)
  document.addEventListener('freeze',()=>{suspended=true;syncClock()})
  document.addEventListener('resume',()=>{suspended=false;syncClock()})
  window.addEventListener('blur',syncClock)
  window.addEventListener('focus',syncClock)

  function change(m:Mode){
    if(mode!==m){clipboardLook.cancel();quickPause=false}
    disposeExtra?.();disposeExtra=undefined
    const onSite=['help','play','commands','settings','assign','inventory','complete','details'].includes(m)
    if(mode==='inventory'&&m!=='inventory')toolCase.hide()
    if(mode==='details'&&m!=='details'){schedule.hide(m==='commands'||m==='settings');sheet.hide()}
    if(m==='details'||m==='inventory'||m==='commands'||m==='assign'||m==='settings'||m==='help')el('message').hidden=true
    mode=m
    const managing=m==='assign'
    const board=el('crewPlan')
    if(!readingClipboard()&&shift==='paused')shift='live'
    board.classList.toggle('cp-paused',shift==='paused')
    if(!settingsOpen()&&board.classList.contains('cp-settings')){
      if(!readingClipboard())clipboard.putAway()
      board.hidden=true;board.classList.remove('cp-settings');board.replaceChildren()
    }
    if(!managing&&board.classList.contains('cp-management')){
      board.hidden=true;board.classList.remove('cp-management');board.replaceChildren()
    }
    for(const id of ['openSettings','hideDock'])el(id).inert=managing||planner.active||m==='details'
    el('case').inert=el('crewOrders').inert=planner.aiming
    board.setAttribute('aria-label',m==='help'?'Site controls':settingsOpen()?'Settings':m==='details'?'Work schedule':'Apprentice orders')
    el('app').classList.toggle('onsite',onSite)
    el('viewer').hidden=m!=='viewer'
    el('benchmark').hidden=m!=='benchmark'
    el('panel').hidden=m!=='complete'
    if(el('panel').hidden&&el('sheet').childElementCount>1)el('sheet').replaceChildren(el('fold'))
    el('hud').inert=!el('panel').hidden||settingsOpen()&&shift==='home'
    el('home').hidden=m!=='home'
    el('home').inert=m!=='home'
    el('editor').hidden=m!=='editor'
    const inWindow=m!=='play'&&shift!=='home'&&(onSite||m==='transition'||m==='editor')
    pointer.show(inWindow||m==='watch',m==='watch')
    if(m!=='play'){
      if(m!=='watch'&&(!inWindow||!input.locked))input.unlock()
      input.clear();p.cancelJump();work.cancel();work.boxes.show(null)
      if(!liveSettings()||document.hidden)sound.stop()
    }
    syncLayout()
    crewClock=0
    syncClock()
  }
  function play(gesture?:MouseEvent|KeyboardEvent){
    const entering=mode!=='play'
    shift='live'
    entered=true;change('play');sound.unlock();world.view()
    el('message').hidden=true
    hud(0)
    if(entering)input.enterPlay(gesture)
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
    disposeEditor=openEditor(el('editor'),plan,plan=>{close();load(plan,undefined,true,applyGesture)},()=>{close();from==='home'?home():setup(from==='settings'?shift:'live')},storeProject)
    if(importFile)el('editor').querySelector<HTMLButtonElement>('[data-action="load"]')?.click()
    el('editor').querySelector<HTMLButtonElement>('[data-action="apply"]')?.addEventListener('click',e=>{applyGesture=e})
  }
  function panel(title:string,html:string){
    const fold=el('fold')
    el('sheet').innerHTML='<div class="over">WIRE THE HOUSE &nbsp; / &nbsp; FIRST FIX</div><h2 id="dialogTitle">'+title+'</h2>'+html
    el('sheet').prepend(fold)
    el('sheet').scrollTop=0
  }
  function openSettings(){
    if(mode==='settings'){if(shift!=='home')play();return}
    if(mode==='help'){setup(shift);return}
    if(planner.active){input.clear();work.cancel();input.unlock();return}
    setup('live')
  }
  function settingsTab(){
    if(settingsOpen()||planner.aiming)return
    clipboard.flip('settings')
    planner.leavePage()
    setup(shift==='paused'?'paused':'live')
  }
  function toggleShift(e?:MouseEvent|KeyboardEvent){
    if(mode==='play'||mode==='inventory'){
      if(planner.aiming)return
      const direct=mode==='play'
      setup('paused')
      quickPause=direct
      return
    }
    if(!readingClipboard())return
    if(quickPause&&shift==='paused'){play(e);return}
    shift=shift==='paused'?'live':'paused'
    if(shift==='paused')sound.stop()
    paper.classList.toggle('cp-paused',shift==='paused')
    syncClock()
    if(mode==='settings'){
      set('shiftStatus',shift==='paused'?'Paused':'Live')
      set('pauseLabel',shift==='paused'?'Resume':'Pause')
      set('save','Save shift')
    }
  }
  function setup(state:typeof shift){
    shift=state
    const fromHome=shift==='home'
    change('settings')
    const board=el('crewPlan')
    board.classList.add('cp-settings')
    board.innerHTML=settingsPage({
      fromHome,paused:shift==='paused',sun:world.plan.sun,dayMinutes:world.dayMinutes,sensitivity:input.sensitivity,desktopMouse:input.desktopMouse,
      autoLock:input.autoLock,ultra:world.ultra,aimDot,guided:work.guided,sound:sound.enabled,
      roomLabel:roomLabel(),observe,finished:!!world.plan.finished
    })
    board.hidden=false
    look.settings(board)
    board.querySelector<HTMLButtonElement>('[data-settings-close]')!.onclick=fromHome?home:play
    el('sun').oninput=e=>{
      const h=(e.target as HTMLInputElement).valueAsNumber
      world.plan.sun=h;set('hour',fmt(h));world.site.setSun(h)
    }
    el('sun').onchange=()=>{
      world.site.update(.2,world.time,world.camera)
      if(frozenShift())world.draw()
    }
    el('dayLength').onchange=e=>{world.dayMinutes=dayLength(Number((e.target as HTMLSelectElement).value))}
    el('sensitivity').oninput=e=>{
      input.sensitivity=(e.target as HTMLInputElement).valueAsNumber
      set('sensitivityValue',input.sensitivity.toFixed(2)+'×')
    }
    el('ultra').onchange=e=>{world.ultra=(e.target as HTMLInputElement).checked;world.resize()}
    el('aimDot').onchange=e=>{aimDot=(e.target as HTMLInputElement).checked}
    el('guide').onchange=()=>work.toggleGuide()
    el('volume').onchange=e=>setSound((e.target as HTMLInputElement).checked)
    el('lockMouse').onchange=e=>{
      input.autoLock=(e.target as HTMLInputElement).checked
      if(!input.autoLock)input.unlock()
      try{localStorage.setItem(mouseKey,input.autoLock?'on':'off')}catch{}
    }
    if(fromHome){when('back',home);return}
    when('pauseShift',toggleShift)
    when('visit',switchRoom)
    when('inspectRoom',e=>{observe=!observe;play(e)})
    when('save',()=>{
      const pending=shift==='paused'?'Resume, then save':'Try again shortly'
      set('save',work.settling?pending:save()?'Shift saved ✓':'Save unavailable')
    })
    when('back',play);when('tools',inventory);when('keys',help);when('plan',()=>edit())
    when('restart',e=>{if(el('restart').textContent!=='Confirm restart'){set('restart','Confirm restart');return}load(world.plan,undefined,true,e)})
    when('mainMenu',home);when('full',fullscreen)
  }
  function fullscreen(){
    if(document.fullscreenElement)void document.exitFullscreen()
    else document.documentElement.requestFullscreen?.().catch(()=>report('Fullscreen unavailable'))
  }
  function help(){
    if(mode==='home')shift='home'
    change('help')
    const board=el('crewPlan')
    board.classList.add('cp-settings')
    board.innerHTML=`<header>
      <div class="cp-heading"><small>04 &nbsp; / &nbsp; Quick reference</small><h2>Site controls</h2></div>
      ${shift==='home'?'':clipboardTabs('settings',true)}
      <button type="button" data-settings-close aria-label="Close controls"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5 5 19"/></svg></button>
    </header>
    <div class="cp-body sp-help" tabindex="0"><div class="sp-shortcuts">${[
      ['Walk / run','WASD · Shift'],['Look','Mouse · arrow keys'],['Lock / free mouse','M'],['Visual guides','H'],['Put tools away','I'],['Crouch / jump','C · Space'],
      ['Vault / step onto ladder','Forward + Space'],['Fold / position / climb down','Y'],['Open straight ahead','Hold Y'],['Rotate ladder','Wheel · R / Shift + R'],['Place / cancel','Click or Y / Right click'],
      ['Pick up / drop','E'],['Shovel · dig / throw','B · click or E'],['Rotate load','R · wheel'],['Use tool','Left hold or E'],['Toolbox · cycle tools','Q · wheel'],['Work schedule · crew','Tab · Shift + Q'],['Clipboard · Work / Crew / Plan','Q / E / G'],['Look over clipboard','Right-drag'],['Spray · 1G / 2G / DB-01','3 then N'],['Hide / show controls','U'],['Original / Canyon','K'],['Find work point','T'],['Next tool for job','X'],
      ['Brick hammer · flip head','O · right click or R'],['Mixer · start / stop','Aim at switch · click or E'],['Pour into parked barrow','Hold wheel · click or E'],['Tip wheelbarrow','While pushing · hold left click'],['Box · change size · snap beside a box','5 · R'],['Adjust tool','R · [ ] · , .'],['Flat / point chisel','Z'],['Settings','Esc'],['Pause / resume','P'],['Fullscreen','F']
    ].map(a=>'<div>'+a[0]+'<kbd>'+a[1]+'</kbd></div>').join('')}</div>
    <p>Press B for the shovel. Aim the yellow ring at soil and use once to dig. Aim the green arc where you want the soil, then use again to throw. Jump to climb out with your load.</p>
    <p>Settings lets you set the time and day length. At dusk the crew pauses work to set up battery lights inside and around the house. Each worker returns to their orders afterwards.</p>
    <p>Aim at a brick, the bundle of pipes, the conduit coil or the tool bag and press E or tap Pick up. Look down to lower the load. Press E or tap Drop to release it. Turn long pipes to clear doorways.</p>
    <p>Face a low wall and jump while moving forward to vault. Face the aluminium steps and tap Y to carry them. Place them on clear floor, then move forward and jump to climb. Walk off to descend.</p>
    <p>During play, Q opens the toolbox. Select a tool to inspect it. Drag to rotate, right-drag or Shift-drag to pan and scroll to zoom at the pointer. On touchscreens, use two fingers to move or pinch. R resets the view. Enter equips the tool.</p>
    <p>Tab opens Work. Pick a date for each point and filter by day, week or month. Save shift also keeps the schedule. Q selects Work, E selects Crew and G opens Plan.</p>
    <p>In Plan, open Room map. Hover to locate a wall. Select its line or number, then choose Elevation to edit or View wall (V) to check the actual face and draft from anywhere. Esc returns to the drawing.</p>
    <p>In Elevation, tap an empty spot to add a box. Drag a draft box to move it or use Stack to add one in the same column. X measures from the left edge and Y from the floor. Box centres can reach 20 cm below the top of the wall. Select a draft box by height to change its circuit or remove it.</p>
    <p>Boxes on the same circuit and wall face share a PVC route. Spray &amp; assign sends the whole draft to the crew. Tap a grey or green box to inspect its location and status. Sent boxes are locked. Save shift keeps the draft and work in progress.</p>
    <p>Open Crew with Shift + Q. Select Install 4 double sockets for three apprentices, two drops per box and a 50 cm bottom edge. The first and last sockets each keep one open end. In Plan, choose From floor or From above for your own circuit.</p>
    <p>Press 3 to spray. N cycles through 1G, 2G, DB-01 and freehand. Stamp a box and draw a line to it for a full installation. To mark a distribution board, aim at its centre with DB-01 selected. Leave room below it for all six pipes.</p>
    <p>Choose Install DB-01 in Crew or use Hammer to clear the 11 cm recess and shallower lower chase. Fit the cabinet with 5, pack the four edges with 7 and hold 6 to level. Cut with 2, bend with 1 and fit with L for each adapter. Secure the six pipes with 7.</p>
    <p>Chisel a recess at least 38 mm deep. Press 5 and aim the outline. R switches 1G and 2G. Click when green to seat the box. Click a loose box again to lift it. H shows the work guides.</p>
    <p>Press L for PVC. Click a box or a chase end, then the other end on the same face. A box can also fit over a loose pipe end. Aim for 32 mm depth along its full width. R cancels the start or lifts the pipe under the crosshair.</p>
    <p>For floor PVC, open a vertical chase from each box to the slab. Press L, then N for Floor PVC or N twice for Crew PVC. Click two boxes. Repeat from the middle box to continue the run. The apprentice cuts the stock, bends it and connects the bottom entries.</p>
    <p>Finished house is optional. Switch rooms on the Settings clipboard. Use Save shift in each room to keep your work after a reload.</p>
    <p>On desktop, the mouse stays in the game and moves an on-screen pointer on the clipboard and toolbox. M releases it. Esc releases the mouse and opens Settings during play. Press P to pause and P again to resume. On the clipboard the same key keeps your current page open. Back to site returns to play. Turn off Keep mouse in game there to start with a free cursor. Click the site to lock again if prompted. Hold Alt to reposition a free cursor. Left click or E works at the crosshair.</p>
    <p>On touch, walk with the left pad. Drag the view to look. Hold USE and slide to work. Open the clipboard, turn to Work and tap Find work point to turn to the next task. Tap Adjust to rotate the hammer bit or hold it to swap bits.</p>
    <p>The yellow wheelbarrow is outside the front doorway. Aim at it and press E to lift the handles. Push with W/S, turn with the mouse or A/D, hold Shift to run and press E to park. A hard turn can tip a heavy load. Press E to right the cart. Use the shovel on spilled mortar and again on the tray to return it. Aim into the parked cart and click with the trowel to scoop a portion into your pail.</p>
    <p>Click the green switch to start the mixer or the red switch to stop it. E on the switch also works. Shovel in sand, then cement from the open sack. Water from the hose starts the four-second mix. Use the trowel to collect the mortar.</p>
    </div><footer><button id="return" class="cp-primary">Back</button></footer>`
    board.hidden=false
    const back=()=>{
      if(shift==='home')return home()
      setup(shift)
      el('keys').focus({preventScroll:true})
      el('keys').scrollIntoView({block:'nearest'})
    }
    when('return',back)
    board.querySelector<HTMLButtonElement>('[data-settings-close]')!.onclick=back
    board.querySelector<HTMLElement>('.sp-help')!.focus({preventScroll:true})
  }
  function crewLines(){
    return orders.status().map(s=>{
      const queue=orders.queue(s.id)
      const point=s.point>=0?s.point:queue[0]
      const commands=orders.commands(s.id)
      const text=commands.length||s.spray!==undefined||point===undefined?planner.activity(s):
        'Point '+(point+1)+' · '+(s.point>=0?planner.activity(s):'Assigned')
      const queued=queue.length+orders.sprayJobs.filter(job=>job.owner===s.id).length+commands.filter(c=>c.kind!=='chisel').length-1
      return apprenticeNames[s.id]+' · '+text+(queued>0?' · '+queued+' queued':'')
    }).join('\n')||'No apprentices on site'
  }
  function updateRoster(){
    set('roster',crewLines())
    set('crewNotice',orders.note)
    set('stockCount',orders.bentStock+' PVC bends · '+(world.station.servings+world.station.sparePortions)+' mortar portions')
    for(let i=0;i<orders.count;i++){
      const tasks=orders.commands(i)
      hide('recallWorker'+i,!tasks.length)
      if(tasks.length)set('recallWorker'+i,'Recall '+apprenticeNames[i]+' · '+tasks.length+(tasks.length===1?' order':' orders'))
    }
    const list=el('sprayTasks')
    const blocked=new Map(orders.status().filter(s=>s.spray!==undefined&&s.blocked).map(s=>[s.spray,s.blocked]))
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
      const label=job.db?'DB-01 + 6 PVC':job.circuit?'Circuit '+job.circuit+' · Box + PVC':job.stamp?'Box '+job.ends?.[0]?.gang+'G':job.ends?'Box + PVC':'Chase'
      const button=document.getElementById(id)!.querySelector('button')!
      const action=job.paused?'Resume':'Recall'
      if(button.textContent!==action)button.textContent=action
      set('taskName'+job.id,label+(job.paused?' · Paused':job.owner<0?' · Waiting':' · '+apprenticeNames[job.owner]))
      const problem=blocked.get(job.id)
      set('progress'+job.id,'Wall '+job.wall+(job.back?' · Rear':'')+' · '+Math.floor(100*orders.sprayProgress(job))+'%'+(problem?' · '+problem:''))
    }
    const pending=orders.pendingSpray
    hide('sendCrew',pending===undefined)
    if(pending!==undefined)set('sendCrew',work.db.find(pending)?'Assign DB-01 and 6 PVC drops':'Assign latest spray mark')
    work.jobs.forEach((j,i)=>{
      const step=el('jobStatus'+i)
      set(step.id,j.secured?'Inspected ✓':steps[Math.floor(work.progress(i))][1])
      const control=step.parentElement?.nextElementSibling
      if(j.secured&&control instanceof HTMLSelectElement)control.disabled=true
    })
  }
  function assignments(){
    const board=el('crewPlan'),scroll=board.querySelector('.cp-body')?.scrollTop??0
    const focused=document.activeElement?.id
    change('assign')
    const staff=orders.status()
    board.classList.add('cp-management')
    board.hidden=false
    board.innerHTML=`<header><div class="cp-heading"><small>Work orders &nbsp; / &nbsp; Roster</small><h2>Manage crew</h2></div>${clipboardTabs('roster')}</header>
    <div class="cp-body" id="manageCrew">
      <div class="staffLine"><strong>Apprentices</strong><div role="group" aria-label="Crew size">
        ${[0,1,2,3].map(n=>'<button id="staff'+n+'" data-size="'+n+'" aria-pressed="'+(orders.count===n)+'">'+n+'</button>').join('')}
      </div></div>
      <div id="roster"></div>
      <div id="stockCount"></div>
      ${staff.map(s=>'<button hidden id="recallWorker'+s.id+'"></button>').join('')}
      <label class="autoAssign">Auto-assign spray marks<input type="checkbox" id="autoSpray" ${orders.autoSpray?'checked':''}></label>
      <button id="sendCrew">Assign latest spray mark</button>
      <div id="sprayTasks" class="jobRows"></div>
      <h3>Planned installations</h3>
      <div class="staffLine"><button id="delegate">Assign all</button><button id="recall">Take back all</button></div>
      <div class="jobRows">${work.jobs.map((j,i)=>{
        const o=work.outlets[i]
        const text='Point '+(i+1)+' · '+o.gang+'G · Wall '+o.wall
        const control=j.secured?'<b>✓</b>':'<select aria-label="'+text+'" data-job="'+i+'">'+
          ['Me',...staff.map(s=>apprenticeNames[s.id])].map((name,k)=>'<option value="'+(k-1)+'" '+(orders.owners[i]===k-1?'selected':'')+'>'+name+'</option>').join('')+'</select>'
        return '<div><div><strong>'+text+'</strong><small id="jobStatus'+i+'"></small></div>'+control+'</div>'
      }).join('')}</div>
      <p>Planned jobs cover the box, mortar, levelling and recessed PVC.</p>
      <output id="crewNotice" role="status"></output>
    </div>
    <footer><button id="teamBack">Orders</button><button id="teamResume" class="cp-primary">Close</button></footer>`
    updateRoster()
    el('autoSpray').onchange=e=>{orders.autoSpray=(e.target as HTMLInputElement).checked}
    for(const s of staff)when('recallWorker'+s.id,()=>{orders.cancelCommands(s.id);updateRoster()})
    for(const button of board.querySelectorAll<HTMLButtonElement>('[data-size]')){
      button.onclick=()=>{orders.resize(Number(button.dataset.size));assignments()}
    }
    when('delegate',()=>{orders.distribute(true);assignments()})
    when('recall',()=>{orders.distribute(false);assignments()})
    when('sendCrew',()=>{
      const count=orders.count
      orders.note=orders.assignSpray()
      if(count!==orders.count)assignments()
      else updateRoster()
    })
    for(const s of board.querySelectorAll<HTMLSelectElement>('[data-job]'))s.onchange=()=>{
      orders.assign(Number(s.dataset.job),Number(s.value))
      updateRoster()
    }
    when('manageWork',details)
    when('teamBack',()=>planner.showPage())
    when('teamResume',play)
    el('manageCrew').scrollTop=scroll
    const priorControl=focused&&document.getElementById(focused)
    ;(priorControl&&board.contains(priorControl)?priorControl:el('staff'+orders.count)).focus({preventScroll:true})
  }
  function manageKey(e:KeyboardEvent){
    const code=e.code
    if(code==='Escape'){e.preventDefault();el('teamBack').click();return}
    if(code==='KeyJ'||code==='KeyQ'&&e.shiftKey){e.preventDefault();play(e);return}
    if(code==='Enter'&&document.activeElement===el('autoSpray')){
      e.preventDefault();el('autoSpray').click();return
    }
    if(!['KeyW','KeyS','KeyA','KeyD'].includes(code))return
    e.preventDefault()
    const active=document.activeElement,forward=code==='KeyS'||code==='KeyD'
    if(active instanceof HTMLSelectElement&&(code==='KeyA'||code==='KeyD')){
      active.selectedIndex=(active.selectedIndex+(forward?1:-1)+active.length)%active.length
      active.dispatchEvent(new Event('change'))
      return
    }
    const items=Array.from(el('crewPlan').querySelectorAll<HTMLElement>('button:not(:disabled),input,select:not(:disabled)')).filter(b=>b.offsetHeight)
    const index=items.findIndex(b=>b===active)
    const next=items[(index+(forward?1:-1)+items.length)%items.length]
    next?.focus({preventScroll:true})
    next?.scrollIntoView({block:'nearest'})
  }
  function inventory(){
    if(!handsAvailable())return
    planner.leavePage()
    change('inventory')
    toolCase.open(work.tool)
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
    if(world.cart.driving||world.cart.busy)return
    const i=tools.findIndex(t=>t[0]===id);if(i<0)return
    input.cancelUse()
    observe=false;work.equip(id)
  }
  function handsAvailable(){
    if(world.cart.driving||world.cart.busy){report('Finish moving the wheelbarrow first');return false}
    if(world.supplies?.held){report('Drop the load first');return false}
    if(!ladder.busy&&!work.casting)return true
    report(ladder.busy?'Put the ladder down first':'Finish the mortar throw first')
    return false
  }
  function showPlan(){
    if(!handsAvailable()||sheet.active||planner.aiming)return
    clipboard.flip('plan')
    planner.leavePage()
    schedule.hide(true)
    change('details')
    sheet.open()
  }
  function details(){
    if(!handsAvailable())return
    const returning=mode==='commands'||mode==='assign'||sheet.active||settingsOpen()
    if(returning)clipboard.flip('work')
    sheet.hide()
    planner.leavePage()
    change('details')
    schedule.open(returning)
  }
  function crewPage(){
    if(mode==='details'||settingsOpen())clipboard.flip('crew')
    planner.showPage()
  }
  function toggleDock(){
    hideDock=!hideDock
    syncLayout()
  }
  function changePVC(){
    if(mode!=='play'||work.tool!=='pvc'||observe)return
    input.cancelUse();work.cancel()
    report(work.pvc.cycle())
    hud(0)
  }
  function changeSpray(){
    if(mode!=='play'||work.tool!=='spray'||observe)return
    input.cancelUse();work.cancel()
    work.sprayMode=work.sprayMode===0?1:work.sprayMode===1?2:work.sprayMode===2?3:0
    report(work.sprayMode===3?'DB-01 · 11 cm deep · Click the centre of the panel':work.sprayMode?work.sprayMode+'G · Click to mark the box':'Trace a line on the wall')
    hud(0)
  }
  function actionHint(id:string,label:string){
    hide(id,!label)
    if(label)pictogram(el(id),actionImage(label),label)
  }
  function mixerTarget(){
    const target=world.station.control(world.ray.ray,world.stationLimit)
    if(target==='drum'&&!world.station.paused&&['shovel','trowel','hose'].includes(work.tool))return
    return target
  }
  let wheelPointer=-1,climbTap=false
  function switchMixer(target:'start'|'stop'|'drum'|'wheel'){
    if(target!=='wheel')input.cancelUse()
    work.cancel()
    work.strikeTime=-1
    const issue=world.station.operate(target)
    if(issue){input.cancelUse();report(issue)}
  }
  function handleSupply(){
    const items=world.supplies
    if(world.station.handling)return true
    if(mode!=='play'||planner.active||ladder.busy||work.casting||input.held||world.cart.busy)return false
    if(items?.held)items.drop()
    else if(world.cart.interact())observe=false
    else if(!items?.pick(world.camera)){
      const target=mixerTarget()
      if(!target||target==='wheel')return false
      switchMixer(target)
      return true
    }
    input.cancelUse()
    work.cancel()
    return true
  }
  input.interact=handleSupply
  input.flipHammer=()=>{if(work.tool==='mason'&&!observe&&!ladder.busy&&!world.station.handling&&!world.supplies?.held&&!world.cart.driving)key('KeyR')}
  input.releaseLoad=()=>(world.cart.driving||!!world.supplies?.held)&&handleSupply()
  const propAction=el('propAction')
  const tipAction=el('tipAction')
  pictogram(tipAction,'tip','Hold to lift handles and pour')
  let tipPointer=-1
  tipAction.onpointerdown=e=>{
    if(e.button!==0||mode!=='play'||!world.cart.driving)return
    e.preventDefault()
    if(e.isTrusted)tipAction.setPointerCapture(e.pointerId)
    tipPointer=e.pointerId
  }
  tipAction.onpointerup=tipAction.onpointercancel=tipAction.onlostpointercapture=e=>{
    if(e.pointerId===tipPointer)tipPointer=-1
  }
  window.addEventListener('blur',()=>{tipPointer=-1})
  propAction.onpointerdown=e=>{
    if(e.button!==0||propAction.dataset.icon!=='wheel'||mode!=='play')return
    e.preventDefault()
    if(e.isTrusted)propAction.setPointerCapture(e.pointerId)
    wheelPointer=e.pointerId
    switchMixer('wheel')
  }
  propAction.onpointerup=propAction.onpointercancel=propAction.onlostpointercapture=()=>{wheelPointer=-1}
  when('propAction',()=>{if(propAction.dataset.icon!=='wheel')handleSupply()})
  when('climbAction',()=>{if(mode==='play'&&ladder.canClimb)climbTap=true})
  input.placingLadder=()=>ladder.preview
  when('ladderRotate',()=>key('KeyR'))
  when('ladderBack',()=>key('CancelLadder'))
  function key(code:string){
    if(planner.active&&!['Cancel','KeyC','KeyR','KeyF'].includes(code))return
    if(world.station.handling&&!['KeyP','KeyF','KeyU','Cancel'].includes(code))return
    if(code==='KeyK'){look.toggle();return}
    if(world.cart.driving&&!['KeyP','KeyF','KeyU','Cancel'].includes(code))return
    if(world.supplies?.held){
      if(code==='KeyR'||code==='Next'||code==='Prev'){
        const reverse=input.keys.has('ShiftLeft')||input.keys.has('ShiftRight')
        world.supplies.rotate(code==='Next'?-5:code==='Prev'?5:reverse?-15:15)
        return
      }
      if(!['KeyP','KeyF','KeyU','KeyC','Cancel','Tab','KeyQ'].includes(code))return
    }
    if(ladder.preview){
      if(code==='CancelLadder'||code==='Backspace'){
        ladder.cancelPreview();input.cancelUse();messageTime=0;hide('message',true);return
      }
      if(code==='KeyR'||code==='Next'||code==='Prev'||code==='KeyZ'){
        const reverse=input.keys.has('ShiftLeft')||input.keys.has('ShiftRight')
        ladder.rotate(code==='Next'?-5:code==='Prev'?5:reverse||code==='KeyZ'?-15:15)
        return
      }
    }
    if(code==='KeyY'||code==='OpenLadder'){
      if(mode!=='play'||work.casting||input.held||input.pressed||input.released)return
      const was=ladder.busy
      report(ladder.toggle(code==='OpenLadder'))
      if(was!==ladder.busy){work.cancel();input.cancelUse();observe=false}
      return
    }
    if(ladder.busy&&!['KeyP','KeyF','KeyU','KeyC','Cancel','Tab'].includes(code))return
    const id=keys.indexOf(code.replace(/^(Digit|Key)/,''))
    if(id>=0){observe=false;equip(tools[id][0]);return}
    switch(code){
      case 'Tab':details();break
      case 'KeyU':toggleDock();break
      case 'KeyN':if(work.tool==='pvc')changePVC();else changeSpray();break
      case 'KeyQ':inventory();break
      case 'KeyI':observe=!observe;work.cancel();input.clear();break
      case 'KeyP':toggleShift();break
      case 'KeyC':el('crouch').click();break
      case 'KeyF':fullscreen();break
      case 'KeyX':if(!work.done)equip(steps[work.stage][0]);break
      case 'KeyT':if(work.tool!=='pvc'&&!work.pvc.start)work.focus();break
      case 'KeyH':work.toggleGuide();report(work.guided?'Visual guides on':'Visual guides off');break
      case 'Next':case 'Prev':equip(tools[(tools.findIndex(t=>t[0]===work.tool)+(code==='Next'?1:tools.length-1))%tools.length][0]);break
      case 'KeyZ':if(!observe&&work.tool==='hammer')work.pointed=!work.pointed;break
      case 'KeyR':
        if(observe)break
        if(work.tool==='trowel'&&!work.settling&&!input.held&&!skim.loaded&&!skim.pose){
          if(world.cart.use('pail'))work.cancel()
          break
        }
        if(work.tool==='mason'){if(work.strikeTime<0){work.poll=!work.poll;report(work.poll?'Square face':'Chisel edge')}break}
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
  function setSound(enabled:boolean){
    sound.enabled=enabled
    if(enabled)sound.unlock()
    const checkbox=paper.querySelector<HTMLInputElement>('#volume')
    if(checkbox)checkbox.checked=enabled
    clipboard.sound(enabled)
    try{localStorage.setItem(soundKey,enabled?'on':'off')}catch{}
  }
  function hud(dt:number){
    const t=work.tool
    const cart=world.cart,carrying=cart.driving||!!world.supplies?.held
    el('siteActions').classList.toggle('touchLoad',carrying&&!hideDock)
    const dig=world.digging,shovel=t==='shovel'&&!carrying&&!observe&&!planner.active&&!ladder.busy
    const hand=t==='mason',demo=t==='hammer',blade=t==='trowel'
    const icon=hand?(work.poll?'face':'claw'):demo?(work.pointed?'spike':'chisel'):blade?(skim.loaded?'spread':'scoop'):'use'
    const action=hand?(work.poll?'Strike with flat face':'Strike with claw'):demo?'Run demolition hammer':blade?(skim.loaded?'Spread mortar':'Scoop or apply mortar'):'Use'
    pictogram(el('use'),cart.driving?'park':carrying?'drop':shovel&&dig.loaded?'throw':icon,cart.driving?'Park':carrying?'Drop':shovel&&dig.loaded?'Throw':action)
    hide('bitControls',!demo||carrying||mode!=='play'||hideDock||observe||planner.active||ladder.busy||world.station.handling)
    if(!bits.hidden){
      pictogram(bitTip,work.pointed?'chisel':'spike',work.pointed?'Fit chisel':'Fit pointed bit')
      disableBit(narrower,work.pointed||work.blade<=.01001)
      disableBit(wider,work.pointed||work.blade>=.04999)
      disableBit(upBit,work.tilt>=.999)
      disableBit(downBit,work.tilt<=-.999)
    }
    const pit=dig.inPit&&!carrying&&!ladder.busy
    const hint=mode==='play'&&!hideDock?(cart.driving?cart.hint:shovel?cart.hint||dig.hint:'')+(pit&&!dig.climbing?(shovel?' · ':'')+'Jump to climb out':''):''
    const paste=t==='trowel'&&mode==='play'&&!hideDock&&!carrying&&!observe&&!planner.active?
      skim.hint||(trayReady?'scoop':''):''
    hide('soilHint',!hint&&!paste)
    if(paste)pictogram(soilHint,paste,paste==='spread'?'Spread mortar':'Scoop mortar')
    if(hint){
      const aligned=cart.driving&&cart.aligned
      pictogram(soilHint,aligned?'done':actionImage(hint),aligned?'Tray under mixer':hint)
    }
    soilHint.classList.toggle('throw',shovel&&dig.loaded)
    input.driving=cart.driving
    hide('tipAction',!cart.driving||mode!=='play')
    if(tipAction.hidden)tipPointer=-1
    tipAction.classList.toggle('lifting',cart.lift>0)
    if(!cart.driving)input.runPointer=-1
    hide('jump',cart.driving);hide('crouch',cart.driving)
    pictogram(el('adjust'),cart.driving?'run':carrying||demo?'rotate':hand?'hammer':blade?'pail':t==='box'?work.boxGang===1?'double':'single':'adjust',
      cart.driving?'Hold to run':carrying?'Rotate':demo?'Rotate chisel':hand?'Flip hammer':blade?'Fill pail from tray':t==='box'?'1G / 2G':'Adjust')
    hide('paintMode',carrying||planner.active||t!=='spray'||mode!=='play'||observe)
    hide('floorMode',carrying||planner.active||t!=='pvc'||mode!=='play'||observe)
    if(t==='pvc'){
      const mode=work.pvc.mode
      pictogram(el('floorMode'),mode,mode==='wall'?'Wall PVC':mode==='floor'?'Floor PVC':'Crew PVC')
      const button=el('floorMode'),pressed=String(mode!=='wall')
      if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed)
    }
    if(t==='spray'){
      pictogram(el('paintMode'),['mark','single','double','panel'][work.sprayMode],work.sprayMode===3?'DB-01 · 11 cm':work.sprayMode?work.sprayMode+'G box':'Mark box')
      const pressed=String(!!work.sprayMode)
      if(el('paintMode').getAttribute('aria-pressed')!==pressed)el('paintMode').setAttribute('aria-pressed',pressed)
    }
    hide('observe',planner.active||!observe||mode!=='play')
    hide('returnSite',planner.active||!observe||!world.plan.finished||mode!=='play')
    hide('reticle',!planner.aiming&&(mode!=='play'||!el('impactGuide').hidden||!aimDot&&!shovel&&t!=='trowel'||observe||hideDock))
    hide('charge',!work.charge)
    if(work.charge)(el('charge').lastElementChild as HTMLElement).style.left=(100*work.charge)+'%'
    if(messageTime>0&&(messageTime-=dt)<=0)el('message').hidden=true
    crewClock-=dt
    if(dt&&crewClock>0)return
    crewClock=.15
    const timeLabel=fmt(world.plan.sun)
    const lights=world.lights
    const stamp=timeLabel+(lights.settingUp?' · Lights '+lights.count+'/'+lights.total:'')
    if(siteClock.textContent!==stamp){
      siteClock.textContent=stamp;siteClock.dateTime=timeLabel
      siteClock.classList.toggle('night',world.plan.sun<6||world.plan.sun>=18)
    }
    if(planner.active)planner.refresh()
    if(mode==='settings'&&world.dayMinutes){
      const slider=el('sun') as HTMLInputElement
      if(!slider.matches(':active')){
        set('hour',fmt(world.plan.sun))
        slider.valueAsNumber=world.plan.sun
      }
    }
    if(mode==='assign')updateRoster()
    if(mode==='details'){if(sheet.active)sheet.update();else schedule.update()}
  }
  const waterTip=new T.Vector3()
  function updateSite(dt:number,spray:T.Vector3|null=null,aim:Aim|null=null,other:WaterImpact|null=null){
    work.afterPose()
    world.advanceDay(dt)
    orders.update(dt)
    world.water.update(dt,world.rig.tipWorld(waterTip),spray,aim,other)
    world.waterTargets.update(dt,world.water.drip)
    world.station.update(dt)
  }
  function advanceAway(dt:number){
    // Only simulate the existing shift. Never replay a player's new input
    // or emit all of the missed sound effects when the tab becomes visible.
    simulatingAway=true
    try{
      work.advanceMaterials(dt)
      updateSite(dt)
      world.advance(dt)
    }finally{simulatingAway=false}
  }
  function step(dt:number){
    if(!updating())return
    if(frozenShift()){
      // A paused shift can still be viewed without ticking physics or crew.
      if(shift==='paused')world.view()
      world.rig.group.visible=false
      const eye=sheet.inspection
      world.draw(eye)
      if(!eye)clipboard.render(world,dt,true)
      else clipboard.putAway()
      return
    }
    world.look(input.axis('ArrowRight','ArrowLeft')*dt*1.35,input.axis('ArrowDown','ArrowUp')*dt*1.0)
    const f=input.axis('KeyW','KeyS')+input.padY,r=input.axis('KeyD','KeyA')+input.padX
    const grounded=p.grounded,foot=p.footfall,x0=p.x,z0=p.z
    const count=Math.ceil(dt*120)
    const sprint=input.keys.has('ShiftLeft')||input.keys.has('ShiftRight')||input.driving&&input.runPointer!==-1
    input.checkLadderHold(performance.now())
    if(ladder.preview&&input.pressed){
      input.cancelUse()
      report(ladder.toggle())
    }
    const wasBusy=ladder.busy
    const load=world.supplies?.held
    const cart=world.cart
    const driving=cart.drive(dt,f,r,sprint,mode==='play'&&(input.held||tipPointer!==-1))
    const climbing=!driving&&world.digging.climb(dt,input.jump&&!ladder.busy&&!load&&!work.casting&&!cart.busy)
    const assisted=driving||climbing||world.station.handling||ladder.advance(dt,climbTap?1:f,climbTap?0:r,(input.jump||climbTap)&&!load&&!work.casting,input.low,id=>sound.effect(id))
    climbTap=false
    if(!wasBusy&&ladder.busy){work.cancel();input.cancelUse();observe=false}
    if(!assisted)for(let i=0;i<count;i++)p.step(dt/count,f,r,sprint&&!load,input.low,i===0&&input.jump,world.plan,world.site.solids,(x,z)=>world.site.ground(x,z))
    if(driving&&foot!==p.footfall)sound.effect('step')
    if(!assisted&&p.grounded){
      if(!grounded)sound.effect('land')
      else if(foot!==p.footfall)sound.effect('step')
    }
    world.view(work.tool==='shovel')
    ladder.update(dt)
    if(planner.targeting&&input.pressed){
      input.cancelUse()
      planner.confirmTarget()
    }
    if(mode==='play')hide('siteActions',planner.active||hideDock&&!ladder.showingFrame&&!load&&!driving)
    const reading=readingClipboard()
    const holding=reading||mode==='play'&&clipboard.finishing&&!input.held&&!input.pressed&&!ladder.busy
    world.showGrip=(!!load||driving)&&mode==='play'&&!holding
    const station=world.station
    if(station.turning&&(mode!=='play'||!input.held&&wheelPointer===-1))station.releaseWheel()
    const notice=station.animateControls(dt)
    if(notice)report(notice)
    let handsBusy=driving||climbing||!!load||observe||ladder.busy||holding||mode==='inventory'||station.handling
    let inspect=handsBusy&&!work.casting
    let hose=!handsBusy&&work.tool==='hose'
    let a=inspect?null:world.aim(hose)
    if(!inspect&&input.pressed&&!work.casting&&!cart.busy&&!planner.active){
      const target=mixerTarget()
      if(target){
        switchMixer(target)
        handsBusy=inspect=true;hose=false;a=null
      }
    }
    let spray:T.Vector3|null=null
    let other=null
    if(hose&&(input.held||input.pressed)&&work.cooldown<=dt){
      const ray=world.ray.ray
      const limit=Math.min(4.2,a?.distance??Infinity)
      const floor=world.water.floorDistance(ray,limit)
      spray=ray.at(Math.min(limit,floor),new T.Vector3())
      other=world.waterTargets.hit(ray,spray)
      // Keep flush fittings eligible for rinsing, but a worker, prop or
      // earlier floor hit shields the masonry from the spray completely.
      if(a&&(floor<a.distance||ray.origin.distanceTo(spray)<a.distance-.002))a=null
    }
    trayReady=false
    if(mode==='play'&&!planner.active&&(!hideDock||ladder.showingFrame||load||driving)){
      const ready=!work.casting&&!station.handling&&!input.held&&!input.pressed&&!input.released
      const cartHint=driving||!load&&ready&&!ladder.busy&&cart.target(world.camera)?cart.label():''
      trayReady=!!cartHint&&!driving&&work.tool==='trowel'&&!skim.pose&&cart.canDip
      const target=!cartHint&&!load&&ready&&!ladder.busy&&world.supplies?.target(world.camera)
      const machine=ready&&!load&&!target&&!cartHint&&!ladder.busy&&!driving&&mixerTarget()
      const motor=machine==='wheel'?'Turn wheel':machine==='stop'||machine==='drum'&&world.station.motorOn?'Stop mixer':
        world.station.paused?'Resume mixer':world.station.motorOn?'Mixer on':'Start mixer'
      actionHint('propAction',station.turning?'Turn wheel':cartHint||(load?'Drop '+load.name.toLowerCase():target?'Pick up '+target.name.toLowerCase():machine?motor:''))
      propAction.classList.toggle('aligned',(driving||machine==='wheel'||station.turning)&&cart.aligned)
      hide('climbAction',!!cartHint||!!load||!!target||!!machine||!ready||driving||input.low||!ladder.canClimb)
      actionHint('ladderAction',!cartHint&&!load&&!target&&!machine&&(ready||ladder.carrying)?ladder.hint:'')
      hide('ladderRotate',!ladder.preview&&!load)
      hide('ladderBack',!ladder.preview)
      el('ladderAction').classList.toggle('blocked',ladder.blocked)
    }
    const dig=world.digging
    if(inspect||work.tool!=='shovel')dig.cancel()
    if(!inspect)work.sense(a,dt,input.held)
    else{work.contact=null;work.reach='';world.barrier=null}
    const free=skim.update(dt,mode==='play'&&!inspect&&!planner.active&&!cart.busy&&!work.casting&&work.tool==='trowel',a,input.held,input.pressed)
    if(free&&input.pressed)work.cancel()
    if(hideDock||work.tool==='shovel'&&cart.hint)dig.hideGuide()
    if(work.tool==='mason'){if(handsBusy)work.strikeTime=-1;else work.swing(dt,input.held||input.pressed)}
    const power=work.tool==='mason'||work.tool==='hammer'||work.tool==='grinder'||work.tool==='drill'||work.tool==='driver'
    const trigger=power&&!handsBusy&&work.cooldown<=dt&&(input.held||input.pressed)
    // Measure the resolved travel, including sliding along a wall. Keys and
    // motor velocity can both indicate motion while pinned against a post.
    const scale=grounded&&p.grounded&&!assisted&&dt>0?1/(3.15*dt):0
    const dx=(p.x-x0)*scale,dz=(p.z-z0)*scale,c=Math.cos(p.yaw),sn=Math.sin(p.yaw)
    const moving=Math.hypot(dx,dz),lateral=dx*c-dz*sn,forward=-dx*sn-dz*c
    const cabinet=work.dbTarget
    const pose=(use:boolean)=>world.rig.update(dt,{strikeTime:work.strikeTime,poll:work.poll,cutPipe:work.cutPipe,bendPipe:work.bendPipe,seat:work.pvc.seat,grain:cart.busy||cart.carrying?'mortar':dig.selected?'soil':world.station.cementLoad?'cement':'sand',
      scoop:cart.dipping,sand:world.station.loaded||dig.carrying||cart.carrying,soil:dig.selected||cart.busy||cart.carrying||!!world.station.blade,
      pit:work.tool==='shovel'?dig.pit:undefined,
      soilPoint:dig.activePoint??cart.pointOfUse??world.station.blade?.point,dig:dig.digging||cart.digging||world.station.digging,cast:dig.cast,tipOut:dig.tipAt(dt)||cart.tipping,wallDistance:a?.distance,wallYaw:a?.wall.spec.yaw,tool:work.tool==='box'&&cabinet?'db':work.tool,contactPose:work.hammer,moving,stride:p.stride,lateral,forward,crouch:p.crouch,use,pulse:work.pulse,distance:a?.distance??world.barrier?.distance??Infinity,time:world.time,charge:work.charge,grounded:p.grounded,roll:work.roll,tilt:work.tilt,bladeWidth:work.blade,pointed:work.pointed,sprayColor:work.spray,level:cabinet?work.db.angle(cabinet):work.active.angle,flick:work.flick,windup:work.windup,skim:skim.pose,paste:skim.fill,loaded:skim.fill===undefined?work.loaded&&(work.aimed>=0||!!cabinet||work.casting||work.flick>=0):skim.fill>0,placed:cabinet?cabinet.placed:work.freeBox?!!work.boxes.over:work.active.placed,gang:work.boxGang})
    // Power tools settle against the scene before any cut or fixing can
    // modify geometry. A released bit can keep spinning without doing work.
    if(!inspect&&power)pose(trigger)
    work.update(dt,!free&&!handsBusy&&input.held,!free&&!handsBusy&&input.pressed,!free&&!handsBusy&&input.released,!power||world.rig.atSurface)
    if(!inspect&&!power)pose(work.working||(!observe&&work.cooldown<=0&&(input.held||input.pressed)))
    if(handsBusy){work.boxes.show(null);work.guides.visible=false;world.rig.group.visible=!holding&&ladder.busy&&!ladder.showingFrame}
    updateSite(dt,spray,a,other)
    if(station.handling&&mode==='play')world.rig.operateMixer(station.handTarget(waterTip),station.turning,station.grip)
    if(!document.hidden)sound.update(dt,trigger||work.working?work.tool:'',world.station.motorOn,p,orders,work.working)
    if(mode==='play'&&!handsBusy&&!hideDock&&!planner.active&&(work.tool==='hammer'||work.tool==='mason'))impactGuide.update(work)
    else impactGuide.hide()
    input.consume();hud(dt)
    if(mode==='play'&&!planner.active&&work.done&&!ended&&sheet.dispatchedComplete)finish()
    const wallEye=sheet.inspection
    world.render(dt,wallEye)
    if(world.brickImpact&&!document.hidden){
      sound.effect('brick',world.brickImpact)
      sound.effect('crumble',world.brickImpact*.85)
    }
    const impact=world.supplies?.impact
    if(impact&&!document.hidden)sound.effect(impact.kind,impact.gain)
    if(holding&&!wallEye)clipboard.render(world,dt,reading)
    else clipboard.putAway()
    if(mode==='inventory')toolCase.render(dt)
  }
  when('crewOrders',e=>mode==='details'?play(e):details())
  when('case',e=>mode==='inventory'?play(e):inventory())
  when('paintMode',changeSpray)
  when('floorMode',changePVC)
  when('hideDock',e=>{if(mode!=='play'){hideDock=true;play(e)}else toggleDock()})
  when('fold',play)
  when('observe',()=>{observe=false;input.clear()})
  when('switchRoom',switchRoom);when('returnSite',switchRoom)
  let watch:Awaited<ReturnType<typeof import('./watch/player')['startWatch']>>|undefined
  async function watchRoom(gesture?:MouseEvent){
    if(mode!=='home')return
    const url=new URL(location.href)
    url.searchParams.set('watch','living-room')
    // An already entered site can have unsaved orders and even a moving
    // load. Retain the live scene in its tab, including all transient state.
    if(entered||world.plan.finished){
      window.open(url,'_blank','noopener')
      return
    }
    const wasOn=sound.enabled
    if(gesture)sound.unlock()
    change('transition')
    // The loading stage precedes Watch. Reserve the original click
    // while it still counts as a browser user gesture.
    if(gesture){pointer.show(true,true);input.enterPlay(gesture)}
    set('loadText','Preparing the living room…')
    hide('load',false)
    try{
      const [{startWatch}]=await Promise.all([import('./watch/player'),showStage()])
      watch=await startWatch(world,sound,()=>{
        watch=undefined;sound.enabled=wasOn
        if(new URL(location.href).searchParams.has('watch')){
          for(const key of ['watch','t','view','paused','as'])url.searchParams.delete(key)
          history.replaceState(null,'',url)
        }
        home()
      },manual)
      change('watch')
      for(const id of ['load','paintMode','floorMode','returnSite','observe','charge','message'])hide(id,true)
      if(!manual&&input.autoLock&&!input.locked){
        // A directly opened Watch tab has no user gesture until the
        // viewer interacts with its controls.
        document.querySelector('.watch-look')?.parentElement?.addEventListener('click',e=>{
          if(mode==='watch'&&e.isTrusted&&e instanceof MouseEvent)input.enterPlay(e)
        },{once:true})
      }
    }catch(error){failure(error)}
  }
  when('watchRoom',e=>void watchRoom(e))
  when('begin',play);when('resume',e=>{
    const saved=saves.get(!!world.plan.finished)
    if(saved)load(saved.plan,structuredClone(saved),true,e)
  })
  when('help',help);when('design',()=>edit(world.plan.finished?initialPlan:world.plan))
  when('settings',()=>setup('home'))
  when('performance',()=>{change('benchmark');disposeExtra=openBenchmark(el('benchmark'),world,home)})
  when('models',()=>{change('viewer');disposeExtra=openViewer(el('viewer'),world.renderer,world.scene.environment,home,sound)})
  when('newSite',()=>edit({...initialPlan,name:'New site',walls:initialPlan.walls.slice(0,1),outlets:initialPlan.outlets.slice(0,1)}))
  when('loadLevel',()=>edit(initialPlan,true))
  window.addEventListener('keydown',e=>{
    // Holding Enter on a focused button must not undo Pause or confirm Restart.
    if(settingsOpen()&&e.repeat&&e.key==='Enter'&&e.target instanceof HTMLButtonElement)e.preventDefault()
    if(e.defaultPrevented)return
    if((mode==='commands'||mode==='details'||mode==='assign')&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
      if(e.code==='KeyG'){e.preventDefault();if(!e.repeat)showPlan();return}
      if(sheet.active&&sheet.key(e)){e.preventDefault();return}
    }
    if(planner.active||e.repeat&&mode!=='inventory')return
    if(mode==='help'&&!['KeyQ','KeyE','KeyG'].includes(e.code)){
      if(e.code==='Escape'){e.preventDefault();el('return').click()}
      return
    }
    if(settingsOpen()){
      if(e.altKey||e.ctrlKey||e.metaKey)return
      if(e.code==='Escape'){
        e.preventDefault();shift==='home'?home():play(e)
      }else if(e.code==='KeyK'){
        e.preventDefault();look.toggle()
      }else if(shift!=='home'&&['KeyQ','KeyE','KeyG'].includes(e.code)){
        e.preventDefault()
        if(e.code==='KeyQ')details()
        else if(e.code==='KeyE')crewPage()
        else showPlan()
      }else if(['Tab','KeyW','KeyA','KeyS','KeyD'].includes(e.code)){
        e.preventDefault()
        const options=Array.from(el('crewPlan').querySelectorAll<HTMLElement>('button:enabled,input:enabled'))
          .filter(node=>node.getClientRects().length)
        const back=e.code==='Tab'?e.shiftKey:e.code==='KeyW'||e.code==='KeyA'
        const index=options.indexOf(document.activeElement as HTMLElement)
        const next=index<0?(back?options.length-1:0):(index+(back?-1:1)+options.length)%options.length
        options[next]?.focus({preventScroll:true})
        options[next]?.scrollIntoView({block:'nearest'})
      }else if(e.code==='Enter'&&e.target instanceof HTMLInputElement&&e.target.type==='checkbox'){
        e.preventDefault();e.target.click()
      }
      return
    }
    if(inGame()&&mode!=='play'&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      if((mode==='details'||mode==='assign')&&!e.shiftKey&&(e.code==='KeyQ'||e.code==='KeyE')){
        e.preventDefault()
        if(e.code==='KeyQ'&&(mode==='assign'||sheet.active))details()
        if(e.code==='KeyE')crewPage()
        return
      }
      if(mode==='inventory'){
        if(e.code==='Tab'){e.preventDefault();details();return}
        if(e.code==='KeyQ'&&e.shiftKey){e.preventDefault();crewPage();return}
        if(e.code!=='KeyP'&&e.code!=='KeyU'&&toolCase.key(e)){e.preventDefault();return}
      }
      if(mode==='details'){
        if(e.code==='PageUp'||e.code==='PageDown'||e.code==='KeyQ'&&e.shiftKey||e.code==='KeyJ'){
          e.preventDefault();crewPage();return
        }
        if((e.target as Element)?.closest?.('[data-open-plan],[data-open-settings],[data-toggle-shift]')&&(e.code==='Enter'||e.code==='Space'))return
        if(schedule.key(e)){e.preventDefault();return}
        if(e.code==='Escape'||e.code==='Tab'){e.preventDefault();play(e);return}
      }
      if(mode==='assign'){
        if(['Tab','PageUp','PageDown'].includes(e.code)){e.preventDefault();details();return}
        manageKey(e);return
      }
      if(e.code==='KeyQ'&&mode!=='inventory'){e.preventDefault();inventory();return}
      if(e.code==='KeyP'&&mode==='inventory'){e.preventDefault();toggleShift(e);return}
      if(e.code==='KeyU'){play(e);toggleDock();return}
    }
    if(mode==='benchmark'&&e.code==='Escape')home()
  })
  const frames:number[]=[]
  const kitReady=prepareCase(world,toolCase)
  await Promise.all([duringStartup(world.ready,'site',90000),duringStartup(kitReady,'frame',20000)])
  T.DefaultLoadingManager.onProgress=beforeProgress
  if(lost)return
  stage('Preparing 3D',80)
  await showStage()
  // The desk image covers the canvas. Measure the real dock synchronously
  // under it so Start can keep the multisample, color and depth allocations.
  const app=el('app'),dock=el('hud')
  try{
    app.classList.add('onsite')
    dock.hidden=false
    world.resize()
  }finally{
    dock.hidden=true
    app.classList.remove('onsite')
  }
  // Stage the actual held tools and reflection, then present a clean first
  // frame with the hammer. Stage the case in its own lighting and camera.
  equip('hammer')
  world.view()
  world.rig.update(0,{tool:'hammer',contactPose:work.hammer,distance:Infinity,moving:0,crouch:0,
    grounded:true,use:false,pulse:0,charge:0,time:0,roll:0,tilt:0})
  const pending=prepareView(world,work)
  stage('Lighting',88)
  await duringStartup(pending,'frame',20000)
  if(lost)return
  stage('First view',92)
  await showStage()
  world.render(0)
  stage('Finishing',97)
  await firstFrame(renderer)
  if(lost)return
  // Expose the menu, enabled button and label in the same JavaScript turn.
  home()
  el('begin').removeAttribute('disabled')
  el('home').querySelectorAll<HTMLElement>('[data-boot-lock]').forEach(node=>{node.inert=false})
  el('load').hidden=true
  performance.mark('site-ready')

  const shiftState=()=>({mode,skim:skim.state(),cart:world.cart.state(),towers:world.lights.state(),soil:world.digging.state(),clock:{...world.site.lighting,time:fmt(world.plan.sun),hour:world.plan.sun,dayMinutes:world.dayMinutes},loosePVC:world.offcuts.state(),paused:readingClipboard()&&shift==='paused',siteTime:world.time,workDates:schedule.save(),roomPlan:sheet.state(),observe,ladder:ladder.save(),ladderPhase:ladder.phase,ladderAngle:ladder.degrees,ladderBlocked:ladder.blocked,mouseLocked:input.locked,menuPointer:pointer.active,needsCapture:input.needsClick,apprentices:orders.status().map(s=>({...s,name:apprenticeNames[s.id],commands:orders.commands(s.id)})),bentStock:orders.bentStock,orderPanel:planner.active,owners:orders.owners,sprayMode:work.sprayMode,autoSpray:orders.autoSpray,sprayPending:orders.pendingSpray,sprayJobs:orders.sprayJobs.map(({id,owner,wall,back,cursor,points,ends,stamp,pipeId})=>({id,owner,wall,back,cursor,total:points.length/2,ends,stamp,pipeId})),carrying:world.cart.driving?'Wheelbarrow':world.supplies?.held?.name,supplies:world.supplies?.save(),controlsHidden:hideDock,house:!!world.plan.finished,site:world.plan.name,axes:'metres, +Y up, -Z initial forward',player:{x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,grounded:p.grounded,crouch:p.crouch},tool:work.tool,handHammer:work.tool==='mason'?{face:work.poll?'square':'chisel',swing:work.strikeTime}:undefined,using:work.working,feedback:work.readout(),aim:work.contact?.local.toArray(),wall:work.contact?.wall.spec.id,workPoint:work.selected,casting:work.casting,mortarLitres:work.jobs.map((_,i)=>work.beds.get(i)?.litres??0),stage:work.stage,task:steps[work.stage],clear:work.fit,chases:work.runs.map(r=>({fraction:r.fraction,minDepth:r.min})),jobs:work.jobs,removed:work.removed,marks:work.paint.length,distribution:work.db.save(),freeBoxes:work.boxes.save(),boxGang:work.boxGang,pvcMode:work.pvc.mode,freePVC:work.pvc.pipes.map(p=>({id:p.id,floor:!!p.floor,crew:p.crew,secured:p.secured,links:p.links,wall:p.wall.spec.id,back:p.back,length:p.length,start:p.path[0].toArray(),end:p.path.at(-1)!.toArray()})),pipeStart:work.pvc.start?.point.toArray(),station:world.station.save(),wallCount:world.walls.length,graphics:{quality:world.ultra?'Ultra':'Standard',drawingBuffer:[world.renderer.domElement.width,world.renderer.domElement.height],shadowSize:world.site.shadowSize,...graphicsInfo(world.renderer),waterBackend:world.water.waterBackend,waterSteps:world.water.waterSteps,frames:frames.slice(-60)}})
  const state=()=>watch?.state()??shiftState()
  Object.assign(window,{render_game_to_text:()=>JSON.stringify(state()),advanceTime:(ms:number)=>{if(watch){watch.advance(ms);return}for(let i=0;i<Math.ceil(ms*60/1000);i++)step(1/60)}})
  if(import.meta.env.DEV&&location.search.includes('inspect=1'))Object.assign(window,{siteTest:{world,work,orders,ladder,input,step,load,sound,clipboard,toolCase,schedule,state,get watch(){return watch}}})
  if(new URLSearchParams(location.search).get('watch')==='living-room')await watchRoom()
  if(bench)void bench.sample(world,work,input,orders).catch(e=>console.error('firstUse error',String(e)))
  function loop(){
    frameId=0
    if(lost||!updating()||suspended||document.hidden)return
    const dt=clock.frame()
    if(dt>0){frames.push(dt*1000);if(frames.length>120)frames.shift()}
    step(clamp(dt,.001,.1))
    if(updating()&&!frameId)frameId=requestAnimationFrame(loop)
  }
}
// Recovery stays usable even if an asset fetch never settles. Never reload
// an active shift automatically, or loop when WebGL2 is already selected.
const beforeProgress=T.DefaultLoadingManager.onProgress
const helpTimer=window.setTimeout(()=>{
  const fallback=el('bootWebGL') as HTMLAnchorElement
  fallback.hidden=el('view').dataset.renderer==='webgl2'||new URLSearchParams(location.search).get('renderer')==='webgl'
  fallback.href=webglURL()
  el('bootHelp').hidden=false
},11000)
main().catch(error=>{
  if(!usingWebGPU()||error instanceof StartupTimeout&&error.stage==='site'){failure(error);return}
  // Only retry during boot, before play starts. The explicit renderer
  // parameter makes this a single fallback attempt, even on a bad asset.
  console.warn('WebGPU site preparation failed. Retrying in WebGL2.',error)
  location.replace(webglURL())
}).finally(()=>{
  T.DefaultLoadingManager.onProgress=beforeProgress
  clearTimeout(helpTimer)
  el('bootHelp').hidden=true
})
