import {readFileSync} from 'node:fs'
import {createCore,outputs,bankOffset} from '../core.js'
const wasm=new WebAssembly.Module(readFileSync('strings.wasm'))
const bank=new Float32Array(readFileSync('grand.bin').buffer,bankOffset)
const core=createCore(wasm,bank)
const out=new Float32Array(core.memory.buffer,core.output(),128*outputs)
core.sustain(1)
for(const count of [10,32,64,88]){
  const times=[]
  let peak=0
  for(let j=0;j<1200;j++){
    const t=performance.now()
    if(j%300===0)for(let i=0;i<count;i++)core.note(i+21,.7)
    core.render(128)
    times.push(performance.now()-t)
    for(let f of out)peak=Math.max(peak,Math.abs(f))
  }
  if(!(peak>0 && peak<10000))throw Error('Bad level '+peak)
  times.sort((a,b)=>a-b)
  console.log(count,'keys, median / p99 / max ms',times[600],times[1188],times.at(-1),'peak',peak)
}
