// CC67 changes the hammer solve selected at note-on. Keep live and
// sequenced MIDI on the same touch curve.
export const hammerSpeed=(velocity,soft)=>velocity*(1-.17*soft)

// Read the bundled performance (a single piano track, with no external player).
export function readPerformance(bytes) {
  const view = new DataView(bytes)
  if(view.getUint32(0)!==0x4d546864 || view.getUint16(8)!==0 ||
     view.getUint32(14)!==0x4d54726b) throw Error('Expected a type 0 MIDI file')
  const ppq=view.getUint16(12)
  let soft=0
  let p=22, time=0, tempo=500000, status
  const end=p+view.getUint32(18)
  function variable(){
    let result=0, b
    do {
      b=view.getUint8(p++)
      result=result*128+(b&127)
    } while(b&128)
    return result
  }
  const events=[]
  while(p<end){
    time+=variable()*tempo/(1e6*ppq)
    if(view.getUint8(p)&128)status=view.getUint8(p++)
    if(status===255){
      const type=view.getUint8(p++)
      const n=variable()
      if(type===81)tempo=(view.getUint16(p)<<8)+view.getUint8(p+2)
      p+=n
    }else if(status===240 || status===247){
      const n=variable()
      p+=n
    }else{
      const cmd=status>>4
      const key=view.getUint8(p++)
      if(cmd===12 || cmd===13)continue
      const value=view.getUint8(p++)/127
      if(cmd===9 || cmd===8)events.push([time,key,cmd===8?0:hammerSpeed(value,soft)])
      if(cmd===11 && key===67)soft=value
      if(cmd===11 && key===64)events.push([time,-1,value])
    }
  }
  return events
}

export async function chopin(){
  const response=await fetch('music/nocturne.mid')
  if(!response.ok)throw Error('Could not load Chopin MIDI')
  return readPerformance(await response.arrayBuffer())
}
