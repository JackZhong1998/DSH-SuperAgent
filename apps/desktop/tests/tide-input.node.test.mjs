import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { TideOutlineController } from '../renderer/tide-outline.js'
import { LiveTranscript } from '../voice-pipeline/transcript.mjs'
import { EndpointDetector } from '../voice-pipeline/endpoint.mjs'

const tick=()=>new Promise(resolve=>setImmediate(resolve))
const html=readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8')
function setup(t,transcribe=async()=>'',custom={}) {
  const dom=new JSDOM(html,{url:'https://localhost/'})
  const {document}=dom.window
  const field=document.querySelector('#tide-draft')
  const sent=[], calls=[]
  let live, c, run, audioEnd=0
  const request=async(op,p)=>{
    calls.push(op)
    if(custom[op]) return custom[op](p)
    if(op==='start') {
      run=c.run
      live=new LiveTranscript({transcribe,signal:run.abort.signal,maxSegmentSamples:16000,
        changed:v=>c.transcript(v,run)})
      return {id:'rec'}
    }
    if(op==='audio') {
      const samples=new Float32Array(Buffer.from(p.pcm,'base64').length/4)
      audioEnd+=samples.length
      live.append([{samples,end:audioEnd}])
    }
    if(op==='insert') {live.insert(p.text,p.serial);return live.snapshot()}
    if(op==='finish') {await live.finish();return live.snapshot()}
    if(op==='create') return {sessionId:'one'}
    if(op==='send') sent.push(p.text)
    if(op==='classify') return {labels:p.lines.map(()=> '想法')}
    return {}
  }
  c=new TideOutlineController({document,request})
  t.after(()=>{c.dispose();dom.window.close()})
  const type=(text,options={})=>{
    field.value=text
    field.dispatchEvent(new dom.window.Event('input'))
    field.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',...options}))
  }
  return {c,field,type,sent,calls,document}
}
test('typed-only, multiline and Chinese composition use one caption, recorder and native conversation',async t=>{
  const {c,type,field,sent,calls}=setup(t)
  type('拼音尚未确认',{isComposing:true})
  type('换行',{shiftKey:true})
  assert.equal(c.live.textContent,'')
  const text=['我想做一个帮人整理想法的产品。','需求 A：记录要快。\n需求 B：数字不能错。','预算从 500 改成 300，不要自动发布。']
  for (const part of text) {
    type(part)
    assert.ok(c.live.textContent.endsWith(part))
    await tick()
    assert.equal(field.value,'')
  }
  assert.equal(c.live.textContent,text.join('\n'))
  assert.equal(calls.filter(op=>op==='create').length,1)
  assert.equal(calls.includes('start'),false)
  assert.deepEqual(sent,text)
  assert.match(c.board.textContent,/需求 B：数字不能错。/)
  assert.match(c.live.textContent,/500 改成 300，不要自动发布。/)
  const leaves=[...c.board.querySelectorAll('li > span')].map(node=>node.textContent)
  assert.deepEqual(leaves.slice(-2),['预算从 500 改成 300','不要自动发布。'])
})
test('late ASR, two text inserts and speech tail share capture order without duplication',async t=>{
  const first=Promise.withResolvers()
  let n=0
  const {c,type,sent,calls}=setup(t,async()=>++n===1?first.promise:'然后整理成文档。')
  type('先看用户需求。'); await tick()
  c.start({samples:new Float32Array(502)})
  await c.run.ready
  type('第二点要准确。')
  assert.match(c.live.textContent,/第二点要准确。/)
  await tick()
  type('第三点别自动发布。');await tick()
  c.enqueue(new Float32Array(700))
  assert.deepEqual(sent,['先看用户需求。'])
  first.resolve('第一点要快。')
  await tick()
  await c.finish(c.run);await tick()
  const all='先看用户需求。\n第一点要快。\n第二点要准确。\n第三点别自动发布。\n然后整理成文档。'
  assert.equal(c.live.textContent,all)
  assert.equal(sent.join('\n'),all)
  assert.equal(n,2)
  assert.deepEqual(calls.filter(op=>['audio','insert'].includes(op)),['audio','insert','insert','audio'])
  assert.equal(c.chat.recorder.rows.length,5)
})
test('text entered while stopping follows the remaining speech exactly once',async t=>{
  const final=Promise.withResolvers()
  const {c,type,sent}=setup(t,async()=>final.promise)
  c.start({samples:new Float32Array(500)})
  const finish=c.finish(c.run)
  type('补充预算为 100 元。');await tick()
  assert.match(c.live.textContent,/补充预算/)
  final.resolve('先完成原型。')
  await finish;await tick()
  assert.deepEqual(sent,['先完成原型。','补充预算为 100 元。'])
  assert.equal(c.live.textContent,sent.join('\n'))
})
test('typed input survives a microphone transport failure',async t=>{
  const {c,type,sent}=setup(t,undefined,{insert:async()=>{throw Error('recording_expired')}})
  c.start({});await c.run.ready
  type('这句文字仍需要保存。');await tick()
  assert.deepEqual(sent,['这句文字仍需要保存。'])
  assert.equal(c.live.textContent,sent[0])
})
test('restored input is scoped to its conversation and no source is submitted again',async t=>{
  const {c,document,calls}=setup(t,undefined,{canvas:async p=>({blocks:[],sources:[{id:p.sessionId,text:p.sessionId+'的原话'}]})})
  document.body.insertAdjacentHTML('afterbegin','<div id="root"><div data-chat-session-id="A"></div></div>')
  for (const id of ['A','B','A']){
    document.querySelector('[data-chat-session-id]').dataset.chatSessionId=id
    document.dispatchEvent(new document.defaultView.CustomEvent('meeting:open',{detail:{mode:'resume',sessionId:id}}));await tick()
    assert.equal(c.live.textContent,id+'的原话')
  }
  assert.deepEqual(calls,['canvas','canvas','canvas'])
})
test('real Silero splits at a text insertion and still accepts following speech',async()=>{
  const models=new URL('../resources/voice-models/',import.meta.url)
  const bytes=readFileSync(new URL('sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/zh_1.wav',models))
  const offset=bytes.indexOf('data')+4
  const speech=Float32Array.from({length:bytes.readUInt32LE(offset)/2},(_,i)=>bytes.readInt16LE(offset+4+i*2)/32768)
  const detector=new EndpointDetector({sileroModel:fileURLToPath(new URL('semantic-turn/silero_vad.onnx',models)),maxSegmentSeconds:15},{})
  let n=0
  const live=new LiveTranscript({signal:new AbortController().signal,maxSegmentSamples:240000,transcribe:async()=>String(++n),changed(){}})
  live.append(detector.feed(speech))
  live.append(detector.splitForText())
  live.insert('文字',1)
  live.append(detector.feed(new Float32Array(16000)))
  live.append(detector.feed(speech))
  live.append(detector.finish())
  assert.equal(await live.finish(),'1\n文字\n2')
})
test('failed submission is restored as a draft and retry leaves one record',async t=>{
  let attempts=0
  const {c,type,field}=setup(t,undefined,{send:async()=>{if(++attempts===1) throw Error('offline')}})
  type('预算不超过 300 元。');await tick()
  assert.equal(c.live.textContent,'')
  assert.equal(c.board.textContent,'')
  assert.equal(field.value,'预算不超过 300 元。')
  type(field.value);await tick()
  assert.equal(c.live.textContent,'预算不超过 300 元。')
  assert.equal(c.chat.recorder.rows.length,1)
})
test('100 consecutive typed updates retain order, repetitions, negatives and numeric details',async t=>{
  const {c,type,sent,calls}=setup(t)
  const lines=Array.from({length:100},(_,i)=>i%10===0?'不要自动发布。':'方案 '+i+'，预算上限 '+(i+1)*100+' 元。')
  for(const line of lines) {type(line);await tick()}
  assert.deepEqual(sent,lines)
  assert.equal(c.live.textContent,lines.join('\n'))
  assert.deepEqual(c.chat.recorder.rows.map(r=>r.text),lines)
  assert.equal(calls.filter(op=>op==='create').length,1)
})

