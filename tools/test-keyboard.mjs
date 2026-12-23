import test from 'node:test'
import assert from 'node:assert/strict'
import {keyRange,blackKey} from '../keyboard.js'

test('every fixed width fits the piano and includes the computer keyboard anchor',()=>{
  for(let octave=-2;octave<=2;octave++){
    for(let count=13;count<=88;count++){
      const range=keyRange(count,octave,375,false,'original')
      const [low,high]=range
      assert.equal(high-low+1,count)
      assert.ok(low>=21 && high<=108)
      assert.ok(!blackKey(low) && !blackKey(high))
      assert.ok(low<=60+12*octave && high>=60+12*octave)
      assert.deepEqual(keyRange(count,octave,1366,true,'chopin'),range)
    }
  }
})

test('Auto adapts to the screen and performance',()=>{
  assert.deepEqual(keyRange(0,0,375,false,'chopin'),[60,76])
  assert.deepEqual(keyRange(0,0,375,true,'sympathetic'),[48,72])
  assert.deepEqual(keyRange(0,0,1280,false,'chopin'),[48,84])
  assert.deepEqual(keyRange(0,0,1280,true,'chopin'),[31,100])
})
