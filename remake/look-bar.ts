import type {World} from './world'

const preference='wire.hillside.canyon'
const switches=`
  <div class="lookBar" role="group" aria-label="Site appearance" aria-keyshortcuts="K">
    <button type="button" data-look="original" title="Original site lighting (K)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></svg>Original
    </button>
    <button type="button" data-look="canyon" title="Canyon lighting (K)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 16h20M6 16a6 6 0 0 1 12 0M5 20h14M12 3v3M4 8l2 2m12 0 2-2"/></svg>Canyon
    </button>
  </div>`

export const lookSettings=`
  <section class="lookSettings" aria-label="Visual style">
    ${switches}
    <label for="canyonAmount">Canyon intensity <output id="lookValue" for="canyonAmount"></output></label>
    <input id="canyonAmount" type="range" min="0" max="100" step="1">
  </section>`

export function mountLookBar(world:World,preview:()=>void){
  let level=0,last=100
  try{
    const saved=Number(localStorage.getItem(preference))
    if(Number.isInteger(saved)&&Math.abs(saved)<=100){
      // A negative number remembers the previous slider position while off.
      last=Math.abs(saved)||100
      level=Math.max(0,saved)
    }
  }catch{}
  function sync(){
    for(const button of document.querySelectorAll<HTMLButtonElement>('[data-look]')){
      button.setAttribute('aria-pressed',String((button.dataset.look==='canyon')===(level>0)))
    }
    const input=document.querySelector<HTMLInputElement>('#canyonAmount')
    if(input){
      input.value=String(level)
      input.setAttribute('aria-valuetext',level+'%')
      document.getElementById('lookValue')!.textContent=level+'%'
    }
  }
  function apply(value:number){
    level=value
    if(level)last=level
    world.canyon.strength=level/100
    world.site.setCanyon(world.canyon.strength)
    sync()
  }
  function choose(value:number){
    if(value===level)return
    apply(value)
    try{localStorage.setItem(preference,String(level||-last))}catch{}
    preview()
  }
  apply(level)
  return {
    toggle:()=>choose(level?0:last),
    settings(host:HTMLElement){
      for(const button of host.querySelectorAll<HTMLButtonElement>('[data-look]')){
        button.onclick=()=>choose(button.dataset.look==='canyon'?last:0)
      }
      const input=host.querySelector<HTMLInputElement>('#canyonAmount')!
      input.oninput=()=>choose(input.valueAsNumber)
      sync()
    }
  }
}
