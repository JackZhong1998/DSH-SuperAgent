/** Offline R01 scenarios. Exercise the meeting UI without a model, microphone or external writes. */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { TideOutlineController } from '../renderer/tide-outline.js'

const html = readFileSync(new URL('../renderer/tide-home.html', import.meta.url), 'utf8')
const tick = () => new Promise(resolve => setImmediate(resolve))
const observations = []

async function scenario(id, understand, run) {
  const dom = new JSDOM(html, { url: 'https://localhost/' })
  const document = dom.window.document
  const calls = {}
  const request = async (op, payload) => {
    calls[op] = (calls[op] ?? 0) + 1
    switch (op) {
      case 'understand': return understand(payload)
      case 'create': return { sessionId: 'test-' + id }
      case 'canvas': return { running: false }
      case 'history': return { phase: 'queued' }
      case 'start': return { id: 'test-audio' }
      case 'finish': return { text: '' }
      case 'send': return {}
      default: throw Error('Unexpected operation ' + op)
    }
  }
  const controller = new TideOutlineController({ document, request, facilitate: true })
  const emit = (name, detail) => document.dispatchEvent(new dom.window.CustomEvent(name, { detail }))
  const words = () => document.querySelector('#meeting-say span').textContent
  const check = (name, pass, evidence) => observations.push({ id, name, pass, evidence })
  try {
    emit('meeting:open', { mode: 'new' })
    await run({ controller, emit, words, calls, check })
    check('only expected capture and no delegation',
      (calls.start ?? 0) === (id === 'G02' ? 1 : 0) && !calls.delegate && !calls.dispatch, { ...calls })
  } finally {
    controller.dispose()
    dom.window.close()
  }
}

const filtered = () => ({ clean: '', paths: [], say: '' })
await scenario('G01', p => p.本次发言.includes('播客')
  ? { clean: p.本次发言, paths: [['想法', '播客']], responseMode: 'quiet' }
  : filtered(), async ({ controller: c, words, check, calls }) => {
  const first = '先记下来，我想做一档播客'
  const second = '先别录'
  await c.submitText(first)
  const before = words()
  const firstUnderstood = calls.understand ?? 0
  await c.submitText(second)
  check('both inputs remain visible', [first, second].every(s => c.live.textContent.includes(s)), {})
  check('first note visible in current workspace', !c.board.hidden && c.board.textContent.includes('播客'),
    { firstUnderstood, topics: c.chat.topics?.length ?? 0, visible: !c.board.hidden })
  check('filtered input does not repeat prior acknowledgement', !before || before !== words(),
    { sameReply: before === words() })
})

await scenario('G02', filtered, async ({ controller: c, emit, words, check }) => {
  const active = () => /我在听/.test(words())
  const states = [active()]
  emit('tide:recording-start')
  states.push(active())
  await tick()
  emit('tide:recording-stop')
  await tick()
  states.push(active())
  c.meeting.say(c.chat, '嗯，我在听。', false)
  states.push(active())
  check('greeting only during capture', states.join() === 'false,true,false,false', { states })
})

// Inject a follow-up interpretation to exercise the failure path even when the live model varies.
await scenario('G03', p => ({ clean: p.本次发言, paths: [], viewType: 'followup' }),
  async ({ controller: c, calls, check }) => {
    await c.submitText('用交互图讲解什么是播客，只展示在当前页面。')
    await tick()
    const initial = c.chat.activeAnswer
    await c.submitText('讲一下')
    check('one deferred narration', !!initial && c.chat.progress?.readWhenReady === true && calls.send === 1,
      { sends: calls.send })
    await c.submitText('不用讲了')
    await tick()
    check('cancel narration keeps the original answer and creates no question',
      !!initial && c.chat.activeAnswer === initial && !c.chat.progress?.readWhenReady && calls.send === 1,
      { sends: calls.send, answers: c.chat.receipts?.filter(r => r.kind === 'answer').length ?? 0 })
  })

console.log(JSON.stringify({ mode: 'offline-injected', observations }, null, 2))
if (observations.some(row => !row.pass)) process.exitCode = 1
