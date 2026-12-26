import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { TideOutlineController, followTranscript } from '../renderer/tide-outline.js'
import { LiveTranscript } from '../voice-pipeline/transcript.mjs'
import { EndpointDetector } from '../voice-pipeline/endpoint.mjs'
const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture(request, follow) {
  const dom = new JSDOM('<html lang="zh"><body><main id="tide-home"></main><button id="tide-switch"></button></body></html>', { pretendToBeVisual: true })
  const c = new TideOutlineController({ document: dom.window.document, request, follow })
  return { dom, c, emit: (name, detail = {}) => dom.window.document.dispatchEvent(new dom.window.CustomEvent(name, { detail })) }
}
test('manual stop waits for the in-flight audio request and drains the last samples before one finish', async () => {
  let release; const calls = []
  const page = fixture(async (op, payload) => {
    calls.push(op)
    if (op === 'create') return {sessionId:'one'}
    if (op === 'start') return { id: 'one' }
    if (op === 'audio') { if (!release) await new Promise(resolve => { release = resolve }); return { complete: false } }
    if (op === 'finish') return { text: '今天做两个功能' }
    return {}
  })
  try {
    page.emit('tide:recording-start', { samples: new Float32Array(3200).fill(.1) }); await tick()
    page.emit('tide:recording-audio', { samples: new Float32Array(100).fill(.1) })
    page.emit('tide:recording-stop'); await tick()
    assert.deepEqual(calls, ['start', 'audio'])
    release(); await tick(); await tick()
    assert.deepEqual(calls, ['start', 'audio', 'audio', 'finish','classify','create','send','canvas'])
    assert.equal(page.c.live.textContent, '今天做两个功能')
  } finally { await page.c.dispose(); page.dom.window.close() }
})
test('semantic boundaries submit new speech once; manual finish drains the remaining tail', async () => {
  let release; const calls = []
  const live = new LiveTranscript({ signal: new AbortController().signal, maxSegmentSamples: 15,
    changed() {}, transcribe: async samples => {
      calls.push([...samples]); if (calls.length === 1) await new Promise(r => release = r)
      return ['hello', 'world', '继续'][calls.length - 1]
    } })
  live.append([{ samples: Float32Array.of(1, 2), end: 10 }, { samples: Float32Array.of(3), end: 30 }])
  live.commit(null); await tick(); assert.deepEqual(calls, [])
  live.commit(30); await tick(); assert.deepEqual(calls, [[1, 2, 3]])
  live.append([{ samples: Float32Array.of(4), end: 50 }]); live.commit(30); live.commit(50)
  live.append([{ samples: Float32Array.of(5), end: 90 }])
  const result = live.finish(); release()
  assert.equal(await result, 'hello world继续')
  assert.deepEqual(calls, [[1, 2, 3], [4], [5]])
})
test('semantic detector checks a paused phrase once; a delayed result keeps its original boundary', async () => {
  let resolve, calls = 0
  const detector = Object.create(EndpointDetector.prototype)
  Object.assign(detector, { config: { pauseSeconds: .6, completionThreshold: .7 }, total: 16000, speechEnd: 6000,
    emittedEnd: 8000, activeSince: null, ring: { slice: () => new Float32Array(16000) },
    smartTurn: { predict: () => { calls++; return new Promise(r => resolve = r) } } })
  const signal = new AbortController().signal
  const old = detector.check(signal)
  assert.equal(await detector.check(signal), null)
  detector.total = 32000; detector.speechEnd = 21000; detector.emittedEnd = 23000
  resolve({ probability: .99 }); assert.equal(await old, 8000)
  const next = detector.check(signal); resolve({ probability: .1 }); assert.equal(await next, null)
  detector.total = 320000; assert.equal(await detector.check(signal), null)
  assert.equal(calls, 2)
})
test('real Silero trims speech, accepts new audio after a 125-second pause, and drains at manual stop', async () => {
  const {pcm,model}=sample()
  const signal = new AbortController().signal, batches = []
  const detector = new EndpointDetector({ sileroModel: model, pauseSeconds: .6, maxSegmentSeconds: 15, completionThreshold: .7 }, { predict: async () => ({ probability: .99 }) })
  const live = new LiveTranscript({ signal, maxSegmentSamples: 16000 * 15, changed() {},
    transcribe: async samples => { batches.push(samples); return `片段${batches.length}。` } })
  const feed = async (audio, check = false) => {
    for (let offset = 0; offset < audio.length; offset += 3200) {
      live.append(detector.feed(audio.subarray(offset, offset + 3200)))
      if (check) live.commit(await detector.check(signal))
    }
  }
  const silent = new Float32Array(16000)
  await feed(silent, true)
  assert.equal(batches.length, 0)
  await feed(pcm); await feed(new Float32Array(16000 * 3)); await feed(pcm); await feed(silent, true)
  await live.job
  assert.equal(batches.length, 1)
  assert.ok(batches[0].length < pcm.length * 2, 'a single batch should drop middle and trailing silence')
  for (let i = 0; i < 125; i++) await feed(silent, true)
  assert.equal(batches.length, 1, 'silence alone never results in an ASR request')
  await feed(pcm); await feed(silent)
  assert.equal(batches.length, 1, 'uncommitted tail is held until stop')
  live.append(detector.finish())
  assert.equal(await live.finish(), '片段1。片段2。')
  assert.equal(batches.length, 2)
  assert.ok(Math.abs(batches[1].length - batches[0].length / 2) < 1600, 'no pause audio is carried into the second request')
})
test('SSE reader handles split network chunks without losing transcript text', async () => {
  const previous = globalThis.fetch, values = []
  globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) {
    for (const part of ['event: transcript\ndata: {"te', 'xt":"测试","revision":1}\n\n']) controller.enqueue(new TextEncoder().encode(part))
    controller.close()
  } }), { headers: { 'content-type': 'text/event-stream' } })
  try { await followTranscript('test', value => values.push(value), new AbortController().signal); assert.equal(values[0].text, '测试') }
  finally { globalThis.fetch = previous }
})
test('Smart Turn and ASR can finish in either order without including a later thought', async () => {
  const signal = new AbortController().signal
  let resolveTurn, resolveASR, calls = 0
  const detector = Object.create(EndpointDetector.prototype)
  Object.assign(detector, { config: { pauseSeconds: .6, completionThreshold: .7, maxSilenceSeconds: 5 },
    total: 18000, speechEnd: 6000, emittedEnd: 8000, activeSince: null, ring: { slice: () => new Float32Array(16000) },
    smartTurn: { predict: () => new Promise(resolve => { resolveTurn = resolve }) } })
  const events = []
  const live = new LiveTranscript({ signal, maxSegmentSamples: 10, changed: value => events.push(value),
    transcribe: async () => ++calls === 1 ? '一' : new Promise(resolve => { resolveASR = resolve }) })
  live.append([{ samples: Float32Array.of(1), end: 8000 }])
  const marks=[]
  live.trace=detector.trace=(name,fields)=>marks.push({name,...fields})
  const first = detector.observe(live, signal)
  await tick()
  assert.equal(live.text, '一')
  assert.equal(live.semanticEnd, 0)
  live.append([{ samples: Float32Array.of(2), end: 22000, batchBoundary: true }])
  detector.total = 35000; detector.speechEnd = 20000; detector.emittedEnd = 22000
  await tick()
  resolveTurn({ probability: .99 }); await first
  assert.equal(live.semanticEnd, 1)
  const second = detector.observe(live, signal)
  resolveTurn({ probability: .98 }); await second
  assert.equal(live.semanticEnd, 1)
  resolveASR('二'); await live.job
  assert.equal(live.semanticEnd, 2)
  detector.total = 102000
  await detector.observe(live, signal); await detector.observe(live, signal)
  assert.equal(events.filter(s => s.deepEnd === 2).length, 1)
  assert.equal(marks.filter(m=>m.name==='语义提交').length,2)
  assert.equal(marks.filter(m=>m.name==='静音兜底').length,0)
  assert.equal(marks.find(m=>m.name==='语义判断').resumed,true)
  detector.activeSince = 102001
  await detector.observe(live, signal)
  assert.equal(live.deepEnd, 0)
  assert.equal(calls, 2)
})

