import * as T from 'three'
import {sliderX} from './clipboard-target'

const events=['focusin','focusout','pointerover','pointerout','pointerdown','pointerup','pointercancel','scroll','input','change','load']
const ink='#153e3d'
const px=(v:string)=>parseFloat(v)||0
type Paint=CanvasRenderingContext2D
type Box=Pick<DOMRect,'x'|'y'|'width'|'height'>

function box(c:Paint,x:number,y:number,w:number,h:number,r=0){
  c.beginPath()
  c.roundRect(x,y,w,h,r)
}
function line(c:Paint,x:number,y:number,u:number,v:number,color:string,width=1){
  c.beginPath();c.moveTo(x,y);c.lineTo(u,v)
  c.lineWidth=width;c.strokeStyle=color;c.stroke()
}
function font(c:Paint,s:CSSStyleDeclaration){
  c.font=s.fontStyle+' '+s.fontWeight+' '+s.fontSize+' '+s.fontFamily
  c.letterSpacing=s.letterSpacing==='normal'?'0px':s.letterSpacing
  c.fillStyle=s.color
  c.textAlign='left';c.textBaseline='alphabetic'
}
function text(c:Paint,str:string,b:Box,max=b.width){
  if(!str||max<=0)return
  const metrics=c.measureText(str)
  if(metrics.width>max+1&&max<b.width-1){
    let lo=0,hi=str.length
    while(lo<hi){
      const m=Math.ceil((lo+hi)/2)
      if(c.measureText(str.slice(0,m)+'…').width>max)hi=m-1
      else lo=m
    }
    str=str.slice(0,lo)+'…'
  }
  const offset=(metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)*.5
  c.fillText(str,b.x,b.y+b.height*.5+(Number.isFinite(offset)?offset:b.height*.29),max+.25)
}

// Positions come from the browser's real line boxes, including flex gaps,
// wrapped descriptions, the scrolled roster and the individual key caps.
function lettering(c:Paint,node:Text,s:CSSStyleDeclaration,rect:DOMRect,range:Range){
  const raw=node.data
  if(!raw.trim())return
  range.selectNodeContents(node)
  const lines=range.getClientRects()
  if(!lines.length)return
  font(c,s)
  const draw=(value:string,b:Box)=>{
    if(!s.whiteSpace.startsWith('pre'))value=value.trim().replace(/[\t\n ]+/g,' ')
    if(s.textTransform==='uppercase')value=value.toUpperCase()
    const max=s.textOverflow==='ellipsis'?Math.min(b.width,rect.right-b.x):b.width
    text(c,value,b,max)
  }
  if(lines.length===1){draw(raw,lines[0]);return}
  // Only wrapped runs need extra ranges. The DOM knows where the font
  // actually broke each line, including forced breaks in the crew log.
  let start=0,end=0,row:Box|undefined
  for(const token of raw.matchAll(/\S+/g)){
    const at=token.index
    range.setStart(node,at);range.setEnd(node,at+token[0].length)
    const word=range.getBoundingClientRect()
    if(!row||Math.abs(word.y-row.y)>1){
      if(row)draw(raw.slice(start,end),row)
      start=at
      row={x:word.x,y:word.y,width:word.width,height:word.height}
    }else row.width=word.right-row.x
    end=at+token[0].length
  }
  if(row)draw(raw.slice(start,end),row)
}

