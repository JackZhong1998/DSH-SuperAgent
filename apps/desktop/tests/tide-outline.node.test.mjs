import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { TideOutlineController, renderOutline, followTranscript } from '../renderer/tide-outline.js'
import { LiveTranscript } from '../voice-pipeline/transcript.mjs'
import { EndpointDetector } from '../voice-pipeline/endpoint.mjs'
import { parseOutline, wave, summarize } from '../voice-pipeline/plugin.mjs'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../node_modules/.pnpm/node_modules/test.js', import.meta.url))
const { Context } = await import(require.resolve('@deepseek-ai/cordis'))
const { default: Sessions } = await import(require.resolve('@deepseek-ai/dsh-session'))
const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture(request, follow) {
  const dom = new JSDOM('<html lang="zh"><body><main id="tide-home"></main><button id="tide-switch"></button></body></html>', { pretendToBeVisual: true })
  const c = new TideOutlineController({ document: dom.window.document, request, follow })
  return { dom, c, emit: (name, detail = {}) => dom.window.document.dispatchEvent(new dom.window.CustomEvent(name, { detail })) }
}
test('outline validates model JSON and renders untrusted strings only as text', () => {
  const value = parseOutline('{"title":"<img src=x>","points":[{"lead":"重点","text":"不得执行"}]}')
  const dom = new JSDOM('<div id="result"></div>')
  renderOutline(dom.window.document, dom.window.document.getElementById('result'), value)
  assert.equal(dom.window.document.querySelector('img'), null)
  assert.equal(dom.window.document.querySelector('strong').textContent, '重点')
  assert.throws(() => parseOutline('{"title":"","points":[]}'))
  const audio = wave(new Float32Array([0, 1, -1]))
  assert.equal(audio.readUInt32LE(24), 16000)
  assert.equal(audio.readInt16LE(48), -32768)
  dom.window.close()
})
test('manual stop waits for the in-flight audio request and drains the last samples before one finish', async () => {
  let release; const calls = []
  const page = fixture(async (op, payload) => {
    calls.push(op)
    if (op === 'start') return { id: 'one' }
    if (op === 'audio') { if (!release) await new Promise(resolve => { release = resolve }); return { complete: false } }
    if (op === 'finish') return { text: '今天做两个功能', outline: { title: '开发计划', points: [{ lead: '两个功能', text: '先验证再上线' }] } }
    return {}
  })
  try {
    page.emit('tide:recording-start', { samples: new Float32Array(3200).fill(.1) }); await tick()
    page.emit('tide:recording-audio', { samples: new Float32Array(100).fill(.1) })
    page.emit('tide:recording-stop'); await tick()
    assert.deepEqual(calls, ['start', 'audio'])
    release(); await tick(); await tick()
    assert.deepEqual(calls, ['start', 'audio', 'audio', 'finish'])
    assert.equal(page.c.content.querySelector('h1').textContent, '开发计划')
  } finally { await page.c.dispose(); page.dom.window.close() }
})
test('transcription results never end capture; only manual stop finishes the turn', async () => {
  let stops = 0; const calls = []
  const page = fixture(async op => {
    calls.push(op)
    if (op === 'start') return { id: 'two' }
    if (op === 'audio') return { complete: true, text: '这句说完了。', revision: 1 }
    return { text: '这句说完了。' }
  })
  page.dom.window.document.addEventListener('tide:finish-recording', () => stops++)
  try {
    page.emit('tide:recording-start', { samples: new Float32Array(3200).fill(.1) }); await tick()
    assert.equal(page.c.original.textContent, '这句说完了。')
    page.emit('tide:recording-audio', { samples: new Float32Array(3200) }); await tick()
    page.emit('tide:recording-audio', { samples: new Float32Array(3200).fill(.1) }); await tick()
    assert.equal(stops, 0); assert.deepEqual(calls, ['start', 'audio', 'audio', 'audio'])
    page.emit('tide:recording-stop'); await tick()
    assert.equal(calls.at(-1), 'finish')
  } finally { await page.c.dispose(); page.dom.window.close() }
})
test('cancel prevents late results from replacing a newer display', async () => {
  let release
  const page = fixture(async op => op === 'start' ? { id: 'three' } : op === 'finish' ? await new Promise(resolve => { release = resolve }) : {})
  try {
    page.emit('tide:recording-start'); await tick(); page.emit('tide:recording-stop'); await tick()
    page.emit('tide:recording-discard')
    release({ text: 'old', outline: { title: 'old', points: [] } }); await tick()
    assert.equal(page.c.content.textContent, '')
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
test('streamed text appears before stop and ASR errors do not release the microphone', async () => {
  let notify, stopped = 0
  const page = fixture(async op => op === 'start' ? { id: 'live' } : {}, async (_id, onValue) => { notify = onValue })
  page.dom.window.document.addEventListener('tide:finish-recording', () => stopped++)
  try {
    page.emit('tide:recording-start'); await tick()
    notify({ text: '边说边显示', revision: 1 })
    assert.equal(page.c.original.textContent, '边说边显示'); assert.equal(page.c.original.hidden, false)
    notify({ text: '旧内容', revision: 0 }); assert.equal(page.c.original.textContent, '边说边显示')
    notify({ text: '边说边显示', revision: 1, error: 'service-unavailable' }); assert.equal(stopped, 0)
    assert.ok(page.c.run); assert.match(page.c.status.textContent, /不可用/)
  } finally { await page.c.dispose(); page.dom.window.close() }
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
test('one-shot summary writes reconstructable request and exact output using the real session service', async () => {
  const ctx = new Context()
  const fiber = ctx.plugin(Sessions)
  await fiber
  let calls = 0, request
  const facade = { sessions: ctx.sessions, agentDefaultModel: { currentSelection: () => ({ provider: 'fixture', model: 'fixture' }) },
    llm: { async prepareCall(config) { return { config, async *stream(options) { calls++; request = options
      yield { type: 'text-delta', index: 0, text: '{"title":"开发计划","points":[{"lead":"两个功能","text":"先验证"}]}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } } } } }
  let events
  ctx.on('session/disposed', session => { events = Array.from({ length: session.seq }, (_, seq) => session.eventAt(seq)) })
  try {
    const outline = await summarize(facade, '先做两个功能，先验证', new AbortController().signal, { maxSummaryBytes: 65536 })
    assert.equal(outline.title, '开发计划'); assert.equal(calls, 1); assert.equal(request.tools, undefined)
    assert.ok(events.some(e => e.type === 'system/message'))
    assert.ok(events.some(e => e.type === 'user/message'))
    assert.ok(events.some(e => e.type === 'assistant/message'))
  } finally { await fiber.dispose() }
})