test('a failed audio batch cannot block later checkpoints or duplicate retried speech',async()=>{
  const seen=[]
  const live=new LiveTranscript({signal:new AbortController().signal,maxSegmentSamples:100,changed(){},
    async transcribe(samples){
      seen.push(samples[0])
      if(samples[0]===2 || seen.length===1) throw Object.assign(new Error(),{code:'service-unavailable'})
      return samples[0]===1?'开头':'结尾'
    }})
  for(const n of [1,2,3])live.append([{samples:new Float32Array([n]),end:n,batchBoundary:true}])
  live.checkpoint(Infinity)('quick')
  assert.equal(await live.finish(),'开头结尾')
  assert.deepEqual(seen,[1,1,2,2,3])
  assert.equal(live.snapshot().semanticEnd,4)
  assert.equal(live.snapshot().error,'service-unavailable')
})

function sample() {
  const models = new URL('../resources/voice-models/', import.meta.url)
  const model = fileURLToPath(new URL('semantic-turn/silero_vad.onnx', models))
  const bytes = readFileSync(new URL('sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/zh_1.wav', models))
  let pcm
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = bytes.readUInt32LE(offset + 4)
    if (bytes.toString('ascii', offset, offset + 4) === 'data') {
      pcm = Float32Array.from({ length: length / 2 }, (_, i) => bytes.readInt16LE(offset + 8 + i * 2) / 32768)
      break
    }
    offset += 8 + length + length % 2
  }
  assert.ok(pcm?.length)
  return {pcm,model}
}
test('Chinese PCM triggers early recognition without committing preview text',async()=>{
  const {pcm,model}=sample()
  async function measure(fast) {
    const signal=new AbortController().signal
    const detector=new EndpointDetector({sileroModel:model,pauseSeconds:fast?.4:.6,maxSegmentSeconds:2,maxSilenceSeconds:fast?1.35:5,completionThreshold:.7},{predict:async()=>({probability:1})})
    let first
    const live=new LiveTranscript({signal,maxSegmentSamples:32000,changed(){},transcribe:async(_,sig)=>{
      first??=detector.total/16000
      return sig===signal?'定稿':'预览'
    }})
    const step=fast?1280:3200
    const audio=new Float32Array(pcm.length+32000)
    audio.set(pcm)
    for (let i=0;i<audio.length;i+=step) {
      const chunk=audio.subarray(i,i+step)
      if(fast) live.feedLive(detector,chunk)
      else live.append(detector.feed(chunk))
      await detector.observe(live,signal)
      await tick()
    }
    assert.match(live.text,/^定稿/u)
    assert.ok(!live.text.includes('预览'))
    return first
  }
  const before=await measure(false),after=await measure(true)
  console.log('Chinese PCM first ASR request (seconds)',{before,after})
  assert.ok(after<before)
})
test('late partial never overwrites settled speech',async()=>{
  const signal=new AbortController().signal
  let release
  const live=new LiveTranscript({signal,maxSegmentSamples:32000,changed(){},transcribe:async(_,sig)=>sig===signal?'正式':new Promise(r=>release=r)})
  const detector={total:16000,activeSince:null,vadOrigin:0,emittedEnd:0,ring:{slice:()=>new Float32Array(16000)}}
  live.preview(detector)
  assert.equal(release,undefined)
  detector.activeSince=0
  live.preview(detector)
  live.append([{samples:Float32Array.of(1),end:16000}])
  live.submit()
  await live.job
  release('过期')
  await tick()
  assert.equal(live.text,'正式')
  assert.equal(live.partial,'')
  assert.equal(live.semanticEnd,0)
})

