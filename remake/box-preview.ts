import * as T from 'three'
import type { Aim } from './world'

// One transparent pass. Dimensions in the fragment shader are millimetres
// in the wall plane, including the 5 mm corner radius of the actual case.
function makeOutline() {
  const material = new T.ShaderMaterial({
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

  // hit.local.xy is already projected to the wall mouth by the aiming code.
  // Obstructions use the same wall-local coordinates on either face.
  update(hit:Aim|null,gang:1|2,ok:boolean,problem?:{x:number,y:number}):void {
    if (!hit) {
      this.mesh?.removeFromParent()
      return
    }
    if (!this.mesh) {
      const mesh = this.mesh = makeOutline()
      // World.load disposes any children still attached to the outgoing wall.
      // Release that tree without editing its child list during traversal.
      mesh.material.addEventListener('dispose',()=>{ if (this.mesh===mesh) this.mesh=undefined })
    }
    const mesh = this.mesh, uniforms = mesh.material.uniforms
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
