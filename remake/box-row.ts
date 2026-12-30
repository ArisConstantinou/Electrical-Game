import {jointGap} from './ports'

export type Gang=1|2
export type BoxRow={x:number,y:number,gang:Gang,attached?:Gang[]}
export const validRow=(a:BoxRow)=>a.attached===undefined||Array.isArray(a.attached)&&
  a.attached.length<36&&a.attached.every(n=>n===1||n===2)
export const rowCount=(rows:BoxRow[])=>rows.reduce((n,b)=>n+1+(b.attached?.length??0),0)
export const rowName=(a:BoxRow)=>[a.gang,...a.attached??[]].map(n=>n+'G').join(' + ')

// The first case owns the conduit. Grow to the right as seen from the
// chosen face. Derive positions in metres, never round mates to the cm grid.
export function cases<T extends BoxRow>(first:T,back=false){
  const row=[first]
  let x=first.x,prev=first.gang
  for(const gang of first.attached??[]){
    x+=(back?-1:1)*(half(prev)+jointGap+half(gang))
    row.push({...first,x,gang,attached:undefined})
    prev=gang
  }
  return row
}
const half=(n:Gang)=>n===1?.037:.072
