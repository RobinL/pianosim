// Measure energy received by unstruck keys, before microphones and room.
// Optional directories must contain a matching strings.wasm + grand.bin.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bankOffset,createCore,plateModes,plateStride} from '../core.js'

const run=(c,n)=>{for(let i=0;i<n;i++)c.render(128)}
const db=x=>x>0?(10*Math.log10(x)).toFixed(2):'silent'
const dirs=process.argv.slice(2)
for(const dir of dirs.length?dirs:['.']){
  const wasm=new WebAssembly.Module(readFileSync(join(dir,'strings.wasm')))
  const bank=new Float32Array(readFileSync(join(dir,'grand.bin')).buffer,bankOffset)
  let pos=1+plateModes*plateStride+88*8
  const ports={direct:0,lateral:0,duplex:0}
  for(let k=21;k<=108;k++){
    pos+=4
    const count=bank[pos++], lateral=bank[pos++]
    for(let i=0;i<count;i++,pos+=4)if(bank[pos+3]>0){
      ports[bank[pos+2]===0?'duplex':i<lateral?'lateral':'direct']++
    }
    pos+=13*(1360+2*count)
  }
  console.log(dir, 'coupled modes',ports)
  console.log('Received energy in dB relative to initial hammer excitation')
  console.log('Receiver / struck key                  at 290 ms   290 ms after release')
  function listen(label,source,receiver,depth){
    const c=createCore(wasm,bank)
    if(depth===undefined)c.note(receiver,-1)
    else if(depth>0)c.sustain(depth)
    run(c,110)
    const before=c.energy(receiver)
    c.note(source,.8)
    const initial=c.energy(source)
    run(c,100)
    const hit=c.energy(receiver)
    c.note(source,0)
    run(c,100)
    const tail=c.energy(receiver)
    if(!Number.isFinite(hit+tail) || initial<=0 || before>initial*1e-6)
      throw Error('Invalid excitation or noisy starting state')
    console.log(label.padEnd(38),db(hit/initial).padStart(9),db(tail/initial).padStart(14))
  }
  listen('Silent C3 / C4',60,48)
  listen('Silent C#3 / C4',60,49)
  listen('Silent C2 / G5 (12th partial)',79,36)
  listen('Silent C2 / C6 (16th partial)',84,36)
  listen('Damped C4 / C6',84,60,0)
  for(const d of [.4,.55,.7,1])listen('C3 / C4, pedal '+d,60,48,d)
}
