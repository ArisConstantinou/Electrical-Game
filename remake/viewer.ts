import * as T from 'three'
import { buildTool, type WorkingTool } from './tools'
import type { SiteSound } from './sound'
import { tools } from './work'
import { release } from './site-kit'

const variants: Record<string, [string, string]> = {
  hammer: ['Point chisel', 'Flat chisel'], box: ['Show 2G', 'Show 1G'],
  shovel: ['Load sand', 'Empty shovel'], trowel: ['Load mortar', 'Empty trowel'],
  cutter: ['Close jaw', 'Open jaw'], tape: ['Retract tape', 'Extend tape']
}

const style = `
#viewer{--ink:#193331;--paper:#f7f4e8;--accent:#ffdb28;position:fixed;inset:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;pointer-events:none;color:var(--ink);font:700 16px/1.2 Bahnschrift,Arial,sans-serif;background:radial-gradient(ellipse at 50% 42%,transparent 38%,#203d3729 100%)}
#viewer header,#viewer footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px max(16px,env(safe-area-inset-right)) 14px max(16px,env(safe-area-inset-left));background:var(--paper);pointer-events:auto}
#viewer header{padding-top:max(12px,env(safe-area-inset-top));border-bottom:1px solid #19333142}
#viewer footer{padding-bottom:max(12px,env(safe-area-inset-bottom));border-top:1px solid #19333142;justify-content:center;flex-wrap:wrap}
#viewer strong{font:900 15px/1 Bahnschrift,Arial,sans-serif;letter-spacing:.13em}
#viewer button,#viewer select{display:flex;align-items:center;justify-content:center;gap:6px;min-height:44px;min-width:44px;padding:8px 13px;border:1px solid #9aab9e;border-radius:6px;background:var(--paper);color:var(--ink);font:800 16px/1 Bahnschrift,Arial,sans-serif;cursor:pointer}
#viewer button:hover,#viewer select:hover{background:#eee9d6}
#viewer button:focus-visible,#viewer select:focus-visible,#viewer .stage:focus-visible{outline:3px solid #a87a00;outline-offset:-3px}
#viewer button:disabled{opacity:.42}
#viewer [data-back]{color:var(--paper);background:var(--ink);border-color:var(--ink)}
#viewer [data-back]:hover{background:#315c4d}
#viewer .stage{position:relative;cursor:grab;pointer-events:auto;touch-action:none;outline:0}
#viewer .stage:active{cursor:grabbing}
#viewer .stage span{position:absolute;bottom:8px;left:0;right:0;text-align:center;font-size:13px;pointer-events:none}
#viewer .controls{display:flex;align-items:center;gap:6px}
#viewer button svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#viewer .controls button{padding:7px}
#viewer select{min-width:156px;background:var(--accent);border-color:#b39316;font-size:18px}
#viewer select:hover{background:#ffe459}
#viewer output{font-variant-numeric:tabular-nums;font-size:14px}
#viewer [data-variant]{min-width:125px}
@media(max-width:540px){
 #viewer header,#viewer footer{gap:6px;padding-inline:max(8px,env(safe-area-inset-left)) max(8px,env(safe-area-inset-right))}
 #viewer strong{font-size:12px;letter-spacing:.05em}
 #viewer [data-back]{padding-inline:7px}
 #viewer .controls{gap:3px}
 #viewer select{min-width:132px}
 #viewer output{font-size:12px}
}
@media(max-width:365px){#viewer strong{display:none}}
@media(max-height:460px){
 #viewer header,#viewer footer{padding-block:5px}
 #viewer .stage span{display:none}
}
`

/** Reuse the site's drawing buffer and lighting environment. Every preview
 * owns its own tool, so changing a pose cannot touch the worker's grip. */
