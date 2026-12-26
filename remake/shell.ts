import type { Vector3 } from 'three'
import type { Bond } from './fracture'

// Under an oblique flat edge the facing bends as a connected plate. A
// positive result is the number of cells removed, -1 means the plate is
// still loading, and zero leaves the contact to the ordinary crushing pass.
export function pryShell(wall:Bond,point:Vector3,radius:number,dir:Vector3,reverse:boolean,
  cx:number,cy:number,cut:(x:number,y:number,before:number,after:number)=>number):number {
  const tangent=Math.hypot(dir.x,dir.y)
  const pry=Math.min(1,(tangent-.12)/.65)*Math.min(1,Math.abs(dir.z)/.25)
  if(!(pry>.12)||radius<.019)return 0
  const at=wall.solid(cx,cy)
  if(!at)return 0
  const step=reverse?-1:1
  // A side contact can lie well behind the original face of a rib.
  // Choose only a solid layer at the actual tip or within rounding error.
  const k=(wall.offset(cx+.5,cy+.5,-point.z/wall.dz)-point.z)/wall.dz
  const bit=reverse?Math.ceil(k)-1:Math.floor(k)
  const layer=[bit,bit+step,bit-step].find(z=>z>=0&&z<wall.nz&&at&(1<<z))??-1
  if(layer<0)return 0

  const tx=dir.x/tangent,ty=dir.y/tangent,scale=Math.min(1,radius/.038)
  const length=(.045+.055*pry)*scale,width=.077*scale
  const phase=wall.seed*.013
  const plate:{x:number,y:number,old:number,mask:number,key:number,load:number}[]=[]
  const visited=new Set<number>()
  let x0=wall.nx,x1=-1,y0=wall.ny,y1=-1,cells=0
  function visit(x:number,y:number,bridge:number){
    if(x<0||y<0||x>=wall.nx||y>=wall.ny||wall.mortar(x,y))return
    const index=y*wall.nx+x
    if(visited.has(index))return
    const old=wall.solid(x,y)
    if(!old)return
    // Flood only continuous clay, from 32 mm behind the tip to 24 mm
    // ahead. Neighbours must physically share a face inside that slab.
    const middle=bridge&old
    if(!middle)return
    let anchor=layer
    if(!(middle&(1<<anchor)))anchor=31-Math.clz32(reverse?middle&-middle:middle)
    let face=anchor
    while(face-step>=0&&face-step<wall.nz&&((layer-face)*step+1)*wall.dz<=.032&&(old&(1<<(face-step))))face-=step
    let mask=0,count=0
    for(let z=face;z>=0&&z<wall.nz&&(old&(1<<z));z+=step){
      if(((z-layer)*step+.5)*wall.dz>.024)break
      mask|=1<<z
      count++
    }
    if(!(mask&bridge))return
    visited.add(index)
    const dx=(x-cx)*wall.dx,dy=(y-cy)*wall.dy
    const along=dx*tx+dy*ty,cross=dy*tx-dx*ty
    const rim=1+.12*Math.sin(5*Math.atan2(cross,along)+phase)+
      .08*Math.sin(x*.71+y*.49+phase)+.055*Math.cos(x*1.27-y*.77)
    const q=Math.hypot((along-.018*pry*scale)/length,cross/width)/rim
    if(q>=1)return
    // Load the rim as the facing bends. Even at peak leverage (.345 per
    // blow), two blows on fresh clay reach only .732 with fatigue feedback.
    const load=(.185+.16*pry)*(.5+.5*(1-q)**.3)
    plate.push({x,y,old,mask,key:index*32+face,load})
    cells+=count
    x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1)
  }
  if(wall.mortar(cx,cy)){
    // Pressure through a two-cell joint can reach one adjoining brick.
    // Intersect at each step so even a one-cell break cuts the load path.
    const neighbors=[[1,0],[-1,0],[0,1],[0,-1]]
    neighbors.sort(([a,b],[c,d])=>(c-a)*tx+(d-b)*ty)
    for(const [a,b] of neighbors){
      const tip=1<<layer
      let contact=at&(tip|(tip>>>1)|(tip<<1))
      for(let d=1;d<=2;d++){
        const x=cx+a*d,y=cy+b*d
        contact&=wall.solid(x,y)
        if(!contact)break
        if(!wall.mortar(x,y)){visit(x,y,contact);break}
      }
      if(plate.length)break
    }
  }else visit(cx,cy,1<<layer)
  for(let i=0;i<plate.length;i++){
    const {x,y,mask}=plate[i]
    visit(x-1,y,mask);visit(x+1,y,mask);visit(x,y-1,mask);visit(x,y+1,mask)
  }
  // Thin tails and small remnants remain available for fine chiselling.
  const w=(x1-x0+1)*wall.dx,h=(y1-y0+1)*wall.dy
  if(cells*wall.dx*wall.dy*wall.dz<.000045||Math.max(w,h)<.055||Math.min(w,h)<.035)return 0
  // The face cell owns the column load. Bond saves fatigue and clears
  // the key as soon as the corresponding cell leaves the wall.
  let stress=0
  for(const {key,load} of plate){
    const old=wall.fatigue.get(key)??0
    const next=Math.min(1.18,old+load*(1+.35*old))
    wall.fatigue.set(key,next)
    stress+=next
  }
  if(stress<.82*plate.length)return -1
  let lost=0
  for(const p of plate)lost+=cut(p.x,p.y,p.old,(p.old&~p.mask)>>>0)
  return lost
}
