// A browser can suspend animation frames and coalesce timers while the site
// is out of view. Both kinds of callback consume the same monotonic timeline.
export type ShiftState='off'|'paused'|'live'

export class ShiftClock {
  private state:ShiftState='off'
  private away=false
  private last=0
  private pending=0
  private timer?:number
  private interval=0

  constructor(
    private readonly simulate:(seconds:number)=>void,
    private readonly now=()=>performance.now(),
    private readonly timers:Pick<Window,'setInterval'|'clearInterval'>=window
  ){}

  sync(state:ShiftState,away:boolean){
    const now=this.now()
    // Charge elapsed time to the state we are leaving. A hidden Pause
    // earns no progress and existing work stays frozen until Resume.
    if(this.away&&this.state==='live')this.pending+=Math.max(0,now-this.last)
    if(state==='off')this.pending=0
    this.state=state
    this.away=away
    this.last=now
    this.schedule()
  }

  private schedule(){
    // A heavily loaded renderer may still be slow just after restoring
    // a window. Repay missed work in short tasks between visible frames.
    const ms=this.state!=='live'?0:this.away?500:this.pending>0?32:0
    if(ms===this.interval)return
    if(this.timer!==undefined)this.timers.clearInterval(this.timer)
    this.interval=ms
    this.timer=ms?this.timers.setInterval(this.wake,ms):undefined
  }

  private wake=()=>{
    if(this.state!=='live')return
    const now=this.now()
    // A window on a second monitor can still be drawing normally.
    if(this.away&&now-this.last>=150){
      this.pending+=now-this.last
      this.last=now
    }
    if(this.pending>0)this.drain(now+(this.away?50:8))
  }

  // At most 50 ms of game time per pose, matching the crew contact tests.
  // Limit CPU time per callback, never the elapsed time of the job.
  private drain(deadline:number){
    while(this.pending>0){
      const ms=Math.min(this.pending,50)
      this.pending-=ms
      this.simulate(ms/1000)
      if(this.now()>=deadline)break
    }
    this.schedule()
  }

  frame(){
    const now=this.now()
    const elapsed=Math.max(0,now-this.last)
    this.last=now
    if(this.state==='live'){
      if(this.away&&elapsed>100)this.pending+=elapsed-100
      if(this.pending>0)this.drain(now+8)
    }
    return elapsed/1000
  }
}
