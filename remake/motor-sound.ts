// Single lazily decoded sound bank. Attacks play once, then the motor loops
// until the trigger is released. Each operator owns a different playback head.
type PowerId='hammer'|'driver'|'drill'|'grinder'
type Region={start:number,loop:number,end:number,brake:number,stop:number}
type Voice={id:PowerId,node:AudioBufferSourceNode,gain:GainNode,pan:StereoPannerNode,volume:number,balance:number,loaded:boolean,other?:Voice}
type Listener={x:number,z:number,yaw:number}
type Sources={hammerSource:(i:number)=>{x:number,z:number}|undefined}
const levels={hammer:.86,driver:.74,grinder:.69,drill:.76}
const power=(id:string):id is PowerId=>Object.hasOwn(levels,id)

// Unloaded segments from the same recordings, in seconds before MPEG delay.
// The breaker cue is percussive from its first sample. Use the low gear
// run-up of the drill for the free motor and only the breaker's brake tail.
// The driver's anvil starts rattling at ~6.78, just after the selected loop.
const unloaded={
  hammer: {start:3.767,loop:4.069,end:4.417,brake:3.396,rate:.72,level:.68},
  drill:  {start:3.767,loop:4.658,end:5.747,brake:6.331,rate:1.14,level:.73},
  driver: {start:6.625,loop:6.728,end:6.768,brake:8.620,rate:1.18,level:.69},
  grinder:{start:8.890,loop:9.221,end:9.445,brake:11.91,rate:1.10,level:.82}
}

