import {instrument,rate} from './engine.js'
import {frames,nocturne} from './demo.js'
export async function render(events=nocturne(),room=.41,tone=.5,name='PianoSim - Original study'){
  const ctx=new OfflineAudioContext(2,Math.ceil((events.at(-1)[0]+2.5)*rate),rate)
  const piano=await instrument(ctx,frames(events))
  piano.room.value=room
  piano.tone.value=tone
  saveWav(await ctx.startRendering(),name)
}

export function saveWav(audio,name){
  const a=audio.getChannelData(0), b=audio.getChannelData(1)
  const size=a.length*4
  const data=new DataView(new ArrayBuffer(size+44))
  function tag(offset,text){for(let i=0;i<text.length;i++)data.setUint8(offset+i,text.charCodeAt(i))}
  tag(0,'RIFF')
  tag(8,'WAVEfmt ')
  tag(36,'data')
  for(const [i,v] of [[4,size+36],[16,16],[24,rate],[28,rate*4],[40,size]])data.setUint32(i,v,true)
  for(const [i,v] of [[20,1],[22,2],[32,4],[34,16]])data.setUint16(i,v,true)
  for(let i=0;i<a.length;i++){
    data.setInt16(44+i*4,a[i]*32767,true)
    data.setInt16(46+i*4,b[i]*32767,true)
  }
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([data],{type:'audio/wav'}))
  link.download=name+'.wav'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}