export function openViewer(host: HTMLElement, renderer: T.WebGLRenderer, env: T.Texture | null, close: () => void, sound: SiteSound): () => void {
  const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
  host.innerHTML = `<style>${style}</style>
    <header>
      <button data-back>${icon('M20 12H4m7-7-7 7 7 7')} Back</button>
      <strong>3D MODELS</strong>
      <div class="controls">
        <button data-out aria-label="Zoom out">${icon('M5 12h14')}</button>
        <button data-reset aria-label="Reset view" title="Reset view">${icon('M4 10a8 8 0 1 1 2 8M4 4v6h6')}</button>
        <button data-in aria-label="Zoom in">${icon('M5 12h14M12 5v14')}</button>
      </div>
    </header>
    <div class="stage" tabindex="0" aria-label="Rotate the model with the arrow keys">
      <span>Drag to rotate · Scroll or pinch to zoom</span>
    </div>
    <footer>
      <output aria-live="polite"></output>
      <div class="controls">
        <button data-prev aria-label="Previous tool">${icon('M15 5l-7 7 7 7')}</button>
        <select aria-label="Tool model"></select>
        <button data-next aria-label="Next tool">${icon('M9 5l7 7-7 7')}</button>
      </div>
      <button data-variant></button>
      <button data-run hidden>Run tool</button>
      <button data-pack hidden>Release 18V</button>
    </footer>`
  const button = (name: string) => host.querySelector<HTMLButtonElement>(`[data-${name}]`)!
  const stage = host.querySelector<HTMLElement>('.stage')!, select = host.querySelector('select')!
  const output = host.querySelector('output')!, variant = button('variant')
  for (const [id, label] of tools) select.add(new Option(label, id))

  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 12)
  scene.background = new T.Color(0xc9d1c6)
  scene.environment = env
  scene.environmentIntensity = .68
  camera.position.z = 4
  const turn = new T.Group()
  const key = new T.DirectionalLight(0xffefd7, 2.45), rim = new T.DirectionalLight(0xe4f1ff, 2.1)
  key.position.set(-3, 5, 4)
  rim.position.set(3, 2, -2)
  scene.add(turn, key, rim, new T.HemisphereLight(0xfff8ec, 0x879a91, 1.48))
  const abort = new AbortController(), options = { signal: abort.signal }
  const delta = new T.Quaternion(), angles = new T.Euler()
  let tool: WorkingTool | undefined
  let alternate = false, zoom = 1, diameter = 1, frame = 0, disposed = false

  let travel=0, detached=false, previous=0
  const packButton=button('pack'),runButton=button('run')
  let runningUntil=0,brakingUntil=0
  function stopTest(){
    runningUntil=brakingUntil=0
    runButton.textContent='Run tool'
    sound.stop()
  }
  function draw() {
    frame = 0
    const tick=performance.now()
    const active=tick<runningUntil
    if(tool?.pack){
      runButton.disabled=detached||travel>0
      packButton.disabled=tick<brakingUntil
      if(brakingUntil){
        const id=select.value
        tool.action({tool:id,moving:0,crouch:0,use:active,pulse:.5+.5*Math.sin(tick*.128),distance:Infinity,
          time:tick*.001,charge:0,grounded:true,tilt:0,roll:0,pointed:alternate},+active)
        sound.update(0,0,true,active?id:'')
        if(!active&&runButton.textContent!=='Run tool')runButton.textContent='Run tool'
        if(tick<brakingUntil)invalidate()
        else brakingUntil=0
      }
    }
    if(tool?.pack&&travel!==+detached){
      const now=performance.now(),delta=Math.min(60,now-previous)/520
      previous=now
      travel=detached?Math.min(1,travel+delta):Math.max(0,travel-delta)
      tool.pack(travel)
      if(travel!==+detached)invalidate()
      else runButton.disabled=detached
    }
    const canvas = renderer.domElement.getBoundingClientRect(), area = stage.getBoundingClientRect()
    if (disposed || !area.width || !area.height) return
    const x = area.left - canvas.left + area.width / 2, y = area.top - canvas.top + area.height / 2
    const unit = diameter / (Math.min(area.width, area.height) * .83 * zoom)
    camera.left = -x * unit
    camera.right = (canvas.width - x) * unit
    camera.top = y * unit
    camera.bottom = (y - canvas.height) * unit
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  function invalidate() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw)
  }
  function magnify(ratio: number) {
    zoom = T.MathUtils.clamp(zoom * ratio, .5, 5)
    button('out').disabled = zoom <= .5
    button('in').disabled = zoom >= 5
    invalidate()
  }
  function rotate(x: number, y: number) {
    turn.quaternion.premultiply(delta.setFromEuler(angles.set(y, x, 0, 'YXZ'))).normalize()
    invalidate()
  }
  function reset() {
    const id = select.value
    const flat = id === 'shovel' || id === 'trowel' || id === 'grinder'
    const side = flat || ['hammer', 'drill', 'driver', 'hose'].includes(id)
    turn.rotation.set(flat ? 1.08 : .24, side ? 1.26 : -.38, side ? .31 : .09, 'ZXY')
    if(id==='grinder')turn.rotation.set(.66,.91,1.62,'YXZ')
    zoom = 1
    magnify(1)
  }
  function pose() {
    const id = select.value, { root, action } = tool!
    const states = variants[id]
    variant.hidden = !states
    variant.textContent = states?.[+alternate] ?? ''
    const press = id === 'tape' ? (alternate ? 0 : .58) : +alternate
    action({ tool: id, moving: 0, crouch: 0, use: false, pulse: 0, distance: Infinity,
      time: 0, charge: 0, grounded: true, tilt: 0, roll: 0, gang: alternate ? 2 : 1,
      pointed: alternate, loaded: alternate, sand: alternate }, press)
    // Measure visible parts only. A second box size and the spare hammer
    // tip are present in the model but should not move the orbit centre.
    turn.remove(root)
    root.position.set(0, 0, 0)
    root.updateMatrixWorld(true)
    const bounds = new T.Box3(), part = new T.Box3()
    root.traverseVisible(node => {
      if (!(node instanceof T.Mesh)) return
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
      bounds.union(part.copy(node.geometry.boundingBox!).applyMatrix4(node.matrixWorld))
    })
    bounds.getCenter(root.position).negate()
    diameter = bounds.getSize(new T.Vector3()).length()
    turn.add(root)
    invalidate()
  }
  function choose(index: number) {
    select.selectedIndex = (index + tools.length) % tools.length
    output.value = String(select.selectedIndex + 1).padStart(2, '0') + ' / ' + tools.length
    if (tool) { turn.remove(tool.root); release(tool.root) }
    stopTest()
    tool = buildTool(select.value)
    runButton.hidden=!tool.pack
    travel=0
    detached=false
    packButton.hidden=!tool.pack
    packButton.textContent='Release 18V'
    alternate = false
    pose()
    reset()
  }

  const pointers = new Map<number, T.Vector2>()
  stage.onpointerdown = e => {
    if (e.button || pointers.size >= 2) return
    stage.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, new T.Vector2(e.clientX, e.clientY))
  }
  stage.onpointermove = e => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    if (pointers.size === 1) {
      rotate((e.clientX - p.x) * .009, (e.clientY - p.y) * .009)
      p.set(e.clientX, e.clientY)
    } else {
      const [a, b] = pointers.values()
      const before = a.distanceTo(b)
      p.set(e.clientX, e.clientY)
      if (before > 2) magnify(a.distanceTo(b) / before)
    }
  }
  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = e => { pointers.delete(e.pointerId) }
  stage.onwheel = e => {
    e.preventDefault()
    magnify(Math.exp(-.0014 * e.deltaY * (e.deltaMode ? 22 : 1)))
  }
  stage.onkeydown = e => {
    const x = +(e.key === 'ArrowRight') - +(e.key === 'ArrowLeft')
    const y = +(e.key === 'ArrowDown') - +(e.key === 'ArrowUp')
    if (x || y) { e.preventDefault(); rotate(x * .2, y * .2) }
  }
  const resize = new ResizeObserver(invalidate)
  resize.observe(stage)
  window.addEventListener('resize', invalidate, options)
  function dispose() {
    if (disposed) return
    disposed = true
    stopTest()
    abort.abort()
    resize.disconnect()
    cancelAnimationFrame(frame)
    if (tool) { turn.remove(tool.root); release(tool.root); tool = undefined }
    scene.environment = null
    host.replaceChildren()
  }
  function back() {
    if (disposed) return
    dispose()
    close()
  }
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); back() }
  }, options)
  button('back').onclick = back
  button('prev').onclick = () => choose(select.selectedIndex - 1)
  button('next').onclick = () => choose(select.selectedIndex + 1)
  button('out').onclick = () => magnify(1 / 1.25)
  button('in').onclick = () => magnify(1.25)
  button('reset').onclick = reset
  select.onchange = () => choose(select.selectedIndex)
  runButton.onclick=()=>{
    if(!tool?.pack||detached||travel)return
    sound.unlock()
    const now=performance.now()
    runningUntil=runningUntil>now?now:now+3250
    brakingUntil=runningUntil+600
    runButton.textContent=runningUntil>now?'Stop':'Run tool'
    invalidate()
  }
  packButton.onclick=()=>{
    if(!tool?.pack)return
    detached=!detached
    previous=performance.now()
    packButton.textContent=detached?'Fit 18V':'Release 18V'
    invalidate()
  }
  variant.onclick = () => { alternate = !alternate; pose() }
  try { choose(tools.findIndex(([id]) => id === 'hammer')) }
  catch (error) { dispose(); throw error }
  button('back').focus({ preventScroll: true })
  return dispose
}
