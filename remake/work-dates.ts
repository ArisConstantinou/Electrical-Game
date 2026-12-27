// Save local calendar dates, never instants. Use UTC for arithmetic on the
// date labels so a daylight-saving transition cannot move a job one day.
export type Period='all'|'today'|'week'|'month'
const day=86400000
const pad=(n:number)=>String(n).padStart(2,'0')
const epoch=(s:string)=>Date.parse(s+'T00:00:00Z')
const key=(t:number)=>new Date(t).toISOString().slice(0,10)
export function localDay(now=new Date()){
  return String(now.getFullYear()).padStart(4,'0')+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate())
}
export function validDay(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'0001-01-01')return false
  const t=epoch(value)
  return Number.isFinite(t)&&key(t)===value
}
export function restoreDates(count:number,source?:unknown):(string|null)[]{
  return Array.from({length:count},(_,i)=>{
    const date=Array.isArray(source)?source[i]:null
    return validDay(date)?date:null
  })
}
export function moveDay(s:string,n:number){return key(epoch(s)+n*day)}
export function firstOfMonth(s:string,n=0){
  const d=new Date(epoch(s))
  d.setUTCMonth(d.getUTCMonth()+n,1)
  return key(+d)
}
export function daysInMonth(s:string){
  const d=new Date(epoch(s))
  d.setUTCMonth(d.getUTCMonth()+1,0)
  return d.getUTCDate()
}
export const weekday=(s:string)=>(new Date(epoch(s)).getUTCDay()+6)%7
export function inPeriod(s:string|null,period:Period,today:string){
  if(period==='all')return true
  if(!s)return false
  if(period==='today')return s===today
  if(period==='month')return s.slice(0,7)===today.slice(0,7)
  const offset=(epoch(s)-epoch(today))/day+weekday(today)
  return offset>=0&&offset<7
}

const format=(options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('en-GB',{...options,timeZone:'UTC'})
const dateFormats={
  short:format({day:'numeric',month:'short'}),
  full:format({weekday:'short',day:'numeric',month:'short',year:'numeric'}),
  month:format({month:'long',year:'numeric'})
}
export const dateLabel=(s:string,style:keyof typeof dateFormats='short')=>dateFormats[style].format(epoch(s))
