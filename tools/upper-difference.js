// In the piano tab on localhost, run
// await (await import('./tools/upper-difference.js')).difference()
import {instrument,rate} from '../engine.js'
import {frames,overtones} from '../demo.js'
import {saveWav} from '../render.js'

export async function difference(){
  // Keep only the repeats. Preserve event boundaries even for the
  // control so the two worklets split their blocks at the same samples.
  const score=overtones().filter(([t,k])=>k>=0 && t%6>=2.9)
    .map(([t,k,v])=>[t-2.9-3*Math.floor(t/6),k,v])
  async function session(lift){
    const ctx=new OfflineAudioContext(2,rate*10,rate)
    const events=score.map(([t,k,v])=>[t,k,lift?v:Math.max(0,v)])
    const piano=await instrument(ctx,frames(events))
    piano.room.value=0
    piano.tone.value=.5
    return ctx.startRendering()
  }
  const a=await session(true),b=await session(false)
  let peak=0
  for(let c=0;c<2;c++){
    const x=a.getChannelData(c),y=b.getChannelData(c)
    for(let i=0;i<x.length;i++){
      x[i]-=y[i]
      peak=Math.max(peak,Math.abs(x[i]))
    }
  }
  if(!Number.isFinite(peak)||peak===0)throw Error('No valid sympathetic signal')
  for(let c=0;c<2;c++){
    const x=a.getChannelData(c)
    for(let i=0;i<x.length;i++)x[i]*=.55/peak
  }
  saveWav(a,'Upper partials - difference')
  return 20*Math.log10(.55/peak)
}
