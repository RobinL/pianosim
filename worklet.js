import {createCore,outputs as busCount} from './core.js'
class Piano extends AudioWorkletProcessor {
  constructor({processorOptions:{module,bank,events}}) {
    super()
    this.core=createCore(module,bank)
    this.buffer=new Float32Array(this.core.memory.buffer,this.core.output(),128*busCount)
    this.events=events
    this.index=0
    this.port.onmessage=({data})=>{
      if(data.score){
        this.events=data.score
        this.index=0
      } else this.apply(data)
    }
  }
  apply([,key,value]){
    if(key===-1)this.core.sustain(value)
    else if(key===-2)this.core.sostenuto(value)
    else if(key===-3){
      this.events=[]
      this.core.sustain(0)
      this.core.sostenuto(0)
      for(let k=21;k<=108;k++)this.core.note(k,0)
    }else this.core.note(key,value)
  }
  process(_,outputs){
    const length=outputs[0][0].length
    for(let i=0;i<length;){
      while(this.index<this.events.length && this.events[this.index][0]<=currentFrame+i)
        this.apply(this.events[this.index++])
      let n=Math.min(length-i,128)
      if(this.index<this.events.length)n=Math.min(n,this.events[this.index][0]-currentFrame-i)
      this.core.render(n)
      for(let r=0;r<busCount;r++){
        const channel=outputs[r][0]
        for(let j=0;j<n;j++)channel[i+j]=this.buffer[128*r+j]
      }
      i+=n
    }
    return true
  }
}
registerProcessor('strings',Piano)