test('workspace round trip keeps the same map, captions and draft unless a different chat is selected',async t=>{
  const {c,document,type,field}=setup(t,undefined,{canvas:async ({sessionId})=>({
    blocks:[],reply:sessionId==='one'?'已记录':'## 结论\n\n- **页面** 使用 `root`\n\n```text\nroot\n  child\n```\n\n<img src=x>'
  })})
  document.body.insertAdjacentHTML('afterbegin','<div id="root"><div hidden data-chat-session-id="hidden"></div><div data-chat-session-id="old"></div></div>')
  type('用户需求是快速记录、保留原话。')
  await tick()
  const map=c.board.firstChild
  field.value='未发送的想法'
  field.dispatchEvent(new document.defaultView.Event('input'))
  const leave=()=>document.querySelector('#tide-switch').click()
  const back=async(id)=>{
    document.dispatchEvent(new document.defaultView.CustomEvent('meeting:open',{detail:{mode:'resume',sessionId:id}}))
    await tick()
  }
  leave()
  await back('one')
  assert.equal(c.chat.id,'one')
  assert.ok(map && c.board.firstChild===map)
  assert.equal(c.live.textContent,'用户需求是快速记录、保留原话。')
  assert.equal(field.value,'未发送的想法')
  leave()
  document.querySelector('[data-chat-session-id="old"]').dataset.chatSessionId='task'
  await back('task')
  assert.equal(c.chat.id,'task')
  assert.equal(c.reply.querySelector('h2').textContent,'结论')
  assert.equal(c.reply.querySelector('li strong').textContent,'页面')
  assert.equal(c.reply.querySelector('li code').textContent,'root')
  assert.equal(c.reply.querySelector('pre code').textContent,'root\n  child')
  assert.equal(c.reply.querySelector('img'),null)
  assert.equal(field.value,'')
  leave()
  document.querySelector('[data-chat-session-id="task"]').dataset.chatSessionId='one'
  await back('one')
  assert.equal(c.reply.textContent,'已记录')
  assert.equal(field.value,'未发送的想法')
})

