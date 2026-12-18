import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { TideJobs, buildView } from '../renderer/tide-work.js'
import { TideOutlineController } from '../renderer/tide-outline.js'
import { layoutIntent, parseReport, answerFor, report } from '../voice-pipeline/report.mjs'
import { artifact, work } from '../voice-pipeline/work.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
const topic = { kind:'topics', source:'每天帮我写选题', title:'每日选题', brief:'亲子教育选题和脚本', daily:true }
const studio = { kind:'recorder', source:'帮我做录制页面', title:'录制台', brief:'本地提词器' }
const results = {
  topics: artifact('topics', { title:'每日选题', blocks:[{ type:'topic', heading:'<img src=bad>', category:'亲子', body:'切入角度', script:'口播稿' }] }),
  recorder: artifact('recorder', { title:'口播录制', blocks:[{ type:'prompter' }] }),
}
function setup(request) {
  const dom = new JSDOM('<html lang="zh"><body><main id="tide-home"></main></body></html>', { url:'https://example.test', pretendToBeVisual:true })
  const c = new TideOutlineController({ document:dom.window.document, request })
  return { c, dom, async close() { await c.dispose(); dom.window.close() } }
}

test('explicit layout directives transform existing points without adding an instruction to the board', async () => {
  assert.equal(layoutIntent('我不要思维导图'), undefined)
  assert.equal(layoutIntent('比如我要思维导图'), undefined)
  assert.equal(layoutIntent('请用流程图。我要思维导图。'), 'map')
  const board = { title:'内容计划', points:[{ lead:'稿件', text:'每日更新' }] }
  const output = await report({}, { text:'我要思维导图。', mode:'quick', board })
  assert.equal(output.format,'map')
  assert.deepEqual(output.points, board.points)
  const page = setup(async () => ({}))
  try {
    page.c.show({}, output)
    assert.equal(page.c.content.querySelector('.tide-blocks').dataset.format, 'map')
    assert.equal(page.c.content.querySelectorAll('.tide-point').length, 1)
    assert.equal(page.c.note.parentElement.parentElement, page.c.surface)
  } finally { await page.close() }
})

test('points, advice, multiple questions and short answers do not invite narration', async () => {
  const output = parseReport(JSON.stringify({ title:'内容方向', points:Array(9).fill({ lead:'想法', say:'朗读它' }),
    invite:true, dialogue:{ advice:'建议',questions:[{ask:'谁？'},{ask:'何时？'}] } }))
  const page = setup(async () => ({}))
  try {
    page.c.show({}, output)
    assert.equal(page.c.content.querySelector('.tide-invite'), null)
    const answer = { question:'为什么？', bridge:'两个步骤', sections:[{body:'一',say:'先看一'},{body:'二',say:'再看二'}] }
    assert.equal(answerFor(answer, '为什么？').invite, false)
    assert.equal(answerFor(answer, '请展示要点'), undefined)
    const long = { ...answer, sections:answer.sections.map(s => ({ ...s,body:s.body.repeat(180) })) }
    assert.equal(answerFor(long, '为什么？').invite,true)
    assert.equal(answerFor(long, '',true).invite,true)
    assert.equal(answerFor(long, '为什么？' + long.sections.map(s=>s.body).join('')).invite,false)
  } finally { await page.close() }
})

test('parallel views include a screenshot in audit, correct a rejected page and reuse the edited script in the recording view', async () => {
  const attempts = [], previews = []
  let release
  const page = setup(async (op, payload) => {
    if (op === 'execute') {
      attempts.push(payload)
      if (attempts.length === 1) await new Promise(resolve => { release = resolve })
      return results[payload.task.kind]
    }
    assert.equal(op,'audit')
    assert.equal(payload.image,'preview')
    if (payload.task.kind === 'recorder' && !payload.feedback.length) return { pass:false, status:'提词不清晰', fixes:['提高对比度'] }
    return { pass:true, status:'检查通过', fixes:[] }
  })
  page.dom.window.dshTidePreview = { async render(html) { previews.push(html); return 'preview' } }
  try {
    page.c.jobs.submit([topic, studio], 1)
    page.c.jobs.submit([topic, studio], 1)
    assert.equal(attempts.length,2)
    assert.equal(page.c.todos.hidden,false)
    assert.equal(page.c.todos.querySelectorAll('section').length,2)
    await tick()
    assert.equal(page.c.jobs.jobs[0].state,'done')
    assert.equal(page.c.jobs.jobs[1].state,'running')
    assert.deepEqual(attempts[2].feedback,['提高对比度'])
    release(); await tick()
    assert.equal(previews.length,3)
    assert.ok(previews.some(markup => markup.includes('开启摄像头')))
    assert.ok(previews.some(markup => markup.includes('&lt;img src=bad&gt;')))
    assert.ok(previews.every(markup => !markup.includes('<img')))
    assert.ok(page.c.jobs.summary().every(job => job.status === '检查通过'))
    page.c.openResult(results.topics)
    const root = () => page.c.delivery.lastChild.shadowRoot
    root().querySelector('.title').click()
    const script = root().querySelectorAll('textarea')[1]
    script.value = '最新稿件'
    script.dispatchEvent(new page.dom.window.Event('input'))
    root().querySelector('.editor .primary').click()
    assert.equal(root().querySelector('.cue').textContent, '最新稿件')
    assert.equal(root().querySelector('video').srcObject, undefined)
    const restored = new TideJobs({ document:page.dom.window.document, request:async()=>assert.fail('duplicate daily job'), notify(){} })
    restored.startDaily()
    assert.equal(restored.jobs[0].state,'done')
    restored.dispose()
  } finally { await page.close() }
})