// The board and stock are immutable between resizes. Keep them separate
// from the live ink so that a selection change only copies this layer.
function stationery(c:Paint,w:number,h:number,board:HTMLElement){
  const paper=getComputedStyle(board,'::before')
  const x=px(paper.left)+1,y=px(paper.top)+1
  const width=w-x-px(paper.right)-1,height=h-y-px(paper.bottom)-1
  const corner=px(getComputedStyle(board).borderRadius)
  let seed=298417
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  c.save()
  box(c,0,0,w,h,corner);c.clip()
  const wood=c.createLinearGradient(0,0,w,h*.38)
  wood.addColorStop(0,'#724325');wood.addColorStop(.33,'#a26b3a')
  wood.addColorStop(.75,'#965c30');wood.addColorStop(1,'#663d27')
  c.fillStyle=wood;c.fillRect(0,0,w,h)
  for(let i=0;i<850;i++){
    const u=random()*w,v=random()*h,a=random()*26-13
    c.beginPath();c.moveTo(u,v-h)
    c.bezierCurveTo(u+a,v-h*.52,u-a,v,u+6,v+h)
    c.strokeStyle=random()<.6?'#50230718':'#f6c58420'
    c.lineWidth=.25+random()*1.25;c.stroke()
  }
  for(const [d,color] of [[.5,'#542e17'],[1.6,'#ffe9b78c'],[3.1,'#55290665']] as const){
    box(c,d,d,w-d*2,h-d*2,corner-d)
    c.strokeStyle=color;c.lineWidth=1;c.stroke()
  }
  c.save()
  c.shadowColor='#25170bd9';c.shadowBlur=13;c.shadowOffsetY=7;c.shadowOffsetX=2
  c.fillStyle='#bcab82';c.fillRect(x+1.5,y+4,width,height)
  c.restore()
  c.fillStyle='#e2d4b0';c.fillRect(x+2,y+3,width,height)
  c.fillStyle='#a59876';c.fillRect(x+.75,y+2,width,height)
  c.fillStyle='#f7edce';c.fillRect(x+.75,y+1,width,height)
  const sheet=c.createLinearGradient(x,y,x+width,y+height)
  sheet.addColorStop(0,'#fffdf2');sheet.addColorStop(.48,'#faf4e1');sheet.addColorStop(1,'#f1e7cd')
  c.fillStyle=sheet;c.fillRect(x,y,width,height)
  c.strokeStyle='#fffced';c.strokeRect(x+.5,y+.5,width-1,height-1)
  for(let i=0;i<width*height*.11;i++){
    c.fillStyle=random()<.5?'#775b3211':'#fffdf589'
    c.fillRect(x+random()*width,y+random()*height,.28+random()*1.4,.28+random()*.62)
  }
  for(let v=y+26;v<y+height-1;v+=26)line(c,x+1,v,x+width-1,v,'#5088972c',.8)
  const margin=x+(x<12?13.5:22.5)
  for(const a of [margin,margin+3])line(c,a,y+1,a,y+height-1,'#b8563846',.82)
  c.restore()
  return {x,y,width,height,header:px(getComputedStyle(board).paddingTop)}
}

function frame(c:Paint,el:HTMLElement,b:DOMRect,s:CSSStyleDeclaration){
  const {x,y,width:w,height:h}=b,r=px(s.borderTopLeftRadius)
  if(el.classList.contains('cp-face')){
    c.shadowColor='#291d1055';c.shadowBlur=3;c.shadowOffsetY=3
    c.fillStyle='#a1b29f';c.fillRect(x,y,w,h)
    c.shadowColor='transparent'
  }
  if(s.backgroundColor!=='rgba(0, 0, 0, 0)'){
    box(c,x,y,w,h,r);c.fillStyle=s.backgroundColor;c.fill()
  }
  if(el.classList.contains('cp-person-row')&&el.matches(':focus')){
    const hi=c.createLinearGradient(x,y,b.right,y+6)
    hi.addColorStop(0,'#efc968b0');hi.addColorStop(1,'#f6df995c')
    c.fillStyle=hi;c.fillRect(x,y,w,h)
  }
  const t=px(s.borderTopWidth),u=px(s.borderBottomWidth),l=px(s.borderLeftWidth),v=px(s.borderRightWidth)
  if(t||u||l||v){
    if(t===u&&t===l&&t===v&&s.borderColor===s.borderTopColor){
      box(c,x+t/2,y+t/2,w-t,h-t,r)
      c.lineWidth=t;c.strokeStyle=s.borderTopColor;c.stroke()
    }else{
      if(t){
        if(s.borderTopStyle==='dashed')c.setLineDash([4,3])
        line(c,x,y+t*.5,b.right,y+t*.5,s.borderTopColor,t)
        c.setLineDash([])
      }
      if(u&&s.borderBottomStyle==='double'){
        for(const offset of [.5,2.5])line(c,x,b.bottom-offset,b.right,b.bottom-offset,s.borderBottomColor)
      }else if(u)line(c,x,b.bottom-u/2,b.right,b.bottom-u/2,s.borderBottomColor,u)
      if(l)line(c,x+l/2,y,x+l/2,b.bottom,s.borderLeftColor,l)
      if(v)line(c,b.right-v/2,y,b.right-v/2,b.bottom,s.borderRightColor,v)
    }
  }
  if(s.outlineStyle!=='none'&&px(s.outlineWidth)){
    const a=px(s.outlineWidth),d=px(s.outlineOffset)+a*.5
    box(c,x-d,y-d,w+2*d,h+2*d,Math.max(0,r+d))
    c.strokeStyle=s.outlineColor;c.lineWidth=a;c.stroke()
  }
}

