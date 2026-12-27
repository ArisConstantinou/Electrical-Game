import {finishes as surfaces} from '../surface'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import {tileHeight as floorTop} from '../physics'
import { initialPlan } from '../plan'
import { SiteKit, sequence } from '../site-kit'

const moduleSize=.6, joint=.0026, ceiling=2.775
const {sin,cos,abs,min,max,PI}=Math

// Each piece is cut from a different part of the aggregate scan. The colour
// variation in fired porcelain is much quieter than the original screed.
function ceramic(kit:SiteKit,name:string,tint:number,roughness:number){
  const m=kit.material(name,tint,roughness,1.08,'concrete_floor-albedo-512.webp','concrete_floor-normal-512.webp',.076)
  surfaces.set(m,{kind:'porcelain'})
  m.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec3 mineral = texture2D(map, vMapUv).rgb;
      float flake = texture2D(map, vMapUv * 3.17 + vec2(.19,.62)).g;
      diffuseColor.rgb *= clamp(.994 + (mineral - .31)*.22 + (flake - .31)*.08, .89, 1.075);
    `)
  }
  return m
}

function paving(kit:SiteKit){
  const rand=sequence(9276)
  const face=ceramic(kit,'Limestone porcelain · satin finish',0xd1c9bb,.52)
  const trim=ceramic(kit,'Porcelain skirting · cut and polished',0xe0dcd2,.46)
  const grout=kit.material('Recessed warm grey grout',0x8c8478,.94)
  // The field and the upstands share a grid datum, including at the jambs.
  const tile=(width:number,height:number,depth:number,flat:boolean)=>{
    const g=new RoundedBoxGeometry(width,height,depth,1,.0011)
    const p=g.attributes.position,uv=g.attributes.uv
    const u=rand(),v=rand(),a=Math.floor(4*rand())*PI*.5,c=cos(a),s=sin(a)
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=flat?-p.getZ(i):p.getY(i)
      uv.setXY(i,u+(x*c-y*s)/1.08,v+(x*s+y*c)/1.08)
    }
    return g
  }
  kit.block(grout,[0,.00625,.2],[4.8,.0125,6])
  for(let j=0;j<10;j++)for(let i=0;i<8;i++){
    const x=-2.4+(i+.5)*moduleSize,z=-2.8+(j+.5)*moduleSize
    const g=tile(moduleSize-joint,.011,moduleSize-joint,true)
    kit.add(g.translate(x,floorTop-.0055,z),face,.966+rand()*.05)
  }
  // Project the original wall segments onto their own horizontal axis.
  // Merge contiguous spans under the window, but never bridge a doorway.
  for(const yaw of [0,PI/2,-PI/2,PI]){
    const side=abs(sin(yaw))>.5
    const datum=side?-2.8:-2.4
    const lo=datum+(side?.042:.03),hi=(side?3.2:2.4)-(side?.042:.03)
    const spans=initialPlan.walls.filter(w=>w.yaw===yaw&&abs(w.x)<=2.401)
      .map(w=>{
        const centre=side?w.z:w.x
        return [max(lo,centre-w.width/2),min(hi,centre+w.width/2)]
      }).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0])
    const runs:number[][]=[]
    for(const [a,b] of spans){
      const last=runs.at(-1)
      if(last&&a<=last[1]+.0001)last[1]=max(b,last[1])
      else runs.push([a,b])
    }
    const at=(u:number,inset:number):[number,number]=>side
      ?[-sin(yaw)*(2.4-inset),u]:[u,.2-cos(yaw)*(3-inset)]
    for(const [a,b] of runs){
      const [x,z]=at((a+b)*.5,.033)
      kit.block(grout,[x,floorTop+.0444,z],[b-a,.0888,.013],0,[0,yaw,0])
      const cuts=[a]
      for(let k=1;k<10;k++){
        const t=datum+moduleSize*k
        if(t>a+.009&&t<b-.009)cuts.push(t)
      }
      cuts.push(b)
      for(let k=1;k<cuts.length;k++){
        const left=cuts[k-1],right=cuts[k]
        const [px,pz]=at((left+right)*.5,.036)
        const g=tile(right-left-joint,.089,.012,false)
        kit.add(g.rotateY(yaw).translate(px,floorTop+.0455,pz),trim,.956+.05*rand())
      }
    }
  }
}

function plasterCeiling(kit:SiteKit){
  const finish=kit.material('Ceiling · warm white skim',0xf3efe4,.92,1.7,
    'plastered_wall_03-albedo-512.webp','plastered_wall_03-normal-512.webp',.105)
  surfaces.set(finish,{kind:'skim'})
  finish.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      diffuseColor.rgb *= .93 + .098*texture2D(map, vMapUv).g;
    `)
  }
  kit.block(finish,[0,ceiling+.0124,.2],[4.8,.0248,6])
  // The side returns stop short of the exposed plaster on the chased wall.
  const fillet=kit.material('Ceiling · fine plaster return',0xe1dbce,.89)
  for(const s of [-1,1])kit.block(fillet,[s*2.365,ceiling-.006,.2],[.016,.014,5.935],.002)
  kit.block(fillet,[0,ceiling-.006,3.165],[4.714,.014,.016],.002)
  const corner=kit.material('Skimmed corner returns',0xe8e6e1,.92)
  for(const s of [-1,1]){
    kit.block(corner,[s*2.35,1.395,-2.764],[.115,2.77,.079],.003)
    kit.block(corner,[s*2.35,.058,-2.758],[.124,.092,.084],.002,undefined,.81)
  }
}

