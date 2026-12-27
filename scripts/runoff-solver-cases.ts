import {RunoffSolver} from '../remake/runoff-solver'

// Compare the exact f32 bits after every step, including untouched cells.
// Shrinking then expanding a rectangle exercises stale flux outside its halo.
export function runoffSolverCases(){
  const width=250,height=200,n=width*height
  const wasm=new RunoffSolver(width,height),js=new RunoffSolver(width,height,null)
  if(wasm.backend!=='wasm'||js.backend!=='js')throw Error('Missing runoff solver backend')
  const fields=[wasm,js].map(s=>new Uint32Array(s.depth.buffer,0,n*2))
  for(let i=0;i<n;i++){
    const x=i%width,z=Math.floor(i/width)
    const wall=x===104&&(z<77||z>94)
    wasm.occupied[i]=js.occupied[i]=+wall
    wasm.relief[i]=js.relief[i]=.036*Math.sin(i*.07)-.004*Math.cos(x)
    wasm.depth[i]=js.depth[i]=wall||i%4?0:(i%317)*.003
  }
  const regions=[[0,249,0,199],[0,0,0,0],[104,104,75,97],[21,249,101,101],
    [217,249,141,199],[0,103,0,128],[93,136,54,112]]
  for(let k=0;k<42;k++){
    const [x0,x1,z0,z1]=regions[k%regions.length]
    for(const s of [wasm,js]){
      s.depth[z1*width+x1]+=k%5?1.946:31
      s.spread(x0,x1,z0,z1)
    }
    for(let i=0;i<fields[0].length;i++)if(fields[0][i]!==fields[1][i])
      throw Error('Runoff disagreement at step '+k+', '+(i<n?'depth':'flux')+' cell '+i%n)
  }
  if(wasm.steps!==42||js.steps!==42)throw Error('Missing runoff steps')
  console.log('WASM and JS runoff matched bit-for-bit across boundaries, wall openings and wet regions.')
}