// Draw through the same texture as the ruled sheet so the labels bend
// with it. Keep the larger rectangular hit areas level for touch input.
function sticker(c:Paint,el:HTMLElement,b:DOMRect,s:CSSStyleDeclaration){
  const work=el.dataset.page==='work',current=el.hasAttribute('aria-current')
  const hover=!current&&el.matches(':hover,:focus'),w=b.width-3,h=b.height-(current||hover?6:9)
  const curl=hover?10:7
  c.translate(b.x+b.width/2,b.y+b.height/2+(hover?-2:1))
  c.rotate(work?-.049:.038)
  c.translate(-w/2,-h/2)
  c.beginPath()
  c.moveTo(1,.6);c.lineTo(w-.6,0);c.lineTo(w,h-curl)
  c.lineTo(w-curl,h);c.quadraticCurveTo(w*.44,h-.9,0,h-.3);c.closePath()
  const paper=c.createLinearGradient(0,0,3,h)
  const bright=current||hover
  const settings=el.dataset.page==='settings'
  if(settings){
    paper.addColorStop(0,bright?'#fd996f':'#e9b09a')
    paper.addColorStop(.15,bright?'#ffc49a':'#f8d3bb')
    paper.addColorStop(1,bright?'#ffa375':'#edb799')
  }else if(el.dataset.page==='plan'){
    paper.addColorStop(0,bright?'#80bee3':'#aed2ed')
    paper.addColorStop(.15,bright?'#a7dafa':'#c9e6f4')
    paper.addColorStop(1,bright?'#72bbe6':'#9bc7e0')
  }else{
    paper.addColorStop(0,work?(bright?'#ffcd49':'#f3d986'):(bright?'#64c3a9':'#acd7bf'))
    paper.addColorStop(.12,work?(bright?'#ffe383':'#f9e8af'):(bright?'#8fdfbe':'#c8ead7'))
    paper.addColorStop(1,work?(bright?'#ffc133':'#ecd48d'):(bright?'#55b69f':'#a1cebc'))
  }
  c.save()
  c.shadowColor='#432e1b66';c.shadowBlur=hover?7:4;c.shadowOffsetY=hover?6:3
  c.fillStyle=paper;c.fill()
  c.restore()
  c.lineWidth=.55;c.strokeStyle='#5e441a47';c.stroke()
  line(c,1,1.3,w-1,.8,'#fffff390',.8)
  // A turned corner shows the pale underside of the adhesive strip.
  c.beginPath();c.moveTo(w-curl,h);c.quadraticCurveTo(w-curl+1,h-3,w-curl,h-curl)
  c.lineTo(w,h-curl);c.closePath()
  c.fillStyle=settings?'#ffe9d5':work?'#fff0b0':'#ddf5d6';c.fill();c.stroke()
  font(c,s);c.textAlign='center';c.textBaseline='middle'
  c.fillStyle=work?'#4b3219':'#113e38'
  const key=w<(settings?87:68)?0:w<96?16:19
  const label=el.textContent!,mid=(w+key)/2,span=Math.min(w-key-8,c.measureText(label).width+3)/2
  if(settings)c.fillStyle='#622e1c'
  c.fillText(label,mid,h*.5-(current?1:-.5),w-key-8)
  if(key){
    c.save()
    c.translate(5+key/2,h/2)
    if(settings){
      c.strokeStyle=c.fillStyle;c.lineWidth=key*.14
      c.beginPath();c.arc(0,0,key*.295,0,Math.PI*2);c.stroke()
      for(let tooth=0;tooth<8;tooth++){
        c.rotate(Math.PI/4);c.fillRect(-key*.075,-key*.45,key*.15,key*.16)
      }
    }else{
      box(c,-key/2,-key/2,key,key,4)
      c.fillStyle=work?'#754507':'#15493d';c.fill()
      c.font='bold '+(key-4)+'px monospace';c.fillStyle='#fffae4'
      c.fillText(el.dataset.key!,0,.5)
    }
    c.restore()
  }
  if(current){
    c.beginPath();c.moveTo(mid-span,h*.81)
    c.quadraticCurveTo(mid,h*.74,mid+span,h*.8)
    c.lineTo(mid+span*.43,h*.85)
    c.lineCap=c.lineJoin='round';c.lineWidth=1.65;c.strokeStyle=c.fillStyle;c.stroke()
  }
  if(el.matches(':focus-visible')){
    box(c,-1.5,-1.5,w+3,h+3,2)
    c.strokeStyle=ink;c.lineWidth=1.5;c.setLineDash([3,2]);c.stroke()
  }
}
function stamp(c:Paint,el:HTMLElement,b:DOMRect,s:CSSStyleDeclaration){
  const w=el.offsetWidth,h=el.offsetHeight
  c.translate(b.x+b.width*.5,b.y+b.height*.5);c.rotate(-Math.PI/36)
  if(el.matches(':hover,:focus')){
    c.fillStyle='#f7df9d';c.fillRect(-w/2,-h/2,w,h)
  }
  c.strokeStyle=s.color
  for(const d of [1,3.8]){
    box(c,d-w/2,d-h/2,w-2*d,h-2*d,2)
    c.lineWidth=d===1?1.9:.6;c.stroke()
  }
  font(c,s);c.textAlign='center';c.textBaseline='middle'
  c.fillText(el.textContent!.toUpperCase(),0,.5,w-10)
}
function icon(c:Paint,svg:SVGSVGElement,b:DOMRect){
  const view=svg.viewBox.baseVal,s=getComputedStyle(svg)
  c.translate(b.x,b.y);c.scale(b.width/view.width,b.height/view.height)
  c.translate(-view.x,-view.y)
  c.lineWidth=px(s.strokeWidth);c.lineCap=c.lineJoin='round';c.strokeStyle=s.color
  for(const path of svg.querySelectorAll('path'))c.stroke(new Path2D(path.getAttribute('d')!))
}
function control(c:Paint,el:HTMLInputElement|HTMLSelectElement,b:DOMRect,s:CSSStyleDeclaration){
  const {x,y,width:w,height:h}=b
  if(el instanceof HTMLInputElement){
    if(el.type==='range'){
      const mid=y+h/2,thumb=x+sliderX(el,w)
      c.lineCap='round'
      line(c,x+3,mid,b.right-3,mid,'#b3b19c',4)
      line(c,x+3,mid,thumb,mid,ink,4)
      c.beginPath();c.arc(thumb,mid,7,0,Math.PI*2)
      c.fillStyle=el.matches(':hover,:focus-visible')?'#b25316':ink;c.fill()
      c.strokeStyle='#fffae4';c.lineWidth=2;c.stroke()
      return
    }
    const checked=el.checked
    box(c,x+.5,y+.5,w-1,h-1,3)
    c.fillStyle=checked?ink:'#fffcf2';c.fill()
    c.strokeStyle=ink;c.lineWidth=1;c.stroke()
    if(checked){
      c.beginPath();c.moveTo(x+w*.21,y+h*.49);c.lineTo(x+w*.42,y+h*.72);c.lineTo(x+w*.8,y+h*.28)
      c.lineWidth=2.2;c.strokeStyle='#fff9de';c.stroke()
    }
  }else{
    font(c,s)
    text(c,el.selectedOptions[0]?.text??'',{x:x+7,y,width:w,height:h},w-26)
    c.beginPath();c.moveTo(b.right-16,y+h/2-2);c.lineTo(b.right-12,y+h/2+2);c.lineTo(b.right-8,y+h/2-2)
    c.strokeStyle=ink;c.lineWidth=1.6;c.stroke()
  }
}
function content(c:Paint,parent:HTMLElement,clip:DOMRect,range:Range){
  const b=parent.getBoundingClientRect()
  if(!b.width||!b.height||b.bottom<clip.top||b.top>clip.bottom)return
  const s=getComputedStyle(parent)
  if(s.visibility==='hidden'||parent.hasAttribute('data-mute'))return
  c.save()
  c.globalAlpha*=Number(s.opacity)
  if(parent.hasAttribute('data-page')){
    sticker(c,parent,b,s)
    c.restore();return
  }
  if(parent.classList.contains('cp-stamp')){
    stamp(c,parent,b,s)
    c.restore();return
  }
  frame(c,parent,b,s)
  if(parent.matches('.cp-person-row[aria-pressed=true]')&&!parent.parentElement?.classList.contains('cp-roster')){
    const x=b.x+9,y=b.y+b.height*.52
    c.beginPath();c.moveTo(x-6,y);c.lineTo(x-1,y+7);c.lineTo(x+7,y-8)
    c.strokeStyle='#213535';c.lineJoin=c.lineCap='round';c.lineWidth=2.3;c.stroke()
  }
  if(parent instanceof HTMLCanvasElement){
    if(parent.width&&parent.height)c.drawImage(parent,b.x,b.y,b.width,b.height)
  }else if(parent instanceof HTMLImageElement){
    if(parent.complete&&parent.naturalWidth){
      const scale=Math.max(b.width/parent.naturalWidth,b.height/parent.naturalHeight)
      const w=b.width/scale,h=b.height/scale
      c.drawImage(parent,(parent.naturalWidth-w)/2,(parent.naturalHeight-h)/2,w,h,b.x,b.y,b.width,b.height)
    }
  }else if(parent instanceof HTMLInputElement||parent instanceof HTMLSelectElement){
    control(c,parent,b,s)
  }else{
    const scroll=parent.classList.contains('cp-body')
    if(scroll||s.overflowX==='hidden'||s.overflowY==='hidden'){
      c.beginPath();c.rect(b.x,b.y,b.width,b.height);c.clip()
    }
    for(const child of parent.childNodes){
      if(child instanceof Text)lettering(c,child,s,b,range)
      else if(child instanceof HTMLElement)content(c,child,scroll?b:clip,range)
      else if(child instanceof SVGSVGElement){
        c.save();icon(c,child,child.getBoundingClientRect());c.restore()
      }
    }
    if(scroll&&parent.scrollHeight>parent.clientHeight+1){
      const h=Math.max(16,b.height*parent.clientHeight/parent.scrollHeight)
      const y=b.y+(b.height-h)*parent.scrollTop/(parent.scrollHeight-parent.clientHeight)
      box(c,b.right-4,y,3,h,1.5);c.fillStyle='#7658359c';c.fill()
    }
  }
  c.restore()
}

