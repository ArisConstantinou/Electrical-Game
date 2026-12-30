import {MathUtils} from 'three'
import {apprenticeNames as names} from '../crew-identity'
import {signalAt,type CableState} from './cable-pull'
import {RoleControl,instruction,type WorkKey} from './role-control'
import type {Frame} from './sequence'

export const roles='<label class="watch-role"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20v-1a8 5 0 0 1 16 0v1"/></svg>'+
  '<select data-id="role" aria-label="Take over an apprentice" title="Take over · Shift + 1, 2 or 3. Watch · Shift + 0">'+
  '<option value="-1">Take over</option>'+names.map((n,i)=>'<option value="'+i+'">Play as '+n+'</option>').join('')+'</select></label>'+
  '<button data-id="observe" title="Return to observer (Shift + 0)" hidden>Watch</button>'
export const telemetry='<div class="watch-draw" hidden><div><b data-id="run"></b><span data-id="metres"></span></div>'+
  '<div class="draw-track"><i></i></div><div><span data-id="partners"></span><b data-id="drag"></b></div>'+
  '<div class="watch-signal" aria-live="polite" hidden><span data-id="speaker"></span><strong data-id="line"></strong></div></div>'
export const manualDesk='<div class="watch-work" hidden>'+
  '<div class="watch-step"><small data-id="job"></small><b data-id="hint"></b></div>'+
  '<div class="steer" hidden><button data-id="left" aria-label="Guide cable left (A)">A</button>'+
  '<div class="alignment" aria-label="Centre the feed"><i></i></div><button data-id="right" aria-label="Guide cable right (D)">D</button></div>'+
  '<button data-id="work"><kbd></kbd><span></span></button></div>'

