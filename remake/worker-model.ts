import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'

// Use the preload URL as the single source of truth for both deployment
// prefixes. GLTFLoader still parses the original, byte-identical GLB.
export async function workerModel(name:'worker.glb'|'worker-apprentice-lod.glb'){
  const loader=new GLTFLoader()
  const url=import.meta.env.BASE_URL+'assets/worker/'+name
  const pack=typeof document!=='undefined'&&document.querySelector?.<HTMLLinkElement>('link[data-rig="'+name+'"]')
  if(!pack||typeof DecompressionStream==='undefined')return loader.loadAsync(url)
  const {href}=pack
  loader.manager.itemStart(href)
  try{
    const response=await fetch(href)
    if(!response.ok||!response.body)throw Error('Unavailable worker transfer')
    const decoded=response.body.pipeThrough(new DecompressionStream('gzip'))
    const bytes=await new Response(decoded).arrayBuffer()
    if(bytes.byteLength!==Number(pack.dataset.bytes))throw Error('Truncated worker transfer')
    return await loader.parseAsync(bytes,new URL('.',new URL(url,document.baseURI)).href)
  }catch{
    // A proxy can serve a stale or transformed binary. Fall back only once.
    return loader.loadAsync(url)
  }finally{
    loader.manager.itemEnd(href)
  }
}