// A die-cut speaker label in the fixed area to the left of the spring.
// Its transparent button shares this rectangle through the board projection.
function speakerSticker(c:Paint,button:HTMLElement,clip:DOMRect,muted:boolean){
  const b=button.getBoundingClientRect()
  if(!b.width||!b.height)return
  const hover=button.matches(':hover,:focus-visible'),down=button.matches(':active')
  const h=Math.min(b.height-6,40),w=b.width-5
  c.save()
  c.translate(b.left-clip.left+b.width/2,b.top-clip.top+b.height/2+(down?2:0))
  c.rotate(-.048)
  c.lineCap=c.lineJoin='round'
  const label=c.createLinearGradient(-w/3,-h/2,w/3,h/2)
  label.addColorStop(0,muted?'#ffe9d0':'#fff3b1')
  label.addColorStop(.8,muted?'#ffb997':'#ffdc70')
  label.addColorStop(1,muted?'#ee9064':'#efbc4e')
  c.save()
  c.shadowColor='#432b1480';c.shadowBlur=down?1:4;c.shadowOffsetY=down?1:3
  box(c,-w/2,-h/2,w,h,7)
  c.fillStyle=label;c.fill()
  c.restore()
  c.strokeStyle=hover?ink:'#fff5cc';c.lineWidth=hover?2.3:1.2;c.stroke()
  const scale=Math.min(1.05,h/34)
  c.scale(scale,scale)
  // Solid cone with a rim, two sound waves, or a high contrast slash.
  c.beginPath()
  c.moveTo(-12,-5);c.lineTo(-7,-5);c.lineTo(-.5,-10.5)
  c.quadraticCurveTo(1,-11.5,1,-9.6);c.lineTo(1,9.6)
  c.quadraticCurveTo(1,11.5,-.5,10.5);c.lineTo(-7,5);c.lineTo(-12,5)
  c.quadraticCurveTo(-14,5,-14,3);c.lineTo(-14,-3);c.quadraticCurveTo(-14,-5,-12,-5)
  c.fillStyle=ink;c.fill()
  line(c,-7,-3.3,-7,3.3,'#f9efc2',1.25)
  if(muted){
    line(c,-9,11.2,12,-11.2,'#fff5dc',6.2)
    line(c,-9,11.2,12,-11.2,'#a72c14',3.6)
  }else{
    c.strokeStyle=ink;c.lineWidth=2.5
    for(const radius of [7.6,13]){
      c.beginPath();c.arc(-.2,0,radius,-.78,.78);c.stroke()
    }
  }
  c.restore()
}

