import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createCore,outputs,bankOffset} from '../core.js'

const wasm=new WebAssembly.Module(readFileSync('strings.wasm'))
const bank=new Float32Array(readFileSync('grand.bin').buffer,bankOffset)
const c=createCore(wasm,bank)
const out=new Float32Array(c.memory.buffer,c.output(),128*outputs)
function rms(blocks){
  let energy=0
  for(let i=0;i<blocks;i++){
    c.render(128)
    for(const f of out)energy+=f*f
  }
  const level=Math.sqrt(energy/(blocks*out.length))
  assert(Number.isFinite(level))
  return level
}
function wait(blocks){for(let i=0;i<blocks;i++)c.render(128)}
// Moving the pedal without touching a key produces a short mechanical
// sound. Holding it still must not leave a continuing noise source.
assert.equal(rms(10),0)
c.sustain(1)
const movement=rms(40)
assert(movement>0 && movement<1)
wait(900)
assert(rms(40)<movement*.01)
c.sustain(0)
wait(900)
for(let k=21;k<=108;k++){
  c.note(k,.64)
  const a=rms(36)
  assert(a>.01,'silent '+k)
  c.note(k,0)
  wait(200)
}
wait(1600)
function hit(v){
  c.note(60,v)
  const level=rms(55)
  c.note(60,0)
  wait(240)
  return level
}
const sweep=Array.from({length:127},(_,i)=>hit((i+1)/127))
assert(sweep[126]>sweep[31]*4)
assert(sweep.every((x,i)=>i===0||x>sweep[i-1]),'non-monotonic C4')
console.log('Smallest velocity increment (dB)',Math.min(...sweep.slice(1).map((x,i)=>20*Math.log10(x/sweep[i]))))
function release(depth,delay=0,latch=false){
  c.note(48,.68)
  wait(40)
  if(latch)c.sostenuto(1)
  c.note(48,0)
  wait(delay)
  c.sustain(depth)
  wait(145-delay)
  const level=rms(30)
  c.sustain(0)
  c.sostenuto(0)
  wait(350)
  return level
}
const dry=release(0),half=release(.5),open=release(1),caught=release(1,22),late=release(1,110)
assert(open>half&&half>dry)
assert(open>caught&&caught>late)
// Sostenuto opens only the latched key. Compare with holding that
// key by hand, since sustain also excites all the other strings.
const sost=release(0,0,true)
c.note(48,.68)
wait(185)
const held=rms(30)
c.note(48,0)
assert(Math.abs(sost/held-1)<.01)
wait(350)
c.sustain(1)
c.note(60,.9)
wait(41)
c.note(60,0)
c.note(60,.01)
assert(rms(20)>sweep[1]*8)
console.log('88 keys, touch, half pedal, re-pedalling, sostenuto and re-strikes passed')

// Isolate the raw string sound from the synthetic room and the earlier tests.
// At release, a fast drop should give way to a quieter, longer aftersound.
const chord=createCore(wasm,bank)
const buses=new Float32Array(chord.memory.buffer,chord.output(),128*outputs)
function quarterSecond(){
  let direct=0,lateral=0
  for(let i=0;i<86;i++){
    chord.render(128)
    for(const f of buses.subarray(0,4*128))direct+=f*f
    for(const f of buses.subarray(4*128,5*128))lateral+=f*f
  }
  assert(Number.isFinite(direct+lateral))
  return {direct,lateral}
}
const notes=[38,50,57,65]
for(const k of notes)chord.note(k,.68)
for(let i=0;i<3;i++)quarterSecond()
const ringing=quarterSecond()
assert(ringing.direct>0 && ringing.lateral>ringing.direct*.001,'missing lateral motion')
for(const k of notes)chord.note(k,0)
const early=quarterSecond(),middle=quarterSecond(),tail=quarterSecond()
assert(early.direct<ringing.direct*.6 && middle.direct<early.direct*.5,'damper did not seat')
assert(tail.direct>middle.direct*.05 && tail.direct<middle.direct,'lost or growing aftersound')
assert(tail.lateral>ringing.lateral*.0001,'missing release resonance')
for(let i=0;i<20;i++)quarterSecond()
const end=quarterSecond()
assert(end.direct+end.lateral<ringing.direct*1e-6,'stuck chord')
console.log('Lateral motion and chord decay passed')
