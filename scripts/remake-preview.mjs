// Read-only development server. Both scenes run from source at a single origin.
// A sparse authoring checkout can read the original art directly from Git.
import {createServer} from 'node:http'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync as read,existsSync as exists} from 'node:fs'
import path from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url))
import {installedModules} from './remake-dependencies.mjs'
const deps=installedModules()
const req=createRequire(path.join(deps,'_wire.js'))
const esbuild=req('esbuild')
const base='/Electrical-Game/'
const ref='HEAD'
const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:40*1024*1024})
const assets=new Set(git('ls-tree','-r','--name-only',ref+':public').toString().trim().split('\n'))
const cache=new Map()
function asset(file) {
 const disk=path.join(root,'public',file)
 if(exists(disk))return read(disk)
 if(!cache.has(file))cache.set(file,git('show',ref+':public/'+file))
 return cache.get(file)
}
const mimes={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'text/javascript','.ts':'text/javascript','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.glb':'model/gltf-binary','.gltf':'model/gltf+json','.json':'application/json','.wav':'audio/wav','.wasm':'application/wasm'}
const packed=new Map()
async function bundle(legacy){
 const entry=legacy?'src/main.ts':'remake/main.ts'
 if(legacy&&packed.has(entry))return packed.get(entry)
 const {outputFiles}=await esbuild.build({entryPoints:[entry],absWorkingDir:root,nodePaths:[deps],bundle:true,format:'esm',target:'es2022',write:false,outdir:'memory',define:{'import.meta.env.BASE_URL':JSON.stringify(base),'import.meta.env.DEV':'true','import.meta.env.PROD':'false','import.meta.env.MODE':'"development"'},plugins:[{name:'plans',setup(build){build.onResolve({filter:/mansion-concept.*svg\?url$/},args=>({path:path.basename(args.path).split('?')[0],namespace:'plans'}));build.onLoad({filter:/.*/,namespace:'plans'},args=>({contents:git('show',ref+':artifacts/site-pro-04/mansion-concept/'+args.path),loader:'dataurl'}))}}],loader:{'.html':'text','.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},external:['/Electrical-Game/*','/assets/*'],logLevel:'silent'})
 const files=Object.fromEntries(outputFiles.map(f=>[path.extname(f.path),f.contents]))
 packed.set(entry,files)
 return files
}
const sourceFiles=new Set(['src/core/Game.ts','src/player/FPSRig.ts','src/player/WorkerBody.ts','src/systems/ApprenticeSystem.ts','src/systems/ApprenticeNavigation.ts','src/electrical/BoxAssembly.ts','src/systems/Wheelbarrow.ts','src/systems/MortarSlump.ts','src/systems/MortarAppearance.ts'])
const server=createServer(async (request,response)=>{
 function send(code,data,type='text/plain'){response.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(data)}
 try{
  const url=new URL(request.url,'http://127.0.0.1:5365')
  if(!['127.0.0.1:5365','localhost:5365'].includes(request.headers.host)||!['GET','HEAD'].includes(request.method))return send(403,'Local preview only')
  if(url.pathname==='/__wire-house-mansion-level' && url.searchParams.has('list'))return send(200,'{"levels":[]}','application/json')
  if(!url.pathname.startsWith(base))return send(404,'Use '+base)
  const file=decodeURIComponent(url.pathname.slice(base.length))
  const mime=mimes[path.extname(file)]||'application/octet-stream'
  if(file==='impact.worker.ts'){
    const worker=await esbuild.build({entryPoints:['remake/impact.worker.ts'],absWorkingDir:root,nodePaths:[deps],bundle:true,format:'esm',target:'es2022',write:false})
    return send(200,worker.outputFiles[0].contents,mimes['.ts'])
  }
  if(file==='masonry.worker.ts'||file==='debris.worker.ts'){
    const entry=(file.startsWith('masonry')?'src/world/':'src/systems/')+file
    if(!packed.has(entry))packed.set(entry,(await esbuild.build({entryPoints:[entry],absWorkingDir:root,nodePaths:[deps],bundle:true,format:'esm',target:'es2022',write:false,define:{'import.meta.env.BASE_URL':JSON.stringify(base)}})).outputFiles[0].contents)
    return send(200,packed.get(entry),mime)
  }
  if(file.startsWith('original/assets/')&&assets.has(file.slice(9)))return send(200,asset(file.slice(9)),mime)
  if(assets.has(file))return send(200,asset(file),mime)
  if(sourceFiles.has(file)){
   const result=await esbuild.transform(read(path.join(root,file),'utf8'),{loader:'ts',sourcemap:'inline',sourcefile:file})
   return send(200,result.code,mime)
  }
  if(file==='provenance.json')return send(200,JSON.stringify({root,ref,original:base+'original/',remake:base+'remake/',entry:'remake/main.ts'}),mime)
  if(file===''||file==='index.html'||file==='original/'||file==='remake/'){
   const old=file==='original/'||(!file.startsWith('remake')&&!exists(path.join(root,'remake','index.html')))
   const html=read(path.join(root,old?'index.html':'remake/index.html'),'utf8')
   const key=old?'original':'remake'
   const doc=html.replace(/<script type="module" src="[^"]+"><\/script>/,'<link rel="stylesheet" href="'+base+key+'.css"><script type="module" src="'+base+key+'.js"></script>')
   return send(200,doc,mimes['.html'])
  }
  if(/^(original|remake)\.(js|css)$/.test(file)){
   const code=await bundle(file.startsWith('original'))
   return send(200,code[path.extname(file)]||'',mime)
  }
  send(404,'No such asset')
 }catch(e){console.error(e.message);send(500,e.message)}
})
server.listen(5365,'127.0.0.1',()=>console.log('Electrical Game 5365 • '+root))
