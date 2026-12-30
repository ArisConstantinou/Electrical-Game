import {MotorSound} from './motor-sound'
import type {CrewOrders} from './crew-orders'

// The WAVs in public/assets/sfx are already crossfaded for looping.
const samples = {
  hammer: 'demo-hammer', drill: 'hammer-drill', spray: 'spray-can',
  mixer: 'concrete-mixer', tape: 'tape-measure',
}
type Sample = keyof typeof samples
type Voice = { source: AudioBufferSourceNode, gain: GainNode }
type Tool = [sample: Sample, volume: number, rate: number, filterHz?: number]
const tools = new Map<string, Tool>([
  ['hammer', ['hammer', .39, 1]],
  ['crewHammer', ['hammer', .12, .95, 2200]],
  ['drill', ['drill', .38, 1]],
  ['spray', ['spray', .22, 1]],
  ['hose', ['spray', .31, .68, 1450]],
])

// Short filtered impacts and scrapes. Each layer has its own decay and contact time.
type Layer = [hz: number, volume: number, duration: number, delay?: number]
const impacts = new Map<string, Layer[]>([
  ['brick', [[245,.52,.116],[1320,.21,.062],[3540,.09,.13,.021]]],
  ['pipes', [[630,.31,.16],[1020,.23,.12,.021],[1790,.15,.11,.053]]],
  ['coil', [[246,.3,.17],[820,.14,.12,.041]]],
  ['bag', [[114,.58,.21],[2240,.09,.1,.047],[2980,.064,.08,.092]]],
  ['step', [[155, .46, .11], [1650, .068, .13, .028]]],
  ['land', [[115, .82, .22], [920, .2, .18, .018]]],
  ['box', [[420, .34, .13], [1910, .16, .055, .04]]],
  ['level', [[2250, .15, .06], [1140, .1, .07, .045]]],
  ['tape', [[3800, .13, .27], [1170, .2, .07, .23]]],
  ['cutter', [[2710, .21, .075], [570, .4, .11, .047]]],
  ['spring', [[3150, .12, .17], [1620, .13, .16, .07]]],
  ['trowel', [[890, .24, .26], [3640, .08, .22, .04]]],
  ['shovel', [[370, .34, .36], [1780, .105, .33, .07]]],
  ['equip', [[540, .19, .14], [1860, .075, .05, .06]]],
  ['done', [[610, .33, .12], [2400, .14, .08, .086], [780, .2, .13, .1]]],
  ['crewCrumble', [[395, .064, .19], [1080, .036, .13, .04]]],
  ['mason', [[206,.078,.32],[1260,.036,.24],[3490,.023,.13,.009]]],
  ['crumble', [[450, .23, .21], [1250, .105, .17, .05], [2730, .05, .12, .13]]],
])

export class SiteSound {
  private on = true
  private ctx?: AudioContext
  private noise!: AudioBuffer
  private clips = new Map<string, AudioBuffer>()
  private voices = new Set<Voice>()
  private motors?: MotorSound
  private mixer?: Voice
  private motor?: Voice
  private tool = ''
  private scoop = 0
  private speech?: Voice
  private decoding = new Set<string>()
  private last = new Map<string, number>()

  get enabled() { return this.on }
  set enabled(value: boolean) {
    this.on = value
    if (!value) this.stop()
  }

