import {brickColumns as width,type Bond,type Loss} from './fracture'

// A falling piece retains the original depth mask at each lattice column.
// Coordinates are inclusive at the lower end and exclusive at the upper end.
export type LooseUnit={x:number,y:number,w:number,h:number,bits:Uint32Array,count:number}
function pop(n:number){
  n-=n>>>1&0x55555555
  n=(n&0x33333333)+(n>>>2&0x33333333)
  return ((n+(n>>>4)&0x0f0f0f0f)*0x01010101)>>>24
}

// Head joints can transfer some shear, but do not suspend a brick in
// mid-air. Only a bed, the slab or an anchored steel seat carries weight.
// Propagate across the remaining webs of each unit, then evaluate the
// staggered footprints that rested on it. No full-wall scan on a blow.
export function releaseCourses(b:Bond,loss:Loss){
  const pitch=b.course,rows=new Map<number,Set<number>>()
  function queue(x:number,y:number){
    if(y>=b.ny)return
    const row=Math.floor(y/pitch),shift=(row&1)*width/2
    let set=rows.get(row)
    if(!set)rows.set(row,set=new Set())
    const start=Math.floor((x+shift)/width)*width-shift
    // A clipped end narrower than a head joint belongs to the preceding
    // unit. Otherwise the wall return turns into a free 6 mm wafer.
    set.add(start>0&&b.nx-start<=3?start-width:start)
  }
  for(const keys of [loss.crushed,loss.detached])for(const key of keys){
    const p=key>>>5,x=p%b.nx,y=Math.floor(p/b.nx)
    // Even a partially filled column can lose its final shared web.
    queue(x,y)
    if(y%pitch===pitch-1)queue(x,y+1)
  }
  const fallen:LooseUnit[]=[]
  if(!rows.size)return fallen
  for(let row=0;row*pitch<b.ny;row++){
    const run=rows.get(row)
    if(!run)continue
    for(const start of run){
      const x=Math.max(0,start),y=row*pitch
      const w=(b.nx-start-width<=3?b.nx:start+width)-x,h=Math.min(pitch,b.ny-y)
      const n=w*h,solid=new Uint32Array(n)
      let any=false
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const mask=b.solid(x+i,y+j)
        solid[j*w+i]=mask
        if(mask)any=true
      }
      if(!any)continue
      // Flood one connected remnant at a time. Adjacent projected
      // columns must actually share clay at the same depth.
      const stack:number[]=[],part=new Uint32Array(n)
      function visit(k:number,entry:number){
        let add=solid[k]&entry
        if(!add)return
        for(;;){
          const more=((add<<1)|(add>>>1))&solid[k]&~add
          if(!more)break
          add|=more
        }
        solid[k]&=~add
        part[k]|=add
        stack.push(k)
      }
      for(let first=0;first<n;first++)while(solid[first]){
        visit(first,solid[first]&-solid[first])
        for(let t=0;t<stack.length;t++){
          const k=stack[t],mask=part[k]
          if(k%w)visit(k-1,mask)
          if(k%w<w-1)visit(k+1,mask)
          if(k>=w)visit(k-w,mask)
          if(k+w<n)visit(k+w,mask)
        }
        let count=0,moment=0,left=w,right=0,bearing=0,lo=w,hi=0
        // A column can be visited via several separated webs. Measure
        // it once, after all paths through the unit have been joined.
        for(let k=0;k<n;k++)if(part[k]){
          const i=k%w,m=pop(part[k])
          count+=m;moment+=m*(i+.5)
          lo=Math.min(lo,i);hi=Math.max(hi,i+1)
          if(k>=w)continue
          const contact=y===0?part[k]:part[k]&b.solid(x+i,y-1)
          if(contact){
            bearing+=pop(contact)
            left=Math.min(i,left);right=Math.max(i+1,right)
          }
        }
        // A running bond can bridge a gap or sit on half a unit. A
        // slender edge well outside the mass centre cannot hold it up.
        // Tolerances approximate joint adhesion in the game.
        const span=hi-lo,centre=moment/count
        const reach=span*(b.upright?.10:.16)
        const held=bearing>0&&(y===0||bearing>=span*b.nz*.055&&
          centre>=left-reach&&centre<=right+reach)
        if(!held){
          fallen.push({x,y,w,h,bits:part.slice(),count})
          for(let k=0;k<n;k++)if(part[k]){
            const i=x+k%w,j=y+Math.floor(k/w)
            b.detach(i,j,part[k])
            if(k>=n-w)queue(i,y+h)
          }
        }
        stack.length=0
        part.fill(0)
      }
    }
  }
  return fallen
}
