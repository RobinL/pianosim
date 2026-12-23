export const boards=5, outputs=boards+2, plateModes=192, plateStride=8
export const responseFrames=16384
export const bankOffset=boards*2*responseFrames*Float32Array.BYTES_PER_ELEMENT

export function createCore(module,bank) {
  if(bank[0]!==4)throw Error('Unexpected piano bank version')
  bank=bank.subarray(1)
  const core=new WebAssembly.Instance(module).exports
  const start=plateModes*plateStride+88*4*2
  let p=start
  for(let k=0;k<88;k++){
    p+=4 // spatial bridge coordinates
    const modes=bank[p++], lateral=bank[p++]
    if(!Number.isInteger(modes)||modes<1||modes>160)throw Error('Invalid piano bank')
    if(lateral%4!==0||lateral<0||lateral>modes)throw Error('Invalid lateral mode count')
    p+=modes*4+13*(1102+256+2+2*modes)
  }
  if(p!==bank.length || p>2000000)throw Error('Incomplete piano bank')
  new Float32Array(core.memory.buffer,core.data(),p).set(bank)
  core.init()
  return core
}