  // Called directly from a gesture. Loading a clip never starts playback.
  unlock(): void {
    if (!this.on || typeof AudioContext === 'undefined') return
    if (!this.ctx) {
      try { this.ctx = new AudioContext() } catch { return }
      const ctx = this.ctx
      this.motors=new MotorSound(ctx)
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const data = this.noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      for (const [id, file] of Object.entries(samples)) {
        fetch(import.meta.env.BASE_URL + 'assets/sfx/' + file + '.wav')
          .then(response => response.arrayBuffer())
          .then(bytes => ctx.decodeAudioData(bytes))
          .then(clip => this.clips.set(id, clip))
          .catch(() => console.warn('Using filtered noise for ' + file))
      }
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
  }

  update(dt: number, activeTool: string, mixing=false, listener?:{x:number,z:number,yaw:number}, crew?:Pick<CrewOrders,'hammering'|'hammerSource'>, loaded=true): void {
    if (!this.on || !this.ctx) return
    if (this.ctx.state !== 'running') { this.stop(); return }
    if (activeTool === 'shovel') {
      this.scoop -= dt
      if (this.scoop <= 0) { this.effect('shovel'); this.scoop = .68 }
    } else this.scoop = 0

    // The drum and crew keep working while the player uses a different tool.
    const drum=this.clips.get('mixer')
    if(mixing&&drum&&!this.mixer)this.mixer=this.play(drum,.15,1)
    if(!mixing&&this.mixer){this.release(this.mixer);this.mixer=undefined}
    const ready=this.motors?.update(activeTool,listener,crew,loaded)
    if(ready&&(activeTool==='hammer'||activeTool==='drill'))activeTool=''
    if(!ready&&!activeTool&&crew?.hammering)activeTool='crewHammer'
    const config = tools.get(activeTool)
    const clip = config && (this.clips.get(config[0]) ?? this.noise)
    if (this.tool === activeTool && this.motor?.source.buffer === clip) return
    if (this.motor) this.release(this.motor)
    this.motor = undefined
    this.tool = activeTool
    if (config && clip) {
      const [, level, rate, filter] = config
      this.motor = clip === this.noise
        ? this.play(clip, .1, rate, filter ?? 850)
        : this.play(clip, level, rate, filter)
    }
  }

  // Use the site's audio session so spoken cues obey the same mute,
  // focus and gesture rules as the tools. Never queue a call for later.
  speak(id: string, encoded: string, rate: number): boolean {
    const ctx = this.ctx
    if (!this.on || !ctx || ctx.state !== 'running') return false
    const key = 'speech/' + id
    const clip = this.clips.get(key)
    if (!clip) {
      if (!this.decoding.has(key)) {
        this.decoding.add(key)
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
        void ctx.decodeAudioData(bytes.buffer).then(audio => this.clips.set(key, audio))
          .catch(() => console.warn('Cannot decode speech', id))
      }
      return false
    }
    this.hush()
    this.speech = this.play(clip, .82, rate, undefined, clip.duration / rate)
    return true
  }

  hush(): void {
    if (this.speech && this.voices.has(this.speech)) this.release(this.speech)
    this.speech = undefined
  }

  effect(id: string, strength=1): void {
    const layers = impacts.get(id)
    if (!this.on || this.ctx?.state !== 'running' || !layers) return
    const now = this.ctx.currentTime
    if (now - (this.last.get(id) ?? -1) < (id === 'step' ? .19 : .075)) return
    this.last.set(id, now)
    const tape = id === 'tape' && this.clips.get(id)
    if (tape) { this.play(tape, .66, 1, undefined, tape.duration); return }
    for (const [hz, volume, length, delay] of layers) {
      this.play(this.noise, volume*strength, 1, hz * (.9 + Math.random() * .2), length, delay)
    }
  }

  private play(buffer: AudioBuffer, volume: number, rate: number, hz?: number, length?: number, delay = 0): Voice {
    const ctx = this.ctx!
    const t = ctx.currentTime + delay
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = !length
    source.playbackRate.value = rate
    const gain = ctx.createGain()
    const voice = { source, gain }
    this.voices.add(voice)
    const filter = hz && ctx.createBiquadFilter()
    if (filter && hz) {
      filter.type = 'bandpass'
      filter.frequency.value = hz
      source.connect(filter).connect(gain)
    } else source.connect(gain)
    gain.connect(ctx.destination)
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(volume, t + (length ? .004 : .035))
    if (length && buffer === this.noise) gain.gain.exponentialRampToValueAtTime(.0001, t + length)
    source.onended = () => {
      this.voices.delete(voice)
      source.disconnect()
      if (filter) filter.disconnect()
      gain.disconnect()
    }
    source.start(t, length && buffer === this.noise ? Math.random() * .5 : 0)
    if (length) source.stop(t + length)
    return voice
  }

  private release(voice: Voice): void {
    const t = this.ctx!.currentTime
    const level = voice.gain.gain
    const current = level.value
    level.cancelScheduledValues(t)
    level.setValueAtTime(current, t)
    level.linearRampToValueAtTime(0, t + .035)
    voice.source.stop(t + .04)
    this.voices.delete(voice)
  }

  stop(): void {
    this.motors?.stop()
    this.speech = undefined
    this.mixer=undefined
    for (const voice of this.voices) this.release(voice)
    this.motor = undefined
    this.tool = ''
    this.scoop = 0
    this.last.clear()
  }
}