test('a view without visual evidence cannot pass and repeated rejected work stops after two corrections', async () => {
  let audits = 0
  const page = setup(async op => {
    if (op === 'execute') return results.topics
    audits++
    return { pass:false, status:'仍有问题', fixes:['改稿'] }
  })
  try {
    page.c.jobs.submit([topic],1)
    await tick()
    assert.equal(page.c.jobs.jobs[0].state,'blocked')
    assert.equal(audits,0)
    page.c.jobs.submit([{kind:'copy', title:'文案', brief:'写文案',source:'写文案'}],1)
    await tick()
    assert.equal(audits,3)
    assert.equal(page.c.jobs.jobs[0].state,'blocked')
    await assert.rejects(work({}, 'audit', {task:topic}, new AbortController().signal),/preview_required/)
  } finally { await page.close() }
})

test('a visual reviewer receives a Harness image attachment and cannot pass unresolved feedback', async () => {
  let message
  const ctx = {
    attachments:{saveImage: async ({mediaType,data}) => { assert.equal(mediaType,'image/jpeg'); assert.equal(data[0],255); return {id:'frame'} }},
    agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-v4-pro'})},
    agents:{create:async options=>{
      assert.equal(options.agentOptions.model,'deepseek-flash')
      return {dispose:async()=>{}, agent:{followup:m=>{message=m}, whenIdle:async()=>{},session:{
        seq:1,eventAt:()=>({type:'assistant/message', data:{message:{content:[{type:'text',text:JSON.stringify({pass:true,status:'缺少文案',fixes:['补充内容']})}]}}}),
      }}}
    }},
  }
  const audit = await work(ctx,'audit',{task:topic,image:'/9j/AA==',result:results.topics},new AbortController().signal,{maxSummaryBytes:65536},m=>m)
  assert.equal(message.content[1].type,'image')
  assert.equal(message.content[1].attachment.id,'frame')
  assert.equal(audit.pass,false)
})

test('local recording requests separate device grants and cleans up both tracks and video URL', async () => {
  const dom = new JSDOM('<main></main>')
  let stopped=0, revoked=0
  const track={stop(){ stopped++ }}
  const w=dom.window
  const stream={ tracks:[track], addTrack(t){this.tracks.push(t)},getTracks(){return this.tracks} }
  const requests=[]
  w.navigator.mediaDevices={async getUserMedia(spec){requests.push(spec); return spec.video ? stream : {getAudioTracks:()=>[track]}}}
  w.MediaRecorder=class {
    start(){this.state='recording'}
    stop(){this.state='inactive'; this.ondataavailable({data:new w.Blob(['voice'],{type:'video/webm'})}); this.onstop()}
  }
  w.HTMLMediaElement.prototype.play=async()=>{}
  w.URL.createObjectURL=()=> 'blob:test'
  w.URL.revokeObjectURL=()=>revoked++
  const output=buildView(w.document,results.recorder,{script:'测试'})
  try{
    const [open,start]=output.root.querySelectorAll('button')
    assert.equal(requests.length,0)
    open.click(); await tick()
    assert.deepEqual(requests,[{video:true},{audio:true}])
    start.click();start.click()
    assert.equal(stopped,2)
    assert.equal(output.root.querySelector('a').href,'blob:test')
    output.dispose()
    assert.equal(revoked,1)
  } finally { w.close() }
})

