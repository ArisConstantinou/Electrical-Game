import assert from 'node:assert/strict'
import * as T from 'three'
import {TurnedSheets,leafIndex} from '../remake/clipboard-leaves'
import {ClipboardTurn} from '../remake/clipboard-turn'
import {PencilDock} from '../remake/clipboard-pencil'
import {pencilRotation} from '../remake/clipboard-grip'
import {socketRow,socketBase,socketRoutes} from '../remake/socket-routes'
import {slabGuide,slabReach} from '../remake/floor-route'
import {fitWallCamera} from '../remake/plan-view'
import {initialPlan} from '../remake/plan'
import {snapFixing} from '../remake/plan-layout'
import {transferPlan} from '../remake/plan-transfer'
import {site} from './spray-install-cases'

function foldCases(){
  const sheets=new TurnedSheets(),dock=new PencilDock()
  const nib=new T.Vector3(),tilt=new T.Quaternion(),axis=new T.Vector3()
  for(const [w,h] of [[.26,.27],[.18,.36],[.26,.12],[.26,.115]]){
    sheets.fit(w,h,.004,.021)
    for(const name of ['work','crew','plan','settings','crew','work']){
      const count=leafIndex(name)
      sheets.show(count)
      const visible=sheets.root.children.filter(g=>g.visible)
      assert.equal(visible.length,count)
      let crown=h/2
      for(const leaf of visible){
        const paper=(leaf.children[0] as T.Mesh<T.PlaneGeometry>).geometry
        const {position:p}=paper.attributes
        const stride=paper.parameters.widthSegments+1
        let peak=-Infinity
        for(let i=0;i<p.count;i+=stride)peak=Math.max(peak,p.getY(i))
        assert.ok(peak>crown+.0015,'Separate crowns at the top of the backing')
        crown=peak
        assert.ok(Math.abs(p.getY(0)-(h/2-.021))<1e-6,'Continuous fold from the clamp')
        for(let i=p.count-stride;i<p.count;i++){
          assert.ok(p.getZ(i)<-.012&&p.getY(i)<h/2-.04,'Full tail must hang behind the wood')
        }
        for(let i=0;i<p.count;i++){
          const z=p.getZ(i)
          assert.ok(z>=-.00165||z<=-.0102||p.getY(i)>h/2,'Sheet crosses the backing')
        }
      }
    }
    dock.fit(w,h)
    dock.pose(.1,false,false,nib,tilt,true)
    const home=dock.nib.clone()
    axis.set(0,1,0).applyQuaternion(pencilRotation).applyQuaternion(dock.tilt)
    assert.ok(home.y<h/2&&home.y-dock.lengthScale*.176>-h/2,'Pencil fits on the left edge')
    assert.ok(home.x<-w/2+.003,'Carrier stays clear of page controls')
    for(const distance of [.029,.134]){
      const p=home.clone().addScaledVector(axis,distance*dock.lengthScale).sub(dock.mount.position)
        .applyQuaternion(dock.mount.quaternion.clone().invert())
      assert.ok(Math.abs(p.x)<1e-6&&Math.abs(p.z-.00885)<1e-6,'Pencil centred inside both clips')
    }
    for(let i=0;i<24;i++)dock.pose(1/60,true,false,nib,tilt,false)
    assert.ok(dock.ready&&dock.nib.distanceTo(nib)<.00001&&dock.hand.distanceTo(nib)<.00001)
    for(let i=0;i<24;i++)dock.pose(1/60,false,false,nib,tilt,false)
    assert.ok(!dock.ready&&dock.nib.distanceTo(home)<.00001,'Pencil returns to its carrier')
  }
}

// Exercise a real page turn at several frame rates, including direct jumps.
// Mock only the canvas snapshot. The curl and all backing vertices are live.
function turnCases(){
  const canvas={width:590,height:680,getContext:()=>({clearRect(){},drawImage(){}})}
  const globals={document:{createElement:()=>canvas},getComputedStyle:()=>({left:'12px',bottom:'12px',paddingTop:'56px'}),
    matchMedia:()=>({matches:false})}
  const prior=new Map(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  try{
    for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,value})
    const board=new T.Group()
    const turn=new ClipboardTurn(board,new T.MeshStandardMaterial(),new T.CanvasTexture(canvas as unknown as HTMLCanvasElement))
    const pile=board.getObjectByName('Clipboard · folded pages')!
    const live=board.children.find(child=>child!==pile)!
    const paper={offsetWidth:590,offsetHeight:680} as HTMLElement
    for(const [from,to,h,fps] of [[0,3,.31,60],[3,0,.31,120],[1,3,.12,30],[3,1,.12,60],[2,1,.31,30]]){
      turn.index(from,.26,h,.006,.025)
      turn.start(to,paper)
      for(let n=0;n<fps&&turn.active;n++){
        turn.update(1/fps,.26,h)
        const leaves=[live,...pile.children].filter(g=>g.visible)
        assert.equal(leaves.length,turn.active?Math.max(from,to):to,'Each skipped sheet travels with the active leaf')
        for(const leaf of leaves){
          const p=(leaf.children[0] as T.Mesh<T.PlaneGeometry>).geometry.attributes.position
          for(let i=0;i<p.count;i++){
            const z=p.getZ(i)
            assert.ok(z>=-.00165||z<=-.0102||p.getY(i)>=h/2,'Moving sheet intersects wood')
          }
        }
      }
      assert.equal(turn.active,false)
      assert.equal(pile.children.filter(g=>g.visible).length,to)
    }
  }finally{
    for(const [key,descriptor] of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor)
    else Reflect.deleteProperty(globalThis,key)
  }
}

