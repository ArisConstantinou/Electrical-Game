import {readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
export function installedModules(){
  const local=path.join(root,'node_modules')
  if(existsSync(path.join(local,'esbuild')))return local
  if(process.env.WIRE_MODULES)return path.resolve(process.env.WIRE_MODULES)
  // The sparse local authoring tree has no dependency copy. Only use the
  // known sibling installation when its lockfile still matches byte-for-byte.
  const source=path.resolve(root,'../../electrical-brick-generator/Electrical-Game')
  const lock=path.join(source,'package-lock.json')
  if(existsSync(lock)&&existsSync(path.join(source,'node_modules/esbuild'))&&
     readFileSync(lock).equals(readFileSync(path.join(root,'package-lock.json'))))
    return path.join(source,'node_modules')
  throw Error('Use an installed checkout or set WIRE_MODULES to its node_modules directory.')
}
