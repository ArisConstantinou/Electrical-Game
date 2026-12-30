import type {Material,Texture,Vector3} from 'three'

// Shader inputs are kept outside material.userData, which Three JSON-copies
// when cloning the tool, shadow and inspection materials.
export type Finish=
  | {kind:'concrete',grain:Texture|null,relief:Texture|null}
  | {kind:'vest'|'crew'|'tool'|'twill'|'frame'|'floor'|'porcelain'|'skim'|'sand'|'bubble'}
export const finishes=new WeakMap<Material,Finish>()
export const eyeTransforms=new WeakMap<Material,{eye:Vector3,advance:{value:number},axis:Vector3}>()
