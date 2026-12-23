import {measurements} from './analysis.js'
import {tracks} from './comparisons.js'
const $=id=>document.getElementById(id)
const ctx=new AudioContext({sampleRate:44100})
const choices=['a','b','c'].map($)
const gains=choices.map(()=>ctx.createGain())
for(const g of gains)g.connect(ctx.destination)
let clipStart=0
const lab=measurements(seek,loadTrack)
let selected=0, buffers, sources=[], offset=0, start=0, animation
let duration=154, trims=[0,0,0], revision=0
const peaks=$('peaks'), paint=peaks.getContext('2d')
const columns=420, heights=new Float32Array(columns)

function select(index){
  if(choices[index].hidden)return
  selected=index
  const t=ctx.currentTime
  gains.forEach(({gain},i)=>{
    const on=index===i
    choices[i].setAttribute('aria-pressed',on)
    const level=$('match').checked ? 10**(-trims[i]/20) : 1
    const from=gain.value
    gain.cancelScheduledValues(t)
    gain.setValueAtTime(from,t)
    gain.linearRampToValueAtTime(on?level:0,t+.020)
  })
}
function position(){
  return Math.min(duration,offset+(sources.length?Math.max(0,ctx.currentTime-start):0))
}
function draw(){
  const t=position()
  lab.update(t+clipStart)
  $('now').textContent=Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
  $('scrub').value=t
  const w=peaks.width,h=peaks.height
  paint.clearRect(0,0,w,h)
  for(let i=0;i<columns;i++){
    const height=Math.max(3,heights[i]*h*.92)
    paint.fillStyle=i/columns<t/duration?'#edc88c':'#817d74'
    paint.fillRect(i*w/columns,(h-height)/2,w/columns*.72,height)
  }
  paint.fillStyle='#fff3d7'
  paint.fillRect(w*t/duration,0,3,h)
}
function pause(){
  offset=position()
  cancelAnimationFrame(animation)
  for(const s of sources){s.onended=null;s.stop();s.disconnect()}
  sources=[]
  $('play').textContent='▶  Play'
  draw()
}
function tick(){
  draw()
  animation=requestAnimationFrame(tick)
}
function play(){
  if(!buffers)return
  ctx.resume()
  if(offset>=duration)offset=0
  start=ctx.currentTime+.025
  sources=buffers.map((buffer,i)=>{
    const s=ctx.createBufferSource()
    s.buffer=buffer
    s.connect(gains[i])
    s.start(start,offset,duration-offset)
    return s
  })
  const first=sources[0]
  first.onended=()=>{if(first===sources[0]){pause();offset=0;draw()}}
  $('play').textContent='Ⅱ  Pause'
  tick()
}
function seek(t){
  if(!buffers)return
  const playing=!!sources.length
  if(playing)pause()
  offset=Math.min(duration,Math.max(0,t-clipStart))
  if(playing)play()
  else draw()
}
function toggle(){if(sources.length)pause();else play()}
$('play').onclick=toggle
$('match').onchange=()=>select(selected)
choices.forEach((button,i)=>button.onclick=()=>select(i))
let resume=false
$('scrub').oninput=e=>{
  const to=Number(e.target.value)
  if(sources.length){resume=true;pause()}
  offset=to
  draw()
}
$('scrub').onchange=()=>{if(resume){resume=false;play()}}
window.onkeydown=e=>{
  if(e.target.matches('select, summary, input[type=checkbox]') && e.code==='Space')return
  if(e.metaKey||e.altKey||e.ctrlKey)return
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle()}
  if(e.code==='KeyA')select(0)
  if(e.code==='KeyB')select(1)
  if(e.code==='KeyC')select(2)
}
new ResizeObserver(()=>{
  peaks.width=peaks.clientWidth*devicePixelRatio
  peaks.height=peaks.clientHeight*devicePixelRatio
  draw()
}).observe(peaks)
const clock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
for(const [id,title,credit,length,,category] of tracks){
  let group=document.getElementById('list-'+category)
  if(!group){
    group=document.createElement('optgroup')
    group.id='list-'+category
    group.label=category
    $('track').append(group)
  }
  group.append(new Option(title+' · '+clock(length),id))
}
async function decode(file){
  const r=await fetch(file)
  if(!r.ok)throw Error(file)
  return ctx.decodeAudioData(await r.arrayBuffer())
}
async function loadTrack(){
  const token=++revision
  const [id,title,credit,length,delta,category,previous]=tracks.find(t=>t[0]===$('track').value)
  const official=id==='schubert', dry=category==='Dry room'
  const path=official?'references/schubert/':'references/pairs/'+id+'/'
  const ref=path+(official?'pianoteq.mp3':'pianoteq.wav')
  const sim=path+'pianosim.wav'
  pause()
  buffers=null
  resume=false
  const clip=lab.select(id)
  clipStart=clip?.[0]??0
  offset=!clip && id==="140"?3.5:0
  duration=clip?Math.round((clip[1]-clip[0])*100)/100:length
  if(clip && !$('match').disabled)$('match').dataset.saved=$('match').checked
  if(clip)$('match').checked=true
  else if($('match').disabled)$('match').checked=$('match').dataset.saved==='true'
  $('match').disabled=!!clip
  const base=Math.min(0,delta,previous??0)
  trims=clip?[0,0,0]:[-base,delta-base,(previous??0)-base]
  heights.fill(0)
  $('scrub').max=duration
  $('scrub').disabled=$('play').disabled=true
  $('play').textContent='Loading…'
  $('info').textContent='Loading recordings…'
  $('title').textContent=title
  $('credit').textContent=credit
  $('end').textContent=clock(Math.round(duration))
  $('preset').textContent=official?'C. Bechstein Digital Grand':dry?'NY Steinway D · Dry':'NY Steinway D · Recording'
  $('model').textContent=dry?'Concert Grand · Dry':'Concert Grand'
  $('official').hidden=!official
  $('dry').hidden=!dry
  $('bench').hidden=official||dry
  $('license').hidden=official
  $('refFile').href=ref
  $('simFile').href=sim
  $('prevFile').href=path+'previous.wav'
  $('midiFile').href=path+'performance.mid'
  choices[2].hidden=$('prevLink').hidden=previous==null
  select(choices[selected].hidden?1:selected)
  draw()
  try{
    // A missing local archive should never prevent a current A/B comparison.
    const results=clip?await Promise.all(['pianoteq','pianosim','previous'].map(name=>
      decode('references/analysis/'+id+'-'+name+'.wav'))):await Promise.all([decode(ref),decode(sim),
      previous==null ? null : decode(path+'previous.wav').catch(()=>null)])
    if(token!==revision)return
    buffers=results.filter(Boolean)
    choices[2].hidden=$('prevLink').hidden=!results[2]
    if(choices[selected].hidden)select(1)
    const levels=buffers.map((_,i)=>'ABC'[i]+' '+(-trims[i]).toFixed(1)+' dB')
    $('measurement').textContent=clip?'Residuals use matched loudness and a shared gain.':'The switch crossfades over 20 ms. Loudness matching uses fixed gains for the whole excerpt ('+levels.join(', ')+').'
    const samples=buffers[0].getChannelData(0)
    const stride=Math.floor(duration*ctx.sampleRate/columns)
    for(let i=0;i<columns;i++){
      let peak=0
      for(let j=i*stride;j<(i+1)*stride;j++)peak=Math.max(peak,Math.abs(samples[j]))
      heights[i]=Math.sqrt(peak)
    }
    draw()
    $('scrub').disabled=$('play').disabled=false
    $('play').textContent='▶  Play'
    lab.ready()
    $('info').textContent=(clip?'Residual excerpt · ':'')+'Press '+(results[2]?'A, B or C':'A or B')+' to switch, Space to play or pause. Drag across the waveform to seek.'
  }catch{
    if(token!==revision)return
    $('info').textContent=clip?'Residual audio unavailable. Uncheck the residual option to hear the performance.':'Local files unavailable for this performance. Check '+path+' or choose another piece.'
    $('play').textContent='Unavailable'
  }
}
$('track').onchange=()=>{
  history.replaceState(null,'',location.pathname+'#'+$('track').value)
  $('track').blur()
  loadTrack()
}
function fromHash(){
  const id=location.hash.slice(1)
  $('track').value=tracks.some(t=>t[0]===id)?id:'schubert'
  loadTrack()
}
window.onhashchange=fromHash
fromHash()
