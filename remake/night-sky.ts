import * as T from 'three'

// A camera-centred sky overlay shared by WebGL and WebGPU. The planet's
// moving shadow light, moon and stellar axis all use the same local sky.
export class NightSky {
  readonly root=new T.Group()
  private dusk=new T.Mesh(new T.SphereGeometry(338,96,44,0,Math.PI*2,0,Math.PI*.57),new T.MeshBasicMaterial({
    side:T.BackSide,vertexColors:true,transparent:true,fog:false,depthWrite:false
  }))
  private disc=new T.Mesh(new T.PlaneGeometry(72,72),new T.MeshBasicMaterial({
    transparent:true,depthWrite:false,fog:false,blending:T.AdditiveBlending
  }))
  private dome=new T.Mesh(new T.SphereGeometry(336,48,48),new T.MeshBasicMaterial({
    side:T.BackSide,vertexColors:true,transparent:true,fog:false,depthWrite:false
  }))
  private stars=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({
    vertexColors:true,side:T.DoubleSide,transparent:true,fog:false,depthWrite:false,blending:T.AdditiveBlending
  }))
  private moon=new T.Mesh(new T.PlaneGeometry(33,33),new T.MeshBasicMaterial({
    transparent:true,depthWrite:false,fog:false,blending:T.AdditiveBlending
  }))
  private axis=new T.Vector3(0,Math.cos(55*Math.PI/180),-Math.sin(55*Math.PI/180))
  constructor(){
    const ring=this.dusk.geometry
    ring.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(ring.attributes.position.count*3),3))
    const glare=new Uint8Array(256*256*4)
    for(let i=0;i<256*256;i++){
      const radius=Math.hypot((i%256)-127.5,Math.floor(i/256)-127.5)
      const core=1-T.MathUtils.smoothstep(radius,10,11.5)
      const outer=.095*Math.exp(-radius/27)+.14*Math.exp(-radius/9)
      glare.set([255,234,167,Math.min(255,255*(core+outer))],i*4)
    }
    const solar=new T.DataTexture(glare,256,256)
    solar.generateMipmaps=true;solar.magFilter=T.LinearFilter;solar.minFilter=T.LinearMipmapLinearFilter;solar.needsUpdate=true
    this.disc.material.map=solar
    this.disc.material.color.multiplyScalar(5)
    const dome=this.dome.geometry,position=dome.attributes.position
    const colors=new T.Float32BufferAttribute(new Float32Array(position.count*3),3)
    const zenith=new T.Color(0x101a39),horizon=new T.Color(0x486684),c=new T.Color()
    for(let i=0;i<position.count;i++){
      const y=Math.max(0,position.getY(i)/336)
      c.copy(zenith).lerp(horizon,Math.exp(-y*5))
      colors.setXYZ(i,c.r,c.g,c.b)
    }
    dome.setAttribute('color',colors)
    let seed=12784
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    const points:number[]=[],tints:number[]=[],indices:number[]=[]
    const n=new T.Vector3(),u=n.clone(),v=n.clone(),p=n.clone()
    // Taper each star to the edge of its own tiny patch. The far depth
    // test, rather than a screen-space overlay, hides them behind hills.
    for(let i=0;i<4200;i++){
      n.setFromSphericalCoords(1,Math.acos(2*random()-1),2*Math.PI*random())
      u.set(n.z,0,-n.x).normalize()
      v.crossVectors(n,u)
      const size=.21+.44*random()**3,brightness=.44+2.9*random()**6
      c.set(0xbad9ff).lerp(new T.Color(0xffe6c1),random()).multiplyScalar(brightness)
      const k=points.length/3
      n.multiplyScalar(330)
      points.push(n.x,n.y,n.z);tints.push(c.r,c.g,c.b)
      for(let j=0;j<4;j++){
        p.copy(n).addScaledVector(u,size*Math.cos(j*Math.PI/2)).addScaledVector(v,size*Math.sin(j*Math.PI/2))
        points.push(p.x,p.y,p.z);tints.push(0,0,0)
        indices.push(k,k+j+1,k+(j+1)%4+1)
      }
    }
    this.stars.geometry.setAttribute('position',new T.Float32BufferAttribute(points,3))
    this.stars.geometry.setAttribute('color',new T.Float32BufferAttribute(tints,3))
    this.stars.geometry.setIndex(indices)
    const size=256,data=new Uint8Array(size*size*4)
    for(let j=0;j<size;j++)for(let i=0;i<size;i++){
      const x=(i+.5-size/2)/27,y=(j+.5-size/2)/27,r=Math.hypot(x,y)
      const sea=Math.sin(6*x+2*y)+Math.sin(7*y-5*x)+Math.sin(12*x+18*y)+Math.sin(25*y)+random()
      const light=r<=1?(.81+.17*Math.sqrt(1-r*r))*(sea<-.5?.7:.95+.04*random()):.17*Math.exp((1-r)*1.32)
      data.set([215*light,230*light,255*light,255],4*(i+j*size))
    }
    const map=new T.DataTexture(data,size,size)
    map.generateMipmaps=true
    map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true
    this.moon.material.map=map
    this.moon.material.color.multiplyScalar(2.4)
    this.root.name='Twilight · moon and stars'
    this.root.add(this.dusk,this.disc,this.dome,this.stars,this.moon)
    this.root.children.forEach((m,i)=>{m.raycast=()=>{};m.renderOrder=-50+i;m.frustumCulled=false})
    this.root.visible=false
  }
  set(hour:number,dir:T.Vector3,amount:number){
    const {smoothstep}=T.MathUtils
    const light=smoothstep(dir.y,-.145,.105),glow=1-smoothstep(dir.y,.14,.465)
    this.root.visible=amount>0||glow>0
    this.dusk.visible=glow>0&&amount<1
    this.disc.visible=dir.y>-.011&&glow>0
    this.dome.visible=this.stars.visible=this.moon.visible=amount>0
    // At low angles, tint the horizon in the direction of the sun. The
    // last warm strip outlives direct sunlight, fading into the blue hour.
    if(this.dusk.visible){
      this.dusk.rotation.y=Math.atan2(dir.x,dir.z)
      this.dusk.material.opacity=glow*(.94-.22*light)
      const {color,position}=this.dusk.geometry.attributes
      const zenith=new T.Color(0x152642).lerp(new T.Color(0x447bb0),light)
      const far=new T.Color(0x495582).lerp(new T.Color(0xd0a6a4),light)
      const rim=new T.Color(0x80405f).lerp(new T.Color(0xff9f58),smoothstep(dir.y,-.14,.005))
      const q=new T.Color()
      for(let i=0;i<position.count;i++){
        const y=position.getY(i)/338,z=position.getZ(i)/338
        const height=Math.max(0,y),facing=Math.max(0,z),horizon=Math.exp(-height*4.6)
        const disc=Math.max(0,z*Math.sqrt(1-dir.y**2)+dir.y*y)
        const amber=Math.exp((disc-1)*7)*light
        q.copy(zenith).lerp(far,horizon).lerp(rim,horizon*(.35+.64*facing))
        q.r+=amber*.95;q.g+=amber*.27;q.b+=amber*.031
        color.setXYZ(i,q.r,q.g,q.b)
      }
      color.needsUpdate=true
      this.disc.position.copy(dir).multiplyScalar(335)
      this.disc.quaternion.setFromUnitVectors(new T.Vector3(0,0,-1),dir)
      this.disc.material.opacity=glow
    }
    this.dome.material.opacity=amount
    this.stars.material.opacity=amount*amount
    this.stars.quaternion.setFromAxisAngle(this.axis,-hour*Math.PI/12)
    this.moon.material.opacity=amount
    this.moon.position.copy(dir).multiplyScalar(-324)
    this.moon.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),dir)
  }
  // The reflection probe has its own camera at the origin. Share all
  // geometry and materials. The direct lunar highlight belongs to the light.
  syncProbe(group:T.Group){
    group.visible=this.root.visible
    for(const [i,src] of [this.dusk,this.dome,this.stars].entries()){
      group.children[i].visible=src.visible
      group.children[i].quaternion.copy(src.quaternion)
    }
  }
  reflected(){
    const group=new T.Group()
    group.add(this.dusk.clone(),this.dome.clone(),this.stars.clone())
    this.syncProbe(group)
    return group
  }
}
