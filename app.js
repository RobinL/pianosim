import {keyRange,blackKey,noteName} from './keyboard.js'
import {instrument,rate} from './engine.js'
import {pieces,clockLabel,schedule} from './transport.js'
import {render} from './render.js'
import {hammerSpeed} from './midi.js'

const $=id=>document.getElementById(id)
const status=text=>$('status').textContent=text
const initialPiece=new URLSearchParams(location.search).get('piece')
const hint=() => status($('piece').value==='overtones'?
  'Each pair repeats with silent bass keys in blue. Listen just after the high keys lift.':
  $('piece').value==='sympathetic'?
  'Each phrase repeats with lower keys held silently in blue. Try turning Room down.':
  'Click the keys or play with your keyboard')
let quiet=false
const silent=new Set()
let ctx, piano, pending, octave=0, soft=0, latched=false, space=false, midiPedal=0
let playback=null, visiblePedal=false
const held=new Map(), notes=new Set(), mapped=new Map()
const values={}
function adjust(id){
  if(piano?.[id])piano[id].setTargetAtTime(values[id],ctx.currentTime,.012)
}
for(const [id,name,min,max,initial,unit] of [
  ['volume','Volume',0,1,.8,'%'],['tone','Tone',-9,9,.5,' dB'],
  ['room','Room',0,1,initialPiece==='overtones'?0:.41,'%'],['velocity','Velocity',1,127,78,'']
]){
  const wrap=document.createElement('div')
  wrap.className='control'
  wrap.innerHTML='<div class="dial" tabindex="0" role="slider" aria-label="'+name+'" aria-valuemin="'+min+'" aria-valuemax="'+max+'"></div><div>'+name+'<output></output></div>'
  $('dials').append(wrap)
  const dial=wrap.firstChild, step=unit==='%'?.01:unit?.5:1
  function set(x){
    x=Math.min(max,Math.max(min,Math.round(x/step)*step))
    values[id]=x
    dial.setAttribute('aria-valuenow',x.toFixed(2))
    dial.style.setProperty('--angle',280*(x-min)/(max-min)+'deg')
    wrap.querySelector('output').textContent=(unit==='%'?Math.round(100*x):x)+unit
    adjust(id)
  }
  set(initial)
  dial.onpointerdown=e=>{
    dial.setPointerCapture(e.pointerId)
    const y=e.clientY, start=values[id]
    dial.onpointermove=m=>set(start+(y-m.clientY)*(max-min)/125)
  }
  dial.onlostpointercapture=()=>dial.onpointermove=null
  dial.ondblclick=()=>set(initial)
  dial.onkeydown=e=>{
    if(['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'].includes(e.key)){
      e.preventDefault()
      set(values[id]+(['ArrowUp','ArrowRight'].includes(e.key)?step:-step))
    }
  }
}
async function ready(){
  if(!ctx)ctx=new AudioContext({sampleRate:rate,latencyHint:'interactive'})
  if(ctx.state!=='running')ctx.resume()
  if(!pending){
    status('Preparing the piano…')
    pending=instrument(ctx).then(p=>{
      piano=p
      for(const id in values)adjust(id)
      hint()
      return p
    }).catch(err=>{
      pending=null
      status('Audio unavailable · '+err.message)
      throw err
    })
  }
  return pending
}
function send(k,v){
  if(piano&&ctx.state==='running')piano.node.port.postMessage([0,k,v])
  else ready().then(p=>p.node.port.postMessage([0,k,v]))
}
function mark(k,on,unstruck=false){
  if(on)notes.add(k)
  else notes.delete(k)
  if(unstruck)silent.add(k)
  else silent.delete(k)
  $('k'+k)?.classList.toggle('silent',unstruck)
  $('k'+k)?.classList.toggle('active',on)
  if(on&&!unstruck)excite(k)
}
function release(id){
  const k=held.get(id)
  if(k===undefined)return
  held.delete(id)
  if(![...held.values()].includes(k)){
    mark(k,false)
    send(k,0)
  }
}
function strike(id,k,v){
  if(playback || position>0)stop()
  release(id)
  held.set(id,k)
  mark(k,true,v<0)
  send(k,Math.min(1,v))
}
function showPedal(on){
  $('pedal').classList.toggle('on',on)
  $('pedal').setAttribute('aria-pressed',on)
}
function pedal(){
  const depth=latched||space?1:midiPedal
  showPedal(depth>.3||visiblePedal)
  send(-1,depth)
}
$('pedal').onclick=()=>{latched=!latched;pedal()}
const letters='awsedftgyhujkolp;\']'
let keyCount=0
try{
  const saved=Number(localStorage.getItem('pianosim.visibleKeys'))
  if(Number.isInteger(saved)&&saved>=13&&saved<=88)keyCount=saved
}catch{}
function setCount(value){
  keyCount=Number(value)
  try{localStorage.setItem('pianosim.visibleKeys',keyCount)}catch{}
  keyboard()
}
$('preset').onchange=e=>setCount(e.target.value)
$('keyCount').oninput=e=>setCount(e.target.value)
function keyboard(){
  const [first,last]=keyRange(keyCount,octave,innerWidth,playback||position>0,$('piece').value)
  const count=last-first+1
  $('preset').value=String(keyCount)
  if(!$('preset').value)$('preset').value='custom'
  $('keyCount').value=count
  $('keySpan').textContent=count+' · '+noteName(first)+'–'+noteName(last)
  let whites=0
  for(let k=first;k<=last;k++)if(!blackKey(k))whites++
  $('keys').classList.toggle('compact',$('keys').clientWidth/whites<20)
  const layout=[first,last,octave].join('-')
  if($('keys').dataset.layout===layout)return
  $('keys').dataset.layout=layout
  $('keys').replaceChildren()
  mapped.clear()
  let i=0
  for(let k=first;k<=last;k++){
    const black=blackKey(k)
    const key=document.createElement('button')
    const name=noteName(k)
    key.id='k'+k
    key.dataset.pitch=k
    key.className='key'+(black?' black':'')+(notes.has(k)?' active':'')+(silent.has(k)?' silent':'')
    key.style.width=(black?.62:1)*100/whites+'%'
    key.style.left=(i-(black?.31:0))*100/whites+'%'
    key.setAttribute('aria-label',name)
    key.tabIndex=-1
    const letter=letters[k-60-12*octave]
    if(letter){
      mapped.set(letter,k)
      key.textContent=letter.toUpperCase()
    }
    if(k%12===0)key.innerHTML+='<small>'+name+'</small>'
    $('keys').append(key)
    if(!black)i++
  }
  $('octave').textContent=(octave>0?'+':'')+octave
  $('lower').disabled=octave<=-2
  $('higher').disabled=octave>=2
}
function shift(d){
  octave=Math.max(-2,Math.min(2,octave+d))
  keyboard()
}
$('lower').onclick=()=>shift(-1)
$('higher').onclick=()=>shift(1)
$('labels').onclick=()=>{
  $('labels').textContent=$('keys').classList.toggle('hidden')?'Show labels':'Hide labels'
}
const bed=$('keys')
function touch(e){
  const key=document.elementFromPoint(e.clientX,e.clientY)?.closest('.key')
  if(!key)return release(e.pointerId)
  const k=Number(key.dataset.pitch)
  if(held.get(e.pointerId)===k)return
  const r=key.getBoundingClientRect()
  strike(e.pointerId,k,quiet?-1:values.velocity/127*(.62+.64*(e.clientY-r.top)/r.height))
}
bed.onpointerdown=e=>{
  e.preventDefault()
  bed.setPointerCapture(e.pointerId)
  touch(e)
}
bed.onpointermove=e=>{if(bed.hasPointerCapture(e.pointerId))touch(e)}
bed.onlostpointercapture=e=>release(e.pointerId)
const help=document.querySelector('dialog')
$('help').onclick=()=>help.showModal()
help.querySelector('button').onclick=()=>help.close()
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
if(!document.fullscreenEnabled)$('full').hidden=true
window.onkeydown=e=>{
  if(help.open||e.metaKey||e.ctrlKey||e.altKey)return
  const s=e.key.toLowerCase()
  if(e.code==='Space' && e.target.matches('select'))return
  if(e.code==='Space')e.preventDefault()
  if(e.repeat)return
  if(e.code==='Space'){space=true;pedal()}
  else if(s==='q')quiet=true
  else if(e.key==='Escape')stop()
  else if(s==='z'||s==='x')shift(s==='x'?1:-1)
  else if(mapped.has(s))strike(e.code,mapped.get(s),quiet?-1:values.velocity/127*(e.shiftKey?.64:1))
}
window.onkeyup=e=>{
  if(e.key.toLowerCase()==='q')quiet=false
  if(e.code==='Space'&&space){space=false;pedal()}
  release(e.code)
}
window.onblur=()=>{
  quiet=false
  if(!playback)releaseAll()
}
$('midi').onclick=async()=>{
  if(!navigator.requestMIDIAccess)return status('Web MIDI unavailable · try Chrome or Edge')
  try{
    await ready()
    const midi=await navigator.requestMIDIAccess()
    function connect(){
      const inputs=[...midi.inputs.values()]
      $('midi').classList.toggle('on',inputs.length>0)
      $('midi').querySelector('span').textContent=inputs.length?'MIDI connected':'Connect MIDI'
      status(inputs.map(i=>i.name).join(', ')||'Waiting for a MIDI keyboard…')
      for(const input of inputs)input.onmidimessage=({data:[cmd,k,v]})=>{
        const id=input.id+'-'+(cmd&15)+'-'+k
        const type=cmd>>4
        if(type===9&&v&&k>=21&&k<=108)strike(id,k,hammerSpeed(v/127,soft))
        else if(type===8||type===9)release(id)
        else if(type===11){
          if(k===64){midiPedal=v/127;pedal()}
          if(k===66)send(-2,Number(v>=64))
          if(k===67)soft=v/127
          if(k===123||k===120)stop()
        }
      }
    }
    midi.onstatechange=e=>{if(e.port.state==='disconnected')stop();connect()}
    connect()
  }catch{status('Could not connect · check MIDI permissions')}
}
let events=[], position=0, duration=0, seeking=false, request=0
function positionAt(time){
  position=Math.max(0,Math.min(time,duration))
  $('seek').value=position
  $('seek').style.setProperty('--pos',(duration?100*position/duration:0)+'%')
  $('elapsed').textContent=clockLabel(position)
  $('seek').setAttribute('aria-valuetext',clockLabel(position))
}
function releaseAll(){
  if(pending)send(-3,0)
  playback=null
  held.clear()
  for(const k of notes)mark(k,false)
  space=latched=visiblePedal=false
  midiPedal=soft=0
  showPedal(false)
  playIcon(false)
}
function playIcon(playing){
  const label=playing?'Pause':position>0?'Resume':'Play demo'
  $('demo').setAttribute('aria-label',label)
  $('demo').querySelector('span').textContent=label
  $('demo').querySelector('path').setAttribute('d',playing?
    'M5 3H8V17H5ZM12 3H15V17H12Z':'M5 3L17 10L5 17Z')
}
function stop(){
  ++request
  seeking=false
  positionAt(0)
  releaseAll()
  keyboard()
}
async function selectPiece(){
  stop()
  const choice=$('piece').value
  $('demo').disabled=$('seek').disabled=$('save').disabled=true
  try{
    const music=await pieces[choice].load()
    if(choice!==$('piece').value)return
    events=music
    duration=events.at(-1)[0]
    $('duration').textContent=clockLabel(duration)
    $('seek').max=duration
    $('demo').disabled=$('seek').disabled=$('save').disabled=false
    hint()
  }catch{
    status('Could not load this piece. Choose another or refresh the page.')
  }
}
$('piece').onchange=()=>{
  const url=new URL(location.href)
  url.searchParams.set('piece',$('piece').value)
  history.replaceState(null,'',url)
  selectPiece()
}
$('stop').onclick=stop
async function play(){
  const id=++request
  try{await ready()}catch{return}
  if(id!==request)return
  releaseAll()
  if(position>=duration-.02)positionAt(0)
  const start=ctx.currentTime+.06
  const score=schedule(events,position,start)
  playback={score,i:0,start:start-position}
  keyboard()
  piano.node.port.postMessage({score})
  playIcon(true)
  excite(60)
}
$('demo').onclick=()=>{
  if(playback){
    positionAt(ctx.currentTime-playback.start)
    releaseAll()
  }else play()
}
$('seek').oninput=()=>{
  if(playback){
    seeking=true
    releaseAll()
  }
  positionAt(Number($('seek').value))
  keyboard()
  playIcon(false)
}
$('seek').onchange=()=>{
  if(seeking){
    seeking=false
    play()
  }
}
$('save').onclick=async()=>{
  $('save').disabled=$('piece').disabled=true
  status('Rendering stereo WAV…')
  try{
    await render(events,values.room,values.tone,pieces[$('piece').value].file)
    hint()
  }catch{status('Could not export audio in this browser')}
  finally{$('save').disabled=$('piece').disabled=false}
}
if(Object.hasOwn(pieces,initialPiece))$('piece').value=initialPiece
selectPiece()

