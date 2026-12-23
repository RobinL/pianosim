// Binary stdout is five stereo board IRs followed by five force
// channels and two radiated plate channels per excerpt. Worklet block boundaries and event timing match
// worklet.js, including a new instance for each independent performance.
import {readFileSync} from 'node:fs'
import {resonance} from '../demo.js'
import {boards,createCore,bankOffset,outputs} from '../core.js'
import {readPerformance} from '../midi.js'
import {roomIR} from '../room.js'
import {calibrate,names} from './calibrate.mjs'

const [mode,file]=process.argv.slice(2)
if(mode==='names')console.log(JSON.stringify(names))
else if(mode==='room'){
  const channels=[]
  roomIR({sampleRate:44100,createBuffer(n,len){
    for(let i=0;i<n;i++)channels.push(new Float32Array(len))
    return {getChannelData:i=>channels[i]}
  }})
  for(const c of channels)process.stdout.write(Buffer.from(c.buffer))
}else{
  // Diagnostic solo uses the same timed score as the browser demo.
  const solo=mode==='plate'
  const {params,clips}=solo?{clips:[[null,Math.ceil(26.9*44100)]]}:JSON.parse(readFileSync(0))
  const bytes=readFileSync(file)
  const raw=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
  const bank=solo?raw:calibrate(raw,params)
  const module=new WebAssembly.Module(readFileSync('strings.wasm'))
  if(!solo)process.stdout.write(Buffer.from(bank.buffer,0,bankOffset))
  for(const [path,length] of clips){
    const data=solo?null:readFileSync(path)
    const events=solo?resonance():readPerformance(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength))
    const core=createCore(module,bank.subarray(bankOffset/4))
    const bus=new Float32Array(core.memory.buffer,core.output(),outputs*128)
    const force=new Float32Array(length*outputs)
    let i=0
    for(let t=0;t<length;){
      while(i<events.length && Math.round(events[i][0]*44100)<=t){
        const [,key,value]=events[i++]
        if(key===-1)core.sustain(value)
        else core.note(key,value)
      }
      let n=Math.min(128-t%128,length-t)
      if(i<events.length)n=Math.min(n,Math.round(events[i][0]*44100)-t)
      core.render(n)
      for(let c=0;c<outputs;c++)force.set(bus.subarray(128*c,128*c+n),length*c+t)
      t+=n
    }
    if(solo){
      const stereo=new Float32Array(2*length)
      let peak=0
      for(let i=128;i<length;i++)for(let c=0;c<2;c++){
        const v=force[(boards+c)*length+i-128]
        stereo[i*2+c]=v
        peak=Math.max(peak,Math.abs(v))
      }
      if(!(peak>0))throw Error('Silent or invalid plate')
      for(let i=0;i<stereo.length;i++)stereo[i]*=.65/peak
      process.stdout.write(Buffer.from(stereo.buffer))
    }else process.stdout.write(Buffer.from(force.buffer))
  }
}