test('a resumed speaker blocks quick submission even when ASR completes after Smart Turn',async()=>{
  const signal=new AbortController().signal
  let resolveText
  const live=new LiveTranscript({signal,maxSegmentSamples:100,changed(){},transcribe:()=>new Promise(resolve=>{resolveText=resolve})})
  const detector=Object.assign(Object.create(EndpointDetector.prototype),{
    config:{pauseSeconds:.4,maxSilenceSeconds:1.35,completionThreshold:.7},
    total:16000,speechEnd:8000,emittedEnd:8100,activeSince:null,
    ring:{slice:()=>new Float32Array(16000)},smartTurn:{predict:async()=>({probability:.97})}
  })
  live.append([{samples:Float32Array.of(1),end:8100}])
  await detector.observe(live,signal)
  detector.activeSince=16000
  await detector.observe(live,signal)
  resolveText('我觉得')
  await live.job
  assert.equal(live.semanticEnd,0)
  assert.equal(live.text,'我觉得')
  detector.activeSince=null
  detector.total=32000;detector.speechEnd=24000;detector.emittedEnd=24100
  live.append([{samples:Float32Array.of(1),end:24100}])
  await detector.observe(live,signal)
  resolveText('可以')
  await live.job
  assert.equal(live.semanticEnd,5)
  assert.equal(live.text,'我觉得可以')
})

