import * as T from 'three'
import { initialPlan } from '../remake/plan'
import {ports} from '../remake/ports'
import { Work } from '../remake/work'
import {toolTexture} from '../remake/tool-finish'
import type { Aim, Wall, World } from '../remake/world'

function check(ok:boolean,reason:string){
  if(!ok)throw new Error('Free boxes: '+reason)
}

const left=-.45,right=.45,level=1
// A 120 mm high cut, away from both planned jobs. There is enough masonry
// between the two independent recesses for fittings on opposite faces.
function fixture(){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),root=new T.Group(),objects=new T.Group()
  scene.add(root);root.add(objects);root.updateMatrixWorld(true)
  const spec={...initialPlan.walls[0],x:0,z:0}
  const contactDepth=(x:number,y:number,back:boolean)=>
    Math.abs(x)<.65&&Math.abs(y-level)<=.06?(back?.054:.052):0
  const body={contactDepth,depthAt:(x:number,y:number)=>contactDepth(x,y,false)}
  const wall={root,objects,spec,body} as unknown as Wall
  const world={
    scene,camera,walls:[wall],plan:{...structuredClone(initialPlan),walls:[spec]},
    ray:new T.Raycaster(),rig:{tipWorld:(v:T.Vector3)=>v.set(.15,1.1,.36)},
    station:{servings:8,act:()=>null}
  }
  let message=''
  const work=new Work(world as unknown as World,m=>{message=m},()=>{})
  function aim(x:number,back=false,y=level):Aim{
    const depth=contactDepth(x,y,back)
    const local=new T.Vector3(x,y,back?depth-spec.depth:-depth)
    camera.position.set(x,y,back?-spec.depth-.55:.55)
    camera.lookAt(local);camera.updateMatrixWorld()
    return {wall,local,world:local.clone(),distance:camera.position.distanceTo(local),back}
  }
  function tap(tool:'pvc'|'box',x:number,back=false,y=level){
    message=''
    if(work.tool!==tool)work.equip(tool)
    const frame=(press=false,release=false)=>{
      work.sense(aim(x,back,y))
      work.update(1/60,press,press,release)
      work.afterPose()
    }
    for(let i=0;i<20;i++)frame()
    frame(true);frame(false,true)
    for(let i=0;i<20;i++)frame()
    return message
  }
  return {work,wall,aim,tap}
}

function connected(work:Work,back=false){
  const pipes=work.pvc.pipes.filter(p=>p.back===back)
  check(pipes.length===1,'expected one connected pipe on this face')
  const pipe=pipes[0]
  for(const [index,x] of [left,right].entries()){
    const box=work.boxes.items.find(b=>b.back===back&&Math.abs(b.x-x)<.0021&&Math.abs(b.y-level)<.0021)
    check(!!box&&box.wall===pipe.wall&&box.gang===index+1,'wrong box, wall, side or gang')
    const link=pipe.links[index]
    check(!!link&&link.box===box?.id&&!!link.port,'pipe endpoint missing its own box port')
    const p=pipe.path[index===0?0:pipe.path.length-1]
    const face=x+(index===0?.037:-.072)
    const inset=(face-p.x)*(index===0?1:-1)
    check(Math.abs(inset-.006)<.0021,'endpoint does not enter the casing by 6 mm')
    check(Math.abs(Math.abs(p.y-level)-.017)<.0021,'endpoint misses both side ports')
    check(Math.abs(p.z-(back?-.1815:-.0185))<1e-6,'endpoint on wrong wall plane')
    const side=(index===0)!==back?'R':'L'
    check(link?.port===side+(p.y>level?'17':'-17'),'link names a different or mirrored knockout')
  }
}

function installedTile(wall:Wall){
  const box=wall.objects.getObjectByName('Moulded back box · knockout webs')
  const pvc=wall.objects.getObjectByName('20 mm PVC · open bore')
  const tile=box instanceof T.Mesh&&toolTexture(box.material)
  check(!!tile&&pvc instanceof T.Mesh&&toolTexture(pvc.material)===tile,'Fitting finish lost on the wall')
  return tile
}

