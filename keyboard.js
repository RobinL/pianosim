export const blackKey=k=>[1,3,6,8,10].includes(k%12)
export const noteName=k=>['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][k%12]+(Math.floor(k/12)-1)

export function keyRange(count,octave,width,playing,piece){
  const narrow=width<640
  const base=60+12*octave
  if(!count){
    // Fit both hands during demos where screen width permits.
    const fit=octave===0 && playing && piece!=='original'
    if(fit&&piece==='overtones')return [36,86]
    if(fit&&narrow)return piece==='sympathetic'?[48,72]:[60,84]
    if(fit)return width<1000?[36,84]:[31,100]
    if(narrow)return [base,base+16]
    return width<1000?[base,base+24]:[base-12,base+24]
  }
  // Keep the computer keyboard in view. Prefer natural endpoints.
  const starts={25:60,37:48,49:36,61:36,76:28,88:21}
  const target=(starts[count]??(66-Math.floor(count/2)))+12*octave
  const first=Math.max(21,Math.min(109-count,target))
  for(const offset of [0,-1,1,-2,2,-3,3]){
    const low=first+offset,high=low+count-1
    if(low>=21&&high<=108&&!blackKey(low)&&!blackKey(high))return [low,high]
  }
  return [first,first+count-1]
}
