import type {Mesh} from 'three'
import {MathUtils} from 'three'
import {WetLoad,kgPerLitre,type Scar} from '../wet-load'
import {progress,trolley,collections} from './sequence'
import {deliver,parked,handwheel,pourFlight} from './handling'

const {sin,cos}=Math
const {smoothstep,clamp}=MathUtils
// Rebuild just the loaded part of the trip on a backwards seek. Integrate
// the same batches at 60 Hz independently of the monitor's refresh rate.
export function cargo(mesh:Mesh){
  const load=new WetLoad(mesh)
  let tick=0,cut=0
  function scrape(i:number,amount:number):Scar{
    const a=collections[i].place,yaw=a.yaw
    const u=.055+.028*sin(3.83*i),v=.007+.033*cos(7.21*i)
    return {x:-u*cos(yaw)-v*sin(yaw),z:u*sin(yaw)-v*cos(yaw),angle:yaw+1.52,amount}
  }
  return (t:number)=>{
    const steps=Math.floor(60*clamp(t-deliver,0,parked-deliver+1.4))
    if(tick>steps||cut>0&&collections[cut-1].at+.735>t){load.reset();tick=cut=0}
    while(tick<steps){
      const now=deliver+(++tick)/60,h=1/30,r=trolley(now),a=trolley(now-h),b=trolley(now+h)
      const ax=(a.x+b.x-2*r.x)/(h*h),az=(a.z+b.z-2*r.z)/(h*h)
      const side=-cos(r.yaw)*ax+sin(r.yaw)*az,forward=-sin(r.yaw)*ax-cos(r.yaw)*az
      load.slump.update(1/60,-side*.035-(b.yaw-a.yaw)*.055/(2*h),.116*r.lift-forward*.035)
    }
    while(cut<collections.length&&t>=collections[cut].at+.735)load.scrape(scrape(cut++,1))
    const contact=cut<collections.length&&t>collections[cut].at+.46?scrape(cut,smoothstep(t-collections[cut].at,.46,.735)):undefined
    const landing=handwheel(t-pourFlight).flow*(.89+.065*sin(21.4*t)+.045*sin(t*34.7))
    load.show(progress(t).litres*kgPerLitre,landing,contact)
  }
}
