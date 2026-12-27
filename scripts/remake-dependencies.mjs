import {readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import path from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const rapier='@dimforge/rapier3d-compat',version='0.12.0'
function compatibleLock(sibling,current){
  if(sibling.equals(current))return true
  // The sparse checkout promoted the same pinned Rapier from @types/three.
  // Only those two metadata edits may differ across the entire lockfile.
  const previous=JSON.parse(sibling)
  const deps=previous.packages?.['']?.dependencies,entry=previous.packages?.['node_modules/'+rapier]
  if(!deps||Object.hasOwn(deps,rapier)||entry?.version!==version||entry.dev!==true)return false
  deps[rapier]=version
  delete entry.dev
  return isDeepStrictEqual(previous,JSON.parse(current))
}
export function installedModules(){
  const local=path.join(root,'node_modules')
  if(existsSync(path.join(local,'esbuild')))return local
  if(process.env.WIRE_MODULES)return path.resolve(process.env.WIRE_MODULES)
  const source=path.resolve(root,'../../electrical-brick-generator/Electrical-Game')
  const lock=path.join(source,'package-lock.json')
  const modules=path.join(source,'node_modules'),manifest=path.join(modules,rapier,'package.json')
  if(existsSync(lock)&&existsSync(path.join(modules,'esbuild'))&&existsSync(manifest)&&
     compatibleLock(readFileSync(lock),readFileSync(path.join(root,'package-lock.json')))&&
     JSON.parse(readFileSync(manifest)).version===version)return modules
  throw Error('Use an installed checkout or set WIRE_MODULES to its node_modules directory.')
}
