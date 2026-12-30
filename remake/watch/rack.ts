import * as T from 'three'
import {SiteKit} from '../site-kit'
import {stockPlan} from './sequence'
import {assembly} from './handling'

// Store useful cut lengths in the adjacent room, outside the crew route.
// A reused length leaves the rack at the start of its next cut.
export function pipeRack(root:T.Group){
  const k=new SiteKit(),steel=k.material('Rack · steel',0x444f52,.56),
    ochre=k.material('Rack · safety caps',0xebaa2a,.56)
  k.root.name='PVC · retained lengths'
  // Park between the rear wall and the barrow tyre. Give each length
  // a supported channel. Once a piece is reused its slot is free again.
  k.root.position.set(-4.42,0,-2.56)
  k.root.rotation.y=Math.PI/2
  const until:number[]=[]
  const slots=stockPlan.rack.map(({from,used})=>{
    const free=until.findIndex(t=>t<=from)
    const lane=free<0?until.length:free
    until[lane]=used||Infinity
    return lane
  })
  const pitch=.026,width=until.length*pitch
  for(const z of [.06,.56,1.06,1.56]){
    k.block(steel,[0,.022,z],[width+.038,.044,.045],.004)
    for(const s of [-1,1]){
      k.block(steel,[s*(width+.018)*.5,.058,z],[.018,.068,.03],.002)
      k.block(ochre,[s*(width+.018)*.5,.09,z],[.02,.018,.032],.002)
    }
  }
  k.block(steel,[0,.049,.79],[width,.01,1.58],.002)
  for(let i=0;i<=until.length;i++)k.block(steel,[i*pitch-width/2,.056,.79],[.003,.006,1.575],.001)
  k.flush();root.add(k.root)
  const resin=new T.MeshStandardMaterial({color:0xe9e6da,roughness:.48,side:T.DoubleSide})
  const ends=stockPlan.rack.map(({stick,bell,length,from,used},i)=>{
    const shape=bell?[[.00825,0],[.01,0],[.01,length-.032],[.01168,length-.024],[.01168,length],
      [.0101,length],[.0101,length-.023],[.00825,length-.032],[.00825,0]]:
      [[.00825,0],[.01,0],[.01,length],[.00825,length],[.00825,0]]
    const g=new T.LatheGeometry(shape.map(([r,y])=>new T.Vector2(r,y)),20).rotateX(Math.PI/2)
    const offcut=new T.Mesh(g,resin)
    offcut.position.set((slots[i]+.5)*pitch-width/2,.064,1.618-length)
    offcut.name='Stock '+stick+' · '+Math.round(length*1000)+' mm'
    offcut.castShadow=offcut.receiveShadow=true;k.root.add(offcut)
    return (t:number)=>{offcut.visible=t>=from&&(!used||t<used)}
  })
  return (t:number)=>{
    k.root.visible=t>=assembly
    if(k.root.visible)for(const show of ends)show(t)
  }
}
