import assert from 'node:assert/strict'
import * as T from 'three'
import {buildTool} from '../remake/tools'

// IK sockets and working ends are in metres from the wall contact point.
const v=(x:number,y:number,z:number)=>new T.Vector3(x,y,z)
const support=(angle:number,z:number,scale=1)=>v(Math.sin(angle)*.151*scale,-Math.cos(angle)*.151*scale,z)
const sockets={
  hammer:[v(0,-.065,.713),support(-.38,.409)],
  grinder:[v(.041,0,.30),v(.044,.128,.086)],
  drill:[v(0,-.086,.308)],
  driver:[v(0,-.086,.185)]
}

export function powerToolCases(){
  const doc=Object.getOwnPropertyDescriptor(globalThis,'document')
  const noop=()=>{}
  const ink={fillRect:noop,beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,fill:noop,fillText:noop}
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>ink})}})
    for(const [id,anchors] of Object.entries(sockets)){
      const {root,pack,action,end,right,left}=buildTool(id)
      const shoe=root.getObjectByName('FERRUM 18V · shoe')
      const cell=shoe?.getObjectByName('18V · removable battery')
      const latch=cell?.getObjectByName('Release catch')
      assert.ok(pack&&shoe&&cell&&latch,id+' needs a detachable pack and catch')
      const size=new T.Box3().setFromObject(cell,true).getSize(new T.Vector3())
      assert.ok(size.x>.075&&size.y>.05&&size.z>.05,id+' battery is missing its cell housing')
      root.traverse(o=>{
        assert.ok(!/power cord|cable|mains plug|trailing lead/i.test(o.name),id+' is cordless')
        if(!(o instanceof T.Mesh))return
        for(const key of ['position','normal','uv']){
          const values=o.geometry.getAttribute(key)?.array
          assert.ok(values?.length&&values.every(Number.isFinite),id+' invalid '+key)
        }
      })
      // Exercise the real kinematics including a strike, release and point swap.
      for(let i=0;i<4;i++){
        const use=i===1||i===2,pulse=+(i===2)
        action({tool:id,time:i/60,use,moving:0,crouch:0,pulse,charge:0,distance:.77,
          grounded:true,tilt:0,roll:.37,pointed:i>1},+use)
        const box=new T.Box3().setFromObject(root,true)
        assert.ok(box.min.y>-.26&&box.max.z<.77&&box.min.x>-.22&&box.max.x<.22,id+' trailing geometry')
        assert.ok(end.distanceTo(v(0,0,id==='hammer'&&i===1?.0015:0))<1e-6,id+' moved its working end')
        assert.ok(Math.abs(box.min.z-end.z)<.00015,id+' working edge lost contact')
        assert.equal(!!left,anchors.length===2,id+' wrong grip count')
        for(const [n,p] of anchors.entries()){
          const handle=n?left!:right
          assert.ok(handle.p.distanceTo(p)<1e-6&&Math.abs(handle.q.lengthSq()-1)<1e-6,id+' grip drift')
        }
      }
      const rest=cell.matrixWorld.clone(),fixed=shoe.matrixWorld.clone(),lock=latch.position.clone()
      pack(.5);root.updateMatrixWorld(true)
      assert.ok(latch.position.distanceTo(lock)>.001&&cell.position.z<-.01,id+' failed to unlatch')
      pack(1);root.updateMatrixWorld(true)
      assert.ok(cell.position.z<-.1&&cell.position.y<-.01&&cell.visible,id+' pack did not clear the rails')
      assert.ok(shoe.matrixWorld.equals(fixed),id+' detached the shoe')
      pack(0);root.updateMatrixWorld(true)
      assert.ok(cell.matrixWorld.equals(rest)&&latch.position.equals(lock),id+' pack failed to reseat')
    }
  }finally{
    if(doc)Object.defineProperty(globalThis,'document',doc)
    else Reflect.deleteProperty(globalThis,'document')
  }
  console.log('Four cordless 18V models passed working edge, grip, geometry, release and reseat checks.')
}

