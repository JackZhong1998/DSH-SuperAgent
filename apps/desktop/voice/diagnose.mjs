/** Compare production streaming and full-utterance localization with upstream audio, never user audio. */
import { WakeEngine } from './engine.mjs'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const sherpa=createRequire(import.meta.url)('sherpa-onnx-node')
const directory=await mkdtemp(join(tmpdir(),'wake-diagnose-'))
const models=new URL('../resources/voice-models/',import.meta.url).pathname
const results=[]
try{
  const engine=new WakeEngine(models,directory)
  for(const [phrase,file] of [['LIGHT UP','en_0.wav'],['文森特卡索','zh_3.wav']]){
    engine.configure(phrase)
    const original=sherpa.readWave(join(engine.directory,'test_wavs',file),false).samples
    const enrolled=engine.enroll(original,[]).embedding
    for(const speed of [0.85,1,1.15])for(const gain of [.3,1])for(const delay of [0,.08,.4]){
      const altered=new Float32Array(Math.floor(original.length/speed)+Math.round(delay*16000)+16000)
      const offset=Math.round(delay*16000)
      for(let i=0;i<Math.floor(original.length/speed);i++){
        const p=i*speed,j=Math.floor(p),f=p-j
        altered[offset+i]=(original[j]*(1-f)+(original[j+1]??original[j])*f)*gain
      }
      engine.reset();let first,seenAt
      for(let i=0;i<altered.length;i+=1280){const d=engine.feed(altered.slice(i,i+1280),enrolled);if(d.kind!=='none'){first=d;seenAt=(i+1280)/16000;break}}
      let full
      try{const segment=engine.locate(altered);full={kind:'located',seconds:segment.samples.length/16000}}
      catch(error){full={kind:error.message}}
      results.push({file,speed,gain,delay,stream:first?.kind??'miss',reason:first?.reason,score:first?.score,seenAt,full})
    }
  }
  console.log(JSON.stringify({scope:'synthetic variations of upstream fixtures; not user or real-microphone accuracy',results},null,2))
}finally{await rm(directory,{recursive:true,force:true})}