// A bundle of fine strings. Plucks travel across the fan and decay.
const canvas=$('strings'), g=canvas.getContext('2d')
let energy=0, focus=.65, animating=false
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
function excite(k){
  energy=1
  focus=(k-21)/87
  if(!animating)requestAnimationFrame(draw)
  animating=true
}
function draw(time){
  if(playback){
    const p=playback
    positionAt(ctx.currentTime-p.start)
    while(p.i<p.score.length&&p.score[p.i][0]<=ctx.currentTime*rate){
      const [,k,v]=p.score[p.i++]
      if(k===-1){visiblePedal=!!v;showPedal(visiblePedal)}
      else mark(k,!!v,v<0)
    }
    if(p.i===p.score.length)stop()
  }
  const w=canvas.clientWidth,h=canvas.clientHeight
  g.clearRect(0,0,w,h)
  const small=w<640
  const start=w*(small?.68:.36), span=w-start
  const gold=g.createLinearGradient(start,0,w,0)
  for(const [x,c] of [[0,'#b87a3700'],[.18,'#be8f5044'],[.46,'#f6cf8e'],[.72,'#efb863'],[.9,'#f2d293'],[1,'#c3793200']])gold.addColorStop(x,c)
  g.strokeStyle=gold
  const motion=reduced.matches?0:energy
  for(let i=0;i<108;i++){
    const t=i/107
    g.globalAlpha=(small?.36:.8)*(.34+.64*Math.pow(Math.cos(i*1.8),2))
    g.lineWidth=i%13===0?1.35:.68
    g.beginPath()
    for(let j=0;j<=180;j++){
      const x=j/180
      const f= .5+(.06+t*.29)*Math.sin(x*6.6-1.2-t*3.7)
         +.116*Math.sin(9*x+t*2.7)+.045*(t-.5)
         +motion*.055*Math.sin(x*17-time*.006+t*6)*Math.exp(-9*(t-focus)**2)
      g.lineTo(start+span*x,h*(f*.86+.07))
    }
    g.stroke()
  }
  energy*=.946
  animating=!!playback||energy>.015
  if(animating)requestAnimationFrame(draw)
}
function resize(){
  const ratio=Math.min(2,devicePixelRatio)
  canvas.width=canvas.clientWidth*ratio
  canvas.height=canvas.clientHeight*ratio
  g.scale(ratio,ratio)
  keyboard()
  if(!animating)draw(0)
}
window.onresize=resize
resize()
