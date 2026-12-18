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
    assert.deepEqual(calls.slice(-2), ['finish', 'report'])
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
    assert.ok(page.c.run); assert.match(page.c.status.textContent, /已保留/)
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

const example = {
  title: '用户旅程', format: 'flow', invite: true,
  points: [{ lead: '表达', text: '用户口述', say: '先说说你的想法' }, { lead: '整理', text: '生成汇报', say: '再来看汇报' }],
  dialogue: { advice: '先测试', questions: [{ ask: '先做哪端？', options: ['桌面', '手机'] }] },
}
test('a real Harness turn receives the transcript and clarification without exposing tools', async () => {
  const { report, parseReport } = await import('../voice-pipeline/report.mjs')
  const { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } = await import(require.resolve('@deepseek-ai/dsh-agent-loop-testkit'))
  const { LlmAdapter, createUserMessage } = await import(require.resolve('@deepseek-ai/dsh-llm'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  let request
  ctx.llm.registerAdapter(['mock'], new class extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(options) {
      request = options
      const text = JSON.stringify(JSON.stringify(options.messages).includes('实时汇报助手')
        ? { ops: [{ op: 'append', lead: '迭代' }] } : example)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }())
  const facade = { agents: ctx.agents, agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock' }) } }
  const result = await report(facade, { text: '产品方案', answers: [{ ask: '先做哪端？', answer: '桌面优先' }] },
    AbortSignal.timeout(5000), { maxSummaryBytes: 65536 }, createUserMessage)
  assert.equal(result.format, 'flow')
  assert.match(JSON.stringify(request.messages), /桌面优先/)
  assert.equal(request.tools?.length ?? 0, 0)
  const incremental = await report(facade, { mode: 'quick', text: '再加上迭代', board: result },
    AbortSignal.timeout(5000), { maxSummaryBytes: 65536 }, createUserMessage)
  assert.deepEqual(incremental.points.map(p => p.lead), ['表达', '整理', '迭代'])
  assert.equal(request.tools?.length ?? 0, 0)
  assert.throws(() => parseReport(JSON.stringify({ ...example, format: 'html' })))
  assert.throws(() => parseReport(JSON.stringify({ ...example, dialogue: { questions: [{}] } })))
})
test('continuous speech coalesces calls, preserves drafts and presents the latest briefing on demand', async () => {
  let notify, release
  const reports = [], spoken = []
  const page = fixture(async (op, payload) => {
    if (op === 'start') return { id: 'live' }
    if (op === 'finish') return { text: '说'.repeat(380) }
    if (op === 'report') {
      reports.push(payload)
      if (reports.length === 1) await new Promise(resolve => { release = resolve })
      if (payload.mode === 'deep') return { ...example, answer: {
        question: '如何落实？', invite: true, sections: [
          { heading:'第一步', body:'确定范围', say:'先从核心用户开始验证。' },
          { heading:'第二步', body:'评估结果', say:'接下来比较留存情况。' },
        ],
      } }
      return example
    }
  }, async (_id, callback) => { notify = callback })
  const { c, dom, emit } = page
  dom.window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  dom.window.speechSynthesis = { speak: item => spoken.push(item), cancel() {} }
  dom.window.document.addEventListener('tide:finish-recording', () => emit('tide:recording-stop'))
  const send = n => notify({ text: '说'.repeat(n), revision: n, semanticEnd: n === 80 ? 0 : n })
  try {
    emit('tide:recording-start'); await tick()
    send(80); assert.equal(c.panel.hidden, true); assert.equal(reports.length, 0)
    send(120); send(250); send(260); assert.equal(reports.length, 1)
    release(); await tick()
    assert.equal(reports.length, 2)
    assert.equal(c.panel.hidden, false)
    assert.equal(c.content.querySelector('.tide-invite'), null)
    c.content.querySelector('.tide-choices button').click()
    send(380)
    assert.equal(reports.length, 2)
    assert.equal(c.content.querySelector('input').value, '桌面')
    c.content.querySelector('.tide-send').click(); await tick()
    assert.equal(reports[2].answers[0].answer, '桌面')
    assert.equal(spoken.length, 0)
    assert.ok(c.content.contains(c.call))
    c.call.click(); await tick()
    assert.equal(c.run.done, true)
    assert.equal(spoken[0].text, '先从核心用户开始验证。')
    spoken[0].onend()
    assert.equal(spoken[1].text, '接下来比较留存情况。')
    c.call.click(); spoken[1].onend()
    assert.equal(spoken.length, 2)
    assert.equal(reports.length, 3)
  } finally { await c.dispose(); dom.window.close() }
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
  detector.activeSince = 102001
  await detector.observe(live, signal)
  assert.equal(live.deepEnd, 0)
  assert.equal(calls, 2)
})

test('short semantic updates reuse the first three rows and retain an unfinished thought through noop', async () => {
  const { applyEdits } = await import('../voice-pipeline/report.mjs')
  let notify
  const reports = []
  const page = fixture(async (op, payload) => {
    if (op === 'start') return { id: 'four' }
    if (op !== 'report') return {}
    reports.push(payload)
    const ops = reports.length === 1 ? ['一','二','三'].map(lead => ({ op: 'append', lead }))
      : reports.length === 2 ? [{ op: 'noop' }] : [{ op: 'append', lead: '四' }]
    return applyEdits(payload.board, JSON.stringify({ ops }))
  }, async (_id, callback) => { notify = callback })
  const { c, dom, emit } = page
  const rows = () => [...c.content.querySelectorAll('.tide-point')]
  try {
    emit('tide:recording-start'); await tick()
    notify({ revision: 1, text: '一二三', semanticEnd: 3 }); await tick()
    const previous = rows()
    assert.equal(previous.length, 3)
    notify({ revision: 2, text: '一二三还有', semanticEnd: 5 }); await tick()
    notify({ revision: 3, text: '一二三还有四', semanticEnd: 5 }); await tick()
    assert.equal(reports.length, 2)
    notify({ revision: 3, text: '一二三还有四', semanticEnd: 6 }); await tick()
    assert.equal(reports[2].text, '还有四')
    assert.equal(reports[2].mode, 'quick')
    assert.equal(rows().length, 4)
    previous.forEach((el, i) => assert.equal(rows()[i], el))
    assert.equal(rows()[3].textContent, '四')
  } finally { await c.dispose(); dom.window.close() }
})

test('a long transcript alone never triggers a report and speech preempts a slow deep review', async () => {
  const calls = []
  let notify, release
  const page = fixture(async (op, payload, signal) => {
    if (op === 'start') return { id: 'pause' }
    if (op !== 'report') return {}
    calls.push({ ...payload, signal })
    if (calls.length === 1) return await new Promise(resolve => { release = resolve })
    return example
  }, async (_id, callback) => { notify = callback })
  try {
    page.emit('tide:recording-start'); await tick()
    const text = '连续讲话'.repeat(100)
    notify({ text, revision: 1 }); await tick()
    assert.equal(calls.length, 0)
    notify({ text, revision: 1, deepEnd: text.length })
    assert.equal(calls[0].mode, 'deep')
    notify({ text, revision: 1, speaking: true })
    assert.equal(calls[0].signal.aborted, true)
    notify({ text: text + '四', revision: 2, semanticEnd: text.length + 1 })
    release({ ...example, title: '旧版本' }); await tick()
    assert.equal(calls[1].mode, 'quick')
    assert.equal(page.c.content.querySelector('h1').textContent, example.title)
    const pause = { text: text + '四', revision: 2, deepEnd: text.length + 1 }
    notify(pause); await tick(); notify(pause); await tick()
    assert.deepEqual(calls.map(c => c.mode), ['deep', 'quick', 'deep'])
  } finally { await page.c.dispose(); page.dom.window.close() }
})

test('edit batches apply in order, reject invalid references atomically and select the two DeepSeek routes', async () => {
  const { applyEdits, selectReportModel } = await import('../voice-pipeline/report.mjs')
  const apply = ops => applyEdits(example, JSON.stringify({ ops }))
  const result = apply([
    { op: 'append', lead: '听取' }, { op: 'update', index: 1, lead: '讲述' },
    { op: 'reorder', indices: [3,1,2] }, { op: 'merge', indices: [2,3], lead: '讲完再整理' },
    { op: 'remove', index: 1 }, { op: 'transform', format: 'map' },
  ])
  assert.equal(result.format, 'map')
  assert.deepEqual(result.points.map(p => p.lead), ['讲完再整理'])
  assert.throws(() => apply([{ op: 'remove', index: 1 }, { op: 'update', index: 2, lead: '失效' }]))
  assert.equal(example.points.length, 2)
  for (const provider of ['deepseek-account','deepseek-official']) {
    for (const model of ['deepseek-flash','deepseek-v4-pro']) {
      assert.deepEqual(selectReportModel({provider,model,reasoningEffort:'max'}),{provider,model:'deepseek-flash',reasoningEffort:'off'})
    }
  }
})

test('one recording keeps a single continuous transcript and collapses once per report', async () => {
  const { c, dom, emit } = fixture(async op => {
    if (op === 'start') return { id: 'turn' }
    if (op === 'report') return { title: '计划', points: [{ lead: '日期', text: '明天' }] }
    return {}
  })
  try {
    emit('tide:recording-start'); await tick()
    const run = c.run
    c.transcript({ text: '我们', revision: 1 }, run)
    c.transcript({ text: '我们\n明天出发', revision: 2 }, run)
    assert.equal(c.original.textContent, '我们明天出发')
    assert.equal(c.original.hidden, false)
    c.transcript({ text: '我们\n明天出发', revision: 2, semanticEnd: 7 }, run)
    await tick()
    assert.equal(c.original.hidden, true)
    assert.equal(c.preview.textContent, '我们明天出发。')
    c.anchor.click()
    const text = '我们\n明天出发下午回来。'
    c.transcript({ text, revision: 3, semanticEnd: text.length }, run)
    await tick()
    assert.equal(c.original.hidden, false)
    assert.equal(c.original.textContent, '我们明天出发。下午回来。')
    assert.equal(run.text, text)
    assert.equal(c.timeline.querySelectorAll('.tide-history').length, 0)
    emit('tide:recording-stop'); await tick()
    emit('tide:recording-start'); await tick()
    assert.equal(c.timeline.querySelector('.tide-history p').textContent, '我们明天出发。下午回来。')
    assert.equal(c.preview.textContent, '')
  } finally { await c.dispose(); dom.window.close() }
})

test('folder confirmation responds on the ASR question, tracks removal, and never sends paths or calls the model', async t=>{
  const calls=[]
  const {c,dom}=fixture(async op=>{calls.push(op);return {id:'voice'}})
  t.after(async()=>{await c.dispose();dom.window.close()})
  c.start({});await tick()
  const run=c.run
  run.materials=[{name:'口播',kind:'文件夹',path:'/private/口播'}]
  const text='你能看到我现在的文件夹吗？'
  c.update(run,text)
  assert.match(c.content.textContent,/已关联「口播」.*还没有读取/)
  assert.doesNotMatch(c.content.textContent,/private/)
  c.update(run,text,false,{semanticEnd:text.length})
  run.materials=[]
  await c.refresh(run,true)
  assert.match(c.content.textContent,/还没有关联文件夹/)
  c.update(run,text,true)
  assert.ok(!calls.includes('report'))
})
test('questions about folder contents go straight to the answer model and do not claim access', async t=>{
  const modes=[]
  const {c,dom}=fixture(async(op,p)=>{
    if(op==='report'){modes.push(p.mode);return {noop:true}}
    return {id:'voice'}
  })
  t.after(async()=>{await c.dispose();dom.window.close()})
  c.start({});await tick()
  const text='你能看到我现在的文件夹里有多少文件吗？'
  c.update(c.run,text,false,{semanticEnd:text.length})
  await tick()
  assert.deepEqual(modes,['deep'])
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

test('material check is visible even after partial ASR failure and more speech',async t=>{
  const {c,dom}=fixture(async op=>op==='start'?{id:'r'}:{noop:true})
  t.after(async()=>{await c.dispose();dom.window.close()})
  c.start({});await tick()
  c.run.materials=[{name:'素材目录',kind:'文件夹',path:'/test/素材目录'}]
  const text='能看到我上传的材料吗？你现在才去打包好打。'
  c.transcript({revision:1,text,error:'service-unavailable',semanticEnd:text.length},c.run)
  await tick()
  assert.match(c.content.textContent,/已关联「素材目录」/)
  assert.match(c.status.textContent,/已保留/)
  assert.equal(c.run.applied,'能看到我上传的材料吗？'.length)
})
