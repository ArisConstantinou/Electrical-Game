import * as T from 'three'
import {sequence,SiteKit} from './site-kit'
import {SlabShade} from './slab-shade'
import {printBag} from './mix-finish'
import {wear} from './stock-wear'

const {sin,cos,abs,max,PI}=Math,tau=PI*2
const {smoothstep}=T.MathUtils

// The sacks bear on their broad faces. Flatten the gussets at the ends,
// press the neighbouring faces together and tuck the corners in at the seam.
export function sacks(grit:T.Texture){
  const kit=new SiteKit(),paper=kit.material('Folded cement bags',0xffffff,.94)
  paper.map=printBag()
  paper.bumpMap=wear('canvas')
  paper.bumpScale=.00033
  const seam=kit.material('Sealed paper folds',0xb69b77,.96,.28)
  seam.map=seam.bumpMap=paper.bumpMap;seam.bumpScale=.00027
  const rng=sequence(533)
  const curve=(x:number)=>Math.sign(x)*abs(x)**.56
  const columns=64,rows=48,stride=columns+1
  const idx=(i:number,j:number)=>i+j*stride
  const ax=-.08,az=-.02
  // Leave the actual upper surface open. The torn ring is joined to this
  // same boundary so it never floats over an intact bag.
  const lo=9,hi=38,front=19,back=27
  const opening:T.Vector3[]=[]
  for(let bag=0;bag<4;bag++){
    const dx=(rng()-.5)*.045,dz=(rng()-.5)*.025,angle=(rng()-.5)*.135
    const base=bag*.102,phase=.85+bag*3.71,top=bag===3
    const g=new T.PlaneGeometry(1,1,columns,rows)
    const {position:p,uv}=g.attributes
    const tint=new T.BufferAttribute(new Float32Array(p.count*3),3)
    const indices:number[]=[]
    for(let j=0;j<=rows;j++)for(let i=0;i<=columns;i++){
      const n=idx(i,j),s=2*i/columns-1,a=(j/rows-.5)*tau
      const end=abs(s),wing=smoothstep(end,.62,1),lip=smoothstep(end,.91,1)
      const ny=curve(cos(a)),nz=curve(sin(a)),side=abs(nz)
      const crease=sin(21*s+5*a+phase)*.51+sin(54*s-9*ny+phase)*.31+sin(119*s+7*nz+phase)*.18
      const crinkle=.66*sin(32*s+8*ny+phase)+.34*cos(44*s-5*ny+phase)
      const pinch=(1-abs(ny))**3
      const seamY=.003*sin(4*nz+s*6+phase)
      const u=s*(.308-.010*side**2+.005*sin(4*nz+phase))+.003*crinkle*wing
      const v=nz*(.157+.005*sin(7*s+bag)-.014*wing+.009*crinkle*wing-.008*pinch)
      const x=dx+cos(angle)*u+sin(angle)*v,z=dz-sin(angle)*u+cos(angle)*v
      const crown=top?(.010+.007*sin(s*9+phase))*(1-side**2):0
      const h=.053+.0015*(bag-1)-.018*wing-.023*lip
      let y=base+.051+h*ny+seamY*(.34+wing)+max(0,ny)*crown+(.0015+.007*wing)*crease
      if(bag===0)y=max(.0004,y)
      p.setXYZ(n,x,y,z)
      uv.setXY(n,(1-s)/2+.002*crease,j/rows+.009*crinkle*wing)
      const edge=1-smoothstep(abs(ny),.38,.99)
      const shade=(.86+.07*crinkle+.07*crease)*(.92+.048*bag)*
        (top&&ny>0?1: .6+.42*edge)*(1-.18*wing-.19*pinch)
      const dust=max(0,(wing*.42+.11)*(.6+.4*sin(11*s+phase+5*ny)))
      tint.setXYZ(n,shade+dust*.24,shade+dust*.26,shade+dust*.32)
      if(top&&((i>=lo&&i<=hi&&(j===front||j===back))||
        (j>front&&j<back&&(i===lo||i===hi))))opening.push(new T.Vector3().fromBufferAttribute(p,n))
      if(i===columns||j===rows||top&&i>=lo&&i<hi&&j>=front&&j<back)continue
      indices.push(n,n+stride,n+1,n+stride,n+stride+1,n+1)
    }
    // Return the two paper leaves into the closed gusset instead of
    // terminating them against the ends of a solid rectangular plug.
    for(const i of [0,columns]){
      for(let j=0;j<rows/2;j++){
        const a=idx(i,j),b=idx(i,j+1),c=idx(i,rows-j),d=idx(i,rows-j-1)
        if(i)indices.push(a,b,d,a,d,c)
        else indices.push(a,d,b,a,c,d)
      }
      const path:T.Vector3[]=[]
      for(let j=rows/4;j<=3*rows/4;j++){
        const p1=new T.Vector3().fromBufferAttribute(p,idx(i,j))
        const p2=new T.Vector3().fromBufferAttribute(p,idx(i,(rows/2-j+rows)%rows))
        const t=p1.lerp(p2,.48)
        t.x+=i?.0015:-.0015
        path.push(t)
      }
      kit.add(new T.TubeGeometry(new T.CatmullRomCurve3(path),24,.0036,6),seam)
    }
    g.setIndex(indices);g.setAttribute('color',tint)
    g.computeVertexNormals()
    kit.add(g,paper)
  }
  kit.flush()
  // Join three creased layers and the powder to the exact boundary of
  // the top bag. The middle of the powder stays at the shovel target.
  const angleOf=(p:T.Vector3)=>Math.atan2((p.z-az)/.065,(p.x-ax)/.10)
  opening.sort((a,b)=>angleOf(a)-angleOf(b))
  const count=opening.length
  function strip(rows:number,mat:T.MeshStandardMaterial,name:string,
    sample:(index:number,row:number)=>[T.Vector3,number]){
    const pos:number[]=[],tint:number[]=[],uv:number[]=[],tri:number[]=[]
    for(let j=0;j<=rows;j++)for(let i=0;i<count;i++){
      const [p,c]=sample(i,j)
      pos.push(p.x,p.y,p.z);tint.push(c,c,c);uv.push(p.x*4.8,p.z*4.8)
      if(j===rows)continue
      const a=i+count*j,b=(i+1)%count+count*j
      tri.push(a,a+count,b,a+count,b+count,b)
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('color',new T.Float32BufferAttribute(tint,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(tri);g.computeVertexNormals()
    const mesh=new T.Mesh(g,mat)
    mesh.name=name;mesh.receiveShadow=mesh.castShadow=true
    kit.root.add(mesh)
  }
  const ends=opening.map(p=>{
    const a=angleOf(p),r=.89+rng()*.16
    return new T.Vector3(ax+.106*r*cos(a),.412+.002*rng(),az+.066*r*sin(a))
  })
  seam.side=T.DoubleSide
  strip(4,seam,'Cement · torn kraft valve',(i,j)=>{
    const a=angleOf(opening[i]),t=[0,.44,.79,.96,1][j]
    const p=opening[i].clone().lerp(ends[i],t)
    const fold=.021*max(0,sin(a*3+1.3))**4+.007*rng()
    p.y+=[0,.004,.012+fold,.011+.63*fold,0][j]
    return [p,[1.09,1.34,.99,1.49,.62][j]*(.93+rng()*.16)]
  })
  const powder=new T.MeshStandardMaterial({color:0xb5b0a3,roughness:1,map:grit,bumpMap:grit,
    bumpScale:.0011,vertexColors:true,side:T.DoubleSide})
  strip(14,powder,'Open cement sack',(i,j)=>{
    const t=j/14
    const p=ends[i].clone().lerp(new T.Vector3(ax,.430,az),t)
    p.y+=sin(t*PI)*(.003*sin(p.x*85+p.z*118)+rng()*.003)
    return [p,.52+.53*smoothstep(t,0,.33)]
  })
  kit.root.name='Cement · folded ends'
  kit.root.position.set(-.711,0,2.877)
  return kit.root
}

// A single soft footprint for the entire station. The drum, switch, cargo
// and working surfaces keep their own full sun shadows. No interaction ray
// sees the floor details, even when the station is moved to the outer bay.
export function stationFloor(){
  const shade=new SlabShade(32)
  shade.begin()
  const x=-1.66,z=2.64
  shade.ellipse(x,z,.402,.271,.421,.46)
  for(const s of [-1,1]){
    shade.pad(x+.381,z+s*.235,.084,.093,0,.117,1.08)
    shade.pad(x-.39,z+s*.312,.094,.067,0,.136,1.13)
  }
  shade.pad(x+.381,z,.032,.47,0,.076,.31)
  shade.ellipse(x-.531,z-.152,.034,.034,.065,1.26)
  shade.pad(-.711,2.877,.54,.30,0,.196,1.22)
  shade.ellipse(-1.56,2.33,.131,.131,.165,1.29)
  shade.ellipse(-.711,2.409,.35,.232,.119,.8)
  const cable=[[-.596,.249],[-.715,.336],[-.893,.347],[-1.02,.509],[-1.11,.786],[-1.182,.986],[-1.313,1.358]]
  for(let i=1;i<cable.length;i++){
    const [a,b]=cable[i-1],[u,v]=cable[i]
    shade.pad(x+(a+u)/2,z+(b+v)/2,i===5?.04:.012,Math.hypot(u-a,v-b),Math.atan2(u-a,v-b),.036,.63)
  }
  shade.end()
  return shade
}

// Small heaps left by the shovel and flaked mortar. Sloping, irregular
// skirts make the sand feather into the screed rather than end in a ring.
export function spill(grit:T.Texture){
  const pos:number[]=[],uv:number[]=[],tri:number[]=[],color:number[]=[]
  const rng=sequence(71931)
  function chip(x:number,z:number,r:number,type:'sand'|'dust'|'mortar'){
    const c=type==='sand'?[1.03,.82,.48]:type==='dust'?[.85,.78,.62]:[.54,.51,.44]
    const mix=.73+.46*rng(),q=.52+.67*rng(),a=tau*rng()
    const base=pos.length/3,steps=r>.012?11:5,h=r*(type==='mortar'?.18:.32)
    const add=(x:number,y:number,z:number,k:number)=>{
      pos.push(x,y,z);uv.push(x*5,z*5)
      color.push(c[0]*mix*k,c[1]*mix*k,c[2]*mix*k)
    }
    add(x,.00078+h,z,1)
    for(let i=0;i<steps;i++){
      const b=a+i*tau/steps,radius=r*(.54+.71*rng())
      add(x+radius*cos(b),.00029,z+radius*q*sin(b),.36+.38*rng())
      tri.push(base,base+1+(i+1)%steps,base+1+i)
    }
  }
  for(let i=0;i<590;i++){
    const a=6.28*rng(),r=.87+rng()**3*.49+.049*cos(a*7)
    const x=-.711+.407*r*cos(a),z=2.409+.274*r*sin(a)
    chip(x,z,.0014+.016*rng()**4,'sand')
  }
  for(let i=0;i<128;i++)chip(-.711+(rng()-.5)*.8,2.781+(rng()-.5)*.43,.0016+.014*rng()**4,'dust')
  for(let i=0;i<29;i++){
    const x=-1.61+(rng()-.5)*1.13,z=2.377+(rng()-.5)*.9
    for(let k=0;k<8;k++){
      const r=rng()*.078,a=rng()*tau
      chip(x+cos(a)*r,z+sin(a)*r,k===0?.009+.02*rng():.001+.008*rng()**2,'mortar')
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('color',new T.Float32BufferAttribute(color,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(tri);g.computeVertexNormals()
  const m=new T.Mesh(g,new T.MeshStandardMaterial({map:grit,vertexColors:true,roughness:.99}))
  m.name='Mixer · spilled sand and dry mortar'
  m.receiveShadow=true;m.raycast=()=>{}
  return m
}