test('a standalone voice command in the next recording reuses the prior board without a model round trip', async () => {
  const calls = []
  const page = setup(async op => {
    calls.push(op)
    if (op === 'start') return {id:'layout'}
    if (op === 'report') return {title:'创作', format:'points',points:[{lead:'选题', text:'每日推荐'}]}
    return {}
  })
  try {
    const c = page.c
    c.start({}); await tick()
    c.transcript({text:'每日推荐',revision:1,semanticEnd:4}, c.run); await tick()
    await c.cancel()
    c.start({}); await tick()
    const text = '我要思维导图。'
    c.transcript({text,revision:1,semanticEnd:text.length},c.run); await tick()
    c.transcript({text,revision:1,deepEnd:text.length},c.run); await tick()
    assert.equal(c.content.querySelector('.tide-blocks').dataset.format,'map')
    assert.equal(c.content.querySelector('strong').textContent,'选题')
    assert.equal(calls.filter(op => op === 'report').length,1)
  } finally { await page.close() }
})

test('only grounded task requests can create a recurring plan', () => {
  const raw = JSON.stringify({title:'选题',points:[],tasks:[topic, studio]})
  assert.deepEqual(parseReport(raw,'只是聊一聊').tasks,[])
  assert.deepEqual(parseReport(raw,topic.source).tasks,[topic])
  assert.equal(parseReport(JSON.stringify({title:'选题',points:[],tasks:[{...topic,source:'帮我写选题'}]}),'帮我写选题').tasks[0].daily,false)
})

test('task links use only known material indices and do not expose local paths to the model',async()=>{
  let request
  const raw=JSON.stringify({tasks:[{...studio,materials:[{index:0,role:'参考'},{index:2,role:'虚构'}]}]})
  const ctx={agentDefaultModel:{currentSelection:()=>({model:'demo'})},agents:{create:async()=>({
    dispose:async()=>{},agent:{followup:value=>{request=value},whenIdle:async()=>{},session:{
      seq:1,eventAt:()=>({type:'assistant/message',data:{message:{content:[{type:'text',text:raw}]}}})
    }}
  })}}
  const item={name:'样片.mov',path:'/private/path/样片.mov',kind:'视频',ms:3200}
  const result=await report(ctx,{text:studio.source,materials:[item]},new AbortController().signal,{maxSummaryBytes:65536},m=>m)
  assert.deepEqual(result.tasks[0].materials,[{...item,role:'参考'}])
  assert.match(request.content[0].text,/样片.mov/u)
  assert.doesNotMatch(request.content[0].text,/private\/path/u)
})

test('spoken corrections remove leaked controls, keep points for later and render exactly one paragraph',async()=>{
  const page=setup(async op=>op==='start'?{id:'r'}:{paragraph:'先选题，再录制。'})
  try {
    const c=page.c
    c.previousBoard={title:'内容计划',format:'map',points:[{lead:'选题',text:'选题'},{lead:'录制',text:'录制'},{lead:'确认委托'},{lead:'整理成一段话'},{lead:'不要思维导图'}]}
    c.start({});await tick()
    let text='我需要你用。咱是用一段话把。说内容展示出来，不一。叫。嗯，思维导图也不要要。'
    c.transcript({text,revision:1,semanticEnd:text.length},c.run)
    assert.equal(c.run.board.format,'text')
    await tick()
    assert.equal(c.content.querySelector('.tide-blocks').textContent,'先选题，再录制。')
    assert.equal(c.run.board.points.length,2)
    text+='请切换到流程图。'
    c.transcript({text,revision:2,semanticEnd:text.length},c.run)
    assert.equal(c.content.querySelectorAll('.tide-point').length,2)
    assert.equal(c.run.board.format,'flow')
  } finally {await page.close()}
})
test('the model can navigate to existing jobs using a fresh quote, never an invented or replayed instruction',async()=>{
  const text='我说的是那个录制台，给我看看'
  const output={view:{target:'task',id:'studio',source:text},noop:true}
  const session={seq:1,eventAt:()=>({type:'assistant/message',data:{message:{content:[{type:'text',text:JSON.stringify(output)}]}}})}
  const ctx={agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-flash'})},agents:{create:async opts=>{
    assert.equal(opts.agentOptions.model,'deepseek-flash')
    assert.equal(opts.agentOptions.reasoningEffort,'off')
    return {agent:{followup(){},whenIdle(){},session},dispose(){}}
  }}}
  const run=overrides=>report(ctx,{text,mode:'quick',jobs:[{id:'studio'}],...overrides},new AbortController().signal,{maxSummaryBytes:4000},x=>x)
  assert.equal((await run()).view.id,'studio')
  assert.equal((await run({newSpeech:''})).view,undefined)
  assert.equal((await run({jobs:[]})).view,undefined)
})