export function freeBoxCases(){
  // Photo 3903. Snapping is mirrored in rear-wall work, including
  // which of the two ends of the bank remains available for PVC.
  for(const back of [false,true]){
    const f=fixture(),bank=f.work.boxes
    bank.gang=2;f.tap('box',0,back)
    bank.gang=1;f.tap('box',.132,back);f.tap('box',.224,back)
    check(bank.items.length===3&&Math.abs(bank.items[1].x-.125)<1e-8&&Math.abs(bank.items[2].x-.215)<1e-8,'2+1+1 snap '+JSON.stringify(bank.save()))
    const free=()=>bank.items.slice().sort((a,b)=>a.x-b.x).map(b=>ports(b).filter(p=>p.normal.x!==0).length).join()
    check(free()==='2,0,2','coupled sockets offered to PVC')
    check(ports(bank.items[0]).filter(p=>p.normal.x).every(p=>p.normal.x<0),'wrong side reserved')
    bank.restore(JSON.parse(JSON.stringify(bank.save())))
    check(free()==='2,0,2','couplers lost on reload')
    bank.remove(f.aim(.125,back))
    check(free()==='4,4','couplers not released')
    f.tap('box',.125,back)
    check(free()==='2,0,2','cannot reinsert middle case')
  }

  const {work,wall,aim,tap}=fixture()
  tap('box',-.9)
  check(work.boxes.items.length===0,'box fitted on uncut clay')
  work.boxes.gang=1
  const first=tap('box',left)
  check(work.boxes.items.length===1,'unmarked 1G refused: '+first)
  work.boxes.gang=2
  const second=tap('box',right)
  check(work.boxes.items.length===2,'unmarked 2G refused: '+second)
  work.boxes.place(aim(left+.06))
  check(work.boxes.items.length===2,'overlapping casing accepted')
  work.boxes.gang=1
  const rear=tap('box',left,true)
  check(work.boxes.items.length===3&&work.boxes.items.some(b=>b.wall===wall&&b.back),'rear box refused: '+rear)
  check(work.jobs.every(j=>!j.placed),'free box changed a planned job')
  tap('pvc',left)
  check(!!work.pvc.start,'first box did not capture the pipe end')
  const result=tap('pvc',right)
  check(work.pvc.pipes.length===1,'two-box connection failed: '+result)
  connected(work)
  const originalTile=installedTile(wall)
  work.boxes.place(aim(0))
  check(work.boxes.items.length===3,'box intersected the middle of installed PVC')

  const saved=JSON.parse(JSON.stringify({boxes:work.boxes.save(),pipes:work.pvc.save()}))
  const fresh=fixture()
  fresh.work.boxes.restore(saved.boxes)
  fresh.work.pvc.restore(saved.pipes)
  check(fresh.work.boxes.items.length===3,'save lost a box')
  check(fresh.work.boxes.items.every(b=>b.wall===fresh.wall),'restore retained stale wall references')
  connected(fresh.work)
  check(installedTile(fresh.wall)!==originalTile,'New game borrowed a texture from the previous rig')
  const midpoint=fresh.work.pvc.pipes[0].path
  const p=midpoint[Math.floor(midpoint.length/2)]
  fresh.work.pvc.adjust(fresh.aim(p.x,false,p.y))
  check(fresh.work.pvc.pipes.length===0&&fresh.work.boxes.items.length===3,'lifting PVC disturbed its boxes')
  fresh.work.boxes.remove(fresh.aim(left))
  check(fresh.work.boxes.items.length===2&&fresh.work.boxes.items.some(b=>b.back),'front removal disturbed rear box')
  fresh.work.boxes.gang=2
  fresh.tap('box',right,true)
  fresh.tap('pvc',left,true)
  fresh.tap('pvc',right,true)
  connected(fresh.work,true)

  // Two directions must use two real ports on the shared box.
  const branch=fixture()
  for(const x of [left,0,right])branch.tap('box',x)
  for(const x of [left,right]){
    branch.tap('pvc',0)
    branch.tap('pvc',x)
  }
  const centre=branch.work.boxes.items.find(b=>Math.abs(b.x)<.001)!
  const used=branch.work.pvc.used(centre.id)
  check(used.length===2&&new Set(used.map(key=>key[0])).size===2,'second run reused a port')
  branch.work.boxes.remove(branch.aim(0))
  check(branch.work.boxes.items.length===3,'connected case lifted through its pipes')

  // Reverse the order. The loose pipe finishes at the future knockout centres.
  const loose=fixture()
  loose.tap('pvc',left+.037-.006,false,level+.017)
  loose.tap('pvc',right-.072+.006,false,level+.017)
  check(loose.work.pvc.pipes.length===1,'pipe-first run failed')
  check(loose.work.pvc.pipes[0].links.every(l=>l===null),'loose pipe acquired phantom links')
  loose.work.boxes.gang=1
  loose.tap('box',left)
  loose.work.boxes.gang=2
  loose.tap('box',right)
  connected(loose.work)
  console.log('Free boxes: solid refusal, both faces, 1G–2G links, overlap, restore, lift and pipe-first refit passed.')
}
