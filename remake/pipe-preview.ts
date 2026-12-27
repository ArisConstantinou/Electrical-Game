import type {World} from './world'
import type {ToolInput} from './tools'
import {gripKey,pipeGrips,preferredGrip} from './pipe-motion'
import './pipe-preview.css'

// Local fitting room. No gameplay input, job simulation or save slot.
export function comparePipes(world:World,requested:string){
  const rig=world.rig,motion=rig.pipeMotion
  const tools=['cutter','spring'] as const
  const labels=['Pipe cutter','Bending spring']
  const keys=['A','B','C']
  const page=document.createElement('section')
  page.id='pipe-preview'
  page.innerHTML=`
    <div class="comparisons">
      <header><div><small>WIRE THE HOUSE &nbsp; / &nbsp; PVC-U &nbsp; 20 mm</small>
        <h1>Compare grips</h1></div><a href="./">Back to game</a></header>
      <p>Pick a view to play the motion. Choose a grip for each tool.</p>
      <div class="pairs"></div>
    </div>
    <nav aria-label="Grip preview" hidden>
      <button data-all>All views</button>
      <div>${tools.map((_,i)=>`<button data-tool="${i}">${labels[i]}</button>`).join('')}</div>
      <div>${pipeGrips.map((p,i)=>`<button data-pose="${i}">${keys[i]} <span>${p.name}</span></button>`).join('')}</div>
      <button data-replay>Replay</button>
      <button class="primary" data-save>Use grip</button>
    </nav>`
  document.body.append(page)
  const gallery=page.querySelector<HTMLElement>('.comparisons')!
  const grid=page.querySelector<HTMLElement>('.pairs')!
  const nav=page.querySelector('nav')!
  const save=nav.querySelector<HTMLButtonElement>('[data-save]')!
  const input:ToolInput={tool:'cutter',moving:0,crouch:0,use:false,distance:Infinity,
    grounded:true,charge:0,pulse:0,time:0,tilt:0,roll:0}
  Object.assign(world.player,{x:1.2,z:-1.15,yaw:.23,pitch:-.465})
  world.view()
  let tool=0,pose=0,frame=0,last=0,elapsed=0
  function ready(index:number,choice:number){
    input.tool=tools[index]
    input.time=input.bendPipe=0
    input.use=input.cutPipe=false
    rig.update(.3,input)
    motion.choice=choice
    motion.reset()
    rig.update(.3,input)
  }
  function mark(){
    for(const button of nav.querySelectorAll('button[data-tool],button[data-pose]')){
      button.setAttribute('aria-pressed',String(button.getAttribute('data-tool')===String(tool)||
        button.getAttribute('data-pose')===String(pose)))
    }
    save.textContent=preferredGrip(tools[tool])===pose?'In use':'Use grip'
    for(const card of grid.querySelectorAll('button')){
      const index=Number(card.getAttribute('data-index'))
      card.classList.toggle('selected',preferredGrip(tools[index])===Number(card.getAttribute('data-choice')))
    }
  }
  function loop(now:number){
    const dt=Math.max(0,Math.min((now-last)/1000,.05))
    last=now
    const before=elapsed
    elapsed+=dt
    if(elapsed>=2.6){
      ready(tool,pose)
      elapsed=0
    }
    input.time=elapsed
    input.cutPipe=tool===0&&before<.8&&elapsed>=.8
    input.use=elapsed>=.8&&elapsed<(tool===0?.97:1.88)
    input.bendPipe=tool===1&&input.use?Math.min(1,(elapsed-.8)/.44):0
    rig.update(dt,input)
    world.render(dt)
    frame=requestAnimationFrame(loop)
  }
  function play(index:number,choice:number){
    cancelAnimationFrame(frame)
    tool=index;pose=choice
    gallery.hidden=true;nav.hidden=false
    ready(index,choice)
    mark()
    elapsed=0;last=performance.now()
    loop(last)
  }
  function all(){
    cancelAnimationFrame(frame)
    gallery.hidden=false;nav.hidden=true
    if(!grid.childElementCount){
      for(const [index,label] of labels.entries()){
        const heading=document.createElement('h2')
        heading.textContent=label
        grid.append(heading)
        for(const [choice,grip] of pipeGrips.entries()){
          const card=document.createElement('button')
          card.dataset.index=String(index)
          card.dataset.choice=String(choice)
          card.innerHTML=`<canvas width="840" height="510"></canvas><b><i>${keys[choice]}</i> ${grip.name}<em>In use</em></b>`
          card.onclick=()=>play(index,choice)
          grid.append(card)
          ready(index,choice)
          world.render(0)
          // Sample the live game canvas immediately after drawing. No
          // extra renderer, static assets or preserved drawing buffers.
          const src=world.renderer.domElement,dst=card.querySelector('canvas')!
          const w=Math.min(src.width,src.height*1.38),h=w*dst.height/dst.width
          dst.getContext('2d')!.drawImage(src,(src.width-w)/2,src.height*.575-h/2,w,h,0,0,dst.width,dst.height)
        }
      }
    }
    mark()
  }
  nav.querySelector<HTMLButtonElement>('[data-all]')!.onclick=all
  nav.querySelector<HTMLButtonElement>('[data-replay]')!.onclick=()=>play(tool,pose)
  nav.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((b,i)=>b.onclick=()=>play(tool,i))
  nav.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b,i)=>b.onclick=()=>play(i,pose))
  save.onclick=()=>{
    try{localStorage.setItem(gripKey(tools[tool]),String(pose));mark()}
    catch{save.textContent='Storage unavailable'}
  }
  window.addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return
    const i=keys.indexOf(e.key.toUpperCase())
    if(i>=0)play(tool,i)
    else if(e.key==='1'||e.key==='2')play(Number(e.key)-1,pose)
    else if(e.key==='Escape')all()
  })
  const start=Number(requested)-1
  if(pipeGrips[start])play(new URLSearchParams(location.search).get('tool')==='spring'?1:0,start)
  else all()
}
