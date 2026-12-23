import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {calibrate,names} from './calibrate.mjs'
import {plateModes,plateStride,bankOffset,createCore} from '../core.js'

const bytes=readFileSync(process.argv[2]??'grand.bin')
const raw=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
const flat=Object.fromEntries(names.map(k=>[k,0]))
assert.deepEqual(calibrate(raw,flat),raw)
assert.throws(()=>calibrate(raw,{}))
assert.throws(()=>calibrate(raw,{...flat,level36:1.01}))
assert.throws(()=>calibrate(raw,{...flat,bridge74:NaN}))
const module=new WebAssembly.Module(readFileSync('strings.wasm'))
for(const scale of [-1,1]){
  const p=Object.fromEntries(names.map(k=>[k,scale]))
  const bank=calibrate(raw,p)
  const c=createCore(module,bank.subarray(bankOffset/4))
  let pos=bankOffset/4+1+plateModes*plateStride+88*4*2
  for(let k=21;k<=108;k++){
    pos+=4
    const count=bank[pos++]
    pos++
    for(let i=0;i<count;i++,pos+=4){
      const radius=Math.hypot(bank[pos],bank[pos+1])
      assert(radius>0 && radius<=1,'unstable free mode on key '+k)
      assert(bank[pos+2]>=0 && bank[pos+3]>=0)
    }
    pos+=13*(1360+count*2)
  }
  assert.equal(pos,bank.length)
  c.note(60,.7)
  for(let i=0;i<100;i++)c.render(128)
  assert(Number.isFinite(c.energy(60)) && c.energy(60)>0)
}
console.log('Identity, control bounds, bank layout and extreme pole stability passed')
