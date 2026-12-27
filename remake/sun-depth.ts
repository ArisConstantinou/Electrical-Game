import * as T from 'three'

type Caster={
  geometry:T.BufferGeometry,index:number,position:number,instances:number,seen:number,
  transform:T.Matrix4,movingUntil:number,combined?:T.Material[],bounds?:T.Box3
}

// The solid brick and joint sections cover one contiguous index range.
// PCF needs a single depth submission when both materials share its state.
function depthPair(o:T.Mesh){
  const m=o.material,g=o.geometry,[a,b]=g.groups
  if(!Array.isArray(m)||m.length!==2||o.customDepthMaterial||g.groups.length!==2||
     a.materialIndex!==0||b.materialIndex!==1||a.start!==0||b.start!==a.count||
     b.start+b.count!==Math.min(g.index?.count??0,g.drawRange.count))return
  if(m[0].side!==m[1].side||m[0].shadowSide!==m[1].shadowSide)return
  if(m.every(v=>v instanceof T.MeshStandardMaterial&&v.visible&&!v.wireframe&&
     !v.transparent&&v.allowOverride!==false&&!v.displacementMap&&!v.alphaMap&&!v.alphaTest&&
     !v.alphaToCoverage&&!v.clipShadows))return m
}

// Both backends must agree on when a wall stops being static. Changes to
// geometry, indices, placement or visibility invalidate the old silhouette.
export class SunCasters {
  protected readonly fixed=new Map<T.Mesh,Caster>()
  private settleAt=0
  protected roots:readonly T.Object3D[]=[]
  private firstWall=0
  private ladder?:T.Group
  protected valid=false
  private frame=0
  protected readonly invalidate=()=>{this.valid=false}
  private readonly viewVolume=new T.Frustum()
  private readonly clip=new T.Matrix4()
  protected updateVolume(camera:T.Camera){
    this.viewVolume.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),
      camera.coordinateSystem,camera.reversedDepth)
  }
  protected outsideView(o:T.Mesh){
    const stamp=this.fixed.get(o)
    if(!stamp?.bounds||!o.visible||o.children.length||!o.frustumCulled||o.geometry!==stamp.geometry||
        !o.matrixWorld.equals(stamp.transform)||this.viewVolume.intersectsBox(stamp.bounds))return false
    // The excavated face cluster can grow in the same buffer this frame.
    const position=o.geometry.attributes.position
    return stamp.position===('version' in position?position.version:position.data.version)&&
      stamp.index===(o.geometry.index?.version??0)
  }

  // The player's folding ladder is created after the site and persists
  // across plans. Its individual hinges use the same motion test as props.
  trackLadder(root:T.Group){
    this.ladder=root
  }
  setGeometry(site:T.Group,coat:T.Group,walls:readonly T.Group[],extra:T.Group[]=[]){
    this.firstWall=2+extra.length
    this.roots=[site,coat,...extra,...walls]
    this.fixed.clear()
    this.settleAt=0
    this.invalidate()
  }

  // Masonry replaces patch geometries and updates the intact section's
  // index buffer in place. Detect either change before rendering that frame.
  protected collect(){
    const seen=++this.frame,now=performance.now(),until=now+1500
    for(let i=this.ladder?.parent?-1:0;i<this.roots.length;i++){
      const root=i===-1?this.ladder!:this.roots[i]
      root.traverseVisible(o=>{
        if(!o.castShadow||!(o instanceof T.Mesh)||o instanceof T.SkinnedMesh)return
        // Only the two-material brick/joint sections are fixed on a wall.
        if(i>=this.firstWall&&!Array.isArray(o.material))return
        if(o instanceof T.InstancedMesh&&o.instanceMatrix.usage!==T.StaticDrawUsage)return
        const geometry=o.geometry,index=geometry.index?.version??0
        const attr=geometry.attributes.position
        const position='version' in attr?attr.version:attr.data.version
        const instances=o instanceof T.InstancedMesh?o.instanceMatrix.version:0
        const old=this.fixed.get(o)
        if(!old||old.geometry!==geometry||old.index!==index||old.position!==position||
           old.instances!==instances||!old.transform.equals(o.matrixWorld)){
          // Remove the previous silhouette once. The replacement and new
          // shards cast in the live pass for the entire burst of strikes.
          const movingUntil=old||this.settleAt||this.valid?until:0
          if(movingUntil)this.settleAt=until
          if(old&&!old.movingUntil)this.valid=false
          const transform=old?.transform??new T.Matrix4()
          // Thin wall sections and render skins have large bounding spheres.
          // Their static, world-space boxes give tighter conservative bounds.
          const skin=i===1||i>=this.firstWall
          const bounds=skin&&geometry.boundingBox&&!(o instanceof T.InstancedMesh)&&!(o instanceof T.BatchedMesh)
            ?geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).expandByScalar(.002):undefined
          this.fixed.set(o,{geometry,index,position,instances,seen,transform:transform.copy(o.matrixWorld),
            movingUntil,combined:i>=this.firstWall?depthPair(o):undefined,bounds})
        }else old.seen=seen
      })
    }
    for(const [object,stamp] of this.fixed){
      if(stamp.seen===seen)continue
      this.fixed.delete(object)
      if(!stamp.movingUntil)this.valid=false
    }
    // Let adjacent sections that the same cutter will enter join a pending
    // refresh. Never evict additional cached objects on a cache-hit frame.
    if(!this.valid&&this.settleAt){
      for(const [o,stamp] of this.fixed){
        if(!stamp.combined||stamp.movingUntil!==until||!o.parent)continue
        const box=stamp.geometry.boundingBox
        if(!box||box.isEmpty()||box.max.x-box.min.x>.45)continue
        for(const sibling of o.parent.children){
          const section=this.fixed.get(sibling as T.Mesh),other=section?.geometry.boundingBox
          if(!section?.combined||!other||other.max.x-other.min.x<.45)continue
          if(other.min.x<=box.max.x+.14&&other.max.x>=box.min.x-.14&&
             other.min.y<=box.max.y+.14&&other.max.y>=box.min.y-.14)section.movingUntil=until
        }
      }
    }
    // A natural refresh can absorb quiet tiles early. After work stops,
    // restore static-only performance with a single batched refresh.
    if(this.settleAt&&(!this.valid||now>=this.settleAt)){
      this.settleAt=0
      for(const stamp of this.fixed.values()){
        if(stamp.movingUntil&&stamp.movingUntil<=now){
          stamp.movingUntil=0
          this.valid=false
        }
        this.settleAt=Math.max(this.settleAt,stamp.movingUntil)
      }
    }
  }

}

