import * as T from 'three'
import type {PowerKit} from './tools'

// IMG_3921–28. Stations follow the eye, the neck and the curved chisel.
// The grip is the local pivot. All lengths are in metres after conversion.
export const peen=.108, poll=.069, crown=.223
export function brickHammer({root,tool,turned,rod,plate,form,piece,grip,surface,half}:PowerKit){
  const forge=surface(0x958877,.78,.42),edge=surface(0xbab5a8,.41,.8)
  const yellow=surface(0xd3a43e,.71),gripMat=surface(0x484742,.89),dust=surface(0xaea393,.87)
  const stations=[
    [-108,-13,-10,17],[-104,-11,-6,17],[-91,-5,6,16],[-65,-2,14,15],
    [-39,-4,18,14],[-25,-9,19,15],[-19,-19,20,16],[18,-20,20,16],
    [30,-14,18,14],[46,-14,16,14],[53,-17,18,17],[66,-17,18,17],[69,-15,16,15]
  ]
  const vertices:number[]=[],tri:number[]=[],uv:number[]=[]
  for(const [z,lo,hi,r] of stations){
    const bevel=Math.min(2,(hi-lo)*.28)
    for(const [x,y] of [[-r+bevel,lo],[r-bevel,lo],[r,lo+bevel],[r,hi-bevel],
      [r-bevel,hi],[-r+bevel,hi],[-r,hi-bevel],[-r,lo+bevel]]){
      vertices.push(x*.001,crown+y*.001,z*.001)
      uv.push(z/200,y/40)
    }
  }
  const last=8*(stations.length-1)
  for(let a=0;a<last;a++){
    const b=a%8===7?a-7:a+1
    tri.push(a,b,b+8,a,b+8,a+8)
  }
  for(let i=1;i<7;i++)tri.push(0,i+1,i,last,last+i,last+i+1)
  const head=new T.BufferGeometry()
  head.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  head.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  head.setIndex(tri)
  const flat=head.toNonIndexed();flat.computeVertexNormals();head.dispose()
  piece(root,forge,flat,[0,0,0])
  form(root,edge,[.032,.0025,.002],[0,crown-.0115,-.1075],.0006)
  form(root,edge,[.030,.031,.001],[0,crown+.0005,.0688],.00045)
  const shaft=turned(root,yellow,[[-.032,0],[-.032,.013],[.057,.015],[.129,.0125],[.18,.014],[.202,.017],[.211,.016],[.211,0]],[0,0,0],0)
  shaft.scale.x=.84
  turned(root,gripMat,[[-.128,0],[-.128,.014],[-.124,.017],[-.117,.017],[-.10,.015],
    [-.03,.016],[.034,.015],[.051,.0165],[.058,.015],[.058,0]],[0,0,0],0).scale.x=.86
  for(let i=0;i<22;i++){
    const band=rod(root,i%7===1?dust:gripMat,.0163,.0163,.0021,[0,-.106+i*.0073,0],0)
    band.scale.x=.86;band.rotation.x=.075
  }
  for(const y of [.059,.176,.194,.202,.244])rod(root,y>.2?forge:dust,.0158,.0158,.004,[0,y,0],0).scale.x=.85
  rod(root,gripMat,.010,.010,.002,[0,.246,0],0).scale.x=.83
  plate(root,edge,[[-.001,-.008],[.001,-.008],[.001,.008],[-.001,.008]],.001,[0,.247,0],half)
  tool.right=grip([0,0,0],0,0,0,.015)
  tool.end.set(0,crown-.0115,-peen)
  tool.action=s=>tool.end.set(0,crown+(s.poll?.0005:-.0115),s.poll?poll:-peen)
}