test('answer reader tolerates split Chinese bytes and rejects missing final record',async()=>{
  const {readAnswer}=await import('../renderer/tide-outline.js')
  const bytes=new TextEncoder().encode('{"delta":"你好"}\n{"ok":true,"value":{"say":"你好"}}\n')
  const parts=[]
  const response=new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}}))
  assert.deepEqual(await readAnswer(response,x=>parts.push(x)),{say:'你好'})
  assert.deepEqual(parts,['你好'])
  await assert.rejects(readAnswer(new Response('{"delta":"半句"}\n'),()=>{}),/incomplete_recording_labels/)
})

test('slow short audio expires once and does not hold later speech for a second timeout',async()=>{
  const {liveFinal}=await import('../voice-pipeline/plugin.mjs')
  const seen=[]
  const recognize=async(samples,signal)=>{
    seen.push(samples[0])
    if(samples[0]===1) await new Promise((resolve,reject)=>{
      const timer=setTimeout(resolve,500)
      signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('service-unavailable'))},{once:true})
    })
    return '后续语音'
  }
  const live=new LiveTranscript({signal:new AbortController().signal,maxSegmentSamples:16000,changed(){},
    transcribe:(samples,signal)=>liveFinal(recognize,samples,signal,20)})
  for(const n of [1,2])live.append([{samples:Float32Array.of(n),end:n,batchBoundary:true}])
  live.checkpoint(Infinity)('quick')
  assert.equal(await live.finish(),'后续语音')
  assert.deepEqual(seen,[1,2])
  assert.equal(live.snapshot().error,'recognition_deadline')
  assert.equal(live.semanticEnd,4)
})

test('character errors count substitutions, omissions and insertions without punctuation',async()=>{
  const {characterError}=await import('../renderer/tide-outline.js')
  assert.deepEqual(characterError('法国性格派','法国姓。格派。'),{errors:1,length:5})
  assert.deepEqual(characterError('地图','图'),{errors:1,length:2})
  assert.deepEqual(characterError('地图','新地图'),{errors:1,length:2})
  assert.equal(characterError('','地图'),null)
})

test('R07 a late semantic answer cannot split a correction that has already ended',async()=>{
  const signal=new AbortController().signal
  let complete
  const detector=Object.assign(Object.create(EndpointDetector.prototype),{
    config:{pauseSeconds:.4,maxSilenceSeconds:1.35,completionThreshold:.7},
    total:16000,speechEnd:8000,emittedEnd:8100,activeSince:null,
    ring:{slice:()=>new Float32Array(16000)},smartTurn:{predict:()=>new Promise(r=>{complete=r})}
  })
  const live=new LiveTranscript({signal,maxSegmentSamples:100,changed(){},transcribe:async()=> '先删掉'})
  live.append([{samples:Float32Array.of(1),end:8100}])
  const pending=detector.observe(live,signal)
  await live.job
  detector.activeSince=16000
  await detector.observe(live,signal)
  detector.activeSince=null
  detector.total=32000;detector.speechEnd=24000;detector.emittedEnd=24100
  complete({probability:.99})
  await pending
  assert.equal(live.semanticEnd,0)
  live.transcribe=async()=> '不，保留'
  live.append([{samples:Float32Array.of(2),end:24100}])
  const next=detector.observe(live,signal)
  complete({probability:.95})
  await next
  await live.job
  assert.equal(live.semanticEnd,'先删掉不，保留'.length)
})

