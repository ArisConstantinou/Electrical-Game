// Startup budgets are for asynchronous stalls. Only submitted work for the
// actual opening view can trigger the one-way WebGPU -> WebGL recovery.
export class StartupTimeout extends Error {
  constructor(public readonly stage:'graphics'|'site'|'frame'){
    super(stage==='site'?'Site files took too long to load. Please try again.':'The graphics device did not respond.')
  }
}

export function duringStartup<T>(work:Promise<T>,stage:StartupTimeout['stage'],ms:number):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new StartupTimeout(stage)),ms)
    work.then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)})
  })
}

// The file loader may finish one batch before a GLB starts its own requests.
// Never move backwards or treat the last download as a playable first frame.
export function fileProgress(previous:number,loaded:number,total:number){
  return Math.max(previous,total>0?10+Math.floor(65*Math.min(1,loaded/total)):10)
}

// Let a loading label paint, including when rAF is suspended in a hidden tab.
export function showStage(){
  return new Promise<void>(resolve=>{
    let frame=0
    const timer=setTimeout(()=>{cancelAnimationFrame(frame);resolve()},100)
    frame=requestAnimationFrame(()=>{clearTimeout(timer);setTimeout(resolve,0)})
  })
}
