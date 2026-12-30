import {finishes} from './surface'
import * as T from 'three'
import {clamp, type Outlet, widthOf} from './plan'


export type DepthReader=(x:number,y:number)=>number
const {min,max,abs,hypot,floor}=Math
function salt(x:number,y:number,k:number){
  let n=Math.imul(x,0x1f123bb5)^Math.imul(y,0x68bc21eb)^k
  n=Math.imul(n^(n>>>16),0x7feb352d)
  n=Math.imul(n^(n>>>15),0x846ca68b)
  return ((n^(n>>>16))>>>0)/4294967296
}
const ease=(t:number)=>t*t*(3-2*t)
function field(x:number,y:number,k:number){
  const u=floor(x),v=floor(y),s=ease(x-u),t=ease(y-v)
  const a=salt(u,v,k)*(1-s)+salt(u+1,v,k)*s
  const b=salt(u,v+1,k)*(1-s)+salt(u+1,v+1,k)*s
  return 2*((1-t)*a+t*b)-1
}

// Sand colour and pores in physical units. Sampling object space avoids
// elongated UVs on steep edges, the sides of the cut and at the corners.
export function sandFinish(material:T.MeshStandardMaterial){
  finishes.set(material,{kind:'sand'})
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 aggregateP;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n aggregateP=position*1000.;')
    shader.fragmentShader=`
      varying vec3 aggregateP;
      float sandHash(vec3 p){
        vec3 a=fract(p*vec3(.1031,.11369,.13787));
        a+=dot(a,a.yxz+19.19);
        return fract((a.x+a.y)*a.z);
      }
    `+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 p=aggregateP;
      float d=max(length(dFdx(p)),length(dFdy(p)));
      float fleck=sandHash(floor(p*1.6));
      float fine=sandHash(floor(p*4.2));
      float shade=1.+(.5-fine)*.32*(1.-smoothstep(.20,.84,d));
      shade+=((fleck-.5)*.38-.31*step(.946,fleck))*(1.-smoothstep(.5,1.9,d));
      diffuseColor.rgb*=max(.15,shade);
    `)
  }
}

// Sample a solid in XYZ. Surface nets place one vertex on the local
// crossing of each cell. The upper return is part of the same volume as
// the face. No perimeter vertex is pulled back down a long extrusion.
function net(d:Float32Array,nx:number,ny:number,nz:number,dx:number,seed:number,zMin=-42){
  const plane=nx*ny,axes=[1,nx,plane],ids=new Int32Array(d.length)
  const pos:number[]=[],tint:number[]=[],faces:number[]=[]
  const corner=[0,1,nx,nx+1,plane,plane+1,plane+nx,plane+nx+1]
  const edges:number[]=[]
  for(let a=0;a<8;a++)for(const b of [1,2,4])if(!(a&b))edges.push(a,a|b)
  for(let k=0;k<nz-1;k++)for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
    const q=i+nx*j+plane*k
    let mask=0
    for(let b=0;b<8;b++)if(d[q+corner[b]]>0)mask|=1<<b
    if(mask===0||mask===255)continue
    let x=0,y=0,z=0,n=0
    for(let a=0;a<edges.length;a+=2){
      const u=edges[a],v=edges[a+1]
      if(((mask>>u)&1)===((mask>>v)&1))continue
      const l=d[q+corner[u]],r=d[q+corner[v]],t=l/(l-r)
      x+=(u&1)+((u^v)===1?t:0)
      y+=((u>>1)&1)+((u^v)===2?t:0)
      z+=((u>>2)&1)+((u^v)===4?t:0)
      n++
    }
    const a=ids[q]=pos.length/3
    x=(i+x/n-(nx-1)/2)*dx
    y=(j+y/n-(ny-1)/2)*dx
    z=(k+z/n)*dx+zMin
    const noise=field((x+.48*z)/9,(y-.81*z)/9,seed+82)
    const fine=field((y-.7*z)/3.3,(x+.6*z)/3.3,seed+74)
    const ao=clamp(1+z*.014,.46,1)
    const shade=(.885+noise*.078+fine*.075+.12*(salt(i+4*k,j,seed)-.5))*ao
    pos.push(.001*x,.001*y,.001*z)
    tint.push(shade,shade*.992,shade*.966)
    if(i===0||j===0||k===0)continue
    for(let axis=0;axis<3;axis++){
      if((d[q]>0)===(d[q+axes[axis]]>0))continue
      const u=axes[(axis+1)%3],v=axes[(axis+2)%3]
      const b=ids[q-u],c=ids[q-u-v],e=ids[q-v]
      if(d[q]>0)faces.push(a,b,c,a,c,e)
      else faces.push(a,e,c,a,c,b)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(tint,3))
  geo.setIndex(faces);geo.computeVertexNormals()
  return geo
}

const rounded=(a:number,b:number,r:number)=>{
  const k=max(r-abs(a-b),0)
  return min(a,b)-.25*k*k/r
}

export function bedding(o:Outlet,read:DepthReader,ports:readonly string[]=['T14'],coupled=0){
  const h=widthOf(o)*500,seed=1337+Math.round(o.x*244+o.y*511+o.wall*917)
  // The case and knockout labels are in the same local frame, including
  // when the whole assembly is rotated onto the rear face.
  const entries=ports.map(key=>({
    side:key[0]==='L'||key[0]==='R',
    sign:key[0]==='L'||key[0]==='B'?-1:1,
    offset:Number(key.slice(1))
  }))
  const dx=1.6,nx=Math.ceil((h+61)/dx),ny=Math.ceil(94/dx)
  const cols=nx*2+1,rows=ny*2+1,n=cols*rows
  const gaps=new Float32Array(n),distance=new Float32Array(n)

  // Trace the void in a local neighbourhood. Include the fractured edges
  // but leave connected knockout throats clear.
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const x=(i-nx)*dx,y=(j-ny)*dx,k=j*cols+i
    const u=abs(x)-h+4,v=abs(y)-33
    const r=distance[k]=hypot(max(u,0),max(v,0))+min(0,max(u,v))-4
    if(r< -3||r>55)continue
    const d=read(o.x+x*.001,o.y+y*.001)*1000
    const depth=clamp((d-1)/13,0,1)
    gaps[k]=depth*clamp((52-r)/13,0,1)
  }
  // Aggregate several adjacent samples to avoid tracing individual voxels.
  const blur=new Float32Array(n)
  for(let pass=0;pass<4;pass++){
    for(let j=1;j<rows-1;j++)for(let i=1;i<cols-1;i++){
      const k=j*cols+i
      blur[k]=.36*gaps[k]+.16*(gaps[k-1]+gaps[k+1]+gaps[k-cols]+gaps[k+cols])
    }
    gaps.set(blur)
  }
  const nz=Math.ceil(52/dx)+1,density=new Float32Array(n*nz)
  density.fill(-24)
  for(let j=1;j<rows-1;j++)for(let i=1;i<cols-1;i++){
    const k=j*cols+i,x=(i-nx)*dx,y=(j-ny)*dx,r=distance[k]
    if(r < -4||r>54)continue
    // Share the 16 mm joint. The next case needs an open front, and the
    // paired collars displace mortar below the thin trowelled skin.
    const shared=!!(coupled&(x<0?1:2))
    if(shared&&abs(x)>h+9)continue
    const g=field(x/15,y/13,seed),grit=field(x/4,y/4,seed+7)
    const scatter=3*g+1.6*grit
    const irregular=16+4.4*field(x/29,y/26,seed+12)+scatter
    const packed=clamp((gaps[k]-.025)*5,0,1)
    const edge=max(irregular-r,(packed-.5)*16+scatter*.65)
    const sweep=x*.23+y+g*.5
    const drag=field(x/36,sweep/5,seed+44)*.69+field(x/17,sweep/2.5,seed+54)*.28
    const lip=clamp((3.5-r)/3.5,0,1)
    const face=1+1.7*field(x/21,y/19,seed+3)+drag+.48*grit-.91*lip
    const crown=64+6*field(x/17,3.8,seed+16)
    // On paired entries retain the small skin in front of both tubes.
    // A front-to-back rectangular cut leaves three square mortar teeth.
    let channel=50,paired=50,depthAllowance=0
    for(const entry of entries){
      const outward=entry.sign*(entry.side?x:y)-(entry.side?h:37)
      if(outward<=-4)continue
      const lateral=abs((entry.side?y:x)-entry.offset)
      if(!entry.side&&entries.length>1){
        if(lateral<paired){paired=lateral;depthAllowance=clamp((outward-16)/8,0,3.8)}
      }else channel=min(channel,lateral-11.1-max(0,outward-17)*.11)
    }
    for(let layer=1;layer<nz-1;layer++){
      const z=layer*dx-42
      // The pore field changes across all three axes. The backing contracts
      // towards the casing as the trowelled lip curls around the rough cut.
      const u=x+.46*z,v=y+.61*z
      const grain=field(u/3.3,v/3.8,seed+17)
      const lump=field((x-.53*z)/10,(y+.85*z)/9,seed+81)
      const p=salt(i+layer*11,j+7*layer,seed+91)
      const rough=grain*.66+.47*(p-.5)-(p<.022?.73:0)
      const depth=max(0,-z)
      const shoulder=crown-y+.26*z+3.1*lump+rough
      const side=edge-depth*.16+1.86*lump+rough
      const top=rounded(side,shoulder,7)
      const solid=rounded(rounded(face-z+rough*.52,top,9),z+34+2*lump,6)
      const hole=paired<21?min(channel,hypot(paired,z+18.5)-11.3-depthAllowance):channel
      const collar=shared&&abs(x)>h-2?hypot(abs(y)-17,z+18.5)-10.5:50
      const throat=rounded(solid,min(hole,collar)+.38*grain,4)
      density[k+layer*n]=rounded(throat,r+.46,2.2)
    }
  }
  const geo=net(density,cols,rows,nz,dx,seed)
  const mat=new T.MeshStandardMaterial({color:0x9b9386,vertexColors:true,
    roughness:.86,side:T.DoubleSide})
  sandFinish(mat)
  const bed=new T.Mesh(geo,mat)
  bed.name='Hand-packed mortar · surveyed wall void'
  bed.castShadow=bed.receiveShadow=true
  return bed
}

// The skin is sampled from the actual chisel cut. The underside wraps
// around circular gland bores at their real depth, not six full-depth slots.
export function panelBed(length:number,seed:number,depthAt:DepthReader,entries:readonly number[]=[],inlet=.076){
  const half=length*500,dx=2.25,nx=2*Math.ceil((half+63)/dx)+1,ny=61,nz=54
  const density=new Float32Array(nx*ny*nz).fill(-20)
  for(let i=1;i<nx-1;i++){
    const x=(i-(nx-1)/2)*dx
    const nearest=entries.reduce((p,c)=>min(p,abs(c*1000-x)),Infinity)
    const end=abs(x)-half,fall=field(x/27,0,seed)
    for(let j=1;j<ny-1;j++){
      const y=(j-(ny-1)/2)*dx
      if(y< -13)continue
      const d=clamp(depthAt(x*.001,y*.001)*1000,0,116)
      const wave=field(x/16,y/11,seed+7),grit=field(x/4,y/3,seed+90)
      const shoulder=entries.length?14+5*fall+4*wave:37+clamp(d/4,0,14)+5*fall+4*wave
      const lip=shoulder+grit-hypot(max(0,end),max(0,y))
      if(lip< -6)continue
      const face=1.5+1.6*wave+.8*grit-.032*y
      const deep=min(107,d+4)
      for(let k=max(1,floor((108-deep)/dx));k<nz-1;k++){
        const z=dx*k-108
        const n=1.65*field(x/9+z/20,y/7,seed+81)+.62*field(x/4,(y+z)/4,seed+37)
        const outside=lip+n+(entries.length?-.053:.046)*z
        const inside=max(y+.21,-z-100)
        const shell=rounded(rounded(face-z,deep+z,5),outside,6)
        const bore=nearest<24?hypot(nearest,z+1000*inlet)-16.5:100
        density[i+nx*(j+k*ny)]=rounded(rounded(shell,inside,2),bore,3)
      }
    }
  }
  return panelMortar(net(density,nx,ny,nz,dx,seed,-108),'hand packed mortar')
}

// A single throw bridges the six drops. The back keys into the chase,
// and each pipe has a circular seat on the underside of the throw.
export function panelSaddle(width:number,seed:number,depthAt:DepthReader,ports:readonly number[],setback:(y:number)=>number){
  const dx=2.15,half=width*500,nx=2*Math.ceil((half+34)/dx)+1,ny=45,nz=38
  const density=new Float32Array(nx*ny*nz).fill(-20)
  const centers=Array.from({length:ny},(_,j)=>1000*setback((j-(ny-1)/2)*dx*.001))
  for(let i=1;i<nx-1;i++){
    const x=(i-(nx-1)/2)*dx,across=abs(x)/half
    const nearest=ports.reduce((p,c)=>min(p,abs(c*1000-x)),Infinity)
    const rise=6.5*field(x/62,0,seed)+.019*x
    const span=22-6*across**2+4*field(x/23,0,seed+5)
    for(let j=1;j<ny-1;j++){
      const y=(j-(ny-1)/2)*dx
      if(abs(y-rise)>span+5)continue
      const d=clamp(depthAt(x*.001,y*.001)*1000+3,0,64)
      const grain=field(x/6,y/5,seed+3),lump=field(x/18,y/11,seed+7)
      const edge=rounded(half+17-abs(x),span-abs(y-rise)+grain+2.6*lump,9)
      const front=-4-2.7*across*across+2.6*lump+grain
      for(let k=max(1,floor((68-d)/dx));k<nz-1;k++){
        const z=k*dx-68,grit=.84*field((x-.6*z)/4,(y+.63*z)/4,seed+37)
        const shell=rounded(rounded(edge+grit,front-z+grit,7),d+z,5)
        const seat=nearest<15?hypot(nearest,z+centers[j])-10.1:100
        density[i+nx*(j+k*ny)]=rounded(shell,seat,1.3)
      }
    }
  }
  return panelMortar(net(density,nx,ny,nz,dx,seed,-68),'PVC bedding')
}

function panelMortar(geo:T.BufferGeometry,name:string){
  const mat=new T.MeshStandardMaterial({color:0x9b9386,vertexColors:true,roughness:.89})
  sandFinish(mat)
  const bed=new T.Mesh(geo,mat)
  bed.name='DB-01 · '+name
  bed.castShadow=bed.receiveShadow=true
  return bed
}

// A three-dimensional plug over the pipe, with a circular seat on its
// underside. Keep the aggregate the same size across the crown and sides.
export function pipeBed(left:number,right:number,seed:number){
  const dx=1.45,a=left*1000,b=right*1000
  const nx=2*Math.ceil((max(a,b)+8)/dx)+1,ny=51,nz=34
  const density=new Float32Array(nx*ny*nz).fill(-20)
  for(let j=1;j<ny-1;j++)for(let i=1;i<nx-1;i++){
    const x=(i-(nx-1)/2)*dx,y=(j-(ny-1)/2)*dx
    const width=x<0?a:b,r=abs(x)/width
    const lump=field(x/12,y/11,seed+7)
    const span=24-6*r*r+3.3*lump+2.3*field(x/24,4.7,seed)
    const front=-2.15-3.1*r*r+.95*lump+.45*field(x/9,y/3,seed+23)
    for(let k=1;k<nz-1;k++){
      const z=k*dx-42
      const grit=.7*field((x-.6*z)/3.7,(y+.63*z)/3.4,seed+37)
      const shoulder=rounded(width-abs(x),span-abs(y+x*.046)+grit,7)
      const envelope=rounded(rounded(shoulder,front-z+grit,6.1),z+25+lump,5)
      const seat=hypot(x,z+18.5)-10.1
      density[i+nx*(j+k*ny)]=rounded(envelope,seat,1.3)
    }
  }
  const geo=net(density,nx,ny,nz,dx,seed)
  const mat=new T.MeshStandardMaterial({color:0x9b9386,vertexColors:true,roughness:.89})
  sandFinish(mat)
  const bed=new T.Mesh(geo,mat)
  bed.name='Conduit bedding · moulded seat'
  bed.castShadow=bed.receiveShadow=true
  return bed
}
