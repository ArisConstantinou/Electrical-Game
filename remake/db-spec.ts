import {MathUtils,Vector3} from 'three'
import type {Wall} from './world'

// DB Studio, single-row DB-01, converted from millimetres. Everything is
// referenced to the finished front rim, not the centre of the back pan.
export const dbWidth=.430,dbHeight=.255,dbDepth=.100,dbOpening=.110
export const dbHalf=dbWidth/2,dbBottom=dbHeight/2
export const dbPorts=Array.from({length:6},(_,i)=>(-193+386*i/5)*.001)
export const inletDepth=.076
export const channelDepth=.042
const pad=.008,half=dbHalf+pad,high=dbBottom+pad
export type DBPosition={x:number,y:number,back:boolean}
export type DBSite=DBPosition&{wall:Wall}

export function dbRoom(w:Wall,x:number,y:number){
  if(w.spec.depth<dbOpening+.025)return 'DB-01 · This wall is too thin for an 11 cm recess'
  if(Math.abs(x)>w.spec.width/2-half-.06||y<.56||y>w.spec.height-high-.10)
    return 'DB-01 · Leave room for the cabinet and the six drops'
  return ''
}

export function inDB(d:DBPosition,x:number,y:number,back:boolean,margin=0){
  return d.back===back&&Math.abs(x-d.x)<=half+margin&&y<=d.y+high+margin&&y>=-margin
}

// The shoulder behind the glands is deeper than the straight chase.
// The duct rises slowly from 27 mm behind the face to the 76 mm inlet.
export function pipeSetback(drop:number){
  return MathUtils.lerp(inletDepth,.027,MathUtils.smoothstep(drop,.048,.244))
}
export function dbRequired(drop:number){
  return drop<=pad+1e-8?dbOpening:Math.max(channelDepth,pipeSetback(drop)+.015)
}

export function dbPipe(d:DBPosition,index:number){
  const x=dbPorts[index],base=d.y-dbBottom,r=.10
  const path:Vector3[]=[]
  const n=Math.ceil((base-.112-.030)/.008)
  for(let i=0;i<=n;i++){
    const drop=MathUtils.lerp(.030,base-.112,i/n)
    path.push(new Vector3(x,-dbBottom-drop,-pipeSetback(drop)))
  }
  for(let i=1;i<=40;i++){
    const a=i*Math.PI/80
    path.push(new Vector3(x,.112-d.y-r*Math.sin(a),-.027+r*(1-Math.cos(a))))
  }
  path.push(new Vector3(x,.012-d.y,.205))
  return path
}

export type DBSample={x:number,y:number,required:number}
export type DBSurvey={cursor:number,total:number,missing:number,caseMissing:number,progress:number}
export const newSurvey=():DBSurvey=>({cursor:0,total:0,missing:0,caseMissing:0,progress:0})

// Coarse passes open the two volumes first, then check every five
// millimetres on the live fractured surface for slivers and mortar lips.
// No list of thousands of points in saves. A reload surveys from scratch.
export function dbSurvey(d:DBSite,s:DBSurvey):DBSample|string|undefined{
  const {wall:w,back}=d
  const top=d.y+high,mouth=d.y-high
  const scans=[{from:top,to:mouth,w:half,pitch:.030},{from:mouth,to:.024,w:dbHalf,pitch:.035},
    {from:top,to:mouth,w:half,pitch:.0045},{from:mouth,to:.024,w:dbHalf,pitch:.005}]
  const counts=scans.map(a=>{
    const nx=Math.ceil(2*a.w/a.pitch)+1,ny=Math.ceil((a.from-a.to)/a.pitch)+1
    return {nx,ny,n:nx*ny}
  })
  s.total=counts.reduce((sum,c)=>sum+c.n,0)
  let start=0
  for(const [k,a] of scans.entries()){
    const {nx,ny,n}=counts[k],end=start+n
    while(s.cursor<end){
      const offset=s.cursor-start,j=Math.floor(offset/nx),i=offset%nx
      const x=d.x+a.w*(2*(j%2?nx-1-i:i)/(nx-1)-1),y=MathUtils.lerp(a.from,a.to,j/(ny-1))
      const required=dbRequired(d.y-dbBottom-y)
      const plaster=back?0:w.frontAt?.(x,y)??0
      const depth=plaster?-plaster:w.body.contactDepth(x,y,back)
      if(depth<required){
        // A ray just grazing a hollow web may see the slope rather than
        // the breakable crest. Land on the nearest raised lip inside
        // the marked area and recheck this same sample after the blow.
        let best=depth,point={x,y,required}
        if(depth>.012)for(const r of [.001,.0035,.007,.012])for(let n=0;n<8;n++){
          const u=x+r*Math.cos(n*Math.PI/4),v=y+r*Math.sin(n*Math.PI/4)
          if(v<.021||v>top||Math.abs(u-d.x)>(v>=mouth?half:dbHalf))continue
          const want=dbRequired(d.y-dbBottom-v),skin=back?0:w.frontAt?.(u,v)??0
          const h=skin?-skin:w.body.contactDepth(u,v,back)
          if(h<best-.002&&h<want){
            best=h;point={x:u,y:v,required:want}
          }
        }
        // Most blows are in the coarse cuts. The dense clearance pass
        // samples more cells, but advances quickly on open brickwork.
        const weights=[0,.29,.80,.89,1]
        s.progress=MathUtils.lerp(weights[k],weights[k+1],offset/n)
        return point
      }
      if(k>=2&&(!Number.isFinite(depth)||depth>=w.spec.depth-.0001)){
        s.missing++
        if(k===2)s.caseMissing++
      }
      s.cursor++
    }
    start=end
  }
  s.progress=1
  if(s.caseMissing>counts[2].n*.025||s.missing>(counts[2].n+counts[3].n)*.065)return 'DB-01 · Not enough backing'
}
