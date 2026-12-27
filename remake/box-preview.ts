import * as T from 'three'
import {NodeMaterial,type Node} from 'three/webgpu'
import {cameraProjectionMatrix,modelViewMatrix,normalViewGeometry,positionGeometry,uniform,varying,vec2,wgslFn} from 'three/tsl'
import {usingWebGPU} from './graphics'
import type { Aim } from './world'

function nodeOutline(){
  const project=wgslFn<[Node,Node,Node,Node]>(`
    fn previewPosition(point:vec3f,normal:vec3f,modelView:mat4x4f,projection:mat4x4f)->vec4f{
      var eye=modelView*vec4f(point,1.);
      let projected=projection*eye;
      eye.z+=min(.047/max(.4,abs(normal.z)),-.45*eye.z);
      let front=projection*eye;
      return vec4f(projected.xy,front.z*projected.w/front.w,projected.w);
    }`)
  const outline=wgslFn<[Node,Node,Node,Node]>(`
    fn previewInk(point:vec2f,halfWidth:f32,fits:bool,obstruction:vec2f)->vec4f{
      let p=abs(point);
      let q=p-vec2f(halfWidth-5.,32.);
      let border=length(max(q,vec2f(0.)))+min(max(q.x,q.y),0.)-5.;
      var dx=abs(p.x-14.);
      if(halfWidth>40.){dx=min(dx,abs(p.x-48.));}
      let top=length(vec2f(dx,p.y-37.));
      let side=length(vec2f(p.x-halfWidth,p.y-17.));
      let edge=max(border,3.1-min(top,side));
      let corner=smoothstep(-8.,-5.,min(q.x,q.y));
      let pixel=max(.08,.58*max(fwidth(point.x),fwidth(point.y)));
      let stroke=abs(edge)-max(.58+.53*corner,.78*pixel);
      let d=abs(point-obstruction);
      let marker=length(d);
      let ring=abs(marker-4.7)-.72;
      let crossMark=max(abs(d.x-d.y)*.707-.62,marker-2.85);
      let line=min(stroke,min(ring,crossMark));
      let halo=max(.65,pixel);
      let alpha=1.-smoothstep(halo-pixel,halo+pixel,line);
      if(alpha<.001){discard;}
      var ink=select(vec3f(1.,.51,.068),vec3f(.092,.92,.38),fits);
      if(marker<5.7){ink=vec3f(1.,.24,.043);}
      let color=mix(ink,vec3f(.023,.026,.029),smoothstep(-pixel,pixel,line));
      return vec4f(color,alpha*max(.83+.16*corner,1.-smoothstep(5.,7.,marker)));
    }`)
  const mat=new NodeMaterial()
  mat.transparent=true
  mat.depthWrite=mat.toneMapped=mat.fog=false
  const halfWidth=uniform(37),fits=uniform(false),obstruction=uniform(new T.Vector2(1000,1000))
  const point=varying(positionGeometry.xy.mul(vec2(halfWidth.mul(2).add(26),100)))
  mat.vertexNode=project(positionGeometry,normalViewGeometry,modelViewMatrix,cameraProjectionMatrix)
  mat.fragmentNode=outline(point,halfWidth,fits,obstruction)
  return Object.assign(mat,{uniforms:{halfWidth,fits,obstruction}})
}

