// Actual Silero and Smart Turn, simulated instant ASR. No mic or network.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {EndpointDetector,SmartTurn,localTurnRuntime} from '../voice-pipeline/endpoint.mjs'
import {LiveTranscript,liveOptions} from '../voice-pipeline/transcript.mjs'
import {replayPCM} from '../renderer/tide-outline.js'

const {readWave}=createRequire(import.meta.url)('sherpa-onnx-node')
const asset=file=>fileURLToPath(new URL('../resources/voice-models/'+file,import.meta.url))
const wave=i=>readWave(asset('sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/zh_'+i+'.wav'),false).samples
const options=liveOptions({sileroModel:asset('semantic-turn/silero_vad.onnx'),pauseSeconds:.6,
  maxSilenceSeconds:5,maxSegmentSeconds:15,completionThreshold:.7})
const runtime=process.env.R07_PYTHON?{python:process.env.R07_PYTHON,pythonDeps:process.env.R07_DEPS}:localTurnRuntime()
assert.ok(runtime.python,'Set R07_PYTHON and optionally R07_DEPS for the Smart Turn worker')
const smart=new SmartTurn({...runtime,smartTurnModel:asset('semantic-turn/smart-turn-v3.2-cpu.onnx')})
async function measure(pcm,config=options.transcript) {
  const detector=new EndpointDetector(options.detector,smart)
  const signal=new AbortController().signal
  let first,onset,commits=0,fallback=0
  const inference=[],scores=[]
  const live=new LiveTranscript({...config,signal,maxSegmentSamples:Math.round(options.detector.maxSegmentSeconds*16000),
    changed(){},transcribe:async(_,s)=>{first??=detector.total;return s===signal?'定稿':'预览'}})
  detector.trace=live.trace=(name,fields)=>{
    if(name==='人声检出') onset??=fields.sample
    if(name==='语义判断') {inference.push(Math.round(fields.inferenceMs));scores.push(fields.probability.toFixed(3))}
    if(name==='语义提交') commits++
    if(name==='静音兜底') fallback++
  }
  for(let i=0;i<pcm.length;i+=1280) {
    live.feedLive(detector,pcm.subarray(i,i+1280))
    await detector.observe(live,signal)
    await new Promise(resolve=>setImmediate(resolve))
  }
  live.append(detector.finish())
  await live.finish()
  const a=live.snapshot().audio
  assert.ok(a.input===pcm.length && a.retained<=a.input && a.final===a.retained)
  if(first!=null) assert.ok(onset!=null && inference.length>0)
  return {input:a.input/16,retained:a.retained/16,preview:a.preview/16,final:a.final/16,previews:a.previews,finals:a.finals,
    firstRequest:first==null?null:(first-onset)/16,inference:inference.join('/'),scores:scores.join('/'),commits,fallback}
}
try {
  await smart.ready()
  const rows={}
  const source=wave(3),second=wave(1),silence=new Float32Array(source.length)
  for(const [name,index,audio] of [['纯静音',0,silence],['仅风扇模拟',2,silence],['仅伴奏节拍模拟',3,silence],
    ['仅旁人声',4,silence],['安静',0,source],['风扇模拟',2,source],['伴奏节拍模拟',3,source],
    ['叠加旁人声',4,source],['停顿三秒',5,source]]) {
    const pcm=replayPCM(audio,index,second)
    const old=await measure(pcm,{...options.transcript,longPreviewMs:1000})
    const current=await measure(pcm)
    rows[name]={oldPreview:old.preview,...current}
    for(const field of ['input','retained','final','finals','firstRequest','commits','fallback']) {
      assert.equal(current[field],old[field],name+' '+field)
    }
  }
  console.table(rows)
  assert.ok(rows['安静'].preview<rows['安静'].oldPreview)
  for(const name of ['纯静音','仅风扇模拟','仅伴奏节拍模拟']) assert.equal(rows[name].preview+rows[name].final,0)
  assert.ok(rows['仅旁人声'].final>0 && rows['仅旁人声'].preview>0)
  assert.ok(rows['停顿三秒'].finals>=2)
  assert.equal(rows['停顿三秒'].fallback,0)
  assert.equal(rows['停顿三秒'].commits,1)
} finally {await smart.dispose()}
