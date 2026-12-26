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
        const e={target:this,pointerType:'mouse',pointerId:1,button:0,buttons:0,movementX:3,movementY:2,preventDefault(){},...props}
        listeners.get(type)?.(e)
        this['on'+type]?.(e)
      }
    }
  }
  const window=surface(),document={
    ...surface(),documentElement:surface(),pointerLockElement:null,
    getElementById(id){if(!controls.has(id))controls.set(id,surface());return controls.get(id)},
    exitPointerLock(){this.pointerLockElement=null;this.emit('pointerlockchange')}
  }
  const canvas=document.getElementById('view')
  let playing=true,requests=0
  const grant=()=>{document.pointerLockElement=canvas;document.emit('pointerlockchange')}
  canvas.requestPointerLock=()=>{requests++;grant()}
  const source=readFileSync(path.join(root,'remake/input.ts'),'utf8')
  const js=require('esbuild').transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code
  const module={exports:{}}
  runInNewContext(js,{module,window,document})
  const createInput=allowLock=>new module.exports.Input(()=>playing,(x,y)=>looks.push([x,y]),key=>commands.push(key),()=>{playing=false},msg=>reports.push(msg),allowLock)
  const input=createInput(true)
  const key=(code,fields={})=>window.emit('keydown',{code,...fields})
  const release=code=>window.emit('keyup',{code})
  const move=(buttons=0,props={})=>window.emit('pointermove',{target:canvas,buttons,...props})
  const mouse=()=>canvas.emit('pointerdown',{buttons:1})
  move();move(0,{altKey:true});move(0,{target:document.getElementById('pause')})
  assert.equal(looks.length,1)
  canvas.emit('pointerdown',{buttons:1,altKey:true})
  canvas.emit('pointerdown',{button:2,buttons:2});move(2);window.emit('pointerup',{button:2})
  key('KeyR');key('Digit4');canvas.emit('wheel',{deltaY:1})
  assert(!input.held&&!input.pressed)
  assert.deepEqual(commands,['KeyR','Digit4','Next'])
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
  key('Escape')
  assert(!input.locked&&playing)
  key('KeyM');mouse();key('AltLeft',{altKey:true})
  assert(!input.locked&&!input.held&&!input.released)
  key('KeyM');key('KeyE');document.exitPointerLock()
  assert(!input.locked&&!input.held&&!input.released)
  key('KeyM');mouse();window.emit('blur')
  assert(!playing&&!input.locked&&!input.held)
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
  key('Escape');move();mouse();window.emit('pointerup');input.consume()
  assert(!input.locked&&requests===5,'automatic capture after Escape')
  input.enterPlay({type:'keydown',code:'KeyP',isTrusted:true})
  assert(input.locked&&requests===6)
  key('AltLeft',{altKey:true});release('AltLeft');move()
  assert(!input.locked&&requests===6,'automatic capture after Alt')
  input.enterPlay({type:'keydown',code:'Escape',isTrusted:true})
  assert(!input.locked)
  canvas.requestPointerLock=()=>{}
  input.enterPlay(start);mouse()
  assert(!input.pressed&&!input.held,'pending capture fired the tool')
  playing=false;input.unlock();grant()
  assert(!input.locked,'late lock after pause')
  playing=true;canvas.requestPointerLock=()=>{requests++;throw Error('denied')}
  input.enterPlay(start);assert(!input.locked&&reports.at(-1).includes('unavailable'))
  move();mouse();assert(input.held&&requests===7,'denial should leave normal controls available')
  window.emit('pointerup');input.consume()
  canvas.requestPointerLock=undefined
  input.enterPlay(start);assert(!input.locked&&!input.desktopMouse)
  canvas.requestPointerLock=()=>{requests++;grant()}
  const inspection=createInput(false)
  inspection.enterPlay(start);key('KeyM')
  assert.equal(requests,7,'manual inspection must never grab the pointer')
  console.log('Desktop capture on play, opt-out, free menus, blocked and delayed lock, touch, Escape, Alt, focus loss, tool swap and simultaneous inputs passed.')
}
checkInput()
try{
  await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
}catch(e){
  console.error(String(e.stack).replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g,'bundle').slice(-2000))
  process.exitCode=1
}
