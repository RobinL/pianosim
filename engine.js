import {roomIR} from './room.js'
import {boards,outputs,responseFrames,bankOffset} from './core.js'
export const rate=44100
const bytes=async url=>{
  const response=await fetch(new URL(url,import.meta.url))
  if(!response.ok)throw Error(url)
  return response.arrayBuffer()
}
const assets=Promise.all([bytes('strings.wasm').then(b=>WebAssembly.compile(b)),bytes('grand.bin')])
export async function instrument(ctx,events=[]){
  const [[module,buffer]]=await Promise.all([assets,ctx.audioWorklet.addModule(new URL('./worklet.js',import.meta.url))])
  if(ctx.sampleRate!==rate)throw Error('Requires 44.1 kHz audio')
  const node=new AudioWorkletNode(ctx,'strings',{
    numberOfInputs:0,numberOfOutputs:outputs,outputChannelCount:Array(outputs).fill(1),
    processorOptions:{module,bank:new Float32Array(buffer,bankOffset),events}
  })
  const mix=ctx.createGain()
  mix.gain.value=.00069
  for(let r=0;r<boards;r++){
    const ir=ctx.createBuffer(2,responseFrames,rate)
    for(let c=0;c<2;c++)ir.copyToChannel(new Float32Array(buffer,(2*r+c)*responseFrames*4,responseFrames),c)
    const board=ctx.createConvolver()
    board.normalize=false
    board.buffer=ir
    node.connect(board,r).connect(mix)
  }
  // The two live plate channels are already radiated stereo. Match
  // the propagation delay of the synthetic microphone responses.
  const plate=ctx.createChannelMerger(2)
  for(let i=0;i<2;i++)node.connect(plate,boards+i,i)
  const flight=ctx.createDelay(.01)
  flight.delayTime.value=128/rate
  plate.connect(flight).connect(mix)
  const tone=ctx.createBiquadFilter()
  tone.type='highshelf'
  tone.frequency.value=1900
  mix.connect(tone)
  const room=ctx.createConvolver(),wet=ctx.createGain(),volume=ctx.createGain()
  room.normalize=false
  room.buffer=roomIR(ctx)
  wet.gain.value=.37
  volume.gain.value=.8
  const send=ctx.createBiquadFilter()
  send.type='highpass'
  send.frequency.value=105
  send.Q.value=-3
  tone.connect(send).connect(room).connect(wet).connect(volume)
  tone.connect(volume)
  const limit=ctx.createWaveShaper()
  // Keep quiet playing linear. Reserve input headroom for large chords
  // before Web Audio clamps the input of the waveshaper to +/-1.
  limit.curve=Float32Array.from({length:16385},(_,i)=>{
    const x=(i-8192)/8192*3.7
    return Math.abs(x)<=.52 ? x : Math.sign(x)*(.52+.46*Math.tanh((Math.abs(x)-.52)/.46))
  })
  volume.connect(limit).connect(ctx.destination)
  return {node,volume:volume.gain,room:wet.gain,tone:tone.gain}
}