function slabViewCases(){
  const eye=new T.PerspectiveCamera(42,1,.025,400)
  const vertex=new T.Vector3(),up=new T.Vector3(0,1,0)
  for(const rear of [false,true])for(const yaw of [0,1.13]){
    const wall={...initialPlan.walls[0],yaw}
    const routes=socketRoutes(socketRow(wall,rear,1),wall).filter(r=>r.floor?.kind==='pipe')
    const paths=routes.map(r=>slabGuide(r.points[0],r.to!==undefined?r.points.at(-1):undefined))
    assert.equal(paths.length,5)
    assert.ok(paths.every(path=>path.some(p=>p.z>.29)))
    for(const [w,h,bar] of [[833,887,60],[1280,667,60],[390,768,101],[700,290,64]]){
      const k=fitWallCamera(eye,wall,rear,w,h,bar,true)
      const distance=eye.near+slabReach,near=k*distance/eye.near
      const originY=(h+bar)/2-(near-k)*wall.height/4
      for(const path of paths)for(const p of path){
        const v=vertex.set(p.x,p.y,rear?-wall.depth-p.z:p.z)
          .applyAxisAngle(up,yaw).add(new T.Vector3(wall.x,0,wall.z)).project(eye)
        assert.ok(Math.abs(v.x)<1&&Math.abs(v.z)<1&&v.y>-1&&(1-v.y)*h/2>bar,'Wall view clips the slab run')
        const scale=k*distance/(distance-p.z)
        assert.ok(Math.abs(v.x*w/2-scale*p.x*(rear?-1:1))<1e-6)
        assert.ok(Math.abs((1-v.y)*h/2-originY+scale*(p.y-wall.height/2))<1e-6)
      }
    }
  }
}

export function clipboardSiteCases(){
  slabViewCases()
  foldCases()
  turnCases()
  for(const via of ['floor','over'] as const){
    const s=site(1,2.8,4.8)
    try{
      const {work,team,body}=s,wall=work.world.walls[0]
      const points=socketRow(wall.spec,false,1,via)
      assert.equal(points.length,4)
      for(const p of points){
        assert.ok(Math.abs(snapFixing(wall.spec,p.x+.01,p.y,p.via).y-.037-socketBase)<1e-8)
      }
      const result=transferPlan(team,points)
      assert.equal(result.error,'')
      assert.equal(team.count,3)
      s.tick()
      assert.deepEqual(team.sprayJobs.filter(j=>j.owner>=0).map(j=>j.owner).sort(),[0,1,2])
      assert.equal(body.serialize().blows,0)
      s.station.servings=32 // Simulated mixed pail. See supply cases for the real mixer.
      s.arrive()
      let reloaded=false
      for(let i=0;i<12000&&team.sprayJobs.length;i++){
        s.tick()
        if(!reloaded&&work.pvc.pipes.length>=2&&!work.settling){
          s.reload();reloaded=true
        }
      }
      assert.ok(reloaded)
      assert.equal(team.sprayJobs.length,0,JSON.stringify(team.status()))
      assert.equal(s.workers.size,3)
      assert.ok(body.serialize().blows>500)
      for(let pass=0;pass<2;pass++){
        const cases=work.boxes.items.slice().sort((a,b)=>a.x-b.x)
        assert.equal(cases.length,4)
        const sign=via==='floor'?'B':'T'
        for(const [i,b] of cases.entries()){
          assert.ok(Math.abs(b.y-.037-.5)<1e-8&&b.x===points[i].x)
          assert.ok(b.gang===2&&b.levelled&&b.mortar===1)
          assert.deepEqual(work.pvc.used(b.id).sort(),[sign+'-48',sign+'48'])
        }
        assert.equal(work.pvc.pipes.length,5)
        const links:string[]=[],tails:number[]=[]
        for(const p of work.pvc.pipes){
          assert.ok(p.secured&&p.crew&&p.length>0&&p.length<=3)
          assert.equal(!!p.floor,via==='floor')
          if(p.floor){
            const guide=slabGuide(p.path[0],p.links[1]?p.path.at(-1):undefined)
            assert.ok(guide.length>0&&guide.every(q=>p.path.some(v=>q.distanceToSquared(v)<1e-10)),'Floor preview must follow the fitted pipe')
          }
          const a=cases.findIndex(b=>b.id===p.links[0]?.box)
          if(p.links[1])links.push([a,cases.findIndex(b=>b.id===p.links[1]?.box)].sort().join('-'))
          else{
            tails.push(a)
            if(via==='floor'){
              assert.equal(p.floor?.turns,1)
              const end=p.path.at(-1)!
              assert.ok(Math.abs(end.y-.012)<.005&&Math.abs(p.path.at(-2)!.y-end.y)<1e-5)
            }
          }
        }
        assert.deepEqual(links.sort(),['0-1','1-2','2-3'])
        assert.deepEqual(tails.sort(),[0,3])
        assert.ok(result.runs.every(run=>team.planComplete(run)),'All assigned segments retained after reload')
        if(!pass)s.reload()
      }
    }finally{s.body.dispose()}
  }
  console.log('Persistent page folds, docked pencil and both four-socket chains passed, including shift recovery.')
}
