import {createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// Resolve the checkout from this file, never the terminal's working directory.
// A shared node_modules directory does not identify the game being served.
const root=fileURLToPath(new URL('../',import.meta.url));
const url='http://127.0.0.1:5365/Electrical-Game/';
const normalize=s=>s.replace(/\r\n/g,'\n');
async function localAsset(file){
 try{return await readFile(path.join(root,file))}
 catch(error){if(error.code!=='ENOENT')throw error;return execFileSync('git',['show','HEAD:'+file],{cwd:root,windowsHide:true,maxBuffer:40*1024*1024})}
}
async function main(){
let occupied=false;
try{await fetch(url,{signal:AbortSignal.timeout(2000)});occupied=true;}
catch(error){if(error.cause?.code!=='ECONNREFUSED')throw error;}
if(occupied){
 if(process.argv.includes('--remake')){
  const response=await fetch(url+'provenance.json',{signal:AbortSignal.timeout(3000)});
  const info=response.ok?await response.json():null;
  if(!info||info.entry!=='remake/main.ts'||path.resolve(info.root)!==path.resolve(root))
   throw new Error('Port 5365 is not serving this remake checkout. No listener was stopped.');
  const html=await (await fetch(url)).text();
  // A stylesheet inserted after the menu lets the browser paint the
  // raw document and full-size SVG icons during a cold load.
  const head=html.split('</head>')[0];
  if(!head.includes('rel="stylesheet" href="/Electrical-Game/remake.css"'))
   throw new Error('The preview needs the menu stylesheet in the document head.');
  const [served,style]=await Promise.all([fetch(url+'remake.js'),fetch(url+'remake.css')]);
  if(!style.ok||!style.headers.get('content-type')?.startsWith('text/css')||!(await style.text()).includes('#home .desk'))
   throw new Error('The preview did not return the menu CSS.');
  const code=await served.text();
  if(!html.includes('/Electrical-Game/remake.js')||!served.ok||!code.includes('Finished house')||!code.includes('Free chiselling'))
   throw new Error('The active preview did not return the remake entry, construction tools and room selector.');
 }
 for(const file of ['src/core/Game.ts','src/player/FPSRig.ts','src/player/WorkerBody.ts','src/systems/ApprenticeSystem.ts','src/systems/ApprenticeNavigation.ts','src/electrical/BoxAssembly.ts','src/systems/Wheelbarrow.ts','src/systems/MortarSlump.ts','src/systems/MortarAppearance.ts']){
  const response=await fetch(url+file,{signal:AbortSignal.timeout(3000)}),body=await response.text();
  const encoded=body.match(/sourceMappingURL=data:application\/json;base64,([^\s]+)/)?.[1];
  const served=encoded?JSON.parse(Buffer.from(encoded,'base64').toString()).sourcesContent?.[0]:null;
  if(!response.ok||typeof served!=='string'||normalize(served)!==normalize(await readFile(path.join(root,file),'utf8'))){
   throw new Error(`Port 5365 serves different source (${file}). Identify and stop that listener before restarting this preview. No process was stopped. Expected checkout: ${root}`);
  }
 }
 for(const file of ['public/assets/worker/worker.glb','public/assets/worker/skeleton.json']){
  const response=await fetch(url+file.replace('public/',''),{signal:AbortSignal.timeout(10000)});
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  if(!response.ok||hash(Buffer.from(await response.arrayBuffer()))!==hash(await localAsset(file)))throw new Error(`Port 5365 serves a different worker asset (${file}). No process was stopped. Expected checkout: ${root}`);
 }
 console.log(`Verified existing integrated worker and box preview: ${url}\nCheckout: ${root}`);
}else{
 if(process.argv.includes('--remake')){await import('./remake-preview.mjs');return}
 const require=createRequire(import.meta.url),vite=path.join(path.dirname(require.resolve('vite/package.json')),'bin/vite.js');
 console.log(`Starting integrated worker and box preview: ${url}\nCheckout: ${root}`);
 const child=spawn(process.execPath,[vite,root,'--host','127.0.0.1','--port','5365','--strictPort'],{cwd:root,stdio:'inherit',windowsHide:true});
 child.on('error',error=>{console.error(error);process.exitCode=1;});
 child.on('exit',code=>{process.exitCode=code??1;});
}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
