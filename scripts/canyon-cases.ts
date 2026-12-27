import assert from 'node:assert/strict'
import * as T from 'three'
import {CanyonLook} from '../remake/canyon'

// Exercise the real pass orchestration without a GPU or a second game loop.
export function canyonCases(){
  const look=new CanyonLook()
  const size=new T.Vector2(2048,1152)
  let target:T.WebGLRenderTarget|null=null,copies=0,draws=0,fail=false
  const frames=new Set<T.FramebufferTexture>(),disposed=new Set<T.FramebufferTexture>()
  const surface={
    autoClear:true,info:{autoReset:true},
    getRenderTarget:()=>target,
    setRenderTarget:(t:T.WebGLRenderTarget|null)=>{target=t},
    getDrawingBufferSize:(v:T.Vector2)=>v.copy(size),
    copyFramebufferToTexture(t:T.FramebufferTexture){
      ++copies
      assert.equal(t.image.width,size.x)
      assert.equal(t.image.height,size.y)
      if(!frames.has(t))t.addEventListener('dispose',()=>disposed.add(t))
      frames.add(t)
    },
    render(scene:T.Scene){
      ++draws
      assert.equal(this.autoClear,false)
      assert.equal(this.info.autoReset,false)
      const m=(scene.children[0] as T.Mesh<T.PlaneGeometry,T.ShaderMaterial>).material
      assert.equal(m.depthWrite,false)
      assert.equal(m.depthTest,false)
      if(target){
        assert(target.width<=480&&target.height<=480)
        if(m.fragmentShader.includes('texture2D(field,'))assert.notEqual(m.uniforms.field.value,target.texture)
      }
      if(fail)throw Error('interrupted pass')
    }
  }
  const draw=()=>look.draw(surface as unknown as T.WebGLRenderer)
  const restored=()=>{
    assert.equal(target,null)
    assert.equal(surface.autoClear,true)
    assert.equal(surface.info.autoReset,true)
  }
  draw()
  assert.equal(copies,0)
  look.strength=1
  target=new T.WebGLRenderTarget(1,1)
  draw()
  assert.equal(copies,0,'skip reflection and shadow targets')
  target.dispose()
  target=null
  draw()
  restored()
  assert.equal(draws,4)
  look.strength=.48
  draw()
  assert.equal(frames.size,1,'slider edits reuse the same screen texture')
  size.set(360,780)
  draw()
  assert.equal(frames.size,2)
  assert.equal(disposed.size,1)
  fail=true
  assert.throws(draw,/interrupted pass/)
  restored()
  look.strength=0
  draw()
  assert.equal(copies,4)
  assert.equal(disposed.size,2,'Original releases the post-process targets')
  console.log('Canyon: disabled bypass, reflection isolation, native size, reuse, resize, state recovery and release')
}
