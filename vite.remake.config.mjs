import {workerPacks} from './scripts/worker-packs.mjs'

// Publish the same entry as the local preview while keeping the original
// editor and its development plugins separate from the static Pages build.
export default {
  root: 'remake',
  plugins: [workerPacks()],
  base: '/Electrical-Game/',
  publicDir: '../public',
  cacheDir: '../.vite-cache',
  build: {
    target: 'es2022',
    outDir: '../dist',
    sourcemap: false,
  },
}