test('R07 counts VAD once and overlapping previews and retried finals separately',async()=>{
  const signal=new AbortController().signal
  const detector={total:16000,activeSince:6400,emittedEnd:0,vadOrigin:0,splitSamples:32000,
    ring:{slice:(a,b)=>new Float32Array(b-a)},feed:()=>[]}
  let attempts=0
  const live=new LiveTranscript({signal,maxSegmentSamples:32000,changed(){},transcribe:async(_,s)=>{
    if(s!==signal) return '预览'
    if(!attempts++) throw Error('service-error')
    return '定稿'
  }})
  live.feedLive(detector,new Float32Array(16000))
  await tick()
  const first=live.snapshot().audio
  live.append([{samples:new Float32Array(12000),end:16000}])
  await live.finish()
  assert.deepEqual(first,{input:16000,retained:0,preview:14400,final:0,previews:1,finals:0})
  assert.deepEqual(live.snapshot().audio,{...first,retained:12000,final:24000,finals:2})
})

test('R07 long final deadline gets one recovery attempt and one settled passage',async()=>{
  const signal=new AbortController().signal
  const calls=[]
  const live=new LiveTranscript({signal,maxSegmentSamples:128000,changed(){},transcribe:async samples=>{
    calls.push(samples)
    if(calls.length===1) throw Error('recognition_deadline')
    return '只保留照片和地图'
  }})
  live.append([{samples:new Float32Array(96000),end:96000}])
  live.checkpoint(96000,94080)('quick')
  assert.equal(await live.finish(),'只保留照片和地图')
  assert.equal(live.semanticEnd,live.text.length)
  assert.equal(live.error,undefined)
  assert.equal(calls.length,2)
  assert.equal(calls[0],calls[1])
})

test('R07 cumulative audio metrics survive event loss and reject untrusted or stale fields',async()=>{
  const {VoiceTrace}=await import('../renderer/tide-outline.js')
  const trace=new VoiceTrace()
  const audio={input:16000,retained:8000,preview:24000,previews:2,final:8000,finals:1}
  trace.receive([{name:'ASR 定稿',serial:21,at:123}],{...audio,pcm:'private'})
  trace.receive([],{...audio,preview:-1})
  trace.receive([],{...audio,input:12000})
  assert.deepEqual(trace.audio,audio)
  assert.doesNotMatch(JSON.stringify(trace),/private/)
})

test('R07 a perfect character score cannot hide an unexpected stop inside one utterance',async()=>{
  const {replaySplit,characterError}=await import('../renderer/tide-outline.js')
  const ref='法国性格派演员。'
  const split='法国性。格派演员。'
  assert.equal(characterError(ref,split).errors,0)
  assert.equal(replaySplit(ref,split,1),true)
  assert.equal(replaySplit(ref,ref,2),true)
  assert.equal(replaySplit(ref,ref,1),false)
})

test('R07 a low completion score defers only that pause, with a bounded fallback',async()=>{
  const {liveOptions}=await import('../voice-pipeline/transcript.mjs')
  const {detector:config}=liveOptions({pauseSeconds:.6,maxSilenceSeconds:5,maxSegmentSeconds:15,completionThreshold:.7})
  for(const probability of [.29,.52,.91]) {
    const signal=new AbortController().signal
    const d=Object.assign(Object.create(EndpointDetector.prototype),{config,total:16000,speechEnd:8000,emittedEnd:8100,
      activeSince:null,ring:{slice:()=>new Float32Array(16000)},smartTurn:{predict:async()=>({probability})}})
    const live=new LiveTranscript({signal,maxSegmentSamples:100,changed(){},transcribe:async()=> '前半句'})
    live.append([{samples:Float32Array.of(1),end:8100}])
    await d.observe(live,signal)
    await live.job
    assert.equal(live.semanticEnd,probability>=.7?3:0)
    d.total=8000+16000*3
    await d.observe(live,signal)
    assert.equal(live.deepEnd,probability<.7?0:3)
    d.total+=16000
    await d.observe(live,signal)
    assert.equal(live.deepEnd,3)
  }
})