// Print a small folded instruction tab in the fixed area beside the clip.
// Its mouse and direction arrows share the paper texture on every page.
function lookSticker(c:Paint,w:number,b:Box&{header:number}){
  const right=w-b.x-6
  const clear=right-(w/2+88*(b.header-2)/56+10)
  const width=Math.min(138,clear),h=Math.min(36,b.header-6)
  if(width<40||h<16)return
  const small=h<26
  c.save()
  c.translate(right-width/2,b.header-h/2-(small?3:6))
  c.rotate(-.032)
  c.translate(-width/2,-h/2)
  c.lineCap=c.lineJoin='round'
  const paper=c.createLinearGradient(0,0,width*.45,h)
  paper.addColorStop(0,'#ffecab');paper.addColorStop(.82,'#ffdd75');paper.addColorStop(1,'#f3c55c')
  c.save()
  c.beginPath()
  c.moveTo(0,1);c.lineTo(width,0);c.lineTo(width,h-7);c.lineTo(width-7,h);c.lineTo(1,h)
  c.closePath()
  c.shadowColor='#44341d73';c.shadowBlur=4;c.shadowOffsetY=3
  c.fillStyle=paper;c.fill()
  c.restore()
  c.beginPath();c.moveTo(width-7,h);c.lineTo(width-7,h-7);c.lineTo(width,h-7)
  c.fillStyle='#cc953b';c.fill()
  line(c,2,2,width-2,1,'#fff7cd',.8)

  // Top view of a mouse. The orange segment is the right button.
  const scale=Math.min(1,(h-5)/26)
  c.save()
  c.translate(5+10*scale,h/2)
  c.scale(scale,scale)
  box(c,-9,-13,18,26,8)
  c.fillStyle='#fff9df';c.fill()
  c.save();c.clip()
  c.fillStyle='#eb4e16';c.fillRect(0,-13,9,12)
  c.restore()
  c.strokeStyle=ink;c.lineWidth=1.8;c.stroke()
  line(c,-9,-1,9,-1,ink,1.5)
  line(c,0,-13,0,-1,ink,1.5)
  box(c,-1.7,-9,3.4,6,1.6);c.fillStyle=ink;c.fill()
  c.restore()

  const left=10+19*scale,end=width-8
  const label=end-left>=76?'Hold to look':end-left>=33?'Hold':''
  const arrows=(l:number,r:number,y:number)=>{
    c.strokeStyle=ink;c.lineWidth=1.55
    c.beginPath();c.moveTo(l,y);c.quadraticCurveTo((l+r)/2,y+4,r,y)
    c.moveTo(l+4,y-2.5);c.lineTo(l,y);c.lineTo(l+3,y+3.5)
    c.moveTo(r-4,y-2.5);c.lineTo(r,y);c.lineTo(r-3,y+3.5);c.stroke()
  }
  c.fillStyle=ink;c.textAlign='center';c.textBaseline='middle'
  c.font='bold '+(small?13:h>=34?16:14)+'px Bahnschrift, "Segoe UI", sans-serif'
  if(label)c.fillText(label,(left+end)/2,h/2-(small?0:4),end-left)
  if(!small||!label)arrows(left+2,end-2,label?h-8:h/2)
  c.restore()
}

