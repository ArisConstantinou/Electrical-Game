// No output directories, preview ports, browser processes or artwork copies.
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
import {installedModules} from './remake-dependencies.mjs'
const deps=installedModules()
const require=createRequire(path.join(deps,'_wire.js'))
const compiled=require('esbuild').buildSync({
  entryPoints:['scripts/remake-regression.ts'],absWorkingDir:root,nodePaths:[deps],
  bundle:true,platform:'node',format:'esm',target:'es2022',write:false,
  define:{'import.meta.env.BASE_URL':'"/Electrical-Game/"','import.meta.env.DEV':'true'}
})
// Run the actual input handlers against an isolated event surface. No
// browser, system pointer, or real request for pointer lock is involved.
function checkInput(){
  const controls=new Map(),commands=[],reports=[],looks=[]
  const surface=()=>{
    const listeners=new Map()
    return {
      firstElementChild:{style:{}},setPointerCapture(){},
      addEventListener(type,fn){listeners.set(type,fn)},
      emit(type,props={}){
        const e={target:this,pointerType:'mouse',pointerId:1,button:0,buttons:0,movementX:3,movementY:2,
          timeStamp:6000,defaultPrevented:false,preventDefault(){this.defaultPrevented=true},...props}
        listeners.get(type)?.(e)
        this['on'+type]?.(e)
        return e
      }
    }
  }
  const window=surface(),document={
    ...surface(),documentElement:surface(),pointerLockElement:null,
    getElementById(id){if(!controls.has(id))controls.set(id,surface());return controls.get(id)},
    exitPointerLock(){this.pointerLockElement=null;this.emit('pointerlockchange')}
  }
  const canvas=document.getElementById('view')
  let playing=true,requests=0,settingsOpens=0
  const grant=()=>{document.pointerLockElement=canvas;document.emit('pointerlockchange')}
  canvas.requestPointerLock=()=>{requests++;grant()}
  const source=readFileSync(path.join(root,'remake/input.ts'),'utf8')
  const js=require('esbuild').transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code
  const module={exports:{}}
  runInNewContext(js,{module,window,document})
  const createInput=allowLock=>new module.exports.Input(()=>playing,(x,y)=>looks.push([x,y]),key=>commands.push(key),()=>{settingsOpens++;playing=false},msg=>reports.push(msg),allowLock)
  const input=createInput(true)
  const key=(code,fields={})=>window.emit('keydown',{code,...fields})
  const release=code=>window.emit('keyup',{code})
  const move=(buttons=0,props={})=>window.emit('pointermove',{target:canvas,buttons,...props})
  const mouse=()=>canvas.emit('pointerdown',{buttons:1})
  move();move(0,{altKey:true});move(0,{target:document.getElementById('openSettings')})
  assert.equal(looks.length,1)
  canvas.emit('pointerdown',{buttons:1,altKey:true})
  canvas.emit('pointerdown',{button:2,buttons:2});move(2);window.emit('pointerup',{button:2})
  key('KeyR');key('Digit4');canvas.emit('wheel',{deltaY:1})
  assert(!input.held&&!input.pressed)
  assert.deepEqual(commands,['KeyR','Digit4','Next'])
  key('KeyY',{timeStamp:20});input.checkLadderHold(235)
  assert.equal(commands.at(-1),'Next')
  window.emit('keyup',{code:'KeyY',timeStamp:265})
  assert.equal(commands.at(-1),'KeyY')
  key('KeyY',{timeStamp:300});input.checkLadderHold(775)
  assert.equal(commands.at(-1),'OpenLadder')
  const count=commands.length
  window.emit('keyup',{code:'KeyY',timeStamp:820})
  assert.equal(commands.length,count)
  key('KeyY',{timeStamp:920});input.clear();input.checkLadderHold(1900)
  assert.equal(commands.length,count)
  const ladder=document.getElementById('ladderAction')
  ladder.emit('pointerdown',{pointerType:'touch',pointerId:45,timeStamp:3000})
  ladder.emit('pointerup',{pointerType:'touch',pointerId:45,timeStamp:3200})
  assert.equal(commands.at(-1),'KeyY')
  ladder.emit('pointerdown',{pointerType:'touch',pointerId:46,timeStamp:3300})
  input.checkLadderHold(3800)
  ladder.emit('pointerup',{pointerType:'touch',pointerId:46,timeStamp:3900})
  assert.equal(commands.at(-1),'OpenLadder')
  ladder.emit('pointerdown',{pointerType:'touch',pointerId:47,timeStamp:4000})
  ladder.emit('pointercancel',{pointerType:'touch',pointerId:47,timeStamp:4200})
  input.checkLadderHold(5000)
  assert.equal(commands.length,count+2)
  input.placingLadder=()=>true
  canvas.emit('pointerdown',{button:2,buttons:2})
  assert.equal(commands.at(-1),'CancelLadder')
  input.placingLadder=undefined
  mouse();assert(input.held&&input.pressed);input.consume()
  move(3);assert(input.held)
  move(2);assert(!input.held&&input.released)
  input.consume();window.emit('pointerup',{button:2});assert(!input.released)
  mouse();move(3);window.emit('mouseup',{buttons:2});assert(!input.held)
  input.consume();canvas.emit('pointerdown',{button:2,buttons:2})
  canvas.emit('mousedown',{button:0,buttons:3})
  assert(input.held&&input.pressed)
  window.emit('mouseup',{button:2,buttons:1});assert(input.held)
  window.emit('pointerup');assert(!input.held&&input.released)
  input.consume();key('KeyE');input.consume();mouse();release('KeyE')
  assert(input.held&&!input.pressed&&!input.released)
  window.emit('pointerup');assert(input.released&&!input.held)
  input.consume();mouse();key('KeyE');window.emit('pointerup')
  assert(input.held&&!input.released);release('KeyE');assert(!input.held)
  mouse();input.cancelUse();move(1);window.emit('pointerup')
  assert(!input.held&&!input.pressed&&!input.released)
  mouse();document.documentElement.emit('pointerleave')
  assert(!input.held&&!input.released&&commands.at(-1)==='Cancel')
  const use=document.getElementById('use')
  use.emit('pointerdown',{pointerType:'touch',pointerId:4})
  assert(input.held);use.emit('lostpointercapture',{pointerType:'touch',pointerId:4})
  assert(!input.held&&!input.released)
  key('KeyM',{repeat:true});key('KeyM',{altKey:true})
  playing=false;input.toggleLock();key('KeyM')
  assert.equal(requests,0,'unexpected pointer capture')
  playing=true;key('KeyM');assert(input.locked)
  const before=looks.length
  move();window.emit('mousemove',{movementX:6,movementY:-4})
  assert.equal(looks.length,before+1)
  assert.equal(looks.at(-1)[0],6*.0032)
  mouse()
  assert(key('Escape').defaultPrevented,'the menu must not also handle this Escape')
  assert(!input.locked&&!playing&&!input.held&&settingsOpens===1,'locked Escape must open settings once')
  release('Escape');playing=true
  key('KeyM');mouse();key('AltLeft',{altKey:true})
  assert(input.locked&&!input.held&&!input.released&&playing,'a modifier alone must not release the cursor')
  release('AltLeft');key('KeyM')
  key('KeyM');key('KeyE');document.exitPointerLock()
  assert(!input.locked&&!input.held&&!input.released&&!playing&&settingsOpens===2,'browser consumed Escape')
  assert(key('Escape',{timeStamp:6005}).defaultPrevented,'late Escape closed the new menu')
  release('Escape')
  assert(!key('Escape',{timeStamp:6045}).defaultPrevented,'a new Escape must reach the menu')
  release('Escape');playing=true
  key('KeyM');mouse();window.emit('blur')
  assert(!playing&&!input.locked&&!input.held&&settingsOpens===3)
  playing=true;move();assert.equal(requests,4,'unwanted recapture on focus')
  const start={type:'click',button:0,pointerType:'mouse',isTrusted:true}
  input.enterPlay()
  input.enterPlay({...start,isTrusted:false})
  input.enterPlay({...start,pointerType:'touch'})
  input.enterPlay({...start,pointerType:'',sourceCapabilities:{firesTouchEvents:true}})
  input.enterPlay({...start,pointerType:'pen'})
  window.matchMedia=()=>({matches:false})
  input.enterPlay(start)
  window.matchMedia=()=>({matches:true})
  input.autoLock=false;input.enterPlay(start);input.autoLock=true
  assert.equal(requests,4,'capture without a desktop play gesture')
  input.enterPlay(start)
  assert(input.locked&&!input.held&&!input.pressed)
  key('Escape');assert(!playing&&settingsOpens===4);release('Escape');playing=true
  move();mouse();window.emit('pointerup');input.consume()
  assert(!input.locked&&requests===5,'automatic capture after Escape')
  input.enterPlay({type:'keydown',code:'KeyP',isTrusted:true})
  assert(input.locked&&requests===6)
  key('AltLeft',{altKey:true});release('AltLeft');move()
  assert(input.locked&&requests===6,'Alt released or recaptured the mouse')
  key('KeyM')
  input.enterPlay({type:'keydown',code:'Escape',isTrusted:true})
  assert(!input.locked&&input.needsClick)
  key('Escape');assert(!playing&&settingsOpens===5,'free mouse Escape must open settings')
  release('Escape');playing=true
  canvas.requestPointerLock=()=>{}
  input.enterPlay(start);document.emit('pointerlockerror');document.emit('pointerlockchange')
  assert(playing&&!input.locked&&settingsOpens===5,'denied requests must not open settings')
  input.enterPlay(start);key('Escape');grant()
  assert(!playing&&!input.locked&&settingsOpens===6,'Escape during a pending capture')
  release('Escape');playing=true
  input.enterPlay(start);mouse()
  assert(!input.pressed&&!input.held,'pending capture fired the tool')
  playing=false;input.unlock();grant()
  assert(!input.locked,'late lock after opening settings')
  playing=true;canvas.requestPointerLock=()=>{requests++;throw Error('denied')}
  input.enterPlay(start);assert(!input.locked&&reports.at(-1).includes('unavailable'))
  assert(input.needsClick)
  move();canvas.emit('pointerdown',{buttons:1,isTrusted:true})
  assert(!input.held&&!input.pressed&&requests===8,'the retry click fired the tool')
  window.emit('pointerup');key('KeyM')
  mouse();assert(input.held&&!input.needsClick,'M must allow deliberate free controls')
  window.emit('pointerup');input.consume()
  canvas.requestPointerLock=undefined
  input.enterPlay(start);assert(!input.locked&&!input.desktopMouse)
  canvas.requestPointerLock=grant
  key('KeyM');key('KeyM')
  assert(!input.locked&&playing&&settingsOpens===6,'manual unlock must stay in play')
  input.placingLadder=()=>true
  const previous=commands.length
  key('KeyM');key('Escape');release('Escape')
  key('KeyM');document.exitPointerLock();release('Escape')
  assert.deepEqual(commands.slice(previous),['CancelLadder','CancelLadder'])
  assert(!input.locked&&playing&&settingsOpens===6,'Escape during placement must only cancel the preview')
  input.placingLadder=undefined
  key('KeyM');playing=false;document.exitPointerLock()
  assert.equal(settingsOpens,6,'other panels must not open settings')
  playing=true
  canvas.requestPointerLock=()=>{requests++;grant()}
  const inspection=createInput(false)
  inspection.enterPlay(start);key('KeyM')
  assert.equal(requests,8,'manual inspection must never grab the pointer')
  key('KeyP');release('KeyP')
  assert.equal(commands.at(-1),'KeyP','P must reach the pause command')
  document.getElementById('openSettings').emit('click')
  assert.equal(settingsOpens,7,'The dock must open the settings sheet once')
  assert(!playing&&!inspection.held,'The site menu must stop player tool input')
  console.log('Desktop capture on play, opt-out, safe retry, blocked and delayed lock, touch, Escape, Alt, focus loss, tool swap and simultaneous inputs passed.')
}
checkInput()
// Render the same sheet used in play. Main-menu settings have no shift to pause.
function checkClipboardLook(){
  const target=()=>{
    const handlers=new Map()
    return {
      addEventListener(key,fn){handlers.set(key,fn)},
      emit(key,data={}){
        const e={pointerId:17,pointerType:'mouse',button:2,buttons:2,clientX:42,clientY:55,
          target:this,stopPropagation(){this.stopped=true},preventDefault(){this.prevented=true},...data}
        handlers.get(key)?.(e)
        return e
      }
    }
  }
  let allowed=false,captured=-1,requests=0
  const moves=[],classes=new Set()
  const window={...target(),matchMedia:()=>({matches:true})}
  const document={...target(),hidden:false,pointerLockElement:null,
    exitPointerLock(){this.pointerLockElement=null;this.emit('pointerlockchange')}}
  const surface={...target(),classList:{add:v=>classes.add(v),remove:v=>classes.delete(v)},
    setPointerCapture:id=>captured=id,hasPointerCapture:id=>id===captured,
    releasePointerCapture:()=>captured=-1,requestPointerLock(){requests++}}
  const input={autoLock:false,desktopMouse:true,mouseLook:(x,y)=>moves.push([x,y])}
  const source=readFileSync(path.join(root,'remake/clipboard-look.ts'),'utf8')
  const js=require('esbuild').transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code
  const module={exports:{}}
  runInNewContext(js,{module,exports:module.exports,window,document})
  const look=new module.exports.ClipboardLook(surface,input,()=>allowed)
  const down=(data)=>window.emit('pointerdown',data)
  const grant=()=>{document.pointerLockElement=surface;document.emit('pointerlockchange')}
  const released=()=>{
    assert.equal(look.active,false);assert.equal(captured,-1)
    assert.equal(document.pointerLockElement,null);assert.equal(classes.size,0)
  }
  assert.ok(!down().stopped&&!look.showHint)
  allowed=true
  for(const props of [{button:0,buttons:1},{pointerType:'touch'},{ctrlKey:true},{buttons:3}])assert.ok(!down(props).stopped)
  assert.ok(look.showHint&&down().stopped&&look.active&&captured===17&&classes.has('looking-around'))
  assert.ok(window.emit('contextmenu').prevented)
  window.emit('pointermove',{clientX:52,clientY:35})
  window.emit('pointerup',{pointerId:88})
  window.emit('pointermove',{clientX:55,clientY:36})
  window.emit('mouseup')
  window.emit('pointermove',{clientX:95})
  assert.deepEqual(moves,[[10,-20],[3,1]])
  released();assert.equal(requests,0)
  input.autoLock=true
  down();assert.equal(requests,1);grant()
  window.emit('pointermove',{clientX:99})
  window.emit('mousemove',{movementX:-2,movementY:8})
  assert.deepEqual(moves,[[10,-20],[3,1],[-2,8]])
  window.emit('pointerup');released()
  down();window.emit('blur');grant();released()
  down();surface.emit('lostpointercapture');released()
  down();grant();document.exitPointerLock();released()
  down();window.emit('keydown',{key:'Escape'});released()
  down();window.emit('pointercancel');released()
  down();window.emit('pointermove',{buttons:0});released()
  down();grant();document.hidden=true;document.emit('visibilitychange');released()
  assert.ok(!down().stopped)
  document.hidden=false;down();allowed=false;grant();released()
  console.log('Clipboard right-drag passed for captured, relative, interrupted and late-lock input.')
}
checkClipboardLook()
function checkSettings(){
  const page=require('esbuild').buildSync({
    entryPoints:['remake/settings-page.ts'],absWorkingDir:root,nodePaths:[deps],
    bundle:true,platform:'node',format:'cjs',target:'es2022',write:false,loader:{'.css':'empty'}
  })
  const module={exports:{}}
  runInNewContext(page.outputFiles[0].text,{module,exports:module.exports})
  const render=(fromHome,paused)=>module.exports.settingsPage({sun:12,sensitivity:1,roomLabel:'Visit',fromHome,paused})
  assert.doesNotMatch(render(true,false),/id="(?:pauseShift|shiftStatus)"/)
  assert.doesNotMatch(render(true,false),/data-mute/)
  for(const paused of [false,true]){
    const html=render(false,paused)
    assert.equal(html.match(/data-mute aria-label="Mute sound"/g)?.length,1)
    assert.equal(html.match(/id="pauseShift"/g)?.length,1)
    assert.ok(html.includes('id="pauseLabel">'+(paused?'Resume':'Pause')+'</span><kbd>P</kbd>'))
    assert.deepEqual([...html.matchAll(/data-page="(\w+)"/g)].map(m=>m[1]),['work','crew','plan','settings'])
    assert.match(html,/data-page="settings"[^>]+aria-current="page"/)
    assert.ok(html.includes('role="status">'+(paused?'Paused':'Live')+'</em>'))
    assert.ok(html.includes('>Back to site</button>'))
  }
  console.log('Settings passed for the main menu, live work and explicit pause.')
}
checkSettings()
try{
  await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
}catch(e){
  console.error(String(e.stack).replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g,'bundle').slice(-2000))
  process.exitCode=1
}
