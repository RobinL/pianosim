import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {boards,plateModes,plateStride,createCore,outputs,bankOffset} from '../core.js'

const wasm=new WebAssembly.Module(readFileSync('strings.wasm'))
const bank=new Float32Array(readFileSync('grand.bin').buffer,bankOffset)
function run(core,n){
  for(let i=0;i<n;i++)core.render(128)
}
function total(core){
  let e=core.energy(0)
  for(let k=21;k<=108;k++)e+=core.energy(k)
  return e
}

// Measure modal state directly. The room, output convolution, damper
// aftersound and noise generators cannot masquerade as string vibration.
function probe(source,receiver,layout=bank){
  const c=createCore(wasm,layout)
  const out=new Float32Array(c.memory.buffer,c.output(),128*outputs)
  if(receiver)c.note(receiver,-1)
  run(c,25)
  assert.equal(total(c),0)
  assert(out.every(x=>x===0))
  c.note(source,.8)
  const initial=total(c)
  run(c,100)
  const result={source:c.energy(source),receiver:c.energy(receiver),body:c.energy(0)}
  assert(result.source>0 && result.source<initial)
  c.note(source,0)
  run(c,100)
  result.tail=c.energy(receiver)
  result.sourceTail=c.energy(source)
  c.note(receiver,0)
  run(c,230)
  assert(c.energy(receiver)<result.tail*.001 || c.energy(receiver)===0)
  return result
}
const closed=probe(60,0), octave=probe(60,48), adjacent=probe(60,49)
assert(octave.receiver>adjacent.receiver*20,'lost frequency selectivity')
assert(octave.tail>octave.sourceTail*5,'unstruck string did not ring after release')
assert(octave.body>0,'plate is silent')
assert(Math.abs(octave.source/closed.source-1)>.01,'receiver did not load the struck string')
assert(probe(48,60).receiver>probe(48,61).receiver*10,'missing reverse transfer')
// Decouple the plate only. It must change the played string itself.
const fixed=bank.slice()
fixed.fill(0,1,1+plateModes*plateStride)
const rigid=probe(60,48,fixed)
assert.equal(rigid.body,0)
assert(Math.abs(octave.source/rigid.source-1)>.001,'plate did not feed back')
console.log('Octave relative to semitone neighbour (dB)',10*Math.log10(octave.receiver/adjacent.receiver))
console.log('Change in struck string energy with octave held (%)',100*(octave.source/closed.source-1))

// Remove just the modes newly exposed to the bridge. None of these
// comparisons rely on the volume of the room or the microphone mix.
function disconnect(key,exclude){
  const copy=bank.slice()
  let pos=1+plateModes*plateStride+88*8
  for(let k=21;k<=key;k++){
    pos+=4
    const count=copy[pos++],lateral=copy[pos++]
    for(let i=0;i<count;i++,pos+=4){
      const hz=Math.atan2(copy[pos+1],copy[pos])*44100/(2*Math.PI)
      if(k===key && exclude(hz,i<lateral,copy[pos+2]))copy[pos+3]=0
    }
    pos+=13*(1360+2*count)
  }
  return copy
}
const limited=disconnect(36,(hz,side)=>hz>(side?4.5:10.5)*65.406)
function sympathetic(layout,source,key,held){
  const core=createCore(wasm,layout)
  if(held)core.note(key,-1)
  run(core,25)
  core.note(source,.8)
  run(core,100)
  return core.energy(key)
}
for(const source of [79,84]){
  const full=sympathetic(bank,source,36,true)
  const low=sympathetic(limited,source,36,true)
  assert(full>10*low,'missing upper sympathetic partials in C2')
}
const noDuplex=disconnect(60,(_hz,_side,drag)=>drag===0)
assert(sympathetic(bank,84,60,false)>0,'duplex should ring under a seated damper')
assert.equal(sympathetic(noDuplex,84,60,false),0)
console.log('Upper partials and unstruck duplex receivers passed')

// Silencing the microphones must leave the physical feedback intact.
// Disconnecting the bridge must silence both plate microphones.
function radiation(layout){
  const core=createCore(wasm,layout)
  const out=new Float32Array(core.memory.buffer,core.output(),128*outputs)
  core.note(60,.8)
  let left=0,right=0,side=0
  for(let j=0;j<100;j++){
    core.render(128)
    for(let i=0;i<128;i++){
      const l=out[boards*128+i],r=out[(boards+1)*128+i]
      left+=l*l
      right+=r*r
      side+=(l-r)**2
    }
  }
  return {left,right,side,wire:core.energy(60),body:core.energy(0)}
}
const muted=bank.slice(),detached=bank.slice()
for(let i=0;i<plateModes;i++){
  const j=1+plateStride*i
  muted.fill(0,j+6,j+8)
  detached.fill(0,j+2,j+6)
}
const live=radiation(bank),quiet=radiation(muted),apart=radiation(detached)
assert(live.left>0 && live.right>0 && live.side>0)
assert.equal(live.body,quiet.body)
assert.equal(live.wire,quiet.wire)
assert.equal(quiet.left+quiet.right,0)
assert.equal(apart.left+apart.right+apart.body,0)
assert.notEqual(live.wire,apart.wire)

// With no further input the total squared norm of all connected states
// must decrease even as energy moves between keys. Exercise split blocks.
const c=createCore(wasm,bank)
for(let k=21;k<=108;k++)c.note(k,-1)
run(c,30)
for(const k of [33,40,52,57,64,69,76,88])c.note(k,.93)
let previous=total(c)
for(let j=0;j<3500;j++){
  c.render([1,37,128,117,128][j%5])
  const energy=total(c)
  assert(Number.isFinite(energy) && energy<=previous*1.000001,'free network gained energy')
  previous=energy
}
for(let k=21;k<=108;k++)c.note(k,0)
run(c,1500)
assert(total(c)<previous*.0001,'bridge failed to settle')
console.log('Silent keys, reciprocal loading, dynamic plate and decay passed')
