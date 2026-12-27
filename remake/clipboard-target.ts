import type {Vector3} from 'three'

// Match the native 16 px thumb, including the half-width at each stop.
export function sliderX(input:HTMLInputElement,width:number){
  const fraction=(input.valueAsNumber-Number(input.min))/(Number(input.max)-Number(input.min))
  return 8+fraction*(width-16)
}

// Use the same flat layout that ClipboardPaper prints. DOM rectangles
// already include scrolling, so intersect them before converting to metres.
export function aimControl(root:HTMLElement,target:HTMLElement,scale:number,out:Vector3):boolean{
  const plane=root.parentElement
  if(!plane||!root.contains(target)||!(scale>0&&Number.isFinite(scale)))return false
  const projection=plane.style.transform
  plane.style.transform='none'
  try{
    const page=root.getBoundingClientRect(),box=target.getBoundingClientRect()
    const clip=target.closest('.cp-body')?.getBoundingClientRect()??page
    const left=Math.max(page.left,clip.left,box.left),right=Math.min(page.right,clip.right,box.right)
    const top=Math.max(page.top,clip.top,box.top),bottom=Math.min(page.bottom,clip.bottom,box.bottom)
    if(right<=left||bottom<=top)return false
    const sx=root.offsetWidth/page.width,sy=root.offsetHeight/page.height
    const width=(right-left)*sx
    // Keep small buttons centred. Leave a little more of a wide label
    // visible to the right of the pencil. Crew rows have a printed tick.
    // Shared rows have the portrait in the left margin. Mark the space
    // just below the number instead of writing across the photo.
    const shared=target.matches('.cp-roster .cp-person-row')
    const tick=shared?width-16:(box.left-left)*sx+9
    const list=target.matches('.cp-person-row,.wp-point,.cp-choice')
    const slider=target instanceof HTMLInputElement&&target.type==='range'
    const inset=slider?sliderX(target,width):(list||target.matches('.cp-actions button'))&&tick>0&&tick<width?tick:
      Math.min(width*.5,Math.max(21,width*.22))
    const x=(left-page.left)*sx+inset-root.offsetWidth/2
    // Let the shaft pass beneath adjacent labels on horizontal button rows.
    // Keep room for the check mark, including on partially scrolled buttons.
    const drop=Math.min(shared?8:list||slider?0:6,Math.max(0,(bottom-top)*sy/2-12))
    const y=root.offsetHeight/2-((top+bottom)/2-page.top)*sy-drop
    out.set(x*scale,y*scale,0)
    return true
  }finally{plane.style.transform=projection}
}
