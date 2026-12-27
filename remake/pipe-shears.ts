import * as T from 'three'
import type {PowerKit,Point} from './tools'

// Single stroke conduit shears. Profiles are dimensioned in millimetres
// from the hinge. The axis of the 25 mm conduit passes through (0,52).
export function pipeShears(kit:PowerKit){
  const {tool,root,red,darkRed,nylon,rubber,slit,steel,bright,alloy,half,grip,
    surface,piece,plate,rod,turned,pivot,decal}=kit
  const u=.001,travel=.61
  const frame=pivot(root,'Forked anvil',0,-.052,.010)
  const lever=pivot(frame,'Blade pivot')
  // Keep the brushed blade and fork distinct in the shade of the room.
  const inox=surface(0xd0d5d8,.36,.58)
  const satin=surface(0x858d92,.47,.46)
  const gunmetal=surface(0x393e43,.49,.40)
  const outline=(parent:T.Group,mat:T.MeshStandardMaterial,path:number[][],width:number,z:number,bevel=.22)=>
    plate(parent,mat,path.map(([x,y])=>[x*u,y*u]),width*u,[0,0,z*u],0,0,0,bevel*u)
  function stud(g:T.Group,x:number,y:number,z:number,r:number,side:number){
    rod(g,slit,r*u,r*u,.0008,[x*u,y*u,z*u])
    rod(g,inox,r*u*.83,r*u*.79,.00085,[x*u,y*u,(z+.27*side)*u],half,0,0,24)
    rod(g,gunmetal,r*u*.46,r*u*.46,.0005,[x*u,y*u,(z+.57*side)*u],half,0,0,6)
  }

  // The slot between the cheeks receives the full blade, even beyond the
  // bottom of the V. A flared mouth guides the pipe onto the circular seat.
  const fork=[[1.5,65.6],[7,65.8],[13,64.9],[18.5,61.7],[21.5,57.4],
    [22.2,51.3],[21.8,43],[19.4,32],[17,21],[14.5,12],[12.5,3],[10,-5],
    [-7,-29],[-20,-30],[-22,-24],[-14,-9],[-11,1],[-9,7],[-4,12],
    [1,17],[4.5,26],[4.5,33],[1.6,38.4]]
  for(let i=0;i<=24;i++){
    const a=1.44*(i/12-1)
    fork.push([13.28*Math.cos(a),52+13.28*Math.sin(a)])
  }
  for(const s of [-1,1]){
    outline(frame,satin,fork,4.35,s*4.05,.41)
    outline(frame,alloy,[[9,37],[16,34],[14.2,23],[11.5,16],[7,15],
      [6,17],[8.2,26],[8,34]],.44,s*6.66,.25)
    outline(frame,gunmetal,[[10,34],[14,32],[12,21],[9.4,19],[10.5,27]],.25,s*7.06,.1)
    // Bright seating land is continuous around the workpiece.
    const land:number[][]=[]
    for(const dir of [1,-1])for(let i=0;i<=24;i++){
      const a=dir*1.41*(i/12-1),r=dir===1?13.85:15.15
      land.push([r*Math.cos(a),52+r*Math.sin(a)])
    }
    outline(frame,bright,land,.15,s*6.69,0)
    for(const y of [44,52,60])stud(frame,y===52?19.1:17.2,y,s*6.53,1.52,s)
  }
  // Spacers close the fork outboard of the maximum sweep of the cutting edge.
  outline(frame,satin,[[17,39],[19,40],[21.6,51],[19,59],[16.4,62],
    [15.8,60],[17.4,53],[16,44]],3.9,0,.1)
  outline(frame,alloy,[[-13,-12],[-4,-26],[-15,-87],[-23,-84],[-23,-41],[-20,-22]],4,0)

  // A replaceable V-ground blade, two edge facets and an independent
  // forged carrier turning on one pin. Its leading tooth crosses X=0.
  outline(lever,gunmetal,[[-10,-2],[-8,10],[-5,36],[-2,44],[5,46],[9,42],[8,21],
    [8,6],[12,-24],[13,-46],[9,-88],[0,-90],[-1,-37],[-2,-16]],2.33,0,.24)
  const face=[[-5,26],[-6.3,53],[-4,65],[1,69],[9,69],[15.4,52],
    [9,35],[6,30],[2,27]]
  outline(lever,inox,face,1.54,0,.08)
  // Two actual ground faces on each side taper to a common cutting line.
  const grind=(side:number)=>{
    const points:number[]=[],tex:number[]=[],indices:number[]=[]
    for(const [x,y] of [[9,69],[15.4,52],[9,35]]){
      const edge=x===9?10.3:16.5
      points.push((x-1.6)*u,y*u,.00089*side,edge*u,y*u,0)
      tex.push(0,y/70,1,y/70)
    }
    for(const i of [0,2])indices.push(i,i+2,i+1,i+1,i+2,i+3)
    const geo=new T.BufferGeometry()
    geo.setIndex(side===1?indices:indices.reverse())
    geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(tex,2))
    geo.computeVertexNormals()
    piece(lever,bright,geo,[0,0,0])
  }
  for(const s of [-1,1]){
    grind(s)
    outline(lever,steel,[[-5.7,30],[-5.5,47],[-1.2,46],[2.5,43],[3,30]],.31,s*1.43,.07)
    for(const y of [34,42])rod(lever,gunmetal,.0016,.0016,.00025,[-.0015,y*u,s*.0017],half,0,0,6)
  }

  // The fixed grip is left of the hinge. The moving one carries the blade.
  // Through cores are hidden inside softly rounded injection mouldings.
  function handle(parent:T.Group,sign:number){
    const fixed=sign<0
    const centre=(y:number)=>fixed?-18.7-2.8*Math.sin((y-28)*.037):
      6.1+1.25*Math.sin((y-27)*.064)-.041*(y-28)
    const rows=[[23,5.4,6.1],[24,7.8,8.2],[26,8.7,9.3],[30,8.9,9.5],
      [33,7.7,9.2],[38,7.45,9],[48,7.9,9.2],[63,8.25,9.3],[80,8.2,9.6],
      [91,7.9,9.3],[96,8.5,9.55],[99,9.1,9.7],[102,9.2,9.4],[105,8.3,8.4],
      [107,6.6,6.5],[108,3.8,3.8],[108.4,.15,.15]]
    const n=28,points:number[]=[],uv:number[]=[],indices:number[]=[]
    for(let i=0;i<rows.length;i++){
      const [y,rx,rz]=rows[i]
      for(let j=0;j<n;j++){
        const a=j*2*Math.PI/n,c=Math.cos(a),s=Math.sin(a)
        const r=(Math.abs(c)**2.72+Math.abs(s)**2.72)**(-1/2.72)
        points.push((centre(y)+c*rx*r)*u,-y*u,s*rz*r*u)
        uv.push(j/n,i/rows.length)
        if(i){
          const p=(i-1)*n+j,q=(i-1)*n+(j+1)%n
          indices.push(p,q,p+n,q,q+n,p+n)
        }
      }
    }
    // Seal the shoulder and heel with the same moulded plastic.
    for(let j=1;j<n-1;j++){
      const last=(rows.length-1)*n
      indices.push(0,j+1,j,last,last+j,last+j+1)
    }
    const geo=new T.BufferGeometry()
    geo.setIndex(indices)
    geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    geo.computeVertexNormals()
    piece(parent,red,geo,[0,0,0])
    // Raised keying ribs on the outer edge, with paired inset side pads.
    for(let i=0;i<8;i++){
      const y=49+i*5.2,x=centre(y)+sign*7.6
      rod(parent,darkRed,.00099,.00099,.010,[x*u,-y*u,0],half,0,0,10)
    }
    for(const s of [-1,1]){
      const inset=[[38,-1.7],[40,3.9],[71,4.5],[87,3.3],[94,1.1],
        [91,-2.8],[72,-3.5],[47,-3.4]]
      outline(parent,darkRed,inset.map(([y,x])=>[centre(y)+x*sign,-y]),.65,s*9.23,.22)
      for(let i=0;i<5;i++){
        const y=74+3.1*i,x=centre(y)
        outline(parent,rubber,[[x-2,-y],[x+2,-y-1.05],[x+2,-y-2.0],[x-2,-y-.94]],.43,s*9.72,.1)
      }
    }
    const x=centre(55)
    decal(parent,fixed?'FERRUM':'PC 25',fixed?'SPRING RETURN':'PVC  /  25 mm',
      .028,.006,[(x+sign*.25)*u,-.055,.00991],0,0,half+(fixed?-.026:.049),'#7a1816')
  }
  handle(frame,-1)
  handle(lever,1)

  // Captive compression spring bears on both metal tangs. Only the span
  // changes as the handle rotates, keeping the coil diameter constant.
  const spring=pivot(frame,'Return spring')
  const helix:Point[]=[]
  for(let i=0;i<=128;i++){
    const a=i/128*16*Math.PI
    helix.push([.026*i/128,.00285*Math.cos(a),.00285*Math.sin(a)])
  }
  piece(spring,steel,new T.TubeGeometry(new T.CatmullRomCurve3(helix.map(p=>new T.Vector3(...p))),
    128,.00043,7,false),[0,0,0])
  const seatX=-.0138,seatY=-.037
  spring.position.set(seatX,seatY,0)
  for(const [g,x] of [[frame,seatX],[lever,-.00075]] as const){
    rod(g,gunmetal,.00355,.00355,.0037,[x,seatY,0],0,0,half,24)
  }

  // Pivot stack, spring clip and the ridged thumb catch on the near cheek.
  rod(frame,steel,.0069,.0069,.015,[0,0,0])
  for(const s of [-1,1]){
    const hub=pivot(frame,'Recessed hinge cap')
    hub.rotation.x=s*half
    turned(hub,gunmetal,[[.006,.010],[.007,.010],[.0077,.009],[.008,.0079],
      [.008,.006],[.007,.006]],[0,0,0],0,40)
    rod(hub,bright,.0065,.0067,.001,[0,.008,0],0)
    rod(hub,alloy,.00495,.005,.0013,[0,.0086,0],0,0,0,24)
    rod(hub,slit,.0028,.0028,.00035,[0,.0093,0],0,0,0,6)
  }
  outline(frame,nylon,[[-15,-17],[-12,-20],[0,-19],[3,-14],[0,-10],[-10,-10]],1.6,7.1)
  const catchKey=pivot(frame,'One hand transport latch',-.009,-.015,.008)
  outline(catchKey,rubber,[[-4,-3],[2,-3],[5,-1],[5,2],[-3,3]],1.4,.7)
  for(let j=-1;j<3;j++)rod(catchKey,alloy,.00036,.00036,.004,[j*.0018,0,.0016],0,0,0,10)
  stud(frame,-12,-15,8.25,1.9,1)

  tool.end.set(0,0,frame.position.z)
  tool.right=grip([.004,-.115,frame.position.z],0,0,.048,.025)
  const close=(squeeze:number)=>{
    const t=T.MathUtils.clamp(squeeze,0,1)
    const a=travel*(1-t)
    lever.rotation.z=a
    const dx=-.00075*Math.cos(a)-seatY*Math.sin(a)-seatX
    const dy=-.00075*Math.sin(a)+seatY*Math.cos(a)-seatY
    spring.rotation.z=Math.atan2(dy,dx)
    spring.scale.x=Math.hypot(dx,dy)/.026
    tool.right.p.x=.004-.010*t
  }
  tool.action=(_,squeeze)=>close(squeeze)
  close(0)
}
