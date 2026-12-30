// The site faces +Z. One shared clock drives both renderers, the work
// schedule for the lights and the saved time, independently of frame rate.
export const dayLengths=[0,12,24,48,96] as const
export const defaultDay=24
export function dayLength(n?:number){
  return dayLengths.find(m=>m===n)??defaultDay
}
export function hourOfDay(hour:number){
  return hour>=0&&hour<24?hour:((hour%24)+24)%24
}
export function advanceHour(hour:number,seconds:number,minutes:number){
  return minutes>0?hourOfDay(hour+seconds*24/(60*minutes)):hour
}
export function clockLabel(hour:number){
  const minute=Math.floor(hourOfDay(hour)*60+1e-7)%1440
  return [Math.floor(minute/60),minute%60].map(n=>String(n).padStart(2,'0')).join(':')
}
export function hourGap(a:number,b:number){
  const gap=Math.abs(a-b)
  return Math.min(gap,24-gap)
}
export function sunPath(hour:number){
  // Equinox-style arc. The disc rises on the east side at 06:00,
  // crosses the south facade at noon and sets in the west at 18:00.
  const phase=(hour-6)*Math.PI/12
  const noon=55*Math.PI/180
  const x=-Math.cos(phase),y=Math.sin(phase)*Math.sin(noon),z=Math.sin(phase)*Math.cos(noon)
  return {x,y,z}
}
export const lightShift=(hour:number)=>hour>=17.25||hour<6.25
