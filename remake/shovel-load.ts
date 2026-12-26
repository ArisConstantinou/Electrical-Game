import * as T from 'three'

// Local metres from the cutting edge. Follow the same pressed surface as
// the scoop, including its cheeks, centre stiffener and stamped ribs.
function blade(u:number,t:number){
  const a=Math.abs(u),smooth=T.MathUtils.smoothstep
  const rear=smooth(t,.72,1)
  const x=u*(.106-.006*rear),z=t*.251+.008*a**6*(1-t)-.014*rear*a**8
  const y=(.008*u*u+.035*smooth(a,.80,1))*smooth(t,0,.30)+.012*rear
    +.025*smooth(t,.46,.86)*Math.exp(-((u/.18)**2))
    +.0038*Math.exp(-(((a-.49)/.076)**2))*smooth(t,.18,.4)*(1-rear)
  return {x,y,z}
}

export function shovelLoad():T.Group {
  const group=new T.Group()
  group.name='Shovel · sand load'
  let seed=2179
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  // Match the stockpile grain colour and size without a second canvas.
  const size=128,rgba=new Uint8ClampedArray(size*size*4)
  for(let i=0;i<rgba.length;i+=4){
    const grain=(random()+random()-1)*80
    rgba[i]=214+grain;rgba[i+1]=198+grain;rgba[i+2]=173+grain;rgba[i+3]=255
  }
  const grit=new T.DataTexture(new Uint8Array(rgba.buffer),size,size)
  grit.wrapS=grit.wrapT=T.RepeatWrapping
  grit.generateMipmaps=true
  grit.magFilter=T.LinearFilter
  grit.minFilter=T.LinearMipmapLinearFilter
  grit.colorSpace=T.SRGBColorSpace
  grit.needsUpdate=true
  const pos:number[]=[],uv:number[]=[],colour:number[]=[],index:number[]=[]
  const add=(x:number,y:number,z:number,shade:number)=>{
    pos.push(x,y,z);uv.push(x*6.2,z*6.2);colour.push(shade,shade,shade)
    return pos.length/3-1
  }
  const tau=Math.PI*2,steps=64,rings=22
  const footprint=(r:number,a:number)=>{
    const q=r*(1+.024*Math.sin(5*a)+.019*Math.sin(11*a+.75)+.012*Math.cos(17*a))
    return blade(.795*q*Math.cos(a)-.073*(1-r),.375+.307*q*Math.sin(a)+.045*(1-r))
  }
  for(let i=0;i<=rings;i++)for(let k=0;k<(i?steps:1);k++){
    const r=i/rings,a=tau*k/steps,{x,y,z}=footprint(r,a)
    const ridge=.003*Math.sin(87*x+26*z)+.002*Math.cos(164*z-51*x)
    const h=.053*(1-r**1.32)+Math.sin(Math.PI*r)*(ridge+.004*(random()-.5))
    const id=add(x,y+h-.00032,z,(.74+.26*random())*(1-.28*r))
    if(!i)continue
    const next=k===steps-1?id-k:id+1
    if(i===1)index.push(0,next,id)
    else index.push(id-steps,next,id,id-steps,next-steps,next)
  }
  // A scattering of coarse grains rests on the open steel beyond the toe
  // of the heap. Batch the grains into its single shadow-casting mesh.
  for(let i=0;i<62;i++){
    const a=tau*random(),{x,y,z}=footprint(1.015+.075*random(),a)
    if(z>.178||Math.abs(x)>.083)continue
    const r=.00055+.0014*random()**2
    const tip=add(x,y+1.23*r,z,.61+.45*random())
    for(let k=0;k<6;k++){
      const angle=a+tau*k/6
      const id=add(x+r*Math.cos(angle),y-.00022,z+r*.82*Math.sin(angle),.47+.28*random())
      index.push(tip,k===5?tip+1:id+1,id)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('color',new T.Float32BufferAttribute(colour,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(index);g.computeVertexNormals()
  const heap=new T.Mesh(g,new T.MeshStandardMaterial({
    color:0xffddaa,map:grit,bumpMap:grit,bumpScale:.0015,roughness:1,vertexColors:true
  }))
  heap.name='Sand · loose grains'
  heap.castShadow=heap.receiveShadow=true
  heap.raycast=()=>{}
  group.add(heap)
  return group
}