// One transparent pass. Dimensions in the fragment shader are millimetres
// in the wall plane, including the 5 mm corner radius of the actual case.
function makeOutline() {
  const material = usingWebGPU()?nodeOutline():new T.ShaderMaterial({
    transparent:true, depthWrite:false, toneMapped:false,
    uniforms:{
      halfWidth:{value:37},
      fits:{value:false},
      obstruction:{value:new T.Vector2(1000,1000)}
    },
    vertexShader:`
      uniform float halfWidth;
      varying vec2 point;
      void main() {
        point = position.xy * vec2(2. * halfWidth + 26., 100.);
        vec4 eye = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * eye;
        // Keep the outline projected on the mouth while testing just in
        // front of raised brick and render. Nearer hands can still hide it.
        float facing = abs((normalMatrix * normal).z);
        eye.z += min(.047 / max(.4, facing), -.45 * eye.z);
        vec4 test = projectionMatrix * eye;
        gl_Position.z = test.z * gl_Position.w / test.w;
      }
    `,
    fragmentShader:`
      uniform float halfWidth;
      uniform bool fits;
      uniform vec2 obstruction;
      varying vec2 point;
      void main() {
        vec2 p = abs(point);
        vec2 q = p - vec2(halfWidth - 5., 32.);
        float edge = length(max(q,0.)) + min(max(q.x,q.y),0.) - 5.;
        // Shallow, inward scallops show the knockout centres on every side.
        float dx = abs(p.x - 14.);
        if (halfWidth > 40.) dx = min(dx, abs(p.x - 48.));
        float top = length(vec2(dx,p.y - 37.));
        float side = length(vec2(p.x - halfWidth,p.y - 17.));
        edge = max(edge, 3.1 - min(top,side));
        float corner = smoothstep(-8.,-5.,min(q.x,q.y));
        float pixel = max(.08,.58 * max(fwidth(point.x),fwidth(point.y)));
        float stroke = abs(edge) - max(.58 + .53 * corner, .78 * pixel);
        vec2 d = abs(point - obstruction);
        float marker = length(d);
        float ring = abs(marker - 4.7) - .72;
        float crossMark = max(abs(d.x - d.y) * .707 - .62, marker - 2.85);
        float line = min(stroke,min(ring,crossMark));
        float halo = max(.65,pixel);
        float alpha = 1. - smoothstep(halo-pixel,halo+pixel,line);
        if (alpha < .001) discard;
        vec3 ink = fits ? vec3(.092,.92,.38) : vec3(1.,.51,.068);
        if (marker < 5.7) ink = vec3(1.,.24,.043);
        vec3 color = mix(ink,vec3(.023,.026,.029),smoothstep(-pixel,pixel,line));
        gl_FragColor = vec4(color,alpha * max(.83+.16*corner,1.-smoothstep(5.,7.,marker)));
        #include <colorspace_fragment>
      }
    `
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(1,1),material)
  mesh.name = 'Box placement · knockout centres'
  mesh.raycast = ()=>{}
  mesh.renderOrder = 16
  return mesh
}

export class BoxPreview {
  private mesh?: ReturnType<typeof makeOutline>

  prepare() {
    if (!this.mesh) {
      const mesh = this.mesh = makeOutline()
      // World.load disposes any children still attached to the outgoing wall.
      // Release that tree without editing its child list during traversal.
      mesh.material.addEventListener('dispose',()=>{ if (this.mesh===mesh) this.mesh=undefined })
    }
    return this.mesh
  }

  // hit.local.xy is already projected to the wall mouth by the aiming code.
  // Obstructions use the same wall-local coordinates on either face.
  update(hit:Aim|null,gang:1|2,ok:boolean,problem?:{x:number,y:number}):void {
    if (!hit) {
      this.mesh?.removeFromParent()
      return
    }
    const mesh = this.prepare(), uniforms = mesh.material.uniforms
    const {wall,local,back} = hit
    if (mesh.parent !== wall.root) wall.root.add(mesh)
    const half = gang===2 ? 72 : 37
    mesh.scale.set((half*2+26)*.001,.1,1)
    mesh.position.set(local.x,local.y,back ? -wall.spec.depth : 0)
    mesh.rotation.y = back ? Math.PI : 0
    uniforms.halfWidth.value = half
    uniforms.fits.value = ok
    const mark:T.Vector2 = uniforms.obstruction.value
    if (!ok && problem) mark.set((problem.x-local.x)*(back ? -1000 : 1000),(problem.y-local.y)*1000)
    else mark.set(1000,1000)
  }

  dispose():void {
    const mesh=this.mesh
    if (!mesh) return
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}
