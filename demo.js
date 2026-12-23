// Times in seconds, MIDI pitch (-1 for pedal), normalized velocity
// (-1 in the velocity field lifts a key's damper without a hammer strike).
export function sympathetic(){
  const events=[]
  // Identical strikes with and without silently held lower octaves.
  for(const [start,keys,duration] of [[.3,[60],.3],[7.3,[60,64,67],.46]]){
    for(const k of keys){
      const t=start+keys.indexOf(k)*.012
      for(const offset of [0,3.2])events.push([t+offset,k,.75],[t+offset+duration,k,0])
      events.push([start+2.8,k-12,-1],[start+6.25,k-12,0])
    }
  }
  events.push([14.6,-1,0])
  return events.sort((a,b)=>a[0]-b[0])
}

// G5 and C6 sit near partials 12 and 16 of C2. Give each gesture
// its own quiet gap, then repeat it with the bass dampers lifted.
export function overtones(){
  const events=[]
  for(const [t,low,high] of [[.35,[36],[79]],[6.35,[36],[84]],[12.35,[36,40,43],[79,83,86]]]){
    for(const k of low)events.push([t+2.65,k,-1],[t+5.35,k,0])
    for(const offset of [0,3])high.forEach((k,i)=>{
      const start=t+offset+.02*i
      events.push([start,k,.72],[start+.24,k,0])
    })
  }
  events.push([18.3,-1,0])
  return events.sort((a,b)=>a[0]-b[0])
}

export function nocturne(){
  const events=[]
  const add=(time,key,value)=>events.push([time,key,value])
  function play(t,k,v,d){add(t,k,v);add(t+d,k,0)}
  let t=.08
  let bar=0
  for(const [bass,line] of [
    [[38,45,52,53,57,64],[69,76,74]],
    [[34,41,48,53,57,60],[72,69,65]],
    [[41,48,55,57,60,67],[67,69,72]],
    [[36,43,50,52,55,62],[71,67,64]],
    [[31,38,45,46,50,57],[65,69,74]],
    [[34,41,48,53,57,65],[77,76,72]],
    [[33,40,47,49,55,64],[73,71,69]],
    [[26,38,45,52,53,62],[69,64,62]]
  ]){
    add(t+.045,-1,1)
    const beat=[.35,.343,.332,.36,.328,.325,.38,.49][bar]
    const intensity=[.94,.88,.92,.86,1,1.06,.96,.84][bar++]
    bass.forEach((k,i)=>play(t+beat*i+[0,.01,-.008,.015,.008,.023][i],k,[.53,.408,.38,.44,.385,.32][i]*intensity,.48))
    line.forEach((k,i)=>play(t+[.026,beat*2.91,beat*4.46][i],k,[.69,.61,.545][i]*intensity,i===0?beat*2.9:beat*1.4))
    t+=beat*6
    add(t+(bar===8?1.2:-.025),-1,0)
  }
  return events.sort((a,b)=>a[0]-b[0])
}
// Leave quiet gaps so the direct sound, the damper motion and the room
// can each be heard. Play the same voicing with and without the pedal.
export function resonance(){
  const events=[]
  function chord(t,keys,velocity,duration,spread=.004){
    keys.forEach((k,i)=>{
      events.push([t+i*spread,k,velocity[i]/127],[t+duration,k,0])
    })
  }
  chord(.12,[38],[77],4.4)
  chord(5.6,[74],[62],2.2)
  const keys=[43,50,58,65,69], touch=[80,65,64,70,79]
  chord(8.7,keys,touch,.33)
  events.push([11.2,-1,1],[14.3,-1,0])
  chord(11.4,keys,touch,.33)
  chord(15.75,[45,52,58,61,69],[63,55,56,58,68],.82,.019)
  events.push([17.4,-1,1],[22.4,-1,.55],[22.65,-1,.23],[22.8,-1,0],[24.4,-1,0])
  chord(17.5,[38,45,53,60,64,69],[78,61,55,59,56,65],2.8,.056)
  return events.sort((a,b)=>a[0]-b[0])
}
export const frames=(events,start=0)=>events.map(([t,k,v])=>[Math.round((start+t)*44100),k,v])
