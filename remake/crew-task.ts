import type {Vector3} from 'three'

// Floor stance and contact point are in world metres. Zero yaw faces -Z.
// A phase covers one action, including its approach and recovery.
export interface CrewPose {
  x:number
  z:number
  yaw:number
  tool:string
  target:Vector3
  phase:number
  gang:1|2
  angle:number
  action:string
  pipe?:Vector3[]
}
