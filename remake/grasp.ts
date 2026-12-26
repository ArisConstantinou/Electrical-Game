import {Bone,Quaternion,Vector3} from 'three'
import type {Grip} from './tools'
const up=new Vector3(0,1,0)
const digits=['thumb','index','middle','ring','little']

// All coordinates are expressed in the moving grip frame. Reorient only
// the phalanges, preserving the glove scan's bone lengths and axial roll.
export class FingerFit{
  origin=new Vector3()
  rotation=new Quaternion()
  private base=new Quaternion()
  private pose=new Quaternion()
  private correction=new Quaternion()
  private intoGrip=new Quaternion()
  private at=new Vector3()
  private aim=new Vector3()
  private axis=new Vector3()

  wrap(fingers:Map<string,{b:Bone}>,side:'R'|'L',grip:Grip,tool:string,pressure:number){
    const s=side==='R'?1:-1,r=grip.thickness
    const trigger=s===1&&['hammer','drill','driver','hose'].includes(tool)
    this.intoGrip.copy(grip.q).invert()
    for(const digit of digits){
      this.base.copy(this.rotation)
      this.at.copy(this.origin)
      for(let j=1;j<=3;j++){
        const bone=fingers.get(digit+'.0'+j+'.'+side)!.b
        this.at.add(this.axis.copy(bone.position).applyQuaternion(this.base))
        this.pose.multiplyQuaternions(this.base,bone.quaternion)
        const {x,y,z}=this.at
        if(tool==='tape'){
          if(digit==='thumb'){
            // Curl over the case onto the tape lock.
            if(j===1)this.aim.set(.033-x,.020-y,.032-z)
            else if(j===2)this.aim.set(.012-x,.055-y,.020-z)
            else this.aim.set(-.006-x,.050-y,.004-z)
          }else{
            this.aim.set(j===1?.008-x:-.029-x,0,(j===3?-.021:-.038)-z)
          }
        }else if(tool==='cutter'){
          // Thumb follows the moving handle while the pads draw the
          // stationary leg into the palm. Both handles close about the pin.
          if(digit==='thumb'){
            if(j===1)this.aim.set(.028-.009*pressure-x,.016-y,.029-z)
            else if(j===2)this.aim.set(.006-x,.031-y,.021-z)
            else this.aim.set(-.016-x,.029-y,.019-z)
          }else{
            const far=-.025+.010*pressure
            if(j===1)this.aim.set(.005-x,0,-.024-z)
            else if(j===2)this.aim.set(far-x,0,-.023-z)
            else this.aim.set(far-.020-x,0,.003-z)
          }
        }else if(tool==='box'){
          // Pass the fingers behind the full rear plate, with the thumb
          // across the front lip. Do not route a finger through a knockout.
          if(digit==='thumb'){
            if(j===1)this.aim.set(0,.026,.046)
            else if(j===2)this.aim.set(-.03,.024,.037)
            else this.aim.set(-.045,.019,.036)
          }else{
            this.axis.copy(this.at).applyQuaternion(grip.q)
            this.aim.set(j===1?.003:j===2?-.028:-.052,this.axis.y,j===1?-.036:-.029)
          }
          this.aim.applyQuaternion(this.intoGrip).sub(this.at)
        }else if(digit==='thumb'){
          // Oppose the pad to the fingers rather than extending it parallel
          // to the handle. Leave space above the trigger lever.
          if(j===1)this.aim.set(s*.015-x,.025-y,r+.015-z)
          else if(j===2)this.aim.set(-s*.013-x,.04-y,r+(grip.pose==='rear'?.010:.008)-z)
          else this.aim.set(-s*.016,-.006,-.012)
        }else if(digit==='index'&&tool==='spray'){
          // The top button translates 4 mm relative to the can.
          const cap=.077-.004*pressure
          if(j===1)this.aim.set(.033-x,.058-y,-.003-z)
          else if(j===2)this.aim.set(.015-x,cap+.002-y,-z)
          else this.aim.set(-x,cap-y,-z)
        }else{
          // Each phalanx approaches its own tangent. Thumb and finger
          // thickness come from the skinned mesh around the distal bones.
          const pad=j===3?.0072:j===2?.0077:.0094
          const lever=trigger&&digit==='index'&&j<3?.010+.007*(1-pressure):0
          const d=Math.max(.001,Math.hypot(x,z)),sin=Math.min(1,(r+pad+lever)/d)
          const cos=Math.sqrt(1-sin*sin)
          this.aim.set((-x*cos+s*z*sin)/d,0,(-z*cos-s*x*sin)/d)
        }
        this.correction.setFromUnitVectors(this.axis.copy(up).applyQuaternion(this.pose),this.aim.normalize())
        this.pose.premultiply(this.correction).normalize()
        bone.quaternion.copy(this.base).invert().multiply(this.pose)
        this.base.copy(this.pose)
      }
    }
  }
}
