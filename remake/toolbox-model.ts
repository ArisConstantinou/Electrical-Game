import * as T from 'three'
import {SiteKit} from './site-kit'
import {finishTool} from './tool-finish'
import {wear} from './stock-wear'

// Moulded halves have their own batches. The lid rotates around the pin
// joining the two rear knuckles, never around the centre of its shell.
export function toolboxModel(){
  const shell=new SiteKit(),cover=new SiteKit()
  const root=shell.root,lid=cover.root
  root.name='Operator · portable tool chest';lid.name='Lid · rear hinge'
  const finish=(name:string,hex:number,rough:number,metal=0)=>shell.material(name,hex,rough,1,undefined,undefined,1,metal)
  const amber=finish('Impact resistant amber shell',0xe88a1c,.43)
  const recess=finish('Recessed moulding',0x974414,.61)
  const rim=finish('Glass filled nylon',0x263336,.43)
  const rubber=finish('Rubber guards',0x12181a,.76)
  const pad=finish('Charcoal insert',0x313d3e,.97)
  const black=finish('Shadowed channels',0x080f11,.95)
  // Inside the closed chest the textured foam is protected from splashes.
  const foam=wear('canvas')
  for(const inset of [pad,black]){
    inset.userData.tile=.17
    inset.map=inset.bumpMap=foam
    inset.bumpScale=.00014
  }
  const steel=finish('Steel clasp',0xc7c9c7,.31,.76)
  const zinc=finish('Hinge pin',0x798589,.38,.72)
  const brass=finish('Driver sleeves',0xe8a951,.34,.65)
  const bright=finish('Safety tab',0xffb32c,.37)
  shell.block(rubber,[0,.019,0],[.985,.038,.428],.015)
  shell.block(amber,[0,.073,0],[.982,.121,.421],.018)
  shell.block(rim,[0,.141,0],[1,.028,.436],.009)
  shell.block(black,[0,.155,0],[.97,.008,.405],.004)
  shell.block(pad,[0,.159,0],[.951,.007,.384],.003)
  shell.block(black,[0,.163,-.009],[.68,.005,.329],.002)
  for(const s of [-1,1]){
    for(const z of [-1,1]){
      shell.block(rubber,[s*.463,.077,z*.191],[.084,.144,.067],.012)
      shell.block(rim,[s*.463,.080,z*.22],[.055,.084,.013],.006)
      for(let j=0;j<3;j++)shell.block(rubber,[s*.463,.059+.019*j,z*.226],[.049,.009,.006],.002)
      cover.block(rim,[s*.46,.055,z*.184+.218],[.088,.109,.067],.01)
    }
    shell.block(recess,[s*.352,.075,.209],[.148,.09,.009],.004)
    shell.block(rubber,[s*.334,.094,.218],[.106,.12,.021],.006)
    // Stainless draw latch, bridge, locking tongue and recessed screws.
    shell.block(zinc,[s*.334,.098,.234],[.079,.09,.016],.006)
    shell.block(steel,[s*.334,.091,.245],[.064,.053,.009],.003)
    shell.block(black,[s*.334,.09,.25],[.047,.015,.003],.001)
    shell.rod(steel,[s*.334-.046,.134,.245],[s*.334+.046,.134,.245],.009,14)
    for(const k of [-1,1])shell.rod(zinc,[s*.334+k*.026,.057,.237],[s*.334+k*.026,.057,.243],.004,10)
    for(let i=0;i<4;i++)shell.block(recess,[s*(.22+i*.013),.075,.212],[.005,.074,.005],.002)
    shell.block(rim,[s*.161,.072,.227],[.064,.09,.036],.009)
    shell.rod(steel,[s*.161,.074,.225],[s*.161,.074,.254],.014,16)
    shell.block(rubber,[s*.161,.062,.28],[.033,.035,.086],.008)
    shell.rod(zinc,[s*.225-.072,.156,-.218],[s*.225+.072,.156,-.218],.013,16)
    for(const k of [-1,1])shell.rod(rubber,[s*.225+k*.05-.016,.156,-.218],[s*.225+k*.05+.016,.156,-.218],.017,14)
    // Indexed bit racks at the sides of the tray.
    shell.block(rubber,[s*.404,.164,.002],[.11,.009,.328],.004)
    for(let i=0;i<7;i++){
      const z=-.129+.043*i,x=s*.4
      shell.rod(steel,[x-.043,.173,z],[x+.043,.173,z],.0075,6)
      shell.rod(brass,[x-.023,.173,z],[x+.016,.173,z],.009,6)
      shell.rod(rim,[x+.018,.173,z],[x+.032,.173,z],.008,6)
    }
  }
  shell.block(rim,[0,.06,.319],[.355,.051,.041],.013)
  shell.block(rubber,[0,.058,.321],[.241,.054,.045],.014)
  for(let i=-7;i<=7;i++)shell.block(rim,[i*.014,.057,.342],[.005,.033,.005],.002)
  // Outer ribs are visible before opening, the recessed foam faces the
  // operator when open. No intersecting lid through the front latches.
  cover.block(amber,[0,.057,.218],[.985,.101,.423],.016)
  cover.block(rim,[0,.014,.218],[.997,.027,.434],.006)
  cover.block(rubber,[0,.002,.218],[.955,.011,.384],.005)
  cover.block(pad,[0,-.003,.218],[.924,.01,.354],.005)
  for(let i=-6;i<=6;i++){
    cover.block(recess,[i*.067,.106,.217],[.042,.009,.27],.004)
    cover.block(amber,[i*.067,.112,.217],[.034,.009,.254],.004)
  }
  for(const sign of [-1,1]){
    for(let i=0;i<5;i++){
      cover.block(rubber,[sign*.408,-.01,.108+i*.047],[.069,.008,.021],.004,[0,sign*.39,0])
    }
    for(const z of [.049,.388])cover.rod(zinc,[sign*.453,-.004,z],[sign*.453,-.012,z],.006,12)
    cover.block(bright,[sign*.242,-.01,.349],[.163,.006,.008],.002)
    cover.block(black,[sign*.242,-.01,.333],[.163,.006,.004],.001)
  }
  shell.flush(false);cover.flush(false)
  const canvas=document.createElement('canvas')
  canvas.width=512;canvas.height=104
  const ink=canvas.getContext('2d')!
  ink.fillStyle='#132323';ink.fillRect(0,0,512,104)
  ink.fillStyle='#ffae2c';ink.font='italic 900 79px Arial';ink.fillText('WIRE',18,81,238)
  ink.fillStyle='#f8edd3';ink.font='700 35px Consolas, monospace';ink.fillText('SITE KIT',285,47)
  ink.font='700 26px Consolas, monospace';ink.fillText('14 TOOLS',286,81)
  const badge=new T.CanvasTexture(canvas)
  badge.colorSpace=T.SRGBColorSpace;badge.anisotropy=4
  const mark=new T.Mesh(new T.PlaneGeometry(.225,.046),new T.MeshStandardMaterial({map:badge,roughness:.58}))
  mark.rotation.x=Math.PI/2;mark.position.set(0,-.011,.353)
  lid.add(mark)
  lid.position.set(0,.156,-.218)
  root.add(lid)
  finishTool(root,'chest')
  return {root,lid}
}