function pendants(kit:SiteKit){
  const enamel=kit.material('Pendant · deep green stove enamel',0x335250,.255,1,undefined,undefined,1,.32)
  const reflector=kit.material('Pendant · ivory reflector',0xf7edd9,.35)
  const bronze=kit.material('Pendant · rolled brass lip',0xa8864f,.265,1,undefined,undefined,1,.84)
  const cord=kit.material('Pendant · charcoal suspension flex',0x242b2a,.76)
  const glass=kit.material('Pendant · opal glass',0xfff9ee,.27)
  glass.emissive.set(0xffefd7)
  glass.emissiveIntensity=1.42
  reflector.side=T.DoubleSide
  reflector.emissive.set(0xffe6be)
  reflector.emissiveIntensity=.24
  for(const [x,y] of [[-1.52,2.54],[.47,2.56]]){
    const z=-1.6
    // Axial profiles in millimetres. The shade datum is its rolled bottom edge.
    const turn=(m:T.MeshStandardMaterial,path:number[][],segments=56)=>{
      const profile=path.map(([r,h])=>new T.Vector2(r*.001,h*.001))
      kit.add(new T.LatheGeometry(profile,segments).translate(x,y,z),m)
    }
    const bead=(m:T.MeshStandardMaterial,r:number,h:number,tube:number,segments=56)=>{
      const g=new T.TorusGeometry(r*.001,tube*.001,7,segments)
      kit.add(g.rotateX(PI/2).translate(x,y+h*.001,z),m)
    }
    const top=(ceiling-y)*1000
    turn(enamel,[[0,top-29],[14,top-29],[18,top-26],[21,top-20],[45,top-15],
      [53,top-12],[56,top-9],[56,top-2],[54,top+.3],[0,top+.3]],40)
    bead(bronze,55,top-10,1.15,40)
    kit.rod(cord,[x,y+.118,z],[x,ceiling-.026,z],.0053,12)
    turn(bronze,[[6,110],[10,110],[10,119],[8.6,121],[8.6,126],[5,126]],24)
    turn(enamel,[[0,69],[35,69],[37,75],[37,95],[35,103],[28,108],[17,111],[0,111]],40)
    for(const h of [79,85,91,97])bead(enamel,36.8,h,1.55,36)
    turn(enamel,[[201,0],[201,3],[197,5],[175,10],[151,18],[128,29],[104,45],
      [87,58],[71,66],[55,71],[41,73],[34,75],[0,75]],72)
    turn(reflector,[[0,70],[36,70],[54,68],[69,63],[85,55],[102,42],[126,26],
      [150,15],[174,7],[196,2],[200,0]],72)
    bead(enamel,201,1.7,3.3,72)
    bead(bronze,200,-.55,1.8,72)
    // A continuous convex lens and a separate retaining band sit inside the shade.
    const lens:number[][]=[]
    for(let j=0;j<=15;j++){
      const a=PI*.5*j/15
      lens.push([133*sin(a),7-59*cos(a)])
    }
    lens.push([133,13],[130,16],[0,16])
    turn(glass,lens,64)
    turn(enamel,[[131,7],[136,7],[139,10],[139,15],[134,23],[131,23],[131,7]])
    bead(bronze,136,7,1.55)
    for(let k=0;k<3;k++){
      const a=k*2*PI/3+.23
      kit.block(bronze,[x+.139*sin(a),y+.011,z+.139*cos(a)],[.012,.013,.008],.001,[0,a,0])
      kit.rod(bronze,[x+.142*sin(a),y+.011,z+.142*cos(a)],
        [x+.145*sin(a),y+.011,z+.145*cos(a)],.0024,10)
    }
    const glow=new T.SpotLight(0xffeed3,1.18,4.6,1.31,.69,2)
    glow.name='Pendant · warm diffuse pool'
    glow.position.set(x,y-.054,z)
    glow.target.position.set(x,0,z-.28)
    kit.root.add(glow,glow.target)
  }
}

/** Interior finishes for the original room. The caller batches the kit. */
export function finishes(kit:SiteKit){
  paving(kit)
  plasterCeiling(kit)
  pendants(kit)
}
