import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import type {PowerKit,Point} from './tools'

// The shoe stays attached to the machine. Cell brick, catch, contacts and
// capacity gauge slide off together, in the local -Z direction along the rails.
export function slidePack(k:PowerKit,x:number,y:number,z:number,rx:number,large:boolean){
  const {root,tool,nylon,slit,red,rubber,steel,pivot,rod,piece,plate,decal,surface}=k
  const depth=large?.086:.073
  const shoe=pivot(root,'FERRUM 18V · shoe',x,y,z)
  shoe.rotation.x=rx
  const pack=pivot(shoe,'18V · removable battery')
  const cap=large?'8.0 Ah':'5.0 Ah'
  const bumper=surface(0x242a2e,.76)
  const contact=surface(0xb68b53,.32,.72)
  const led=surface(0x70e69b,.29)
  led.emissive.setHex(0x28a85c)
  const block=(parent:T.Group,m:T.MeshStandardMaterial,size:Point,pos:Point,r=.0015,angle=0)=>
    piece(parent,m,new RoundedBoxGeometry(...size,1,r),pos,angle)
  block(shoe,red,[.072,.016,.093],[0,-.004,0],.005)
  block(shoe,slit,[.071,.003,.092],[0,-.012,0])
  for(const s of [-1,1]){
    block(shoe,nylon,[.009,.013,.087],[s*.030,-.014,.001])
    block(shoe,steel,[.006,.002,.083],[s*.024,-.019,.001],.0006)
    block(pack,nylon,[.022,.010,.090],[s*.012,-.018,.001])
  }
  for(const x of [-.015,-.005,.005,.015]){
    block(pack,slit,[.006,.004,.021],[x,-.013,.028])
    block(pack,contact,[.002,.003,.017],[x,-.012,.028],.0005)
  }
  // Two injection-moulded clamshells with the lower rubber shoe returning
  // over the four exposed corners. The label sits on a recessed side panel.
  const h=depth-.04
  block(pack,nylon,[.078,.014,.114],[0,-.027,0],.005)
  block(pack,slit,[.077,.003,.113],[0,-.034,0],.001)
  block(pack,bumper,[.079,h,.119],[0,-.035-h/2,0],.006)
  block(pack,rubber,[.082,.012,.122],[0,-depth+.006,0],.004)
  for(const side of [-1,1]){
    for(const end of [-1,1]){
      const zz=end*.051
      block(pack,rubber,[.009,h+.004,.017],[side*.037,-depth+.006+h*.5,zz],.0035,end*.11)
      for(let j=0;j<3;j++)
        block(pack,nylon,[.0018,.0018,.012],[side*.041,-depth+.013+.005*j,zz],.0005)
      rod(pack,slit,.0032,.0032,.0014,[side*.027,-depth+.0004,zz],0,0,0,16)
      rod(pack,steel,.0019,.0019,.0016,[side*.027,-depth+.0004,zz],0,0,0,6)
    }
    const cy=-.035-h*.42
    block(pack,slit,[.0018,h*.74,.079],[side*.039,cy,0])
    decal(pack,'18V  •  '+cap,'FERRUM   /   Li-ION    FX'+(large?'80':'50'),.075,h*.66,[side*.0401,cy,0],0,side*Math.PI/2,0,'#1d2123')
    for(let i=0;i<6;i++)block(pack,slit,[.002,.004,.003],[side*.0387,-.026,.018+i*.005],.0005,-.32)
    // Raised moulded arrows show which way the locking shoe travels.
    plate(pack,red,[[-.006,0],[.001,.003],[.001,.001],[.006,.001],[.006,-.001],[.001,-.001],[.001,-.003]],.001,[side*.039,-.026,-.008],0,-Math.PI/2,0,.0001)
  }
  const catchKey=pivot(pack,'Release catch',0,-.025,-.054)
  block(catchKey,red,[.045,.017,.013],[0,0,0],.004)
  for(let i=0;i<3;i++)block(catchKey,rubber,[.033,.0012,.0014],[0,-.004+i*.0035,-.0064],.0004)
  block(pack,slit,[.056,.018,.002],[0,-.046,.059])
  for(let i=0;i<4;i++)block(pack,led,[.006,.0035,.0016],[-.008+i*.008,-.046,.060],.0006)
  rod(pack,red,.005,.005,.002,[-.019,-.046,.060],Math.PI/2,0,0,22)
  // Service label recessed between the two replaceable skid ribs. On the
  // grinder this is the face nearest the player's eye.
  const sticker=document.createElement('canvas')
  sticker.width=768;sticker.height=404
  const g=sticker.getContext('2d')!
  g.fillStyle='#24272a';g.fillRect(0,0,768,404)
  g.fillStyle='#c43922';g.fillRect(22,22,724,90)
  g.fillStyle='#f9f4e3';g.font='italic 900 68px Arial';g.fillText('FERRUM',40,92)
  g.font='bold 54px Arial';g.fillText('18 V',589,88)
  g.fillStyle='#ded9cc';g.font='bold 43px Arial'
  g.fillText('FX'+(large?'80':'50')+'     '+cap+'     '+(large?'144':'90')+' Wh',30,174)
  g.font='600 25px Arial';g.fillText('RECHARGEABLE    /    Li-ION    •    SERIES  18',32,220)
  g.fillRect(32,242,704,3)
  g.fillStyle='#b8bab6';g.font='bold 20px monospace'
  g.fillText('USE WITH FX CHARGER ONLY',32,284)
  g.fillText('KEEP DRY  /  DO NOT OPEN',32,316)
  g.fillText('PACK ID    B38  '+(large?'80':'50')+'  071',32,366)
  for(let i=0,x=412;i<63;i++){
    const width=1+(i*53%5)
    g.fillRect(x,268,width,97)
    x+=width+2
  }
  const ink=new T.CanvasTexture(sticker)
  ink.colorSpace=T.SRGBColorSpace;ink.anisotropy=8
  const label=surface(0xffffff,.53);label.map=ink
  piece(pack,label,new T.PlaneGeometry(.076,.040),[0,-depth-.0004,0],Math.PI/2,0,-Math.PI/2)
  for(const s of [-1,1]){
    block(pack,bumper,[.006,.002,.092],[s*.029,-depth,0],.00075)
    for(let i=-3;i<=3;i++)block(pack,slit,[.004,.001,.010],[i*.007,-depth,s*.048],.0004)
  }
  tool.pack=(amount:number)=>{
    const ease=T.MathUtils.smoothstep
    catchKey.position.z=-.054+.004*ease(amount,0,.16)*(1-ease(amount,.77,1))
    pack.position.z=-.119*ease(amount,.13,.92)
    pack.position.y=-.027*ease(amount,.72,1)
  }
  return pack
}
