import {chopin} from './midi.js'
import {nocturne,resonance,sympathetic,overtones,frames} from './demo.js'

export const pieces={
  chopin:{load:chopin, file:'Chopin - Nocturne Op 9 No 2'},
  original:{load:nocturne, file:'PianoSim - Original study'},
  sympathetic:{load:sympathetic, file:'PianoSim - Sympathetic strings'},
  overtones:{load:overtones, file:'PianoSim - Upper partials'},
  resonance:{load:resonance, file:'PianoSim - Sustain and release'}
}

export function clockLabel(seconds) {
  const t=Math.round(seconds)
  return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
}

// Reconstruct held notes and the pedal when resuming in the middle of a
// phrase. Leave the unplayed part of the performance on the sample clock.
export function schedule(events,position,start){
  const held=new Map()
  let i=0, pedal=0
  for(;i<events.length && events[i][0]<position;i++){
    const [t,k,v]=events[i]
    if(k===-1)pedal=v
    else if(v)held.set(k,[t,v])
    else held.delete(k)
  }
  const remaining=[[0,-1,pedal]]
  for(const [k,[t,v]] of held){
    if(events[i]?.[0]===position && events[i][1]===k)continue
    remaining.push([0,k,v<0?-1:v*Math.exp(-.45*(position-t))])
  }
  for(;i<events.length;i++){
    const [t,k,v]=events[i]
    remaining.push([t-position,k,v])
  }
  return frames(remaining,start)
}
