// Both hosts serve raw GLBs. Store a lossless, content-addressed transfer
// beside each original. The preview and older browsers retain the raw path.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {pathToFileURL} from 'node:url'
import {installedModules} from './remake-dependencies.mjs'

const models=['worker.glb','worker-apprentice-lod.glb']
const directory='assets/worker/'

export function workerPacks(read=name=>readFileSync('public/'+name)){
  const packs=new Map()
  return {
    name:'site-worker-packs',
    apply:'build',
    async buildStart(){
      // Use the copy shipped with pinned Three. Fix the header timestamp so
      // local verification and Pages emit the same bytes across platforms.
      const codec=pathToFileURL(installedModules()+'/three/examples/jsm/libs/fflate.module.js').href
      const {gzipSync}=await import(codec)
      for(const name of models){
        const original=read(directory+name)
        const source=gzipSync(original,{level:6,mtime:0})
        if(!original.equals(gunzipSync(source)))throw Error('Lossless packing failed for '+name)
        const hash=createHash('sha256').update(source).digest('hex').slice(0,16)
        const fileName='assets/'+name.slice(0,-4)+'-'+hash+'.bin'
        this.emitFile({type:'asset',fileName,source})
        packs.set(name,{fileName,size:original.length})
      }
    },
    transformIndexHtml(html){
      for(const [name,{fileName,size}] of packs){
        const before='href="/Electrical-Game/'+directory+name+'"'
        if(html.split(before).length!==2)throw Error('Missing or duplicated preload for '+name)
        html=html.replace(before,'href="/Electrical-Game/'+fileName+'" data-rig="'+name+'" data-bytes="'+size+'"')
      }
      return html
    }
  }
}
