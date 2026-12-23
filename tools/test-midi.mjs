import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readPerformance} from '../midi.js'
import {schedule,pieces} from '../transport.js'
const bytes=readFileSync('music/nocturne.mid')
const score=readPerformance(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
function check(events){
  let last=0,pedal=0,notes=0
  const down=new Set()
  for(const [t,k,v] of events){
    assert(Number.isInteger(t)&&t>=last)
    last=t
    assert((k>=21&&v===-1)||(v>=0&&v<=1))
    if(k===-1)pedal=v
    else if(v){
      assert(k>=21&&k<=108&&!down.has(k))
      down.add(k)
      notes++
    }else assert(down.delete(k))
  }
  assert.equal(down.size,0)
  assert.equal(pedal,0)
  return notes
}
assert.equal(check(schedule(score,0,0)),1288)
assert.equal(check(schedule(pieces.resonance.load(),0,0)),23)
const upper=pieces.overtones.load()
assert.equal(check(schedule(upper,0,0)),15)
const resumed=schedule(upper,15.2,0)
assert.deepEqual(resumed.filter(([t,k,v])=>t===0&&v===-1).map(e=>e[1]),[36,40,43])
check(resumed)
const silentDemo=pieces.sympathetic.load()
assert.equal(check(schedule(silentDemo,0,0)),12)
const resume=schedule(silentDemo,10.25,0)
assert.deepEqual(resume.filter(([t,k,v])=>t===0&&v===-1).map(e=>e[1]),[48,52,55])
check(resume)
assert(Math.abs(score.at(-1)[0]-225.345)<.002)
for(const position of [0.34,4,45,120.413,201.5,216,224])check(schedule(score,position,1))
console.log('Full performance and 7 seeks passed')