export class MotorSound{
  private bank?:AudioBuffer
  private regions=new Map<PowerId,Region>()
  private free=new Map<PowerId,Region & {buffer:AudioBuffer}>()
  private playing=new Map<number,Voice>()
  private active=new Set<Voice>()
  constructor(private ctx:AudioContext){
    void this.load().catch(()=>console.warn('18V sounds unavailable. Using site audio.'))
  }
  private async load(){
    const {motors,cues,mpegDelay}=await import('./motor-recordings')
    // The audio module arrives just after Start. Fill one exact buffer
    // without building an intermediate array of individual characters.
    const raw=atob(motors),bytes=new Uint8Array(raw.length)
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
    const b=await this.ctx.decodeAudioData(bytes.buffer)
    const sr=b.sampleRate,n=Math.round(.038*sr)
    // Crossfade *after* decoding to avoid any MP3 frame or sample-rate seam.
    for(const id of Object.keys(cues) as PowerId[]){
      const [start,loop,end,brake,stop]=cues[id].map(t=>Math.round((t+mpegDelay)*sr))
      if(b.length<stop)throw Error('Incomplete tool sound')
      const air=unloaded[id]
      const [a,l,e,tail]=[air.start,air.loop,air.end,air.brake].map(t=>Math.round((t+mpegDelay)*sr))
      // Separate the short free loops so their wrap fades never alter the
      // full-load recording. Only these small excerpts need another buffer.
      const clip=this.ctx.createBuffer?.(b.numberOfChannels,e-a,sr)
      const fade=Math.round(.018*sr)
      if(clip)for(let c=0;c<b.numberOfChannels;c++){
        const samples=clip.getChannelData(c)
        samples.set(b.getChannelData(c).subarray(a,e))
        for(let i=0;i<fade;i++){
          const theta=(i+1)/fade*Math.PI/2
          const at=e-a-fade+i
          samples[at]=samples[at]*Math.cos(theta)+samples[l-a-fade+i]*Math.sin(theta)
        }
      }
      const base=clip?a:0
      this.free.set(id,{buffer:clip??b,start:(a-base)/sr,loop:(l-base)/sr,end:(e-base)/sr,brake:tail/sr,stop:stop/sr})
      for(let c=0;c<b.numberOfChannels;c++){
        const a=b.getChannelData(c)
        for(let i=0;i<n;i++){
          const theta=(i+1)/n*Math.PI/2
          a[end-n+i]=a[end-n+i]*Math.cos(theta)+a[loop-n+i]*Math.sin(theta)
        }
      }
      this.regions.set(id,{start:start/sr,loop:loop/sr,end:end/sr,brake:brake/sr,stop:stop/sr})
    }
    this.bank=b
  }
  private start(slot:number,id:PowerId,volume:number,balance:number,braking=false,loaded=true,join=false){
    const c=this.ctx,t=c.currentTime,r=(loaded?this.regions:this.free).get(id)!
    const node=c.createBufferSource(),gain=c.createGain(),pan=c.createStereoPanner()
    const voice:Voice={id,node,gain,pan,volume,balance,loaded}
    node.buffer=loaded||braking?this.bank!:this.free.get(id)!.buffer
    node.loop=!braking
    node.loopStart=r.loop
    node.loopEnd=r.end
    const rate=slot?[1,.961,1.036,.993][slot]:loaded?1:unloaded[id].rate
    node.playbackRate.setValueAtTime(rate,t)
    if(!braking&&!join&&id==='grinder'){
      node.playbackRate.setValueAtTime(.8,t)
      node.playbackRate.linearRampToValueAtTime(rate,t+.26)
    }
    pan.pan.value=balance
    gain.gain.setValueAtTime(0,t)
    gain.gain.linearRampToValueAtTime(volume,t+(braking?.022:join?.045:.008))
    node.connect(gain).connect(pan).connect(c.destination)
    this.active.add(voice)
    node.onended=()=>{
      node.disconnect();gain.disconnect();pan.disconnect();this.active.delete(voice)
    }
    if(braking){
      // The long first-person brake includes residual percussion. A crew
      // tool can already be stowed by this point, so give it a short stop.
      const seconds=slot?Math.min(.075,(r.stop-r.brake)/rate):(r.stop-r.brake)/rate
      gain.gain.setValueAtTime(volume,t+seconds-.033)
      gain.gain.linearRampToValueAtTime(0,t+seconds)
      node.start(t,r.brake)
      node.stop(t+seconds)
    }else{
      this.playing.set(slot,voice)
      node.start(t,join?r.loop:r.start)
    }
    return voice
  }
  private fade(voice:Voice){
    const t=this.ctx.currentTime,param=voice.gain.gain
    const value=param.value
    param.cancelScheduledValues(t)
    param.setValueAtTime(value,t)
    param.linearRampToValueAtTime(0,t+.032)
    voice.node.stop(t+.034)
  }
  private blend(voice:Voice,level:number){
    const param=voice.gain.gain,t=this.ctx.currentTime,value=param.value
    param.cancelScheduledValues(t)
    param.setValueAtTime(value,t)
    param.linearRampToValueAtTime(level,t+.045)
  }
  private set(slot:number,id:string,volume:number,balance=0,loaded=true){
    const old=this.playing.get(slot)
    if(old&&id===old.id){
      if(old.loaded!==loaded){
        // A grazing cut can toggle contact on consecutive frames. Retain at
        // most two playback heads and crossfade them without firing a brake
        // or repeating the attack when the bit meets or leaves the wall.
        this.blend(old,0)
        const next=old.other??this.start(slot,old.id,volume,balance,false,loaded,true)
        if(old.other)this.blend(next,volume)
        old.other=undefined
        next.other=old
        this.playing.set(slot,next)
        return
      }
      if(Math.abs(old.volume-volume)>.004){
        old.gain.gain.setTargetAtTime(volume,this.ctx.currentTime,.052)
        old.volume=volume
      }
      if(Math.abs(old.balance-balance)>.015){
        old.pan.pan.setTargetAtTime(balance,this.ctx.currentTime,.045)
        old.balance=balance
      }
      return
    }
    if(old){
      this.playing.delete(slot)
      this.fade(old)
      if(old.other)this.fade(old.other)
      this.start(slot,old.id,old.volume,old.balance,true,old.loaded)
    }
    if(power(id))this.start(slot,id,volume,balance,false,loaded)
  }
  update(id:string,listener?:Listener,crew?:Sources,loaded=true){
    if(!this.bank)return false
    this.set(0,id,power(id)?levels[id]*(loaded?1:unloaded[id].level):0,0,loaded)
    for(let i=0;i<3;i++){
      const target=crew?.hammerSource(i)
      if(!target||!listener){this.set(i+1,'',0);continue}
      const dx=target.x-listener.x,dz=target.z-listener.z,d=Math.hypot(dx,dz)
      const pan=(dx*Math.cos(listener.yaw)-dz*Math.sin(listener.yaw))/Math.max(.7,d)
      this.set(i+1,'hammer',.35/(1+.43*d),.83*pan)
    }
    return true
  }
  stop(){
    for(const voice of this.active)this.fade(voice)
    this.playing.clear()
    this.active.clear()
  }
}
