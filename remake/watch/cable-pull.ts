import {MathUtils} from 'three'
import {runs} from './ring'

// All lengths are taken along the installed centreline, including the
// chases. These are pacing constants for this rehearsal, in metres and s.
export const cableStart=350,longRun=12
const {smoothstep:ease,clamp}=MathUtils
export type Part='feed'|'pull'|'dress'|'lubricate'
export type Call='Pull'|'Give'|'Give straight'
export type Turn={index:number,start:number,offer:number,haul:number,end:number,drift:number,dose:boolean}
export function linePlan(length:number,at:number,bent=false){
  const count=Math.max(2,Math.ceil(length/.7)),turns:Turn[]=[]
  const doses=length>=longRun?Math.min(4,Math.max(2,Math.floor(length/9))):0
  for(let i=0;i<count;i++){
    const dose=Array.from({length:doses},(_,j)=>Math.floor(count*(j+.5)/doses)).includes(i)
    // A crooked offering can catch at the entry. Well aligned strokes
    // have no stop to free the line and no extra signal.
    const drift=bent&&i===Math.floor(count*.37)?(i%2?-1:1)*.86:0
    const offer=at+(dose?2.45:0),haul=offer+.94
    const end=haul+1.12+(drift?1.26:0)
    turns.push({index:i,start:at,offer,haul,end,drift,dose})
    at=end
  }
  return {length,count,turns,doses,finish:at,end:at+.94}
}
function schedule(){
  let at=cableStart
  // At each socket the previous receiver stays with that box to feed
  // the next length. The other person goes around to the next box.
  const order:[number,number,number,number][]=[
    [17,0,2,0],[15,0,1,5.6],[16,1,2,4.85],
    [11,0,2,7.5],[12,0,2,1.35],[13,0,1,5.4],[14,0,1,1.3],
    ...Array.from({length:11},(_,i):[number,number,number,number]=>[i,i%2?2:0,i%2?0:2,i===0?5.9:i===6||i===7?4.7:3.85])
  ]
  return order.map(([id,giver,puller,gap])=>{
    at+=gap
    const run=runs[id],start=at
    const plan=linePlan(run.length,start,[17,15,13,6,10].includes(id))
    at=plan.end
    return {...plan,id,start,giver,puller,label:run.a.name+' → '+run.b.name}
  })
}
export const pairs=schedule()
export const finalCheck=Math.ceil(pairs.at(-1)!.end)+4
export const cableEnd=finalCheck+6
export type Pair=typeof pairs[number]
export function pairAt(t:number){return t<cableStart?undefined:pairs.find(r=>r.start<=t&&t<r.end)}
export const fraction=(t:number,a:number,b:number)=>clamp((t-a)/(b-a),0,1)
export function lineState(plan:ReturnType<typeof linePlan>,time:number,offset?:number){
  const {count,turns,finish,end}=plan
  const turn=turns.find(t=>time<t.end)??turns[count-1]
  const {index,start,offer,haul,end:stop,drift}=turn
  const phase:Part=time>=finish?'dress':time<offer?'lubricate':time<haul?'feed':'pull'
  const feeding=phase==='feed',hauling=phase==='pull'
  const level=phase==='dress'?fraction(time,finish,end):phase==='lubricate'?fraction(time,start,offer):
    feeding?fraction(time,offer,haul):fraction(time,haul,stop)
  const offerU=fraction(time,offer,haul),haulU=fraction(time,haul,stop)
  const skew=offset??(drift*ease(time,offer,haul-.23)*(1-ease(haulU,.46,.78)))
  const jam=ease(Math.abs(skew),.19,.82)
  const lubed=turns.some(t=>t.dose&&time>=t.offer&&index-t.index<=5)
  const effort=jam*(lubed?.53:1)*ease(time,offer+.2,haul)*(1-ease(haulU,.77,.99))
  // Cable motion follows the two hand strokes. A snag takes up slack
  // before making progress. Drawing never completes on a button edge.
  const bentPull=.25*ease(haulU,.025,.32)+.75*ease(haulU,.56,.94)
  const straightPull=ease(haulU,.025,.88)
  const loaded=drift?bentPull:straightPull
  const progress=(index+loaded)/count
  const metres=plan.length*progress
  const arm=feeding?ease(offerU,.08,.92):hauling?1-ease(haulU,.30,.96):0
  const tug=hauling?loaded*(1-ease(haulU,.88,1)):0
  const strain=effort*(.7+.3*Math.sin(level*26))
  const dispensed=plan.length*Math.min(1,(index+ease(offerU,.08,.92))/count)
  const drag=(1+.38*plan.length/longRun)*(lubed?.72:1)*(1+2.7*effort)
  return {index,phase,level,metres,dispensed,progress,arm,tug,skew,effort,strain,lubed,drag,turn}
}
export type CableState=ReturnType<typeof lineState>&{pair:Pair}
export function cableAt(t:number,offset?:number):CableState|undefined{
  const pair=pairAt(t)
  if(pair)return {...lineState(pair,t,offset),pair}
}
export function signalAt(s:CableState){
  const {phase,level,pair,skew}=s
  if(phase==='feed')return {worker:pair.giver,call:'Pull' as Call}
  if(phase==='pull'){
    if(Math.abs(skew)>.25&&level>=.30)return {worker:pair.puller,call:'Give straight' as Call}
    if(level<.79&&(!s.turn.drift||level<.55))return {worker:pair.puller,call:'Give' as Call}
  }
}
