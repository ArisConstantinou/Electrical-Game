// A 50 Hz shallow-film solver. All state lives in one fixed buffer, so
// deposits, wall masks and edge drainage use the same cells as the solver.
type Sweep=(first:number,span:number,last:number)=>void
const header=[0,97,115,109,1,0,0,0]
const rate=.21

// Assemble this one small WebAssembly function locally. No build-time
// compiler, opaque binary asset or additional request during the first spray.
function kernel(width:number,cells:number){
  const u=(n:number)=>{
    const bytes=[]
    while(n>=128){bytes.push(128|(n&127));n>>>=7}
    return [...bytes,n]
  }
  const sized=(body:number[])=>[...u(body.length),...body]
  const section=(id:number,body:number[])=>[id,...sized(body)]
  const get=(id:number)=>[0x20,id],set=(id:number)=>[0x21,id]
  const constant=(n:number)=>{
    const bytes=u(n)
    if(bytes[bytes.length-1]&64){bytes[bytes.length-1]|=128;bytes.push(0)}
    return [0x41,...bytes] // positive signed LEB128
  }
  const scalar=(n:number)=>{
    const value=new DataView(new ArrayBuffer(8))
    value.setFloat64(0,n,true)
    return [0x44,...new Uint8Array(value.buffer)]
  }
  const first=0,span=1,last=2,row=3,i=4,end=5,addr=6,transfer=7
  const loop=[0x03,0x40],when=[0x04,0x40],done=0x0b,repeat=[0x0d,0]
  const add=0x6a,lt=0x49,le=0x4d,shl=0x74,or=0x72,eqz=0x45
  const plus=0xa0,minus=0xa1,times=0xa2,min=0xa4,max=0xa5,neg=0x9a
  const delta=cells*4,relief=cells*8,occupied=cells*12
  const raw=(k:number)=>[...get(addr),0x28,2,...u(k*4)] // i32.load
  const free=(k:number)=>[...get(i),0x2d,0,...u(occupied+k),eqz]
  // Match JS arithmetic: promote the inputs to f64 and round to f32
  // only at the original Float32Array stores, including each flux update.
  const load=(offset:number)=>[...get(addr),0x2a,2,...u(offset),0xbb]
  const store=(offset:number,expr:number[])=>[...get(addr),...expr,0xb6,0x38,2,...u(offset)]
  const exchange=(k:number)=>{
    const b=k*4
    return [
      ...raw(0),...raw(k),or,...when, // skip dry pairs
        ...free(k),...when,
          ...scalar(rate),...load(b),neg,...load(0),
          ...load(0),...load(relief),plus,...load(b),minus,...load(relief+b),minus,
          min,max,times,...set(transfer),
          ...store(delta,[...load(delta),...get(transfer),minus]),
          ...store(delta+b,[...load(delta+b),...get(transfer),plus]),
        done,
      done
    ]
  }
  // first and last are the leftmost indices on the first and last rows.
  // Process right before down, then commit all changes simultaneously.
  const rows=(body:number[])=>[
    ...get(first),...set(row),
    ...loop,
      ...get(row),...set(i),...get(row),...get(span),add,...set(end),
      ...loop,
        ...get(i),...constant(2),shl,...set(addr),
        ...body,
        ...get(i),...constant(1),add,...set(i),
        ...get(i),...get(end),le,...repeat,
      done,
      ...get(row),...constant(width),add,...set(row),
      ...get(row),...get(last),le,...repeat,
    done
  ]
  const i32=0x7f,f64=0x7c
  const code=[
    2,4,i32,1,f64,
    ...rows([
      ...free(0),...when,
        ...get(i),...get(end),lt,...when,...exchange(1),done,
        ...get(row),...get(last),lt,...when,...exchange(width),done,
      done
    ]),
    ...rows(store(0,[...scalar(12),...load(0),...load(delta),plus,min])),
    done
  ]
  const pages=u(Math.ceil(cells*13/65536))
  return new Uint8Array([
    ...header,
    ...section(1,[1,0x60,3,i32,i32,i32,0]),
    ...section(3,[1,0]),
    ...section(5,[1,1,...pages,...pages]),
    ...section(7,[2,6,109,101,109,111,114,121,2,0,5,115,119,101,101,112,0,0]), // memory, sweep
    ...section(10,[1,...sized(code)])
  ])
}

let compiled:{width:number,cells:number,module:WebAssembly.Module}|undefined
export function wasmAvailable(runtime:typeof WebAssembly|null=globalThis.WebAssembly){
  if(!runtime)return false
  // A browser policy may expose the API but prohibit compilation.
  // Probe an empty module only. A malformed solver must fail loudly.
  try{new runtime.Module(new Uint8Array(header));return true}catch{return false}
}

export class RunoffSolver{
  readonly depth:Float32Array
  readonly change:Float32Array
  readonly relief:Float32Array
  readonly occupied:Uint8Array
  readonly backend:'wasm'|'js'
  steps=0
  private readonly sweep?:Sweep

  constructor(private width:number,height:number,runtime:typeof WebAssembly|null=globalThis.WebAssembly){
    const cells=width*height
    let buffer:ArrayBuffer
    if(runtime&&wasmAvailable(runtime)){
      if(compiled?.width!==width||compiled.cells!==cells)
        compiled={width,cells,module:new runtime.Module(kernel(width,cells))}
      const {exports}=new runtime.Instance(compiled.module)
      buffer=(exports.memory as WebAssembly.Memory).buffer
      this.sweep=exports.sweep as Sweep
      this.backend='wasm'
    }else{
      buffer=new ArrayBuffer(cells*13)
      this.backend='js'
    }
    this.depth=new Float32Array(buffer,0,cells)
    this.change=new Float32Array(buffer,cells*4,cells)
    this.relief=new Float32Array(buffer,cells*8,cells)
    this.occupied=new Uint8Array(buffer,cells*12,cells)
  }

  private exchange(a:number,b:number){
    if(this.occupied[b])return
    const h=this.depth,r=this.relief
    const diff=h[a]+r[a]-h[b]-r[b]
    const transfer=rate*Math.max(-h[b],Math.min(h[a],diff))
    this.change[a]-=transfer
    this.change[b]+=transfer
  }

  spread(x0:number,x1:number,z0:number,z1:number){
    const {width,depth:h,change:d}=this
    for(let z=z0;z<=z1;z++)d.fill(0,z*width+x0,z*width+x1+1)
    if(this.sweep)this.sweep(z0*width+x0,x1-x0,z1*width+x0)
    else{
      for(let z=z0;z<=z1;z++){
        for(let i=z*width+x0,end=z*width+x1;i<=end;i++){
          if(this.occupied[i])continue
          if(i<end&&(h[i]||h[i+1]))this.exchange(i,i+1)
          if(z<z1&&(h[i]||h[i+width]))this.exchange(i,i+width)
        }
      }
      for(let z=z0;z<=z1;z++)for(let i=z*width+x0,end=z*width+x1;i<=end;i++)h[i]=Math.min(12,h[i]+d[i])
    }
    this.steps++
  }
}
