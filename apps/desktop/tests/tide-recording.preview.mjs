import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const out=process.argv[2]
execFileSync(process.execPath,[fileURLToPath(new URL('tide-studio.preview.mjs',import.meta.url)),out])
const fixture=readFileSync(out,'utf8')
const injection=`
Object.defineProperty(navigator,'mediaDevices',{value:{async getUserMedia(options){
  if(options.video){
    const canvas=document.createElement('canvas')
    canvas.width=640
    canvas.height=360
    const ctx=canvas.getContext('2d')
    const stream=canvas.captureStream(24)
    let n=0
    const clock=setInterval(()=>{
      if(!stream.active)return clearInterval(clock)
      ctx.fillStyle=n%72<36?'#214335':'#996644'
      ctx.fillRect(0,0,640,360)
      ctx.fillStyle='white'
      ctx.font='30px sans-serif'
      ctx.fillText('TIDE / '+n++,220,180)
    },40)
    return stream
  }
  const ac=new AudioContext()
  const sound=ac.createOscillator(),out=ac.createMediaStreamDestination()
  const volume=ac.createGain()
  volume.gain.value=0.04
  sound.connect(volume).connect(out)
  sound.start()
  const clock=setInterval(()=>{if(!out.stream.active){clearInterval(clock);ac.close()}},500)
  return out.stream
}}})
`
writeFileSync(out,fixture.replace("const project='review'",injection+"const project='recording-test'").replace('if(!location.hash && !m.read().clips.length)','if(false)').replace('tools[Number(location.hash.slice(1)||6)]','tools[3]'))
