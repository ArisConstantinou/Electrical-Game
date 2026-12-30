import {MathUtils,type Vector3} from 'three'
import type {Aim} from './world'

// Working height for the two-handed SDS tool, measured from the floor.
// Stay on the platform across small height changes in the painted line.
export const ladderHeight=1.85,ladderReturn=1.72

// Floor distance to a chisel contact. Close the stance progressively as
// the support arm spends more of its reach above or below the shoulder.
export function chiselReach(y:number){
  const {smoothstep}=MathUtils
  return .87-.12*(1-smoothstep(y,.31,.64))-.095*(1-smoothstep(y,.04,.32))
    -.10*smoothstep(y,1.42,1.78)-.37*smoothstep(y,1.78,2.38)
}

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
  pipeStock?:import('./pvc-stock').CutList
  inlet?:Vector3
  chisel?:Aim
  traversing?:boolean
  ladderLead?:number
  ladderTop?:number
  wallReach?:number
  pointed?:boolean
}