export class ClipboardPaper {
  private surface=document.createElement('canvas')
  private stock=document.createElement('canvas')
  readonly backing=new T.CanvasTexture(this.stock)
  bounds={x:0,y:0,width:0,height:0,header:0}
  private range=document.createRange()
  private dirty=true
  private hint=false
  private invalidate=()=>{this.dirty=true}
  private changed=(event:Event)=>{
    if(event.type==='pointerover'||event.type==='pointerout'){
      const control=(target:EventTarget|null)=>target instanceof Element?target.closest('button,input,select,label'):null
      if(control(event.target)===control((event as PointerEvent).relatedTarget))return
    }
    this.invalidate()
  }
  private observer=new MutationObserver(this.invalidate)
  private resize=new ResizeObserver(this.invalidate)
  readonly texture=new T.CanvasTexture(this.surface)
  constructor(private board:HTMLElement){
    this.backing.name='Clipboard · timber and lower sheets'
    this.backing.colorSpace=T.SRGBColorSpace
    this.backing.anisotropy=4
    this.texture.name='Work orders · live clipboard'
    this.texture.colorSpace=T.SRGBColorSpace
    this.texture.anisotropy=4
    this.observer.observe(board,{subtree:true,characterData:true,childList:true,attributes:true,
      attributeFilter:['class','hidden','disabled','aria-pressed','selected','checked','src','value','data-ink','data-muted']})
    this.resize.observe(board)
    for(const event of events)board.addEventListener(event,this.changed,true)
    window.addEventListener('resize',this.invalidate)
    document.fonts.addEventListener('loadingdone',this.invalidate)
  }
  update(showHint:boolean){
    if(showHint!==this.hint){
      this.hint=showHint
      this.dirty=true
      if(showHint)this.board.setAttribute('aria-description','Hold the right mouse button and move the mouse to look around. Release to read this page.')
      else this.board.removeAttribute('aria-description')
    }
    // Drain synchronous edits even when a focus event already dirtied the
    // sheet. Otherwise the observer uploads the same pixels a second time.
    if(!this.observer.takeRecords().length&&!this.dirty)return
    if(this.board.hidden||this.board.classList.contains('cp-drawing'))return
    const speaker=this.board.querySelector<HTMLElement>('[data-mute]')
    const muted=this.board.hasAttribute('data-muted')
    if(speaker){
      const hint=muted?'Unmute sound':'Mute sound'
      if(speaker.title!==hint){
        speaker.title=hint
        speaker.setAttribute('aria-pressed',String(muted))
        this.observer.takeRecords() // This draw already covers the new state.
      }
    }
    // Measure flat paper coordinates. The parent projects the hit areas
    // into the same perspective as the mesh between paint operations.
    const plane=this.board.parentElement!,projection=plane.style.transform
    plane.style.transform='none'
    try{this.print(speaker,muted)}finally{plane.style.transform=projection}
  }
  private print(speaker:HTMLElement|null,muted:boolean){
    const r=this.board.getBoundingClientRect(),w=r.width,h=r.height
    if(!w||!h)return
    this.dirty=false
    const density=Math.min(2.5,2048/Math.max(w,h))
    const width=Math.round(w*density),height=Math.round(h*density)
    if(this.surface.width!==width||this.surface.height!==height){
      if(this.texture.version>1){this.texture.dispose();this.backing.dispose()}
      this.surface.width=this.stock.width=width
      this.surface.height=this.stock.height=height
      const bg=this.stock.getContext('2d')!
      bg.setTransform(width/w,0,0,height/h,0,0)
      this.bounds=stationery(bg,w,h,this.board)
      this.backing.needsUpdate=true
    }
    const c=this.surface.getContext('2d')!
    c.resetTransform()
    c.clearRect(0,0,width,height)
    // Only the sheet changes when writing or turning. Keep the wood,
    // underlying leaves and hardware fixed in the board's own frame.
    const b=this.bounds
    c.save()
    c.setTransform(width/w,0,0,height/h,0,0)
    c.beginPath();c.rect(b.x,b.y,b.width,b.height);c.clip()
    c.drawImage(this.stock,0,0,w,h)
    c.translate(-r.x,-r.y)
    for(const child of this.board.children)if(child instanceof HTMLElement)content(c,child,r,this.range)
    c.restore()
    if(this.hint||speaker){
      c.save()
      c.setTransform(width/w,0,0,height/h,0,0)
      if(speaker)speakerSticker(c,speaker,r,muted)
      if(this.hint)lookSticker(c,w,b)
      c.restore()
    }
    this.texture.needsUpdate=true
  }
  dispose(){
    this.observer.disconnect();this.resize.disconnect()
    for(const event of events)this.board.removeEventListener(event,this.changed,true)
    window.removeEventListener('resize',this.invalidate)
    document.fonts.removeEventListener('loadingdone',this.invalidate)
    this.backing.dispose()
    this.texture.dispose()
    this.stock.width=this.surface.width=0
  }
}
