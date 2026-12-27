import assert from 'node:assert/strict'
import {ShiftClock} from '../remake/shift-clock'

// No real-time sleeps. Advance the monotonic clock independently of the
// callbacks the browser delivers, including a completely suspended page.
export function shiftHarness(simulate:(dt:number)=>void){
  let time=0,alarm:(()=>void)|undefined
  const clock=new ShiftClock(simulate,()=>time,{
    setInterval(fn){
      assert.equal(alarm,undefined,'Two background clocks')
      assert.equal(typeof fn,'function')
      alarm=fn as ()=>void
      return 1
    },
    clearInterval(){alarm=undefined}
  })
  return {clock,pass:(ms:number)=>{time+=ms},wake:()=>alarm?.(),armed:()=>!!alarm}
}

export function shiftClockCases(){
  let work=0,ticks=0
  const {clock,pass,wake,armed}=shiftHarness(dt=>{
    assert.ok(dt>0&&dt<=.05)
    work+=Math.round(dt*1000)
    ticks++
  })
  clock.sync('off',true)
  pass(8000);wake()
  assert.equal(armed(),false)
  clock.sync('live',true)
  pass(500);wake()
  assert.equal(work,500)
  clock.sync('live',true)
  pass(10500);wake()
  assert.equal(work,11000)
  pass(270);clock.sync('live',false)
  assert.equal(armed(),true)
  pass(16)
  assert.equal(clock.frame(),.016)
  assert.equal(armed(),false)
  assert.equal(work,11270,'The last partial hidden interval was lost')
  // Focus loss while frames are still arriving on a second monitor.
  clock.sync('live',true)
  pass(30);wake()
  assert.equal(clock.frame(),.03)
  pass(470)
  assert.equal(clock.frame(),.47)
  assert.equal(work,11640,'The foreground frame must consume the last 100 ms')
  clock.sync('paused',true)
  assert.equal(armed(),false)
  const paused=ticks
  pass(60000);wake()
  clock.sync('paused',false)
  pass(20);clock.frame()
  assert.equal(ticks,paused)
  clock.sync('live',false)
  pass(20);assert.equal(clock.frame(),.02)
  assert.equal(ticks,paused,'Paused time became catch-up work')
  // No timer at all for a minute, then a different shift.
  clock.sync('live',true);pass(60000)
  clock.sync('live',false);clock.frame()
  assert.equal(work,71640)
  clock.sync('live',true);pass(90000)
  clock.sync('off',false);clock.sync('live',false);clock.frame()
  assert.equal(work,71640,'Elapsed work leaked across shifts')

  // Slow steps must yield, preserve the unspent time and respect Pause.
  let done=0
  const slow=shiftHarness(dt=>{done+=Math.round(dt*1000);slow.pass(6)})
  slow.clock.sync('live',true)
  slow.pass(1000);slow.wake()
  assert.equal(done,450)
  slow.clock.sync('paused',false)
  slow.pass(60000);slow.clock.frame()
  assert.equal(done,450)
  slow.clock.sync('live',false)
  // Even if no new GPU frame arrives, the remaining work still drains.
  for(let i=0;i<10;i++){slow.pass(32);slow.wake()}
  assert.equal(done,1054)
  assert.equal(slow.armed(),false)
  console.log('Background clock passed hidden, blurred, suspended, delayed, paused, resumed and new shifts.')
}
