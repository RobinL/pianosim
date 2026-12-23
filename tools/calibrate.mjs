// Apply a bounded voicing to a freshly compiled format-4 bank. No work
// is added to the audio thread. All-zero controls reproduce the raw bank.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {plateModes,plateStride,bankOffset,responseFrames} from '../core.js'

export const registers=[36,51,63,74,86]
const families=['level','touch','fundamentalLoss','overtoneLoss','lateralLoss','felt','bridge','lateralBridge']
export const names=[...families.flatMap(name=>registers.map(k=>name+k)),
  'lateralRadiation','stereoWidth','plateCoupling','upperBridge','duplexBridge']

export function calibrate(raw,params){
  if(Object.keys(params).length!==names.length ||
     names.some(k=>!Number.isFinite(params[k]) || Math.abs(params[k])>1))
    throw Error('Expected one normalised control per parameter in [-1, 1]')
  const bank=raw.slice()
  let pos=bankOffset/4
  if(bank[pos++]!==4)throw Error('Expected format 4')
  const gain=db=>10**(db/20)
  for(let region=0;region<5;region++){
    const level=region===4?gain(3*params.lateralRadiation):1
    const width=gain(2*params.stereoWidth)
    for(let i=0;i<responseFrames;i++){
      const j=region*2*responseFrames+i
      const l=bank[j],r=bank[j+responseFrames]
      const side=.5*(width-1)*(l-r)
      bank[j]=level*(l+side)
      bank[j+responseFrames]=level*(r-side)
    }
  }
  for(let i=0;i<plateModes;i++)for(let j=2;j<6;j++)
    bank[pos+plateStride*i+j]*=gain(3*params.plateCoupling)
  pos+=plateModes*plateStride+88*4*2
  for(let key=21;key<=108;key++){
    const i=registers.findIndex(k=>k>=key)
    const hi=i<0?registers.length-1:i,lo=Math.max(0,hi-1)
    const w=lo===hi?0:Math.min(1,(key-registers[lo])/(registers[hi]-registers[lo]))
    const control=name=>(1-w)*params[name+registers[lo]]+w*params[name+registers[hi]]
    pos+=4
    const count=bank[pos++], lateral=bank[pos++]
    const fundamental=440*2**((key-69)/12)
    const port=gain(3*control('bridge')),felt=2**(.45*control('felt'))
    const lateralPort=gain(3*control('lateralBridge'))
    const upper=gain(4*params.upperBridge),duplex=gain(5*params.duplexBridge)
    for(let j=0;j<count;j++,pos+=4){
      const x=bank[pos],y=bank[pos+1]
      const freq=Math.atan2(y,x)*44100/(2*Math.PI)
      const kind=j<lateral?'lateralLoss':freq<1.5*fundamental?'fundamentalLoss':'overtoneLoss'
      // Raising the pole radius to a positive power scales free loss
      // without moving the resonant frequency or creating a growing pole.
      const scale=Math.hypot(x,y)**(2**(.65*control(kind))-1)
      bank[pos]*=scale
      bank[pos+1]*=scale
      bank[pos+2]*=felt
      const high=Math.max(0,Math.min(1,(freq/fundamental-4)/8))
      const shape=bank[pos+2]===0?duplex:(j<lateral?lateralPort:1)*(1+high*(upper-1))
      bank[pos+3]*=port*shape
    }
    const stride=2*count+1102+256+2
    let previous=1
    for(let l=0;l<13;l++){
      const v=(l+1)/13
      const amp=gain(2*control('level')+4*control('touch')*(v-.5))
      // Scale the contact correction, lateral ramp and RMS along with
      // the modal amplitudes. Cross energy involves both adjacent layers.
      for(let j=0;j<stride-1;j++)bank[pos++]*=amp
      bank[pos++]*=amp*previous
      previous=amp
    }
  }
  if(pos!==bank.length)throw Error('Unexpected bank size')
  return bank
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const bytes=readFileSync(0)
  const raw=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
  process.stdout.write(Buffer.from(calibrate(raw,JSON.parse(readFileSync(process.argv[2]))).buffer))
}