const set=(el:Element,s:string)=>{if(el.textContent!==s)el.textContent=s}
const keys=new Set(['W','S','A','D','Q','E','F'])
export function workDesk(ui:HTMLElement,signal:AbortSignal,control:RoleControl,
  change:(index:number)=>void,wake:(resume:boolean)=>void){
  const get=<T extends HTMLElement=HTMLElement>(s:string)=>ui.querySelector<T>(s)!
  const id=(s:string)=>get('[data-id="'+s+'"]')
  const role=get<HTMLSelectElement>('[data-id=role]'),observe=id('observe'),camera=get('.watch-camera')
  const work=get('.watch-work'),desk=id('work'),letter=get('kbd'),detail=get('[data-id=work] span'),hint=id('hint'),job=id('job')
  const steer=get('.steer'),marker=get('.alignment i')
  const meter=get('.watch-draw'),run=id('run'),metres=id('metres'),partners=id('partners'),drag=id('drag')
  const track=get('.draw-track i'),callout=get('.watch-signal'),line=id('line'),speaker=id('speaker')
  const area=get('.watch-look'),pointers=new Map<number,WorkKey>()
  let key:WorkKey|undefined,look:{id:number,x:number,y:number}|undefined,pan=0,pitch=0
  role.onchange=()=>{change(Number(role.value));role.blur()}
  observe.onclick=()=>change(-1)
  function down(k:WorkKey){
    if(!control.active)return
    control.keys.add(k)
    wake(true)
  }
  function release(k:WorkKey){
    control.release(k)
    wake(false)
  }
  function hold(el:HTMLElement,getKey:()=>WorkKey|undefined){
    el.addEventListener('pointerdown',e=>{
      const k=getKey()
      if(!k||e.button!==0||!control.active)return
      e.preventDefault()
      if(e.isTrusted)el.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId,k);down(k)
    },{signal})
    const lift=(e:PointerEvent)=>{
      const held=pointers.get(e.pointerId)
      if(!held)return
      pointers.delete(e.pointerId)
      release(held)
    }
    el.addEventListener('pointerup',lift,{signal})
    el.addEventListener('pointercancel',lift,{signal})
    el.addEventListener('lostpointercapture',lift,{signal})
  }
  hold(desk,()=>key);hold(id('left'),()=>'A');hold(id('right'),()=>'D')
  const keyboard=(e:KeyboardEvent)=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.target instanceof HTMLSelectElement)return
    if(e.shiftKey&&/^Digit[0-3]$/.test(e.code)){
      e.preventDefault();e.stopImmediatePropagation()
      if(!e.repeat&&e.type==='keydown')change(Number(e.code.slice(-1))-1)
      return
    }
    if(!control.active||!e.code.startsWith('Key'))return
    const k=e.code.slice(3) as WorkKey
    if(!keys.has(k))return
    e.preventDefault();e.stopImmediatePropagation()
    if(e.type==='keyup')release(k)
    else if(!e.repeat)down(k)
  }
  window.addEventListener('keydown',keyboard,{capture:true,signal})
  window.addEventListener('keyup',keyboard,{capture:true,signal})
  area.addEventListener('pointerdown',e=>{
    if(!control.active||e.button!==0||look)return
    look={id:e.pointerId,x:e.clientX,y:e.clientY}
    if(e.isTrusted)area.setPointerCapture(e.pointerId)
  },{signal})
  area.addEventListener('pointermove',e=>{
    if(!look||look.id!==e.pointerId)return
    const dx=e.isTrusted?e.clientX-look.x:e.movementX,dy=e.isTrusted?e.clientY-look.y:e.movementY
    pan=MathUtils.clamp(pan-dx*.004,-1.7,1.7)
    pitch=MathUtils.clamp(pitch-dy*.004,-1.15,1.15)
    look.x=e.clientX;look.y=e.clientY
    wake(false)
  },{signal})
  const centre=()=>{look=undefined;pan=pitch=0}
  const up=(e:PointerEvent)=>{if(e.pointerId===look?.id){centre();wake(false)}}
  area.addEventListener('pointerup',up,{signal});area.addEventListener('pointercancel',up,{signal})
  area.addEventListener('lostpointercapture',up,{signal})
  function releaseAll(){pointers.clear();control.release();centre()}
  window.addEventListener('blur',()=>{releaseAll();wake(false)},{signal})
  return {
    get pan(){return pan},get pitch(){return pitch},
    releaseAll,
    choose(){
      releaseAll()
      const active=control.active
      set(role.options[0],active?'Watch crew':'Take over')
      role.value=String(control.worker)
      ui.classList.toggle('as-worker',active)
      work.hidden=observe.hidden=!active;camera.hidden=active
    },
    render(t:number,f:Frame|undefined,c:CableState|undefined,playing:boolean,done:boolean){
      if(meter.hidden===!!c)meter.hidden=!c
      if(c){
        const {pair,metres:m,progress,effort,phase}=c
        set(run,pair.label)
        set(metres,m.toFixed(2)+' / '+pair.length.toFixed(2)+' m')
        track.style.width=(100*progress)+'%'
        set(partners,names[pair.giver]+' feeds · '+names[pair.puller]+' pulls')
        meter.classList.toggle('strain',effort>.33)
        set(drag,phase==='dress'?'Free ends':phase==='lubricate'?'Lubricant':effort>.33?'Snag':c.lubed?'Lubricated':'Grip '+(c.index+1)+'/'+pair.count)
        const cue=signalAt(c)
        if(callout.hidden===!!cue)callout.hidden=!cue
        if(cue){
          set(speaker,names[cue.worker]);set(line,'“'+cue.call+'!”')
          if(callout.dataset.speaker!==String(cue.worker))callout.dataset.speaker=String(cue.worker)
        }
      }
      if(!control.active)return
      const cue=instruction(f,t),giving=!!f?.giving&&c?.phase!=='dress'
      const regrip=control.needsRelease(cue)
      key=done?undefined:cue.key
      const pressed=key&&control.keys.has(key)
      desk.classList.toggle('holding',!!pressed&&!regrip)
      desk.classList.toggle('resting',!key||regrip)
      desk.toggleAttribute('disabled',!key&&!pointers.size)
      set(job,names[control.worker]+' · '+(f?.label??'Ready'))
      set(hint,done?'First fix complete':regrip?'Release and grip again':giving?'A / D · centre the feed':
        !key?cue.label:!playing?'Hold to resume':pressed?'Working · release to stop':'Hold the key or button')
      if(letter.hidden===!!key)letter.hidden=!key
      set(letter,key??'')
      set(detail,done?'Done':regrip?'Release':key?cue.label:playing?'Waiting':'Paused')
      if(steer.hidden===giving)steer.hidden=!giving
      if(giving&&c){
        marker.style.left=(50+c.skew*45)+'%'
        steer.classList.toggle('off',Math.abs(c.skew)>.25)
      }
    }
  }
}
