// The comparison player reads precomputed features on demand. No analysis
// code or additional audio runs on the instrument's audio thread.
const $=id=>document.getElementById(id)
const sources=['pianoteq','pianosim','previous']
const colors=['#edc88c','#82d4b9','#acafff']
const measures={
  level:['Level','dB','Short-window energy in the 32 Hz to 10 kHz band, after matching integrated loudness.'],
  centroid:['Brightness','Hz','The centre of gravity of spectral power. More energy in high overtones tends to raise it.'],
  spread:['Spectral spread','Hz','The width of the spectrum around its centre of gravity.'],
  flatness:['Spectral flatness','dB','Values nearer zero indicate a more noise-like spectrum. Strong pitched peaks lower the value.'],
  flux:['Spectral flux','','How much the spectral shape changes in 10 ms, independent of overall level.'],
  stereo:['Stereo similarity','','Left and right agreement. Identical channels give +1, opposite channels give −1.'],
  residual:['Residual fraction','dB','Energy left after removing prominent pitched components, relative to the full signal.'],
  roughness:['Roughness proxy','','Rapid amplitude fluctuations within auditory bands. Attacks can contribute too.'],
  auditory:['Auditory pattern','%'], attack:['Partial levels · attack','dB'],
  body:['Partial levels · body','dB'], sustain:['Partial levels · sustain','dB'],
  pitch:['Partial frequencies','cents'], release:['Release level','dB'], ring:['Pitched decay after release','dB'],
  slow:['Modulation · 0.5–3 Hz','dB'], beats:['Modulation · 3–10 Hz','dB'],
  flutter:['Modulation · 10–25 Hz','dB'], rapid:['Modulation · 25–80 Hz','dB'],
  neural:['YAMNet cosine distance','']
}
const format=(value,digits=2)=>value==null?'—':value.toFixed(digits)

function table(labels,rows,compare=false){
  const table=document.createElement('table')
  const head=table.createTHead().insertRow()
  for(const label of labels){
    const th=document.createElement('th')
    th.textContent=label
    head.append(th)
  }
  const body=table.createTBody()
  for(const values of rows){
    const row=body.insertRow()
    for(const [i,value] of values.entries()){
      const cell=row.insertCell()
      cell.textContent=value
      if(compare && i && parseFloat(value)<parseFloat(values[3-i]))cell.className='best'
    }
  }
  return table
}
function noteName(key){
  return ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][key%12]+(Math.floor(key/12)-1)
}

