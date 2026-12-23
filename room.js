// Build a true stereo room impulse once, away from the audio thread.
// Each microphone sends into eight paths of unequal length. An orthogonal
// reflection matrix scatters returning energy, with more loss at the top.
// Only native Web Audio convolution runs during performance.
export function roomIR(ctx) {
  const rate=ctx.sampleRate
  const ir=ctx.createBuffer(4,Math.round(rate*2.4),rate)
  const lengths=[641,773,997,1213,1427,1597,1789,1999]
  const gains=lengths.map(n=>Math.exp(-3.72*n/rate))
  const paths=[
    [7.8,9.2,.29],[12.2,14.3,-.22],[18.6,17.7,.23],[24.9,28.4,.20],
    [32.2,30.1,.16],[37.5,42.7,-.15],[51.4,48.3,.11],[59.3,62.5,-.08]
  ]
  let seed=217
  for(let source=0;source<2;source++){
    const left=ir.getChannelData(2*source),right=ir.getChannelData(2*source+1)
    const lines=lengths.map(n=>new Float32Array(n))
    const state=new Float32Array(8),filter=new Float32Array(8)
    let energy=0
    for(let i=0;i<left.length;i++){
      let sum=0
      for(let j=0;j<8;j++){
        const v=lines[j][i%lengths[j]]
        state[j]+=.92*(v-state[j])
        sum+=state[j]
      }
      // Householder reflection. Drive the initial field with short
      // diffuse bursts to break up isolated echoes at the first bounce.
      for(let j=0;j<8;j++){
        let input=0
        if(i<960){
          seed=(Math.imul(1664525,seed)+1013904223)>>>0
          filter[j]+=.45*(seed/2147483648-1-filter[j])
          input=filter[j]*(1-i/960)
        }
        lines[j][i%lengths[j]]=input+gains[j]*(state[j]-.25*sum)
      }
      const onset=Math.min(1,i/2450)
      left[i]=onset*(state[0]-state[3]+state[4]-state[7])
      right[i]=onset*(state[1]-state[2]-state[5]+state[6])
      energy+=left[i]*left[i]+right[i]*right[i]
    }
    const scale=.52/Math.sqrt(energy)
    for(let i=0;i<left.length;i++){
      left[i]*=scale
      right[i]*=scale
    }
    // Reflections from a finite surface arrive in clusters. Generate
    // each short scattering tail separately from the late room field.
    let scatter=131+source
    for(const path of paths)for(let c=0;c<2;c++){
      const cross=c!==source
      const a=c?right:left
      const delay=Math.round(rate*.001*(path[c]+(cross?1.6:0)))
      const level=path[2]*(cross?.28:.49)
      let diffuse=0
      for(let j=0;j<340;j++){
        scatter=(Math.imul(1664525,scatter)+1013904223)>>>0
        diffuse+=.33*(scatter/2147483648-1-diffuse)
        a[delay+j]+=level*(.48**j+.26*diffuse*Math.exp(-j/86))
      }
    }
  }
  return ir
}
