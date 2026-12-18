import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { zstdCompressSync } from 'node:zlib'
import { JSDOM } from 'jsdom'
import { createHistory } from '../voice-pipeline/history.mjs'
import { TideOutlineController } from '../renderer/tide-outline.js'

async function tempHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'tide-history-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

test('only full legacy reports are recovered and subsequent clarifications replace older snapshots', async t => {
  const home = await tempHome(t)
  async function log(time, text, answers, prompt = '你是潮汐的汇报助手。') {
    const dir = join(home, 'sessions', '_no-cwd', 'tide-' + randomUUID())
    await mkdir(dir, { recursive: true })
    const events = [
      { type: 'user/message', time, data: { source: {kind:'user'}, content: [{ text: prompt + '\n' + JSON.stringify({ text, answers }) }] } },
      { type: 'assistant/message', data: { message: { content: [{type:'reasoning',text:'private'}, { type: 'text', text: JSON.stringify({title:'汇报',points:[]}) }] } } },
    ]
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), zstdCompressSync(events.map(e => JSON.stringify(e)).join('\n')))
  }
  await log(1, '第一', [])
  await log(2, '第一句话', [])
  await log(3, '第一句话', [{ask:'日期',answer:'明天'}])
  await log(4, '增量', [], '你是实时记录员。')
  await log(5, '第二次录音', [])
  const rows = await createHistory(home).list()
  assert.deepEqual(rows.map(r => r.text), ['第二次录音', '第一句话'])
  assert.equal(rows[1].answers[0].answer, '明天')
  assert.equal(JSON.stringify(rows).includes('private'), false)
})

test('completed recording survives reopening, keeps the last report and cannot execute markup', async t => {
  const home = await tempHome(t)
  const store = createHistory(home)
  const id = randomUUID()
  await assert.rejects(store.save({ id:'../outside' }), /invalid_recording_id/)
  await store.save({id, time:1, text:'原文'})
  await store.update({id, text:'原文。', board:{title:'<img src=x>',points:[{lead:'目的',text:'测试'}]},answers:[{ask:'问题',answer:'回答'}]})
  const reopened = createHistory(home)
  const dom = new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>')
  const c = new TideOutlineController({document:dom.window.document,request:async op => {
    assert.equal(op,'history')
    return reopened.list()
  }})
  try {
    await c.openHistory()
    assert.equal(c.archive.list.querySelectorAll('.ar-row').length, 1)
    assert.equal(c.archive.body.querySelector('img'), null)
    assert.match(c.archive.body.textContent, /目的测试.*原文。.*问题回答/u)
    assert.equal((await reopened.list())[0].text, '原文')
  } finally { await c.dispose(); dom.window.close() }
})
