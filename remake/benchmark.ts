import {isGPU} from './graphics'
import {PerspectiveCamera} from 'three'
import type {World} from './world'

const warmup=1000,duration=5000

export function openBenchmark(host:HTMLElement,world:World,close:()=>void):()=>void{
  const {renderer,scene}=world,canvas=renderer.domElement
  host.innerHTML=`
    <style>
      #benchmark .test{position:absolute;left:max(16px,env(safe-area-inset-left));bottom:max(16px,env(safe-area-inset-bottom));width:min(390px,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;padding:clamp(16px,3vw,24px);background:#193331f5;color:#f7f4e8;border-top:4px solid #ffdb28;box-shadow:0 10px 32px #0003;font:15px/1.35 Bahnschrift,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;pointer-events:auto}
      #benchmark header,#benchmark footer,#benchmark .scores{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      #benchmark header strong{font-size:20px}#benchmark [role=status]{color:#ffdb28;font-weight:600}
      #benchmark .track{height:4px;background:#ffffff30;margin:13px 0}
      #benchmark .track i{display:block;height:100%;background:#ffdb28;transform-origin:left;transform:scaleX(0)}
      #benchmark .scores{margin:12px 0;justify-content:start;gap:24px}
      #benchmark .scores b{font-size:30px;line-height:1.1;display:block}
      #benchmark small{display:block;font-size:13px;color:#d6e0d8;margin-top:3px}
      #benchmark footer{margin-top:16px}
      #benchmark button{min-height:44px;min-width:92px;padding:8px 18px;font:600 16px Bahnschrift,"Segoe UI",sans-serif;color:#f7f4e8;background:transparent;border:1px solid #f7f4e888;border-radius:4px;cursor:pointer;pointer-events:auto}
      #benchmark button:last-child{background:#ffdb28;border-color:#ffdb28;color:#193331}
      #benchmark button:hover,#benchmark button:focus-visible{outline:2px solid #f7f4e8;outline-offset:3px}
    </style>
    <section class="test" aria-label="Performance test">
      <header><strong>Performance test</strong><span role="status"></span></header>
      <div class="track" aria-hidden="true"><i></i></div>
      <div class="scores" hidden aria-live="polite">
        <div><b id="benchmarkFps"></b>Average FPS</div>
        <div><b id="benchmarkP95"></b>P95 frame time</div>
      </div>
      <div class="scope"></div>
      <small>Scene rendering only · gameplay paused</small>
      <small class="timing"></small>
      <footer><button id="benchmarkBack">Back</button><button id="benchmarkAgain" hidden>Run again</button></footer>
    </section>`
  const get=(selector:string)=>host.querySelector<HTMLElement>(selector)!
  const again=get('#benchmarkAgain'),back=get('#benchmarkBack'),scores=get('.scores')
  const status=get('[role=status]'),bar=get('.track i'),timing=get('.timing')
  let frame:number|null=null,disposed=false
  function stop(message:string){
    if(frame!==null)cancelAnimationFrame(frame)
    frame=null
    status.textContent=message
    again.hidden=false
  }
  function interrupted(){
    if(frame===null)return
    stop('Interrupted')
    timing.textContent='Keep this view open at a fixed size and try again.'
  }
  function run(){
    if(disposed||frame!==null)return
    // Render the live scene through an independent lens. World.render()
    // would also advance crew, debris, the clock and pending construction.
    const camera=new PerspectiveCamera().copy(world.camera,false),startPose=camera.quaternion.clone()
    const pan=!window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const samples:number[]=[]
    let first=-1,start=-1,previous=0,warmFrames=0
    scores.hidden=again.hidden=true
    status.textContent='Warming up'
    bar.style.transform='scaleX(0)'
    get('.scope').textContent=[world.plan.finished?'Finished house':'Construction site',
      isGPU(renderer)?'WebGPU':'WebGL2',world.water.waterBackend==='wasm'?'WASM':'JS',
      world.ultra?'Ultra':'Standard',world.canyon.strength?'Canyon '+Math.round(world.canyon.strength*100)+'%':'Original',canvas.width+' × '+canvas.height].join(' · ')
    timing.textContent=pan?'1 s warm-up · 5 s camera pan':'1 s warm-up · 5 s fixed view'
    function tick(now:number){
      if(disposed||frame===null)return
      if(document.hidden||(!isGPU(renderer)&&renderer.getContext().isContextLost())){interrupted();return}
      if(first<0)first=now
      if(start<0&&now-first>=warmup&&warmFrames>=3){
        start=previous=now
        status.textContent='Measuring'
      }
      if(start<0)warmFrames++
      else if(now>previous){
        // Frame intervals include display pacing. Time only completed frames.
        samples.push(now-previous)
        previous=now
      }
      const progress=start<0?0:Math.min(1,(now-start)/duration)
      bar.style.transform='scaleX('+progress+')'
      if(pan){
        camera.quaternion.copy(startPose)
        camera.rotateY(.31*Math.sin(2*Math.PI*progress))
      }
      renderer.render(scene,camera)
      world.canyon.draw(renderer)
      if(progress<1){frame=requestAnimationFrame(tick);return}
      const elapsed=now-start
      samples.sort((a,b)=>a-b)
      get('#benchmarkFps').textContent=(samples.length*1000/elapsed).toFixed(1)
      get('#benchmarkP95').textContent=samples[Math.ceil(samples.length*.95)-1].toFixed(1)+' ms'
      scores.hidden=false
      timing.textContent=samples.length+' frames in '+(elapsed/1000).toFixed(1)+' s · display refresh can limit FPS'
      stop('Complete')
    }
    frame=requestAnimationFrame(tick)
  }
  const dispose=()=>{
    if(disposed)return
    disposed=true
    if(frame!==null)cancelAnimationFrame(frame)
    frame=null
    window.removeEventListener('resize',interrupted)
    document.removeEventListener('visibilitychange',interrupted)
    canvas.removeEventListener('webglcontextlost',interrupted)
    host.replaceChildren()
  }
  window.addEventListener('resize',interrupted)
  document.addEventListener('visibilitychange',interrupted)
  canvas.addEventListener('webglcontextlost',interrupted)
  back.onclick=()=>{dispose();close()}
  again.onclick=()=>{back.focus();run()}
  run()
  back.focus()
  return dispose
}