// Preserve independent starts, stereo placement and braking for simultaneous users.
export async function motorCases(){
  const {MotorSound}=await import('../remake/motor-sound')
  const {motors}=await import('../remake/motor-recordings')
  let bankBytes:Buffer|undefined
  const sources:Source[]=[]
  class Param{
    value=0
    setValueAtTime(v:number){this.value=v}
    linearRampToValueAtTime(v:number){this.value=v}
    setTargetAtTime(v:number){this.value=v}
    exponentialRampToValueAtTime(v:number){this.value=v}
    cancelScheduledValues(){}
  }
  class Link{
    connect(next:Link){return next}
    disconnect(){}
  }
  class Source extends Link{
    playbackRate=new Param()
    loop=false
    loopStart=0
    loopEnd=0
    startAt=0
    stopAt=Infinity
    start(_t:number,offset:number){this.startAt=offset}
    stop(t:number){this.stopAt=t}
  }
  const pans:Param[]=[]
  const ctx={
    currentTime:10,destination:new Link(),
    async decodeAudioData(bytes:ArrayBuffer){
      assert.ok(bytes.byteLength>10000)
      bankBytes??=Buffer.from(bytes)
      const pcm=new Float32Array(48000*13)
      return {sampleRate:48000,length:pcm.length,numberOfChannels:1,getChannelData:()=>pcm}
    },
    createBufferSource(){const node=new Source();sources.push(node);return node},
    createGain(){return Object.assign(new Link(),{gain:new Param()})},
    createStereoPanner(){const pan=new Param();pans.push(pan);return Object.assign(new Link(),{pan})}
  }
  const motor=new MotorSound(ctx as unknown as AudioContext)
  const listener={x:0,z:0,yaw:0}
  const workers={hammerSource:(i:number)=>({x:i-1,z:-1})}
  assert.equal(motor.update('grinder',listener,workers),false)
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(bankBytes?.equals(Buffer.from(motors,'base64')),'All motor audio bytes must match the source')
  assert.ok(motor.update('grinder',listener,workers))
  assert.equal(sources.length,4)
  assert.ok(pans[1].value<0&&pans[2].value===0&&pans[3].value>0)
  assert.equal(new Set(sources.map(n=>n.playbackRate.value)).size,4)
  for(const node of sources)assert.ok(node.loop&&node.startAt<node.loopStart&&node.loopStart<node.loopEnd)
  listener.yaw=Math.PI
  for(let i=0;i<60;i++)motor.update('grinder',listener,workers)
  assert.equal(sources.length,4,'a running motor restarted')
  assert.ok(pans[1].value>0&&pans[3].value<0)
  ctx.currentTime+=1
  motor.update('drill',listener,workers)
  assert.ok(!sources[4].loop&&sources[4].startAt>sources[0].loopEnd&&sources[5].loop)
  assert.ok(sources[0].stopAt<11.05&&sources[1].stopAt===Infinity)
  motor.update('driver',listener,workers)
  assert.equal(new Set([0,1,5,7].map(i=>sources[i].startAt)).size,4)
  motor.update('')
  assert.equal(sources.length,12)
  assert.ok(sources.slice(-3).every(n=>!n.loop&&n.stopAt<=ctx.currentTime+.08),'Stowed apprentice hammer still playing')
  assert.ok(sources.every(node=>Number.isFinite(node.stopAt)))
  motor.stop()
  assert.ok(sources.every(node=>node.stopAt<11.05))
  console.log('Four distinct motor cues, simultaneous player and three workers, pan, brake and pause passed.')

  // Exercise the same master switch used by the printed speaker and Settings.
  // The shifts keep running, so an update on the next frame must stay silent.
  const {SiteSound}=await import('../remake/sound')
  const oldContext=Object.getOwnPropertyDescriptor(globalThis,'AudioContext')
  const oldFetch=globalThis.fetch
  let opens=0
  try{
    Object.assign(ctx,{
      sampleRate:48000,state:'running',
      createBuffer:(_channels:number,n:number)=>({getChannelData:()=>new Float32Array(n)}),
      createBiquadFilter:()=>Object.assign(new Link(),{frequency:new Param()})
    })
    Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:function(){opens++;return ctx}})
    globalThis.fetch=async()=>new Response(new Uint8Array(12000))
    const site=new SiteSound()
    const crew=workers as unknown as Parameters<SiteSound['update']>[4]
    const advance=()=>site.update(.016,'drill',true,listener,crew)
    sources.length=0
    site.enabled=false
    site.unlock();advance();site.effect('brick')
    assert.equal(opens,0,'A game opened muted should not create an audio context')
    site.enabled=true
    site.unlock()
    await new Promise(resolve=>setImmediate(resolve))
    advance();site.effect('brick')
    assert.equal(sources.filter(n=>n.loop).length,5,'Player, mixer and three crew tools')
    assert.equal(sources.length,8,'Three impact layers')
    site.enabled=false
    assert.ok(sources.every(node=>node.stopAt<=ctx.currentTime+.041),'Every active or queued sound must stop on mute')
    for(let i=0;i<60;i++){advance();site.effect('brick')}
    assert.equal(sources.length,8,'No new sounds may start while muted')
    ctx.currentTime+=1
    site.enabled=true
    site.unlock()
    for(let i=0;i<60;i++)advance()
    assert.equal(opens,1,'Resume the same context')
    assert.equal(sources.length,13,'Resume only loops still needed, once each')
    site.enabled=false
    assert.ok(sources.every(node=>node.stopAt<=ctx.currentTime+.041))
    console.log('Clipboard mute silenced the player, three apprentices, mixer and impacts without replay.')
  }finally{
    globalThis.fetch=oldFetch
    if(oldContext)Object.defineProperty(globalThis,'AudioContext',oldContext)
    else Reflect.deleteProperty(globalThis,'AudioContext')
  }
}