export function measurements(seek,reload){
  const lab=$('lab'), metric=$('metric'), clip=$('residue'), graph=$('curves'), pointer=$('pointer')
  let summary, track, id, pending, plot, time=0, last=-1, dragging=false
  let initial=new URLSearchParams(location.search).get('measure')
  let available=false

  function display(){
    track=summary?.tracks[id]
    if(!track || !sources.every(s=>track.signals[s])){
      track=null
      $('loading').textContent='Generate this comparison with both previous and pianosim renders. See README.md.'
    }
    $('report').hidden=!track
    $('loading').hidden=!!track
    if(!track)return
    const signals=sources.map(name=>track.signals[name])
    const [a,b]=track.clip
    $('clip').textContent='Hear residual only · '+a.toFixed(1)+'–'+b.toFixed(1)+' s'
    metric.replaceChildren()
    for(const key of summary.metrics)metric.add(new Option(measures[key][0],key))
    for(const [i,tone] of signals[0].tones.entries()){
      const group=document.createElement('optgroup')
      group.label=noteName(tone.key)+' · '+format(tone.start)+' s'
      for(const {n} of tone.partials){
        if(signals.every(s=>s.tones[i].partials.some(p=>p.n===n))){
          group.append(new Option(noteName(tone.key)+(n===1?' · Fundamental':' · Partial '+n),'tone-'+i+'-'+n))
        }
      }
      if(group.children.length)metric.append(group)
    }
    const scores=[]
    for(const [key,[title,unit]] of Object.entries(measures)){
      const values=sources.slice(1).map(v=>track.scores[v].errors[key])
      if(values.some(v=>v==null))continue
      scores.push([title,...values.map(v=>format(v,unit?2:4)+(unit?' '+unit:''))])
    }
    $('scores').replaceChildren(table(['Error vs Pianoteq','B · Current','C · Previous'],scores,true))
    const rows=[]
    const groups=track.scores.pianosim.dynamics
    for(const [i,{velocity,count}] of groups.entries()){
      if(!count)continue
      const end=(groups[i+1]?.velocity??128)-1
      const values=sources.slice(1).map(v=>track.scores[v].dynamics[i].bias)
      rows.push([velocity+'–'+end+' · '+count+' partials',...values.map(v=>(v>0?'+':'')+format(v,1)+' dB')])
    }
    $('touch').replaceChildren(table(['MIDI velocity','B · Current','C · Previous'],rows))
    if(initial && [...metric.options].some(option=>option.value===initial))metric.value=initial
    choose()
    if(available)jump()
  }

  function jump(){
    if(!initial || !plot)return
    initial=null
    if(metric.value.startsWith('tone-'))seek(Math.max(0,plot.start-.12))
    // Keep the transport and the measured envelope in view together.
    const top=document.querySelector('.choices').getBoundingClientRect().top-12
    const bottom=$('readout').getBoundingClientRect().bottom-innerHeight+16
    window.scrollBy(0,Math.max(0,Math.min(top,bottom)))
  }

  function choose(){
    if(!track)return
    const key=metric.value, signals=sources.map(v=>track.signals[v])
    $('modes').replaceChildren()
    if(key.startsWith('tone-')){
      const [,index,n]=key.split('-')
      const notes=signals.map(s=>s.tones[index])
      const partials=notes.map(t=>t.partials.find(p=>p.n===Number(n)))
      const start=notes[0].start
      plot={start,step:.02,values:partials.map(p=>p.level),unit:'dB'}
      $('explain').textContent='Estimated partial envelope. Loss is measured in dB per second. Ripple measures departures from a two-stage decay. Beat rates are omitted when the modes cannot be separated reliably.'
      const rows=[
        ['Main frequency',...partials.map(p=>format(p.modes[0].hz)+' Hz')],
        ['Early loss',...partials.map(p=>format(p.early,1))],
        ['Late loss',...partials.map(p=>format(p.late,1))],
        ['Ripple',...partials.map(p=>format(p.ripple)+' dB')],
        ['Beat rate',...partials.map(p=>p.beat?format(p.beat)+' Hz':'—')],
        ['Stiffness B × 10⁶',...notes.map(t=>t.stiffness==null?'—':format(t.stiffness*1e6,0))]
      ]
      $('modes').append(table(['Estimate','A','B','C'],rows))
    }else{
      const col=summary.metrics.indexOf(key)
      const [start,end]=clip.checked?track.clip:[0,track.seconds]
      const values=signals.map(s=>s.curves.slice(Math.round(start*20),Math.round(end*20)).map(row=>
        key!=='level' && row[0]<-72?null:row[col]))
      plot={start,step:.05,values,unit:measures[key][1]}
      $('explain').textContent=measures[key][2]
    }
    plot.length=Math.min(...plot.values.map(v=>v.length))
    plot.end=plot.start+plot.step*(plot.length-1)
    pointer.min=plot.start
    pointer.max=plot.end
    last=-1
    paint()
    update(time)
  }
  function paint(){
    if(!plot || !lab.open || !graph.clientWidth)return
    const w=graph.clientWidth,h=graph.clientHeight
    graph.width=w*devicePixelRatio
    graph.height=h*devicePixelRatio
    const ctx=graph.getContext('2d')
    ctx.scale(devicePixelRatio,devicePixelRatio)
    const {values,unit,start,end,length}=plot
    const valid=values.flat().filter(v=>v!=null)
    if(!valid.length)return
    const min=Math.max(unit==='dB'?-90:-Infinity,Math.min(...valid))
    const max=Math.max(min+.001,...valid)
    const y=v=>14+(max-v)*(h-43)/(max-min)
    ctx.font='11px monospace'
    for(let i=0;i<=4;i++){
      const v=max-i*(max-min)/4
      ctx.fillStyle='#ffffff16'
      ctx.fillRect(0,y(v),w,1)
    }
    values.forEach((series,j)=>{
      ctx.beginPath()
      ctx.strokeStyle=colors[j]
      ctx.lineWidth=1.45
      ctx.setLineDash(j===2?[4,3]:[])
      let gap=true
      for(let k=0;k<length;k++){
        const v=series[k]
        if(v==null){gap=true;continue}
        const x=w*k/(length-1)
        if(gap)ctx.moveTo(x,y(Math.max(v,min)))
        else ctx.lineTo(x,y(Math.max(v,min)))
        gap=false
      }
      ctx.stroke()
    })
    for(const v of [min,max]){
      const label=format(v,unit==='Hz'?0:2)+' '+unit
      ctx.fillStyle='#141515e6'
      ctx.fillRect(0,y(v)-9,ctx.measureText(label).width+12,18)
      ctx.fillStyle='#d1cfc9'
      ctx.fillText(label,6,y(v)+4)
    }
    for(let i=0;i<=4;i++){
      ctx.textAlign=i===0?'left':i===4?'right':'center'
      ctx.fillText(format(start+i*(end-start)/4,2)+' s',8+(w-16)*i/4,h-7)
    }
  }
  function update(seconds){
    time=seconds
    if(!plot || !lab.open || !track)return
    const t=Math.min(plot.end,Math.max(time,plot.start))
    const k=Math.round((t-plot.start)/plot.step)
    $('marker').style.left=(100*(t-plot.start)/(plot.end-plot.start))+'%'
    if(k===last)return
    last=k
    pointer.value=t
    const unit=plot.unit
    const labels=[format(plot.start+k*plot.step)+' s',...plot.values.map((v,i)=>
      'ABC'[i]+' '+(v[k]==null?'—':format(v[k],unit==='Hz'?0:unit?2:3)+' '+unit))]
    $('readout').replaceChildren(...labels.map((text,i)=>{
      const span=document.createElement('span')
      span.textContent=text
      if(i)span.style.color=colors[i-1]
      return span
    }))
  }
  lab.ontoggle=async()=>{
    if(!lab.open)return
    if(summary){paint();update(time);return}
    try{
      pending??=fetch('references/analysis/summary.json').then(r=>r.json())
      summary=await pending
      display()
    }catch{
      pending=null
      $('loading').textContent='No local analysis available. See the measurement instructions in README.md.'
    }
  }
  new ResizeObserver(paint).observe(graph)
  // Scrub visually while dragging. Restart audio only once on release.
  pointer.onpointerdown=()=>{dragging=true}
  pointer.onpointerup=pointer.onpointercancel=()=>{dragging=false}
  pointer.oninput=()=>update(Number(pointer.value))
  pointer.onchange=()=>seek(Number(pointer.value))
  metric.onchange=()=>{
    choose()
    if(metric.value.startsWith('tone-'))seek(Math.max(0,plot.start-.12))
    metric.blur()
  }
  clip.onchange=()=>{clip.blur();reload()}
  if(initial)lab.open=true
  return {ready(){available=true;jump()},update(t){if(!dragging)update(t)},select(key){
    available=false
    if(key!==id){
      id=key
      clip.checked=false
      plot=null
      if(summary)display()
    }else if(track)choose()
    return clip.checked?track.clip:null
  }}
}
