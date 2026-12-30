import type {Vector3} from 'three'
import {stockLength,type CutList} from '../pvc-stock'
import {runs} from './ring'

// A plain end enters the enlarged factory end of the preceding stick.
// Quantities are actual material lengths, including the hidden insertion.
export const insertion=.024
const keep=.12,kerf=.001,shoulder=.013
type Piece={stick:number,length:number,bell:boolean}
export type Remainder=Piece&{from:number,used:number}
export type Takeoff=CutList&{pieces:Piece[],saved:number}
function joints(path:Vector3[],length:number){
  const distances=[0],sockets:number[]=[]
  for(let i=1;i<path.length;i++)distances.push(distances[i-1]+path[i].distanceTo(path[i-1]))
  function sample(s:number){
    let i=1
    while(i<path.length-1&&distances[i]<s)i++
    return path[i-1].clone().lerp(path[i],(s-distances[i-1])/(distances[i]-distances[i-1]))
  }
  let start=0
  while(length-start>stockLength-shoulder){
    // Leave enough straight pipe beyond the moulded flare to grip the
    // receiving cut. Do not locate bells on a floor elbow or a crossover.
    const limit=Math.min(start+stockLength-insertion,length-keep)
    let joint=limit
    for(let d=limit;d>start+.15;d-=.004){
      const a=sample(d-.027),b=sample(d+.033)
      if(a.distanceTo(b)>.059994&&(a.y>.119&&b.y>.119||a.y<.01201&&b.y<.01201)){joint=d;break}
    }
    sockets.push(joint)
    start=joint
  }
  return sockets
}
export function planStock(order:{start:number}[]){
  const rack:Remainder[]=[],plans:Takeoff[]=[]
  let sticks=0,waste=0
  for(const {start,id} of order.map(({start},id)=>({start,id})).sort((a,b)=>a.start-b.start)){
    const {path,length:total}=runs[id],seats=joints(path,total),pieces:Piece[]=[]
    let cursor=0,saved=0,offcut=0
    for(const [index,end] of [...seats,total].entries()){
      const bell=index<seats.length,length=end-cursor+(bell?insertion:0)
      const need=(p:Piece)=>length+(!bell&&p.bell?shoulder:0)
      // Concurrent cuts cannot borrow a remainder still in another cutter.
      const stock=rack.filter(p=>!p.used&&p.from<=start&&(!bell||p.bell)&&p.length>=need(p)-1e-8)
        .sort((a,b)=>a.length-b.length)[0]
      if(stock){stock.used=start;saved+=length}
      const source=stock??{stick:++sticks,bell:true,length:stockLength}
      const remaining=source.length-length,tail=remaining-kerf
      if(tail>=keep){
        // A cut taken at the plain end leaves the factory mouth on the rack.
        rack.push({stick:source.stick,length:tail,bell:source.bell&&!bell,from:start+.52,used:0})
        offcut+=tail;waste+=kerf
      }else waste+=remaining
      pieces.push({stick:source.stick,length,bell})
      cursor=end
    }
    plans[id]={total,joints:seats,pieces,cuts:pieces.map(p=>p.length),saved,offcut}
  }
  const available=(t:number)=>rack.filter(p=>p.from<=t&&(!p.used||p.used>t))
  return {plans,rack,sticks,waste,available}
}