test('meeting menu opens on demand and restores records without creating empty sessions',async t=>{
  const {document,c,calls}=setup(t)
  const toggle=document.querySelector('#meeting-toggle'), menu=document.querySelector('#meeting-list')
  document.addEventListener('meeting:catalog',e=>e.detail.meetings=[{id:'other',title:'另一场会议',updatedAt:1}])
  assert.equal(menu.hidden,true)
  toggle.click()
  assert.equal(menu.hidden,false)
  menu.querySelector('#meeting-items button').click()
  assert.equal(c.chat.id,'other')
  assert.equal(menu.hidden,true)
  toggle.click()
  menu.querySelector('#meeting-new').click()
  assert.equal(c.chat.id,undefined)
  assert.equal(menu.hidden,true)
  assert.deepEqual(calls,['canvas'])
})

test('meeting background, editable dispatch, switching and source binding after reopening',async t=>{
  const deliveries=[]
  const {c,document:d,type}=setup(t,undefined,{
    history:()=>({messages:[{role:'用户',text:'**海盐**，暂不做语音'}]}),
    brief:()=>({text:'暂不做语音'}),
    draft:p=>{assert.match(p.discussion,/取消 PDF/);return {text:'只做 Markdown'}},
    newChat:p=>{assert.equal(p.workspaceId,'w');return {sessionId:'B'}},
    dispatch:p=>deliveries.push([p.sessionId,p.text]),
  })
  const el=id=>d.getElementById('meeting-'+id)
  const open=detail=>d.dispatchEvent(new d.defaultView.CustomEvent('meeting:open',{detail}))
  d.addEventListener('meeting:catalog',e=>Object.assign(e.detail,{context:'海盐',workspaceId:'w'}))
  open({mode:'context',sessionId:'A'})
  await tick()
  assert.match(el('background').textContent,/暂不做语音/)
  el('task').click()
  assert.equal(el('editor').hidden,true)
  el('related').querySelector('button').click();await tick()
  assert.equal(el('related').querySelector('strong').textContent,'海盐')
  type('考虑增加导出，先讨论，别执行');await tick()
  type('只做 Markdown，取消 PDF');await tick()
  assert.equal(el('background').hidden,true)
  el('compose').click();await tick()
  assert.equal(el('query').value,'只做 Markdown')
  assert.deepEqual(deliveries,[])
  const edit=text=>{el('query').value=text;el('query').dispatchEvent(new d.defaultView.Event('input'))}
  edit('只回答海盐甲')
  el('current').click();el('current').click();await tick()
  el('compose').click();await tick()
  edit('只回答海盐乙')
  el('fresh').click();el('fresh').click();await tick()
  assert.deepEqual(deliveries,[['A','只回答海盐甲'],['B','只回答海盐乙']])
  open({mode:'new'})
  assert.equal(el('current').hidden,true)
  assert.equal(el('query').value,'')
  c.chats.clear()
  open({mode:'resume',sessionId:'one'})
  assert.equal(c.chat.parentId,'A')
  el('task').click()
  assert.equal(el('related').querySelectorAll(':scope > button').length,2)
})

test('empty or failed task never loses text or creates another target on unchanged retry',async t=>{
  let count=0
  const attempts=[]
  const {document:d}=setup(t,undefined,{
    newChat:()=>({sessionId:'B'+(++count)}),
    dispatch:p=>{attempts.push(p);throw Error('offline')},
  })
  const field=d.getElementById('meeting-query'), button=d.getElementById('meeting-fresh')
  d.getElementById('meeting-new').click()
  d.getElementById('meeting-task').click()
  d.getElementById('meeting-compose').click();await tick()
  assert.ok(button.disabled)
  field.value='一个任务'
  field.dispatchEvent(new d.defaultView.Event('input'))
  button.click();await tick()
  assert.equal(field.value,'一个任务')
  button.click();await tick()
  assert.equal(count,1)
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[0],attempts[1])
})

test('immediate restart keeps the preceding final result and next PCM in order',async t=>{
  const gate=Promise.withResolvers()
  let n=0
  const {c,sent,calls}=setup(t,async()=>++n===1?gate.promise:'第二段。')
  c.start({samples:new Float32Array(500)})
  const first=c.finish(c.run)
  await tick()
  c.start({samples:new Float32Array(1600)})
  const second=c.finish(c.run)
  assert.equal(calls.filter(k=>k==='start').length,1)
  gate.resolve('第一段。')
  await Promise.all([first,second])
  await tick()
  assert.deepEqual(sent,['第一段。','第二段。'])
  assert.equal(c.run,null)
})
