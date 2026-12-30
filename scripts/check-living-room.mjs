// No build folder or browser profile. Compile the exact playback logic in memory.
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import {installedModules} from './remake-dependencies.mjs'

const deps=installedModules()
const require=createRequire(deps+'/_watch-test.js')
const {buildSync}=require('esbuild')
const js=buildSync({entryPoints:['scripts/living-room-cases.ts'],platform:'node',bundle:true,
  nodePaths:[deps],target:'es2022',write:false,format:'cjs',logLevel:'silent'}).outputFiles[0].text
runInNewContext(js,{require,console,structuredClone,performance,URL},{filename:'living-room-cases.js'})
