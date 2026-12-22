// Offline A/B. Replay identical PCM on an audio clock with an immediate
// synthetic transcript. These are request times, never cloud response times.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {EndpointDetector} from '../voice-pipeline/endpoint.mjs'
import {LiveTranscript} from '../voice-pipeline/transcript.mjs'
import assert from 'node:assert/strict'

const assets=new URL('../resources/voice-models/',import.meta.url)
const model=fileURLToPath(new URL('semantic-turn/silero_vad.onnx',assets))
function sample(i) {
  const wav=readFileSync(new URL('sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/zh_'+i+'.wav',assets))
  const start=wav.indexOf('data')+8
  assert.ok(start>8 && wav.readUInt32LE(24)===16000 && wav.readUInt16LE(22)===1 && wav.readUInt16LE(34)===16)
  const n=wav.readUInt32LE(start-4)/2
  const samples=new Float32Array(n+32000)
  for (let k=0;k<n;k++) samples[k]=wav.readInt16LE(start+k*2)/32768
  return samples
}
async function measure(samples,baseline) {
  const detector=new EndpointDetector({sileroModel:model,maxSegmentSeconds:2,pauseSeconds:.4,maxSilenceSeconds:1.35,completionThreshold:.7},{predict:async()=>({probability:1})})
  const signal=new AbortController().signal
  const calls=[],gaps=[],finals=[]
  let last,onset
  const live=new LiveTranscript({signal,maxSegmentSamples:32000,changed(){},
    ...(baseline?{previewDelayMs:600,previewIntervalMs:1250,previewGuardMs:0}:{}),
    transcribe:async(audio,s)=>{
      const at=detector.total/16
      if (s===signal) finals.push(audio.length)
      if (last!=null) gaps.push(at-last)
      last=s===signal?undefined:at
      calls.push(at)
      return s===signal?'定稿':'预览'
    }})
  detector.trace=(name,e)=>{if(name==='人声检出') onset??=e.sample/16}
  for(let i=0;i<samples.length;i+=1280) {
    live.feedLive(detector,samples.subarray(i,i+1280))
    await detector.observe(live,signal)
    await new Promise(resolve=>setImmediate(resolve))
  }
  live.append(detector.finish())
  const text=await live.finish()
  assert.ok(finals.length && !text.includes('预览'))
  return {first:calls[0],delay:calls[0]-onset,previews:calls.length-finals.length,finals,gaps}
}
const before=[],after=[]
for(let i=0;i<7;i++){
  const pcm=sample(i)
  const a=await measure(pcm,true),b=await measure(pcm,false)
  assert.deepEqual(b.finals,a.finals)
  before.push(a);after.push(b)
  console.log('zh_'+i,a.first,b.first,a.previews,b.previews)
}
function summary(rows) {
  const median=list=>list.sort((a,b)=>a-b)[Math.ceil(list.length/2)-1]
  return {firstMs:median(rows.map(r=>r.first)),afterDetectionMs:median(rows.map(r=>r.delay)),
    withinSegmentGapMs:median(rows.flatMap(r=>r.gaps)),previews:rows.reduce((n,r)=>n+r.previews,0),
    finals:rows.reduce((n,r)=>n+r.finals.length,0)}
}
console.table({before:summary(before),after:summary(after)})
assert.ok(summary(after).afterDetectionMs<summary(before).afterDetectionMs)