// Three r185 stores PCF occlusion entirely in the light's depth attachment.
// Preserve that exact depth for the building. A normal shadow pass still
// rasterizes the rig, crew, tools, loose fragments and fittings every frame.
export class SunDepth extends SunCasters {
  private cache?:T.WebGLRenderTarget
  private readonly live:T.Object3D[]=[]
  private readonly paired:T.Mesh[]=[]
  private readonly outside:T.Mesh[]=[]
  private layers=-1
  private readonly direction=new T.Vector3()
  private readonly original:T.WebGLRenderer['shadowMap']['render']

  constructor(private renderer:T.WebGLRenderer,private scene:T.Scene,private sun:T.DirectionalLight){
    super()
    const shadows=renderer.shadowMap
    this.original=shadows.render
    shadows.render=this.render
    renderer.domElement.addEventListener('webglcontextrestored',this.invalidate)
  }

  drawView(camera:T.Camera){
    this.updateVolume(camera)
    for(const o of this.fixed.keys()){
      if(!this.outsideView(o))continue
      this.outside.push(o)
      o.visible=false
    }
    try{this.renderer.render(this.scene,camera)}finally{this.restoreView()}
  }
  private restoreView(){
    for(const o of this.outside)o.visible=true
    this.outside.length=0
  }
  private render:T.WebGLRenderer['shadowMap']['render']=(lights,scene,camera)=>{
    // Three has collected the main render list. The shadow camera and
    // the water reflection must still see every off-screen wall.
    this.restoreView()
    const {renderer,sun}=this,sm=renderer.shadowMap,shadow=sun.shadow
    if(scene!==this.scene||!lights.includes(sun)||!sm.enabled||!sm.autoUpdate||
       !shadow.autoUpdate||sm.type!==T.PCFShadowMap||renderer.getRenderTarget()||!this.roots.length){
      return this.original.call(sm,lights,scene,camera)
    }
    // The finished house also has a window spotlight. Its shadow pass must
    // see every caster, including the ones cached for the sun.
    const sunlight=lights.length===1?lights:[sun]
    const draw=(moving:boolean)=>{
      for(const [o,stamp] of this.fixed){
        if(stamp.combined&&moving===!!stamp.movingUntil){
          this.paired.push(o)
          o.material=stamp.combined[0]
        }
      }
      try{this.original.call(sm,sunlight,scene,camera)}finally{
        for(const o of this.paired)o.material=this.fixed.get(o)!.combined!
        this.paired.length=0
      }
    }
    this.collect()
    if(!this.direction.equals(sun.position)||this.layers!==camera.layers.mask||!shadow.map||
       this.cache?.width!==shadow.mapSize.x||shadow.needsUpdate)this.valid=false
    if(!this.valid){
      // Use Three's own depth materials, alpha tests, packing and culling.
      scene.traverseVisible(o=>{
        if(!o.castShadow)return
        const stamp=this.fixed.get(o as T.Mesh)
        if(!stamp||stamp.movingUntil){o.castShadow=false;this.live.push(o)}
      })
      // On an edit render straight into the existing static attachment:
      // otherwise the refresh would copy 4096² depth in both directions.
      const current=shadow.map
      const direct=current&&this.cache&&this.cache.width===shadow.mapSize.x&&
                   this.cache.height===shadow.mapSize.y&&current.width===this.cache.width&&current.height===this.cache.height
      if(direct)shadow.map=this.cache!
      try{draw(false)}finally{
        if(direct)shadow.map=current
        for(const o of this.live)o.castShadow=true
        this.live.length=0
      }
      const map=shadow.map
      if(!map?.depthTexture)return this.original.call(sm,lights,scene,camera)
      if(this.cache?.width!==map.width||this.cache.height!==map.height){
        this.cache?.dispose()
        this.cache=new T.WebGLRenderTarget(map.width,map.height,{
          format:T.RedFormat,depthTexture:new T.DepthTexture(map.width,map.height,T.UnsignedIntType)
        })
        renderer.initRenderTarget(this.cache)
      }
      if(!direct)renderer.copyTextureToTexture(map.depthTexture,this.cache.depthTexture!)
      this.direction.copy(sun.position)
      this.layers=camera.layers.mask
      this.valid=true
    }
    const cached=this.cache!.depthTexture!,update=shadow.updateMatrices
    // r185 calls updateMatrices after clearing the shadow target and before
    // submitting any casters. Blit depth here, then rebind the framebuffer
    // because copyTextureToTexture releases READ and DRAW bindings.
    shadow.updateMatrices=function(light){
      update.call(this,light)
      const map=this.map as T.WebGLRenderTarget
      renderer.copyTextureToTexture(cached,map.depthTexture!)
      renderer.setRenderTarget(map)
    }
    for(const [o,stamp] of this.fixed)if(!stamp.movingUntil)o.castShadow=false
    try{draw(true)}finally{
      for(const [o,stamp] of this.fixed)if(!stamp.movingUntil)o.castShadow=true
      shadow.updateMatrices=update
    }
    if(lights.length>1)this.original.call(sm,lights.filter(light=>light!==sun),scene,camera)
  }

  dispose(){
    if(this.renderer.shadowMap.render===this.render)this.renderer.shadowMap.render=this.original
    this.renderer.domElement.removeEventListener('webglcontextrestored',this.invalidate)
    this.cache?.dispose()
    this.fixed.clear()
  }
}
