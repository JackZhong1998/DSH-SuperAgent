import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {TideOutlineController} from '../renderer/tide-outline.js'
import {parseMeeting} from '../voice-pipeline/recorder.mjs'
import {delegate} from '../voice-pipeline/plugin.mjs'

const html=readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8')
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function setup(t,handlers={}) {
  const dom=new JSDOM(html,{url:'https://localhost/'})
  const d=dom.window.document
  const log=[]
  let serial=0
  const request=async(op,p,signal,onText)=>{
    log.push([op,p])
    if (handlers[op]) return handlers[op](p,signal,onText)
    if(op==='understand') return parseMeeting(JSON.stringify(p.本次发言==='火锅'?{clean:'',paths:[]}:{
      clean:'会议纪要离线保存，只比较 Markdown 与纯文本，暂不支持图片。',
      title:'会议纪要',paths:[['纪要','保存','离线'],['纪要','范围','暂不支持图片']],
      research:{label:'Markdown 与纯文本',goal:'比较两种格式',requirements:'不联网',output:'两点差异'},
    }))
    if(op==='create') return {sessionId:'m'+(++serial)}
    if(op==='delegate') return {sessionId:'child'}
    if(op==='canvas') return {running:false}
    return {}
  }
  const c=new TideOutlineController({document:d,request,facilitate:true})
  const open=id=>d.dispatchEvent(new dom.window.CustomEvent('meeting:open',{detail:id?{mode:'resume',sessionId:id}:{mode:'new'}}))
  open()
  t.after(()=>{c.dispose();dom.window.close()})
  return {d,c,open,log}
}
test('raw captions survive filtering, typed confirmation and ASR final share one native delegation',async t=>{
  const {d,c,log}=setup(t)
  await c.submitText('火锅')
  assert.equal(c.board.hidden,true)
  assert.equal(log.length,1)
  await c.submitText('请调研 Markdown 与纯文本。旁边有人说火锅。')
  assert.match(c.live.textContent,/火锅/)
  assert.doesNotMatch(c.board.textContent,/火锅/)
  assert.match(c.board.textContent,/暂不支持图片/)
  assert.match(d.querySelector('#meeting-say').textContent,/要派发/)
  assert.equal(log.filter(([op])=>op==='delegate').length,0)
  const run={chat:c.chat,raw:'确认发送。',sent:0,through:0,committedThrough:0,typed:[]}
  c.commit(run,run.raw,run.raw.length)
  await c.chat.admission
  await c.submitText('确认发送')
  const items=log.filter(([op])=>op==='delegate')
  assert.equal(items.length,1)
  assert.match(items[0][1].text,/Markdown 与纯文本/)
  assert.doesNotMatch(items[0][1].text,/火锅/)
  assert.equal(c.chat.receipts[0].id,'child')
})
test('pending confirmation cannot cross meetings or dispatch after cancellation',async t=>{
  const {c,open,log}=setup(t)
  await c.send('请调研')
  open()
  await c.send('确定')
  open('m1')
  await c.send('取消。')
  await c.send('确认')
  assert.equal(log.filter(([op])=>op==='delegate').length,0)
})
test('manual edits for map, points and document survive remote repaint and fresh local restore',async t=>{
  const {d,c,open}=setup(t)
  await c.send('请调研')
  const blocks=[{type:'points',id:'p',title:'要点',body:'一'},{type:'document',id:'d',title:'文档',body:'原文'}]
  c.chat.blocks=blocks
  c.draw(c.chat)
  assert.equal(d.querySelector('dialog,.edit-block'),null)
  for(const [selector,value] of [['.branches li li span','手动修订'],['[data-type=points] li','手写要点'],['[data-type=document] p','手写文档']]){
    const target=d.querySelector(selector)
    const el=target.closest('[contenteditable]')
    el.focus()
    assert.equal(d.activeElement,el)
    target.textContent=value
    el.dispatchEvent(new d.defaultView.Event('input',{bubbles:true}))
    c.draw(c.chat)
    assert.equal(d.activeElement,el)
    el.blur()
    await tick()
  }
  open()
  c.chats.clear()
  open('m1')
  c.chat.blocks=blocks
  c.draw(c.chat)
  for(const s of ['手动修订','手写要点','手写文档']) assert.ok(c.board.textContent.includes(s))
})
test('confirmed task invokes fresh spawn with explicit comparison label and native parent delivery',async()=>{
  let spec
  const parent={id:'m'}
  const ctx={agents:{get:()=>parent},subagents:{getProvider:()=>true,startActivation:async s=>{spec=s;return {childId:'child',result:Promise.resolve()}}}}
  const result=await delegate(ctx,{sessionId:'m',label:'Markdown 与纯文本',text:'只比较两点'},new AbortController().signal)
  assert.equal(result.sessionId,'child')
  assert.equal(spec.parent,parent)
  assert.equal(spec.delivery,'parent')
  assert.equal(spec.provider,'spawn')
  assert.match(spec.prompt[0].text,/Markdown 与纯文本/)
})

test('requested output blocks replace automatic layout notes but retain user edits',async t=>{
  const {c}=setup(t)
  await c.send('请调研')
  await c.send('取消')
  c.chat.blocks=[{type:'points',id:'p',body:'要点',title:'左侧'},{type:'document',id:'d',body:'正文',title:'右侧'}]
  c.draw(c.chat)
  assert.deepEqual([...c.board.children].map(el=>el.dataset.type),['points','document'])
})

test('direct editing handles IME, Escape, preserving styles, and adding branches',async t=>{
  const {d,c}=setup(t)
  await c.send('请调研')
  const key=(el,key,opts={})=>el.dispatchEvent(new d.defaultView.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...opts}))
  const put=(el,text)=>{
    el.focus()
    el.textContent=text
    el.dispatchEvent(new d.defaultView.Event('input'))
  }
  const leaf=d.querySelector('.branches li li span')
  put(leaf,'新内容')
  key(leaf,'Enter',{isComposing:true})
  assert.equal(d.activeElement,leaf)
  key(leaf,'Escape')
  assert.equal(leaf.textContent,'离线')
  put(leaf,'本地保存')
  key(leaf,'Tab')
  assert.equal(d.activeElement.textContent,'新节点')
  put(d.activeElement,'Markdown')
  key(d.activeElement,'Enter')
  put(d.activeElement,'纯文本')
  d.activeElement.blur()
  assert.deepEqual(c.chat.overrides['@recording'].paths.slice(0,2),[['纪要','保存','本地保存','Markdown'],['纪要','保存','本地保存','纯文本']])
  c.chat.blocks=[{id:'d',type:'document',title:'文档',body:'## 范围\n**重点**\n原文'}]
  c.draw(c.chat)
  const editor=d.querySelector('article.writing')
  assert.equal(editor.querySelectorAll('[contenteditable]').length,0)
  editor.focus()
  const el=editor.querySelector('p:last-of-type')
  el.textContent='新增'
  const paragraph=d.createElement('p')
  paragraph.textContent='第二段'
  el.after(paragraph)
  const enter=new d.defaultView.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})
  editor.dispatchEvent(enter)
  assert.equal(enter.defaultPrevented,false)
  editor.dispatchEvent(new d.defaultView.Event('input'))
  editor.blur()
  assert.equal(c.chat.overrides.d.body,'## 范围\n**重点**\n新增\n第二段')
})

test('inline table cell changes preserve the header, separator and remaining cells',async t=>{
  const {d,c}=setup(t)
  await c.send('请调研')
  await c.send('取消')
  c.chat.blocks=[{type:'table',id:'table',title:'价格',body:'|项|价格|\n|---|---|\n|A|12|'}]
  c.draw(c.chat)
  const el=d.querySelector('td:last-child')
  el.focus()
  el.textContent='15'
  el.dispatchEvent(new d.defaultView.Event('input'))
  el.blur()
  assert.equal(c.chat.overrides.table.body,'|项|价格|\n|---|---|\n|A|15|')
})
test('partial caption is immediate, settled notes reuse one analysis before native send completes',async t=>{
  let release
  const text='整理要点，优先支持离线'
  const {c,log}=setup(t,{
    understand:()=>parseMeeting(JSON.stringify({clean:text,format:'points',paths:[0,['需求','本地保存','默认本地保存']]}),[['需求','离线使用']]),
    send:()=>new Promise(r=>release=r),
  })
  const run=c.run={chat:c.chat,abort:new AbortController(),sent:0,through:0,committedThrough:0,typed:[],revision:0}
  c.transcript({text:'',partial:'整理要点',revision:1},run)
  assert.match(c.live.textContent,/整理要点/)
  assert.equal(log.length,0)
  c.transcript({text,revision:2},run)
  await tick()
  assert.deepEqual(log.map(([op])=>op),['understand'])
  c.transcript({text,revision:2,semanticEnd:text.length},run)
  await tick()
  assert.match(c.board.textContent,/离线使用/)
  assert.equal(c.chat.notes.body,'离线使用\n默认本地保存')
  assert.equal(log.filter(([op])=>op==='understand').length,1)
  release()
  await c.chat.admission
  c.run=null
})
test('switching from points to map updates the root of reused paths and keeps document routing',async t=>{
  const {c}=setup(t,{understand:p=>parseMeeting(JSON.stringify({
    clean:p.本次发言,format:'map',title:'保存和搜索',paths:[0,['保存和搜索','标题搜索']],canvas:false,
  }),p.脑图)})
  c.chat.notes={id:'@recording',type:'points',title:'保存',body:'本地保存'}
  await c.send('改成脑图并补充标题搜索')
  assert.deepEqual(c.chat.notes.paths,[['保存和搜索','本地保存'],['保存和搜索','标题搜索']])
  assert.equal(parseMeeting('{"clean":"写成文档","paths":[],"canvas":"document"}').canvas,true)
})
test('short reply, rich reply, tasks and editable document share one meeting without losing edits',async t=>{
  const {d,c,open}=setup(t)
  const chat=c.chat
  chat.id='demo'
  const panel=d.getElementById('meeting-presentation')
  c.meeting.say(chat,'要继续吗？')
  assert.equal(panel.hidden,true)
  assert.ok(d.querySelector('#meeting-say > .speaker-face img[src="/tide-character.png"]'))
  c.meeting.say(chat,'## 两种记录方式\n\n|方案|优点|\n|---|---|\n|语音|快捷|\n\n> 推荐混合输入')
  assert.equal(panel.hidden,false)
  assert.equal(panel.querySelector('td').textContent,'语音')
  d.getElementById('meeting-task').click()
  assert.ok(panel.hidden)
  d.querySelector('.speaker-more').click()
  assert.ok(d.getElementById('meeting-panel').hidden)
  assert.equal(panel.querySelector('.speaker-edit'),null)
  assert.doesNotMatch(panel.querySelector('header').textContent,/放到画布编辑|继续编辑/)
  panel.querySelector('.speaker-close').click()
  chat.blocks=[{id:'doc',type:'document',title:'两种记录方式',body:'|方案|优点|\n|---|---|\n|语音|快捷|\n\n> 推荐混合输入'}]
  c.draw(chat)
  assert.ok(panel.hidden)
  const doc=c.board.querySelector('[data-type=document]')
  assert.equal(doc.querySelector('h2').textContent,'两种记录方式')
  const cell=doc.querySelector('td')
  const editor=doc.querySelector('article')
  assert.equal(doc.querySelectorAll('[contenteditable]').length,1)
  editor.focus()
  cell.textContent='口述'
  editor.dispatchEvent(new d.defaultView.Event('input'))
  doc.querySelector('.document-tools button:nth-last-child(2)').click()
  const p=doc.querySelector('blockquote')
  editor.focus()
  p.textContent='手动修改'
  editor.dispatchEvent(new d.defaultView.Event('input'))
  editor.blur()
  assert.match(doc.textContent,/已保存/)
  open()
  c.chats.clear()
  open('demo')
  assert.equal(c.board.querySelector('td').textContent,'口述')
  assert.equal(c.board.querySelector('blockquote').textContent,'手动修改')
  assert.match(c.board.firstChild.contentBlock.body,/\|---\|---\|/)
})
test('rich content resolves local image references and waits for consent on external images',async t=>{
  const {d,c}=setup(t)
  const chat=c.chat
  chat.id='pictures'
  d.addEventListener('meeting:image',e=>{e.detail.url=Promise.resolve('blob:fixture')})
  chat.images=[{attachmentId:'a',name:'示意图'}]
  chat.reply='![地图](https://example.com/map.png)\n\n![无效](javascript:noop)'
  c.speaker.update(chat)
  await tick()
  assert.equal(c.reply.querySelectorAll('img').length,1)
  assert.equal(c.reply.querySelector('img').src,'blob:fixture')
  c.reply.querySelector('.load-picture').click()
  assert.equal(c.reply.querySelector('img').src,'https://example.com/map.png')
  assert.equal(c.reply.querySelectorAll('img').length,2)
})
test('bar chart displays only valid values and reopening the reply leaves the board untouched',async t=>{
  const {d,c}=setup(t)
  c.chat.id='bars'
  c.meeting.say(c.chat,'## 会议用时\n\n```bars\n访谈|12\n讨论|24\n```')
  assert.equal(c.reply.querySelector('.bars i').style.width,'50%')
  d.querySelector('.speaker-close').click()
  d.querySelector('.speaker-more').click()
  assert.equal(d.querySelector('.speaker-edit'),null)
  assert.equal(c.board.children.length,0)
  c.meeting.say(c.chat,'```bars\n讨论|oops\n```')
  assert.ok(c.reply.querySelector('pre'))
})
test('one continuous editing host preserves selection across autosave and restores cross-paragraph replacement',async t=>{
  const {c,d,open}=setup(t)
  c.chat.id='continuous'
  c.chat.blocks=[{id:'doc',type:'document',title:'会议记录',body:'上午讨论计划\n下午确认结论\n- 整理纪要\n- 发送纪要'}]
  c.draw(c.chat)
  const editor=d.querySelector('article')
  editor.focus()
  assert.equal(c.board.querySelectorAll('[contenteditable]').length,1)
  const [first,second]=editor.querySelectorAll('p')
  const range=d.createRange()
  range.setStart(first.firstChild,2)
  range.setEnd(second.firstChild,2)
  range.deleteContents()
  first.append('统一',...second.childNodes)
  second.remove()
  d.getSelection().collapse(first.lastChild,2)
  editor.dispatchEvent(new d.defaultView.Event('input'))
  await new Promise(resolve=>setTimeout(resolve,520))
  c.draw(c.chat)
  assert.equal(d.activeElement,editor)
  assert.equal(d.getSelection().anchorNode,first.lastChild)
  assert.equal(d.getSelection().anchorOffset,2)
  assert.equal(c.chat.overrides.doc.body,'上午统一确认结论\n- 整理纪要\n- 发送纪要')
  open()
  c.chats.clear()
  open('continuous')
  assert.equal(c.board.querySelector('p').textContent,'上午统一确认结论')
  assert.equal(c.board.querySelectorAll('li').length,2)
})

test('one utterance creates editable components, checklist remains local and survives reopening',async t=>{
  const blocks=[
    {id:'map',title:'产品',type:'map',body:'笔记>语音\n笔记>文字'},
    {id:'flow',title:'路径',type:'flow',body:'打开\n口述 | 打字\n保存'},
    {id:'todo',title:'清单',type:'todo',body:'[ ] 设计入口\n[x] 审核需求'},
    {id:'doc',title:'背景',type:'document',body:'不丢原话。'},
  ]
  const {d,c,open,log}=setup(t,{understand:()=>parseMeeting(JSON.stringify({clean:'笔记',paths:[],blocks,say:'**先试试语音？**'}))})
  await c.submitText('整理语音笔记')
  assert.equal(c.live.textContent,'整理语音笔记')
  assert.equal(d.querySelectorAll('#tide-composer .live').length,1)
  assert.equal(d.querySelector('#meeting-say span').textContent,'先试试语音？')
  assert.equal(d.querySelector('#meeting-presentation').hidden,true)
  assert.equal(c.board.children.length,4)
  assert.equal(c.board.querySelectorAll('[data-type=flow] li>span').length,4)
  assert.equal(c.board.querySelectorAll('article[contenteditable]').length,1)
  c.board.querySelector('input').click()
  const node=c.board.querySelector('[data-type=flow] li>span')
  node.focus()
  node.textContent='启动'
  node.dispatchEvent(new d.defaultView.Event('input'))
  node.blur()
  open()
  c.chats.clear()
  open('m1')
  assert.equal(c.board.querySelectorAll('input:checked').length,2)
  assert.equal(c.board.querySelector('[data-type=flow] li>span').textContent,'启动')
  assert.equal(log.some(([op])=>['dispatch','delegate'].includes(op)),false)
})

test('task list follows dispatch and completion, report opens in the right panel without transcript pollution',async t=>{
  let phase='running'
  const result='## 调研结果\n比较两种方案'
  const {d,c}=setup(t,{history:()=>({phase,summary:phase==='done'?'首选纯文本':undefined,result:phase==='done'?result:undefined})})
  const el=id=>d.getElementById('meeting-'+id)
  await c.submitText('调研离线记录')
  el('task').click()
  assert.match(el('related').textContent,/未下发/)
  await c.submitText('确认发送')
  await tick()
  await c.handoff.refresh(c.chat)
  assert.match(el('related').textContent,/已下发 · 进行中/)
  phase='done'
  await c.handoff.refresh(c.chat)
  assert.match(el('related').textContent,/已完成/)
  assert.doesNotMatch(el('related').textContent,/比较两种方案/)
  el('related').querySelector('button').click()
  const section=el('related').querySelector('section')
  assert.equal(section.hidden,false)
  assert.match(section.textContent,/首选纯文本/)
  let target
  d.addEventListener('meeting:target',e=>{target=e.detail.sessionId})
  section.querySelector('button').click()
  assert.equal(target,'child')
  assert.equal(c.live.textContent,'调研离线记录\n确认发送')
})

for (const type of ['map','flow','document']) test(type+' suggestions wait for acceptance and persist across meetings',async t=>{
  const {c,d,open}=setup(t,{understand:p=>parseMeeting(JSON.stringify(p.本次发言==='建议'
    ?{clean:'建议',paths:[],suggestion:{id:'idea',anchor:'口述',text:'按句整理'}}
    :{clean:'记录',title:'记录',paths:type==='map'?[['记录','口述']]:[],blocks:type==='map'?[]:[{type,id:'idea',title:'记录',body:'口述\n打字'}]}))})
  await c.send('记录')
  await c.send('建议')
  assert.ok(d.querySelector('.idea-tip'))
  assert.doesNotMatch(JSON.stringify(c.meeting.blocks(c.chat)),/按句整理/)
  if (type==='flow') d.querySelector('.idea-tip button').click()
  else await c.send('采纳建议')
  open()
  c.chats.clear()
  open('m1')
  assert.match(c.board.textContent,/按句整理/)
  assert.equal(d.querySelector('.idea-tip'),null)
})
test('confirmed execution starts a native spawn with the requested deliverable',async()=>{
  let spec
  const ctx={agents:{get:()=>({})},subagents:{getProvider:()=>true,startActivation:async s=>{spec=s;return {childId:'child',result:Promise.resolve()}}}}
  const {research}=parseMeeting(JSON.stringify({clean:'执行',paths:[],tasks:[{kind:'execute',label:'文案',goal:'撰写',requirements:'简洁',output:'两条标语'}]}))
  await delegate(ctx,{sessionId:'m',...research},new AbortController().signal)
  assert.equal(spec.provider,'spawn')
  assert.match(spec.prompt[0].text,/执行 Agent.*[\s\S]*两条标语/)
  assert.doesNotMatch(spec.prompt[0].text,/仅做只读调研/)
})

test('only failed dispatch retries after parallel approval',async t=>{
  const tasks=['research','execute'].map(kind=>({kind,label:kind,goal:'写比较',requirements:'两项',output:'表格'}))
  let attempts=0
  const {c,log}=setup(t,{
    understand:()=>parseMeeting(JSON.stringify({clean:'并行下发',paths:[],tasks})),
    delegate:p=>{if(p.kind==='execute' && !attempts++)throw Error('offline');return {sessionId:p.kind}},
    history:p=>p.receiptOnly?{sessionId:null}:p.sessionId==='execute'?{phase:'blocked',gap:'缺少样本'}:{phase:'done',summary:'已比较两项',result:'报告'},
  })
  await c.send('分别调研和执行')
  assert.equal(log.filter(([op])=>op==='delegate').length,0)
  await c.send('确认发送')
  assert.equal(c.chat.receipts.length,1)
  await c.send('确认发送')
  assert.equal(c.chat.receipts.length,2)
  assert.equal(log.filter(([op,p])=>op==='delegate'&&p.kind==='research').length,1)
  await tick()
  await c.send('汇报任务进度')
  assert.match(c.chat.say,/缺少样本/)
  assert.ok(c.chat.say.indexOf('execute')<c.chat.say.indexOf('research'))
})
test('review follows up once and checks the new request',async()=>{
  const {supervise}=await import('../voice-pipeline/supervision.mjs')
  const ids=[],phases=[],sent=[]
  await supervise({kind:'execute'},{
    signal:new AbortController().signal,limit:1,
    read:async id=>{ids.push(id);return {phase:'done',result:'回复'}},
    judge:async()=>({decision:ids.length===1?'revise':'pass',gap:'补充第二点',summary:'结论'}),
    follow:async(id,text)=>sent.push({id,text}),publish:p=>phases.push(p.phase)
  })
  assert.deepEqual(phases,['reviewing','revising','reviewing','done'])
  assert.equal(sent.length,1)
  assert.equal(ids[1],sent[0].id)
  assert.match(sent[0].text,/补充第二点/)
})
test('keep assistant editing instructions out of suggested node labels',()=>{
  const data=parseMeeting(JSON.stringify({clean:'提建议',paths:[['记录','错误改写']],suggestion:{anchor:'口述',text:'补充“口述时保留原始语音”作为二级节点。'}}))
  assert.equal(data.suggestion.text,'口述时保留原始语音')
  assert.deepEqual(data.paths,[])
})

test('short replies browse both ways without saving transient status or mixing meetings',async t=>{
  const {d,c,open}=setup(t)
  const glass=d.querySelector('.reply-glass')
  const words=glass.querySelector('span')
  const key=key=>glass.dispatchEvent(new d.defaultView.KeyboardEvent('keydown',{key}))
  c.meeting.say(c.chat,'第一条')
  c.meeting.say(c.chat,'正在整理…')
  c.meeting.say(c.chat,'第二条')
  glass.dispatchEvent(new d.defaultView.WheelEvent('wheel',{deltaY:-10}))
  assert.equal(words.textContent,'第一条')
  key('ArrowDown')
  assert.equal(words.textContent,'第二条')
  open()
  c.meeting.say(c.chat,'新会议')
  key('ArrowUp')
  assert.equal(words.textContent,'新会议')
})

test('empty recording replaces greeting in one glass bubble, recording avatar stops capture',async t=>{
  const {d,c}=setup(t)
  const bubble=d.querySelector('#meeting-say .reply-glass')
  assert.equal(d.querySelector('#meeting-say').hidden,true)
  d.dispatchEvent(new d.defaultView.CustomEvent('tide:recording-start',{detail:{}}))
  assert.equal(bubble.querySelector('span').textContent,'你好，我在听。')
  c.status.textContent=c.text.empty
  await tick()
  assert.ok(bubble.querySelector('span').hidden)
  assert.equal(bubble.querySelector('.meeting-status').hidden,false)
  assert.equal(bubble.querySelector('.meeting-status').textContent,c.text.empty)
  c.status.textContent=''
  let stops=0
  d.addEventListener('tide:finish-recording',()=>stops++)
  const button=d.querySelector('#meeting-say .speaker-play')
  assert.equal(button.getAttribute('aria-label'),'停止录音')
  button.click()
  assert.equal(stops,1)
})

test('voice inspector correlates speech, captions, model and board without storing utterances',async t=>{
  const {d,c}=setup(t,{start:()=>({id:'local'}),understand:()=>({
    clean:'私人发言',say:'收到。',paths:[['目标','私人发言']],title:'目标',
    timings:[{name:'AI 理解',started:10,first:20,at:50}]
  })})
  c.start()
  const run=c.run
  await run.ready
  run.trace.origin=Date.now()-1500
  const events=[
    {serial:1,name:'人声检出',sample:1600,at:Date.now()-1400},
    {serial:2,name:'人声结束',sample:16000,at:Date.now()-300},
    {serial:3,name:'ASR 定稿',started:Date.now()-200,at:Date.now()-50},
    {serial:4,name:'语义判断',sample:16000,probability:.88,threshold:.7,at:Date.now()-40},
    {serial:5,name:'语义提交',offset:4,sample:16000,at:Date.now()-30}
  ]
  const snapshot={events,text:'私人发言',semanticEnd:4,revision:1}
  c.transcript(snapshot,run)
  c.transcript(snapshot,run)
  await c.chat.admission
  d.getElementById('meeting-toggle').click()
  d.getElementById('voice-inspect').click()
  const panel=d.getElementById('voice-details')
  assert.equal(run.trace.rows.filter(x=>x.name==='ASR 定稿').length,1)
  assert.equal(run.trace.rows.filter(x=>x.name==='字幕更新').length,1)
  for(const name of ['语义判断','88.0%','AI 理解首字','回复写入','想法更新']) assert.ok(panel.textContent.includes(name),name)
  assert.ok(!JSON.stringify(run.trace).includes('私人发言'))
  const select=panel.querySelector('tbody select')
  select.selectedIndex=2
  select.onchange()
  assert.match(panel.textContent,/误断句 1/)
  c.cancel()
})

test('streamed answer appears before completion without history fragments or duplicate narration',async t=>{
  const {understand}=await import('../voice-pipeline/recorder.mjs')
  let release
  const hold=new Promise(resolve=>{release=resolve})
  const ctx={agentDefaultModel:{currentSelection:()=>({provider:'test',model:'test'})},
    llm:{prepareCall:async()=>({async *stream(){
      yield {type:'text-delta',index:0,text:'先看字幕'}
      await hold
      yield {type:'text-delta',index:0,text:'延迟。'}
      yield {type:'finish',reason:{kind:'stop'}}
    }})}}
  let ready
  const first=new Promise(resolve=>{ready=resolve})
  const {c,d}=setup(t,{understand:(p,signal,onText)=>understand(ctx,p,signal,delta=>{
    onText(delta)
    ready()
  })})
  c.home.hidden=false
  const spoken=[]
  c.speaker.audio.announce=text=>spoken.push(text)
  const result=c.submitText('直接回答问题')
  await first
  assert.match(d.querySelector('#meeting-say').textContent,/先看字幕/)
  assert.ok(!c.chat.shortReplies.includes('先看字幕'))
  assert.ok(!spoken.includes('先看字幕'))
  release()
  await result
  assert.equal(c.chat.say,'先看字幕延迟。')
  assert.deepEqual(c.chat.shortReplies,['先看字幕延迟。'])
  assert.equal(spoken.filter(s=>s==='先看字幕延迟。').length,1)
})

test('a newer settled thought supersedes a slow speculative note without an extra microphone event',async t=>{
  let release
  const first=new Promise(resolve=>{release=resolve})
  const {c}=setup(t,{understand:async p=>{
    const text=p.本次发言
    if (text==='我想做一个产品') await first
    return {title:'产品',clean:text,paths:[['产品',text]]}
  }})
  const run=c.run={chat:c.chat,abort:new AbortController(),typed:[],raw:'',sent:0}
  c.meeting.anticipate(run,'我想做一个产品')
  c.meeting.anticipate(run,'我想做一个产品帮助大学生')
  release()
  await tick()
  assert.equal(c.chat.forecast.text,'我想做一个产品帮助大学生')
  assert.match(c.board.textContent,/帮助大学生/)
  assert.equal(c.chat.notes,undefined)
  c.cancel()
})

test('preset task uses a dedicated native runtime and correlates the reviewed request',async t=>{
  const {d,c,log}=setup(t,{newChat:()=>({sessionId:'target'}),history:()=>({phase:'done',summary:'可直接导出'})})
  await c.send('调研导出')
  d.getElementById('meeting-task').click()
  const select=d.querySelector('#meeting-related select')
  select.value='cordis'
  select.onchange()
  await c.send('确认发送')
  await tick()
  assert.equal(log.find(([op])=>op==='newChat')[1].agentPreset,'cordis')
  const payload=log.find(([op])=>op==='dispatch')[1]
  assert.equal(payload.parentId,c.chat.id)
  assert.equal(payload.requestId,c.chat.receipts[0].taskId)
  assert.match(payload.text,/只读/)
  await c.send('第一项任务进度怎么样')
  assert.match(c.chat.say,/可直接导出/)
})

test('batch probes never create a session or execute tasks',async t=>{
  const {d,log}=setup(t)
  d.getElementById('meeting-eval').click()
  const dialog=d.getElementById('meeting-evaluation')
  await dialog.querySelector('button').onclick()
  assert.equal(dialog.querySelectorAll('details').length,17)
  assert.equal(log.filter(([op])=>op==='understand').length,12)
  assert.ok(!log.some(([op])=>['delegate','newChat','create','send','dispatch'].includes(op)))
})

test('explicit target in another project keeps its own runtime and receives one request',async t=>{
  const {d,c,log}=setup(t)
  d.addEventListener('meeting:catalog',e=>{
    e.detail.projects=[{id:'p2',title:'项目二'}]
    e.detail.conversations=[{id:'old',title:'旧对话',project:'p2'}]
  })
  const el=id=>d.getElementById('meeting-'+id)
  el('task').click()
  el('compose').click()
  await tick()
  el('project').value='p2'
  el('project').onchange()
  el('target').value='old'
  el('target').onchange()
  assert.equal(el('preset').disabled,true)
  el('query').value='请写一份提纲'
  el('query').dispatchEvent(new d.defaultView.Event('input'))
  el('fresh').click()
  await tick()
  assert.equal(log.filter(([op])=>op==='newChat').length,0)
  assert.equal(log.find(([op])=>op==='dispatch')[1].sessionId,'old')
  assert.equal(c.chat.receipts.length,1)
})

test('audio replay enters the actual meeting controller and requires a pre-stop board update',async t=>{
  const {replaySpeech}=await import('../renderer/tide-outline.js')
  const text='法国演员参加见面会。'
  let frames=0
  const {c,d,log}=setup(t,{
    start:()=>({id:'probe'}),
    audio:()=>{
      frames++
      if(frames!==2) return {}
      return {text,revision:1,semanticEnd:text.length,events:[{serial:1,name:'人声检出',sample:320},{serial:2,name:'人声结束',sample:1280},
        {serial:3,name:'语义提交',sample:1280,offset:text.length}]}
    },
    understand:()=>parseMeeting(JSON.stringify({clean:text,title:'电影',paths:[['电影','法国演员','出席见面会']]})),
    finish:()=>({text,typedThrough:0})
  })
  const view=d.defaultView
  view.fetch=async url=>{
    assert.equal(url,'/tide-voice/sample')
    return new Response(new Uint8Array([0]),{headers:{'content-type':'audio/wav'}})
  }
  view.OfflineAudioContext=class {
    async decodeAudioData(){return {getChannelData:()=>new Float32Array(1600)}}
  }
  const initial=c.chat
  let result
  await replaySpeech(c,message=>{result=message},false,text)
  assert.notEqual(initial,c.chat)
  assert.match(result,/通过 · 字错率 0.0%.*停录前更新成功/)
  for(const name of ['首个有效字','末字稳定','画布首次符合']) {
    assert.ok(c.traces[0].rows.some(r=>r.name===name && r.elapsed>=0),name)
  }
  assert.match(c.board.textContent,/法国演员/)
  assert.equal(frames,Math.ceil((1600+32000)/1280))
  assert.deepEqual(log.filter(([op])=>['send','finish','delegate'].includes(op)).map(([op])=>op),['send','finish'])
  assert.equal(c.run,null)
})

test('correction edits the last point without changing the original transcript or dispatching',async t=>{
  const {c,log}=setup(t,{understand:()=>parseMeeting(JSON.stringify({clean:'旅行笔记',title:'旅行',paths:[['旅行','支持照片'],['旅行','支持地图']],format:'points'}))})
  await c.send('我想做旅行笔记，支持照片和地图')
  await c.send('刚刚说错了，改成支持离线缓存')
  assert.equal(c.chat.notes.body,'支持照片\n支持离线缓存')
  await c.send('刚刚说的那点删掉')
  assert.equal(c.chat.notes.body,'支持照片')
  assert.match(c.live.textContent,/照片和地图/)
  assert.equal(log.filter(([op])=>op==='understand').length,1)
})

test('reviewable task includes only selected board context and respects edits before dispatch',async t=>{
  const {d,c,log}=setup(t,{understand:()=>parseMeeting(JSON.stringify({clean:'参考脑图制作插件',paths:[],tasks:[{
    label:'插件',kind:'execute',goal:'实现插件',requirements:'读取画布',output:'插件',sourceIds:['map','unknown']
  }]}))})
  c.chat.ideas=[{id:'map',title:'导出',type:'map',paths:[['导出','仅离线']]},{id:'other',title:'无关',type:'points',body:'不要带上'}]
  await c.send('参考脑图制作插件')
  d.getElementById('meeting-task').click()
  const editor=d.querySelector('.task-spec textarea')
  assert.match(editor.value,/仅离线/)
  assert.doesNotMatch(editor.value,/不要带上/)
  editor.value+='\n必须支持 Markdown'
  editor.oninput()
  await c.send('确认发送')
  assert.match(log.find(([op])=>op==='delegate')[1].text,/必须支持 Markdown/)
})

test('spoken progress targets the matching editing task without distracting from the board',async t=>{
  const {c,log}=setup(t)
  c.chat.receipts=[{label:'执行 · 视频剪辑',phase:'done',summary:'剪辑完成'},{label:'调研 · 照片',phase:'done',summary:'照片完成'}]
  await c.send('帮我看看视频剪辑的怎么样了')
  assert.match(c.chat.say,/剪辑完成/)
  assert.doesNotMatch(c.chat.say,/照片完成/)
  assert.ok(!log.some(([op])=>op==='understand'))
})

test('park an aside, reopen another topic, return to edited board and draft without accidental approval',async t=>{
  const {c,d,log,open}=setup(t)
  await c.send('请调研离线保存')
  const draft=c.chat.pending.requestId
  const board=c.board.textContent
  c.board.firstChild.scrollTop=47
  await c.send('先记一下，周五看场地')
  assert.equal(c.board.textContent,board)
  assert.equal(c.chat.pending.requestId,draft)
  assert.equal(d.querySelectorAll('#meeting-topics button').length,2)
  await c.send('切换到周五')
  assert.match(c.board.textContent,/周五看场地/)
  assert.ok(!c.chat.pending)
  await c.send('确认发送')
  assert.ok(!log.some(([op])=>op==='delegate'))
  c.chats.clear()
  open('m1')
  await c.send('回到刚才的话题')
  assert.equal(c.board.textContent,board)
  assert.equal(c.board.firstChild.scrollTop,47)
  assert.equal(c.chat.pending.requestId,draft)
  assert.ok(!c.chat.clean.join('').includes('场地'))
  await c.send('确认发送')
  assert.equal(log.filter(([op])=>op==='delegate').length,1)
})
test('separate topics do not feed the previous board into the next understanding call',async t=>{
  const {c,log}=setup(t,{understand:p=>({clean:p.本次发言,paths:[['主题',p.本次发言]],title:'主题',format:'points',say:''})})
  await c.send('录音原型')
  await c.send('换个话题，周末计划')
  await c.send('公园散步')
  const input=log.filter(([op])=>op==='understand').at(-1)[1]
  assert.match(input.之前的发言,/周末计划/)
  assert.doesNotMatch(JSON.stringify(input),/录音原型/)
  await c.send('回到刚才')
  assert.match(c.board.textContent,/录音原型/)
  assert.doesNotMatch(c.board.textContent,/公园/)
})
test('silence, low-frequency acknowledgment, requested advice and decisions',async t=>{
  const {c,log}=setup(t,{understand:p=>({clean:p.本次发言,paths:[],say:'收到。',responseMode:'ack'})})
  const spoken=[]
  c.speaker.audio.announce=s=>spoken.push(s)
  await c.send('我想想')
  assert.equal(log.length,0)
  await c.send('今天有一点累')
  assert.equal(c.chat.intervention,'ack')
  await c.send('有点困')
  assert.equal(c.chat.intervention,'quiet')
  assert.deepEqual(spoken,['收到。'])
  const {intervention}=await import('../renderer/tide-meeting.js')
  const chat={lastAdvice:Date.now()}
  assert.equal(intervention({suggestion:{}},'继续补充',chat),'quiet')
  assert.equal(intervention({suggestion:{}},'给我建议',chat),'advice')
  assert.equal(intervention({research:{}},'帮我查一下',chat),'decision')
})
test('edited criteria reach the worker, completed reviews stay in the list with evidence',async t=>{
  const {d,c,log}=setup(t,{history:()=>({phase:'done',round:1,summary:'已完成比较',checks:[{met:true,evidence:'纯文本更简单'}]})})
  await c.send('请调研')
  d.getElementById('meeting-task').click()
  const field=d.querySelector('#meeting-related .meeting-criteria')
  field.value='列出简单的格式'
  field.oninput()
  await c.send('确认发送')
  await tick()
  await c.handoff.refresh(c.chat)
  assert.deepEqual(log.find(([op])=>op==='delegate')[1].criteria,['列出简单的格式'])
  assert.match(d.getElementById('meeting-related').textContent,/第 1 次补交.*列出简单的格式.*纯文本更简单/s)
})
test('acceptance requires a complete checklist and citations from the delivered result',async()=>{
  const {reviewResult,taskCriteria}=await import('../voice-pipeline/supervision.mjs')
  const criteria=['含两个选项','给出推荐']
  assert.match(taskCriteria({text:'比较',criteria}).text,/2. 给出推荐/)
  const result='选项甲与乙，推荐甲'
  const value={decision:'pass',summary:'符合',checks:[{met:true,evidence:'甲与乙'},{met:true,evidence:'推荐甲'}]}
  assert.equal(reviewResult(value,criteria,result).decision,'pass')
  assert.equal(reviewResult(value,criteria,'自称完成').decision,'blocked')
  assert.equal(reviewResult({...value,checks:[]},criteria,result).decision,'blocked')
  value.checks[1]={met:false,gap:'缺少推荐'}
  assert.equal(reviewResult(value,criteria,result).decision,'blocked')
  assert.equal(reviewResult({...value,decision:'revise'},criteria,result).gap,'2. 缺少推荐')
})
test('repair limit prevents repeated dispatch and retains the unresolved gap',async()=>{
  const {supervise}=await import('../voice-pipeline/supervision.mjs')
  const sent=[],updates=[]
  await supervise({criteria:['两份']},{limit:1,signal:new AbortController().signal,
    read:async()=>({phase:'done',result:'一份'}),judge:async()=>({decision:'revise',gap:'缺一份',checks:[{met:false,gap:'缺一份'}]}),
    follow:async(id,msg)=>sent.push(msg),publish:v=>updates.push(v)})
  assert.equal(sent.length,1)
  assert.equal(updates.at(-1).phase,'blocked')
  assert.equal(updates.at(-1).checks[0].gap,'缺一份')
})
test('topic projection filters remote tool edits and replies sharing a block id',async()=>{
  const {snapshot}=await import('../voice-pipeline/canvas.mjs')
  const events=['a','b'].flatMap(id=>[
    {type:'user/message',data:{source:{rpcId:id},content:[{type:'text',text:'【开个会】'+id}]}},
    {type:'tool/result',data:{message:{},meta:{tideCanvas:[{id:'same',type:'points',body:id}]}}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:id}]}}}
  ])
  const session={}
  for(const include of [true,false,true]) {
    const view=snapshot(session,events,0,{include,ids:['b']})
    assert.equal(view.reply,include?'b':'a')
    assert.equal(view.blocks[0].body,view.reply)
  }
})

test('an aside in one utterance stays out of the main idea and view commands keep working',async t=>{
  const {c,log}=setup(t,{understand:p=>({clean:p.本次发言,paths:[['主题',p.本次发言]],format:'points',title:'主题',say:''})})
  await c.send('要支持导出，顺便记一下，明天买咖啡')
  assert.equal(c.chat.topics[0].title,'明天买咖啡')
  assert.equal(c.chat.clean[0],'要支持导出')
  await c.send('切换到思维导图')
  assert.equal(log.filter(([op])=>op==='understand').at(-1)[1].本次发言,'切换到思维导图')
})

test('host correlates a failed delivery, one repair and its cited result across session history',async t=>{
  const {supervision}=await import('../voice-pipeline/supervision.mjs')
  const events=[],parent=[],repairs=[]
  const deliver=(rpcId,text)=>events.push(
    {type:'user/message',data:{source:{rpcId}}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text}]}}},
    {type:'turn/end',data:{reason:{kind:'completed'}}})
  deliver('first','标题一')
  let finish,dispose
  const done=new Promise(resolve=>{finish=resolve})
  const ctx={
    effect:f=>{dispose=f()},
    sessions:{get:id=>id==='parent'?{append(type,data){parent.push({type,data});if(data.phase==='done'||data.phase==='blocked')finish(data)}}:null},
    agents:{get:()=>null},
    sessionQuery:{observeSession:async id=>({events:id==='parent'?parent:events,header:{origin:'user'},[Symbol.dispose](){}})},
    sessionController:{prompt:async p=>{repairs.push(p);deliver(p.requestId,'标题一、标题二')}},
    agentDefaultModel:{currentSelection:()=>({provider:'test',model:'test'})},
    llm:{prepareCall:async()=>({async *stream(){
      const value=repairs.length?{decision:'pass',summary:'两个标题',checks:[{met:true,evidence:'标题一、标题二'}]}:
        {decision:'revise',summary:'一个标题',checks:[{met:false,gap:'缺第二条'}]}
      yield {type:'text-delta',index:0,text:JSON.stringify(value)}
      yield {type:'finish',reason:{kind:'stop'}}
    }})}
  }
  const host=supervision(ctx)
  t.after(()=>dispose())
  const task={parentId:'parent',sessionId:'agent',id:'order',targetRequest:'first',text:'写标题',criteria:['两条']}
  host.start(task)
  host.start(task)
  const result=await done
  assert.equal(result.phase,'done')
  assert.equal(result.round,1)
  assert.equal(repairs.length,1)
  assert.match(repairs[0].content[0].text,/缺第二条/)
  assert.equal(result.checks[0].evidence,'标题一、标题二')
  assert.equal(result.requestId,repairs[0].requestId)
  deliver('other','无关的后续对话')
  await dispose()
  const restarted=supervision(ctx)
  const restored=await restarted.status({...task,taskId:'order'},new AbortController().signal)
  assert.equal(restored.result,'标题一、标题二')
})
test('nested interruptions unwind in order and keep the unsent input in its original topic',async t=>{
  const {c}=setup(t)
  await c.send('请调研')
  c.chat.draft='未提交原文'
  c.chat.files=['/tmp/original']
  await c.send('换个话题，周五行程')
  assert.ok(!c.chat.files)
  await c.send('另开一个话题，周四晚餐')
  await c.send('回到刚才')
  assert.match(c.board.textContent,/周五行程/)
  await c.send('回到刚才')
  assert.equal(c.chat.draft,'未提交原文')
  assert.deepEqual(c.chat.files,['/tmp/original'])
  assert.equal(c.chat.topicIndex,0)
})

test('repeated task polls keep only the current checks even when the headline is unchanged',async t=>{
  let phase='revising'
  const {c,d}=setup(t,{history:()=>({phase,round:1,gap:'检查交付',checks:[{met:false,gap:'缺少标题'}]})})
  await c.send('请调研')
  d.getElementById('meeting-task').click()
  await c.send('确认发送')
  await tick()
  for(let i=0;i<3;i++) await c.handoff.refresh(c.chat)
  const count=()=>d.querySelectorAll('#meeting-related .meeting-check').length
  assert.equal(count(),2)
  phase='reviewing'
  await c.handoff.refresh(c.chat)
  assert.equal(count(),2)
})
test('judge retries a transient failure without dispatching a second worker',async()=>{
  const {assess}=await import('../voice-pipeline/supervision.mjs')
  let calls=0
  const ctx={sessions:new Map(),agentDefaultModel:{currentSelection:()=>({provider:'test',model:'test'})},
    llm:{prepareCall:async()=>({async *stream(){
      if(!calls++)throw Error('timeout')
      yield {type:'text-delta',index:0,text:JSON.stringify({decision:'pass',summary:'两条齐全',checks:[{met:true,evidence:'甲乙'}]})}
      yield {type:'finish',reason:{kind:'stop'}}
    }})}}
  const r=await assess(ctx,{criteria:['两条']},'甲乙',new AbortController().signal)
  assert.equal(r.decision,'pass')
  assert.equal(calls,2)
})
test('review evidence comes from the indicated delivery line, never from task instructions',async()=>{
  const {reviewResult}=await import('../voice-pipeline/supervision.mjs')
  const value={decision:'pass',summary:'完整',checks:[{met:true,line:2}]}
  assert.equal(reviewResult(value,['第二句'],'甲\n乙').checks[0].evidence,'乙')
  assert.equal(reviewResult(value,['第二句'],'仅有甲').decision,'blocked')
})

test('explicit delegation goes directly to the native agent with no form confirmation and syncs one receipt',async t=>{
  const {c,log}=setup(t,{canvas:()=>({blocks:[],tasks:[{taskId:'t',id:'runtime',label:'写提示语'}]})})
  await c.send('请派一个 Agent 写两条提示语')
  await c.poll()
  await c.poll()
  assert.match(log.find(([op])=>op==='send')[1].text,/tide_dispatch/)
  assert.equal(log.some(([op])=>['understand','dispatch','delegate'].includes(op)),false)
  assert.equal(c.chat.receipts.length,1)
  assert.ok(!c.chat.pending)
})

test('task headline keeps a short status and reserves evidence for the report',async t=>{
  const {c,d}=setup(t)
  c.chat.id='task-report'
  const summary='两条提示语均明确表达离线保存成功，字数在10以内且附核对说明'
  c.chat.receipts=[{label:'撰写离线保存成功提示语',phase:'done',summary}]
  await c.send('汇报任务进度')
  const line=d.querySelector('#meeting-say')
  assert.equal(line.querySelector('.reply-glass>span').textContent,'撰写离线保存成功提示语 · 已完成')
  assert.equal(c.reply.textContent.split(summary).length,2)
  d.querySelector('.speaker-close').click()
  assert.equal(line.querySelector('.speaker-more').textContent,'查看汇报')
  line.querySelector('.speaker-more').click()
  assert.equal(d.querySelector('.speaker-edit'),null)
  assert.doesNotMatch(d.querySelector('#meeting-presentation header').textContent,/放到画布编辑|继续编辑/)
  d.querySelector('.speaker-close').click()
  c.status.textContent='会话暂不可用'
  await tick()
  assert.equal(line.querySelector('.speaker-more').hidden,false)
  assert.equal(line.querySelector('.reply-glass>span').hidden,false)
  assert.equal(d.querySelector('.report-sync').hidden,false)
  line.querySelector('.speaker-more').click()
  assert.equal(d.querySelector('#meeting-presentation').hidden,false)
})

test('explanation streams into native history and opens the final page, retaining controls across reload',async t=>{
  const result='模拟预测\n\n```html\n<!doctype html><html><body><button onclick="this.textContent=1">预测</button></body></html>\n```'
  let phase='running'
  const {d,c,log,open}=setup(t,{history:()=>({phase,result})})
  await c.send('AI 大模型是什么？用互动页面介绍。')
  await tick()
  assert.equal(log.filter(([op])=>op==='send').length,1)
  assert.equal(log.some(([op])=>op==='delegate'||op==='understand'),false)
  assert.match(log.find(([op])=>op==='send')[1].text,/【问答】/)
  assert.equal(c.chat.receipts[0].kind,'answer')
  assert.equal(d.querySelector('.answer-frame'),null)
  phase='done'
  await c.handoff.refresh(c.chat)
  const frame=d.querySelector('.answer-frame')
  assert.equal(frame.getAttribute('sandbox'),'allow-scripts')
  assert.match(frame.srcdoc,/default-src 'none'/)
  assert.match(frame.srcdoc,/预测/)
  assert.equal(d.getElementById('meeting-presentation').hidden,false)
  d.querySelector('.speaker-expand').click()
  assert.ok(d.getElementById('meeting-presentation').hasAttribute('data-wide'))
  c.chats.clear()
  open('m1')
  await tick()
  assert.ok(d.querySelector('.answer-frame'))
  d.querySelector('#meeting-task').click()
  await tick()
  const preview=[...d.querySelectorAll('#meeting-related button')].find(b=>b.textContent==='打开互动页面')
  assert.ok(preview)
  preview.click()
  assert.equal(d.getElementById('meeting-presentation').hidden,false)
})

test('an answer finishing in another topic never replaces the current board',async t=>{
  let phase='running'
  const {c,d}=setup(t,{history:()=>({phase,result:'## 上个话题的答案\n正文'})})
  await c.send('什么是语言模型？')
  await tick()
  await c.send('换个话题，周五看场地')
  phase='done'
  await c.handoff.refresh(c.chat)
  assert.equal(d.getElementById('meeting-presentation').hidden,true)
  assert.match(c.board.textContent,/周五看场地/)
})

test('examples and snippets do not become executable documents',async()=>{
  const {standalonePage}=await import('../renderer/tide-speaker.js')
  assert.equal(standalonePage('```html\n<script>test()</script>\n```'),undefined)
  assert.equal(standalonePage('文字<html><body>非交付</body></html>'),undefined)
})

test('an answer completed behind the task list opens once after closing it',async t=>{
  let phase='running'
  const {c,d}=setup(t,{history:()=>({phase,result:'讲解正文'})})
  await c.send('什么是语义识别？')
  await tick()
  d.querySelector('#meeting-task').click()
  await tick()
  phase='done'
  await c.handoff.refresh(c.chat)
  const panel=d.querySelector('#meeting-presentation')
  assert.equal(panel.hidden,true)
  c.meeting.say(c.chat,'已完成 1 / 2 项',false)
  c.handoff.close()
  await c.handoff.refresh(c.chat)
  assert.equal(panel.hidden,false)
  assert.match(panel.textContent,/讲解正文/)
  panel.querySelector('.speaker-close').click()
  await c.handoff.refresh(c.chat)
  assert.equal(panel.hidden,true)
})

test('completed execution renders a separately presented HTML page',async t=>{
  const page='<html><body>验收示例</body></html>'
  const {c,d}=setup(t,{history:()=>({phase:'done',page,result:'已交付页面'})})
  await c.send('火锅')
  c.chat.receipts=[{id:'child',kind:'execute',label:'执行 · 交互示例',phase:'running'}]
  await c.handoff.refresh(c.chat)
  assert.match(d.querySelector('.answer-frame').srcdoc,/验收示例/)
})

test('typed feedback revises the current answer and never becomes a listening acknowledgement',async t=>{
  let result='示例讲解\n\n```html\n<html><body>第一版</body></html>\n```'
  const {c,d,log}=setup(t,{history:()=>({phase:'done',result})})
  await c.submitText('AI 大模型是什么？')
  await tick()
  await c.handoff.refresh(c.chat)
  result='第二版，具体讲解预测的原理。'
  await c.submitText('太浅显了')
  await tick()
  const sent=log.filter(([op])=>op==='send')
  assert.equal(sent.length,2)
  const payload=JSON.parse(sent[1][1].text.slice(4))
  assert.equal(payload.followUp.question,'AI 大模型是什么？')
  assert.equal(payload.followUp.answer,'示例讲解')
  assert.equal(payload.followUp.interactive,true)
  assert.equal(payload.question,'太浅显了')
  await c.handoff.refresh(c.chat)
  assert.match(d.querySelector('#meeting-presentation').textContent,/第二版/)
  assert.doesNotMatch(d.querySelector('#meeting-say').textContent,/我在听/)
  assert.equal(log.some(([op])=>op==='understand'||op==='delegate'),false)
})

test('feedback without a subject requests context and stale microphone text is discarded',async t=>{
  const {c,d,log}=setup(t)
  c.meeting.say(c.chat,'嗯，我在听。',false)
  const words=d.querySelector('#meeting-say span')
  assert.equal(words.textContent,'')
  await c.submitText('太浅显了')
  assert.match(words.textContent,/哪部分/)
  assert.equal(log.length,0)
})

test('stopping recording clears the greeting even if the next response is an ack',async t=>{
  const {c,d}=setup(t,{start:()=>({id:'voice'}),finish:()=>({text:''}),understand:p=>({clean:p.本次发言,paths:[],say:'嗯，我在听。',responseMode:'ack'})})
  const event=name=>d.dispatchEvent(new d.defaultView.CustomEvent('tide:recording-'+name))
  event('start')
  const words=d.querySelector('#meeting-say span')
  assert.match(words.textContent,/我在听/)
  event('stop')
  await tick()
  assert.doesNotMatch(words.textContent,/我在听/)
  await c.submitText('今天有一点累')
  assert.equal(words.textContent,'收到。')
  assert.equal(d.querySelector('#meeting-say').hasAttribute('data-listening'),false)
})

test('semantic feedback can revise an answer outside the fast phrase match',async t=>{
  const {c,log}=setup(t,{understand:p=>parseMeeting(JSON.stringify({clean:p.本次发言,paths:[],canvas:'followup'})),history:()=>({phase:'done',result:'模型会预测下一个词。'})})
  await c.submitText('什么是语言模型？')
  await tick()
  await c.handoff.refresh(c.chat)
  await c.submitText('这一版少了训练阶段的细节')
  await tick()
  await c.handoff.refresh(c.chat)
  await c.submitText('再具体一点')
  const asks=log.filter(([op])=>op==='send').map(([,p])=>JSON.parse(p.text.slice(4)))
  assert.equal(asks.length,3)
  assert.equal(asks[1].followUp.answer,'模型会预测下一个词。')
  assert.equal(asks[2].followUp.question,'什么是语言模型？')
})

test('keeps the live iframe until a follow-up has actually finished',async t=>{
  let phase='done',result='<html><body>第一版</body></html>'
  const {c,d}=setup(t,{history:()=>({phase,result})})
  await c.submitText('什么是概率？')
  await tick()
  await c.handoff.refresh(c.chat)
  const first=d.querySelector('.answer-frame')
  assert.ok(first)
  phase='running'
  await c.submitText('太浅显了')
  await tick()
  assert.equal(d.querySelector('.answer-frame'),first)
  assert.equal(d.querySelector('#meeting-presentation').hidden,false)
  assert.match(d.querySelector('#meeting-say span').textContent,/正在更新讲解/)
  phase='done'
  result='<html><body>深入版</body></html>'
  await c.handoff.refresh(c.chat)
  assert.match(d.querySelector('.answer-frame').srcdoc,/深入版/)
})

test('a final answer in the native session supersedes a stale running receipt for that request only',async t=>{
  const {c,d}=setup(t,{history:()=>({phase:'running'})})
  await c.send('什么是大型语言模型？')
  await tick()
  c.chat.completedAnswer={requestId:'different',result:'不可展示'}
  await c.handoff.refresh(c.chat)
  assert.equal(c.chat.receipts[0].phase,'running')
  c.chat.completedAnswer={requestId:c.chat.activeAnswer,result:'<html><body>深度讲解</body></html>'}
  await c.handoff.refresh(c.chat)
  assert.match(d.querySelector('.answer-frame').srcdoc,/深度讲解/)
  assert.equal(c.chat.receipts[0].phase,'done')
})

test('讲一下 speaks the current page without re-running the model or resetting the iframe',async t=>{
  const {c,d,log}=setup(t)
  const page='<html><body><style>.abc{}</style><p>随着温度升高，候选词的概率分布变得更平缓。</p><script>secret()</script></body></html>'
  c.speaker.present(c.chat,page,'互动讲解已就绪','调参实验')
  const frame=d.querySelector('.answer-frame')
  let script
  c.speaker.audio.read=text=>{script=text}
  await c.submitText('讲一下。')
  assert.match(script,/温度升高/)
  assert.doesNotMatch(script,/secret|abc|html/)
  assert.equal(d.querySelector('.answer-frame'),frame)
  assert.equal(log.length,0)
})

test('queue, real wait and deferred voice request track one answer without resubmitting',async t=>{
  let phase='queued'
  const {c,d,log}=setup(t,{history:()=>({phase,result:'这是完成后的结果。'})})
  const words=d.querySelector('#meeting-say span')
  let script
  c.speaker.audio.read=text=>{script=text}
  await c.submitText('讲一下语言模型')
  await tick()
  await c.handoff.refresh(c.chat)
  assert.match(words.textContent,/已提交.*排队/)
  c.chat.progress.started-=61000
  phase='running'
  await c.handoff.refresh(c.chat)
  assert.match(words.textContent,/已等待 1 分钟/)
  await c.submitText('讲一下')
  assert.match(words.textContent,/完成后我会讲/)
  phase='done'
  await c.handoff.refresh(c.chat)
  assert.match(script,/完成后的结果/)
  assert.equal(log.filter(([op])=>op==='send').length,1)
  assert.doesNotMatch(words.textContent,/等待/)
})

test('native delegation only claims dispatch after its own tool receipt',async()=>{
  const {progressText}=await import('../renderer/tide-speaker.js')
  const chat={say:'正在派发…',progress:{kind:'dispatch',id:'x',message:'正在派发…',started:0,accepted:true},receipts:[{dispatchId:'other',phase:'done'}]}
  assert.match(progressText(chat,10),/等待派发确认/)
  chat.receipts.push({dispatchId:'x',phase:'running'})
  assert.match(progressText(chat,65000),/已派发.*等待结果.*1 分钟/)
  chat.receipts[1].phase='reviewing'
  assert.match(progressText(chat),/正在验收/)
  chat.receipts[1].phase='done'
  assert.match(progressText(chat),/已完成/)
})

test('dispatch voice acknowledgement is emitted once for the corresponding native tool receipt',async t=>{
  let id
  const {c,d}=setup(t,{
    send:p=>{id=p.requestId},
    canvas:()=>({blocks:[],tasks:[{id:'child',taskId:'real',dispatchId:id,label:'写两句提示'}]}),
    history:()=>({phase:'running'})
  })
  const calls=[]
  c.speaker.audio.announce=text=>calls.push(text)
  await c.submitText('请派一个 Agent 写两条提示语')
  await c.poll()
  await c.poll()
  await tick()
  assert.equal(calls.filter(s=>s.includes('任务已派发')).length,1)
  assert.match(d.querySelector('#meeting-say span').textContent,/任务已派发，等待结果/)
})

test('opening a delivered artifact with the same source as an existing markdown reply remounts it as a page',async t=>{
  const {c,d}=setup(t)
  const text='这是页面\n```html\n<html><body>这是一段足够长的互动页讲解正文。</body></html>\n```'
  c.chat.reply=text
  c.speaker.update(c.chat)
  assert.ok(c.reply.querySelector('pre'))
  c.speaker.present(c.chat,text,'互动讲解已就绪','示例')
  assert.ok(d.querySelector('.answer-frame'))
  assert.equal(c.reply.querySelector('pre'),null)
})

test('R02 traces text decisions, a scoped correction, two task receipts and their phases without content',async t=>{
  const tasks=['research','execute'].map(kind=>({kind,label:kind,goal:'私人任务',requirements:'两项',output:'表格'}))
  const {c,d}=setup(t,{
    understand:p=>parseMeeting(JSON.stringify(p.本次发言==='并行下发'
      ? {clean:'并行下发',paths:[],tasks}
      : {clean:'私人发言',paths:[['旅行','支持地图']],format:'points'})),
    delegate:p=>({sessionId:p.kind}),
    history:p=>p.receiptOnly?{sessionId:null}:p.sessionId==='execute'?{phase:'blocked',gap:'私人缺口'}:{phase:'done',result:'私人报告'},
  })
  await c.submitText('私人发言')
  await c.submitText('刚刚说错了，改成支持离线缓存')
  await c.submitText('并行下发')
  await c.submitText('确认发送')
  await tick()
  await c.handoff.refresh(c.chat)
  const trace=c.traces[0]
  const inputs=trace.rows.filter(r=>r.name==='文字提交')
  assert.equal(new Set(inputs.map(r=>r.turnId)).size,4)
  const edit=trace.rows.find(r=>r.name==='修正记录')
  assert.equal(edit.parentId,inputs[0].turnId)
  assert.equal(edit.revision,2)
  const receipts=trace.rows.filter(r=>r.name==='派发回执')
  assert.equal(new Set(receipts.map(r=>r.taskId)).size,2)
  for(const row of receipts){
    assert.equal(row.turnId,inputs[2].turnId)
    assert.ok(trace.rows.some(r=>r.turnId===inputs[3].turnId && r.taskId===row.taskId))
    assert.ok(trace.rows.some(r=>r.taskId===row.taskId && ['done','blocked'].includes(r.phase)))
  }
  assert.doesNotMatch(JSON.stringify(trace),/私人|离线缓存|并行下发/)
  d.getElementById('voice-inspect').click()
  assert.match(d.getElementById('voice-details').textContent,/修正记录/)
})

test('R02 distinguishes filtered input, a separate topic and a deferred render',async t=>{
  const {c}=setup(t,{understand:p=>p.本次发言==='空白'?{clean:'',paths:[]}:{clean:'保留',paths:[['计划','保留']]}})
  await c.submitText('先记下来，我想做一档播客')
  await c.submitText('空白')
  c.board.activeField={}
  await c.submitText('另一条')
  c.board.activeField=null
  const rows=c.traces[0].rows
  for(const name of ['另存话题','过滤未入画布','手动编辑中，延后绘制']) assert.ok(rows.some(r=>r.name===name),name)
  assert.ok(!rows.some(r=>r.name==='想法更新'))
})

test('R02 calibrates host times and never attributes missing boundaries to another utterance',async()=>{
  const {VoiceTrace}=await import('../renderer/tide-outline.js')
  const trace=new VoiceTrace()
  trace.origin=1000
  trace.calibrate({in:1105,out:1115},1000,1020)
  assert.equal(trace.shift,-100)
  assert.equal(trace.uncertainty,5)
  trace.receive([
    {serial:1,name:'人声结束',sample:16000,at:2120,text:'private',pcm:'private'},
    {serial:3,name:'语义提交',sample:16000,offset:4,at:2220},
    {serial:4,name:'private',status:'private'}
  ])
  const a=trace.turn(4,'first',3)
  const b=trace.turn(7,'second',4)
  assert.equal(a.mark('test',2300).elapsed,300)
  assert.equal(b.mark('test',2400).elapsed,undefined)
  assert.equal(trace.rows[0].turnId,'first')
  assert.equal(trace.rows[0].at,2020)
  assert.ok(trace.rows.some(row=>row.name==='部分事件缺失'))
  assert.ok(trace.rows.some(row=>row.missing))
  assert.doesNotMatch(JSON.stringify(trace),/private/)
  for(let i=0;i<605;i++) trace.add('test')
  assert.equal(trace.rows.length,600)
  assert.equal(trace.truncated,true)
})

test('R02 native canvas identifies the request that wrote the view even after later prompts',async()=>{
  const {snapshot}=await import('../voice-pipeline/canvas.mjs')
  const session={}
  const input=rpcId=>({type:'user/message',data:{source:{rpcId},content:[]}})
  const edit=id=>({type:'tool/result',data:{message:{},meta:{tideCanvas:[{id,type:'points'}]}}})
  const events=[input('first')]
  snapshot(session,events)
  events.push(edit('a'),{type:'turn/end',data:{reason:{kind:'completed'}}},input('second'))
  assert.equal(snapshot(session,events).canvasRequestId,'first')
  events.push(edit('b'))
  assert.equal(snapshot(session,events).canvasRequestId,'second')
})

test('R02 a topic button is distinct from text typed in the composer',async t=>{
  const {c,d}=setup(t)
  await c.submitText('先记下来，我想做一档播客')
  d.querySelector('#meeting-topics button:last-child').click()
  await c.chat.admission
  const rows=c.traces[0].rows
  assert.equal(rows.filter(row=>row.name==='文字提交').length,1)
  assert.equal(rows.filter(row=>row.name==='按钮操作').length,1)
  assert.equal(c.chat.topicIndex,1)
})

test('R02 records the draft canvas and both cancelled tasks without claiming dispatch',async t=>{
  const tasks=['research','execute'].map(kind=>({kind,label:kind,goal:'写比较',requirements:'两项',output:'表格'}))
  const {c}=setup(t,{understand:()=>parseMeeting(JSON.stringify({clean:'两个任务',paths:[['任务','比较']],tasks}))})
  await c.submitText('两个任务')
  await c.submitText('取消')
  const rows=c.traces[0].rows
  assert.ok(rows.some(r=>r.name==='想法更新' && r.blocks>0))
  assert.equal(new Set(rows.filter(r=>r.name==='未派发，已取消').map(r=>r.taskId)).size,2)
  assert.ok(!rows.some(r=>r.name==='派发回执'))
})

test('R03 running and completed answers leave the microphone off',async t=>{
  const {TideWakeController}=await import('../renderer/tide-wake.js')
  const {c,d}=setup(t,{history:()=>({phase:'running'})})
  const mic=new TideWakeController({document:d,language:'zh',bridge:{control:async()=>({ready:true,registered:false})}})
  try {
    await mic.ready
    const checkOff=()=>{
      assert.equal(d.querySelector('#tide-home').dataset.micState,'off')
      assert.equal(mic.stopButton.hidden,true)
      assert.equal(d.querySelector('#meeting-say').hasAttribute('data-listening'),false)
    }
    await c.send('什么是大型语言模型？')
    await tick()
    await c.handoff.refresh(c.chat)
    assert.equal(c.chat.receipts[0].phase,'running')
    checkOff()
    c.chat.completedAnswer={requestId:c.chat.activeAnswer,result:'<html><body>模型说明</body></html>'}
    await c.handoff.refresh(c.chat)
    assert.equal(c.chat.receipts[0].phase,'done')
    checkOff()
  } finally { await mic.shutdown() }
})

test('R04 double Enter and repeated callbacks show one immediate receipt during 8s understanding',async t=>{
  const {c,d,log}=setup(t,{understand:async()=>{await new Promise(resolve=>setTimeout(resolve,8000));return {clean:'',paths:[]}}})
  const field=d.getElementById('tide-draft')
  field.value='先记下这个想法'
  field.dispatchEvent(new d.defaultView.Event('input'))
  for(let i=0;i<2;i++) field.dispatchEvent(new d.defaultView.KeyboardEvent('keydown',{key:'Enter'}))
  assert.equal(c.live.textContent,'先记下这个想法')
  const badge=d.querySelector('#meeting-delivery')
  assert.match(badge.textContent,/已收到/)
  await tick()
  assert.match(badge.textContent,/理解中/)
  const turn=[...c.traceIndex.values()][0]
  await c.send('先记下这个想法',c.chat,turn)
  assert.equal(log.filter(([op])=>op==='understand').length,1)
  assert.equal(c.chat.raw.length,1)
  assert.match(badge.textContent,/仅保留原话/)
})

test('R04 offline understanding keeps the voice original and retries exactly once',async t=>{
  let calls=0
  const {c,d}=setup(t,{understand:()=>{if(!calls++)throw Error('offline');return {clean:'预算三百',paths:[]}}})
  const raw='预算三百'
  c.commit({chat:c.chat,sent:0,through:0,committedThrough:0,typed:[]},raw,raw.length)
  await c.chat.admission
  const retry=d.querySelector('#meeting-delivery button')
  assert.equal(retry.hidden,false)
  retry.click();retry.click()
  await c.chat.admission
  assert.equal(calls,2)
  assert.deepEqual(c.chat.raw,[raw])
  assert.equal(c.live.textContent,raw)
  assert.equal(retry.hidden,true)
})

test('R04 lost child acknowledgement looks up original task before any new activation',async t=>{
  const {c,d,log}=setup(t,{delegate:()=>{throw Error('offline')},history:p=>p.receiptOnly?{sessionId:'already-started'}:{phase:'running'}})
  await c.send('请调研 Markdown 与纯文本')
  const task=c.chat.pending.requestId
  assert.match(d.querySelector('#meeting-delivery').textContent,/待确认/)
  await c.send('确认发送')
  assert.match(d.querySelector('#meeting-delivery').textContent,/未确认/)
  await c.send('确认发送')
  assert.equal(log.filter(([op])=>op==='delegate').length,1)
  assert.ok(log.some(([op,p])=>op==='history'&&p.receiptOnly&&p.taskId===task))
  assert.equal(c.chat.receipts[0].id,'already-started')
  assert.match(d.querySelector('#meeting-delivery').textContent,/已派发/)
})

test('R04 missing native response retries lookup only, never reapplies model edits',async t=>{
  let lookups=0
  const {c,d,log}=setup(t,{
    understand:()=>({clean:'产品方向',paths:[['主题','产品方向']]}),
    send:()=>{throw Error('offline')},
    history:p=>{assert.ok(p.receiptOnly);if(!lookups++)throw Error('offline');return {sessionId:p.sessionId}},
  })
  await c.send('产品方向')
  const retry=d.querySelector('#meeting-delivery button')
  retry.click()
  await c.chat.admission
  assert.equal(retry.hidden,false)
  retry.click()
  await c.chat.admission
  assert.equal(retry.hidden,true)
  assert.deepEqual(c.chat.clean,['产品方向'])
  assert.equal(log.filter(([op])=>op==='send').length,1)
  assert.equal(log.filter(([op])=>op==='understand').length,1)
  const id=log.find(([op])=>op==='send')[1].requestId
  assert.deepEqual(log.filter(([op])=>op==='history').map(([,p])=>p.requestId),[id,id])
})

test('R04 host coalesces concurrent activations, scopes by parent and releases failed attempts',async()=>{
  const {deliveryLedger}=await import('../voice-pipeline/plugin.mjs')
  const ledger=deliveryLedger()
  let activations=0
  const start=async()=>({sessionId:String(++activations)})
  const first=ledger.once('A','request',start)
  assert.equal(ledger.once('A','request',start),first)
  assert.deepEqual(await first,{sessionId:'1'})
  assert.equal(ledger.lookup('A','request'),first)
  assert.equal(ledger.lookup('B','request'),undefined)
  await assert.rejects(ledger.once('B','request',()=>{throw Error('offline')}))
  assert.deepEqual(await ledger.once('B','request',start),{sessionId:'2'})
})

test('R04 durable receipt lookup ignores inherited turns and matches only the requested task',async()=>{
  const {conversation}=await import('../voice-pipeline/canvas.mjs')
  const id='0'.repeat(36),other='1'.repeat(36)
  const ctx={sessions:new Map(),agents:new Map(),sessionQuery:{observeSession:async()=>({
    inheritedEventCount:1,events:[
      {type:'user/message',data:{source:{rpcId:other}}},
      {type:'user/message',data:{source:{rpcId:id}}},
      {type:'meeting/task-status',data:{id,sessionId:'child'}},
    ],[Symbol.dispose](){},
  })}}
  const lookup=fields=>conversation(ctx,'history',{sessionId:'parent',receiptOnly:true,...fields})
  assert.deepEqual(await lookup({requestId:other}),{sessionId:null})
  assert.deepEqual(await lookup({requestId:id}),{sessionId:'parent'})
  assert.deepEqual(await lookup({taskId:id}),{sessionId:'child'})
  assert.deepEqual(await lookup({taskId:other}),{sessionId:null})
})

test('R04 failed input retries only in its original topic',async t=>{
  const {c,d}=setup(t,{understand:()=>{throw Error('offline')}})
  await c.send('预算三百')
  const retry=d.querySelector('#meeting-delivery button')
  assert.equal(retry.hidden,false)
  await c.send('换个话题，旅行')
  assert.equal(c.chat.topicIndex,1)
  assert.equal(retry.hidden,true)
  await c.send('回到上一个话题')
  assert.equal(c.chat.topicIndex,0)
  assert.equal(retry.hidden,false)
})

test('R04 sidebar retry reconciles a lost dispatch receipt before sending again',async t=>{
  const {c,d,log}=setup(t,{newChat:()=>({sessionId:'target'}),dispatch:()=>{throw Error('offline')},history:p=>p.receiptOnly?{sessionId:'target'}:{phase:'running'}})
  d.getElementById('meeting-task').click()
  d.getElementById('meeting-compose').click()
  await tick()
  const field=d.getElementById('meeting-query')
  field.value='比较两种格式'
  field.dispatchEvent(new d.defaultView.Event('input'))
  const send=d.getElementById('meeting-fresh')
  send.click()
  await tick()
  send.click()
  await tick()
  assert.equal(log.filter(([op])=>op==='dispatch').length,1)
  assert.ok(log.some(([op,p])=>op==='history'&&p.receiptOnly))
  assert.equal(c.chat.receipts[0].id,'target')
})

function point(text,extra={}) {
  return {title:'方案',format:'points',clean:text,paths:[['方案',text]],...extra}
}
test('R05 model correction commits before an 8s older turn and rejects late speech and notes',async t=>{
  const {c,log}=setup(t,{understand:async(p,signal,publish)=>{
    if(p.本次发言==='我想做美妆') {
      await new Promise(resolve=>setTimeout(resolve,8000))
      publish('旧回复')
      return point('美妆',{say:'旧回复'})
    }
    return point('食品',{replaces:1})
  }})
  const slow=c.send('我想做美妆')
  await tick()
  const fast=c.send('改成食品')
  await tick()
  assert.match(c.board.textContent,/食品/)
  assert.equal(log.filter(([op])=>op==='understand').length,2)
  await Promise.all([slow,fast])
  assert.doesNotMatch(c.board.textContent,/美妆/)
  assert.deepEqual(c.chat.clean,['食品'])
  assert.equal(log.filter(([op])=>op==='send').length,1)
  assert.deepEqual(c.chat.raw,['我想做美妆','改成食品'])
  assert.notEqual(c.chat.say,'旧回复')
})
test('R05 independent thoughts survive reversed completion and the drain tracks both',async t=>{
  const gate=Promise.withResolvers()
  const {c}=setup(t,{understand:p=>p.本次发言==='预算'?gate.promise:point('场地')})
  const slow=c.send('预算')
  const fast=c.send('场地')
  await tick()
  assert.match(c.board.textContent,/场地/)
  assert.ok(c.chat.processing)
  gate.resolve(point('预算'))
  await c.chat.admission
  await Promise.all([slow,fast])
  assert.equal(c.chat.notes.body,'预算\n场地')
  assert.deepEqual(c.chat.clean,['预算','场地'])
  assert.equal(c.chat.processing,false)
})
test('R05 correction sees unfinished source and replaces it even when the source commits first',async t=>{
  const original=Promise.withResolvers(),edit=Promise.withResolvers()
  const {c,log}=setup(t,{understand:p=>p.本次发言==='美妆'?original.promise:edit.promise})
  const first=c.send('美妆'),second=c.send('改成食品')
  await tick()
  assert.deepEqual(log.filter(([op])=>op==='understand')[1][1].处理中发言,[{编号:1,原话:'美妆'}])
  original.resolve(point('美妆'))
  await first
  edit.resolve(parseMeeting(JSON.stringify(point('食品',{replaces:1}))))
  await second
  assert.equal(c.chat.notes.body,'食品')
  assert.deepEqual(c.chat.clean,['食品'])
})
test('R05 three interleaved inputs preserve independent rows in input order',async t=>{
  const inputs=['预算','场地','嘉宾']
  const gates=inputs.map(()=>Promise.withResolvers())
  const {c}=setup(t,{understand:p=>gates[inputs.indexOf(p.本次发言)].promise})
  const sends=inputs.map(x=>c.send(x))
  for(const i of [1,2,0]) {
    gates[i].resolve(point(inputs[i]))
    await sends[i]
  }
  assert.deepEqual(c.chat.clean,inputs)
  assert.equal(c.chat.notes.body,inputs.join('\n'))
})
test('R05 a slow child acknowledgement does not delay the next note or override its reply',async t=>{
  const child=Promise.withResolvers()
  const {c}=setup(t,{delegate:()=>child.promise,understand:p=>p.本次发言==='场地'?point('场地',{say:'场地已记下'}):parseMeeting(JSON.stringify({
    clean:'调研',paths:[],research:{label:'调研',goal:'对比',requirements:'只读',output:'列表'}
  }))})
  await c.send('请调研')
  const dispatch=c.send('确认发送')
  await tick()
  const note=c.send('场地')
  await tick()
  assert.match(c.board.textContent,/场地/)
  const message=c.chat.say
  child.resolve({sessionId:'child'})
  await Promise.all([dispatch,note])
  assert.equal(c.chat.say,message)
  assert.equal(c.chat.receipts[0].id,'child')
})

test('R05 version checks protect the newer document without dropping an unrelated block',async t=>{
  const gate=Promise.withResolvers()
  const doc=(id,body)=>({id,type:'document',title:id,body})
  const {c}=setup(t,{understand:p=>p.本次发言==='原稿'?gate.promise:{clean:'新版',paths:[],blocks:[doc('A','新版')]}})
  const old=c.send('原稿')
  await c.send('更新文档')
  gate.resolve({clean:'原稿',paths:[],blocks:[doc('A','旧版'),doc('B','独立内容')]})
  await old
  assert.deepEqual(c.chat.ideas.map(b=>b.body),['新版','独立内容'])
})
test('R05 approval during a pending rewrite never approves the replacement draft',async t=>{
  const gate=Promise.withResolvers()
  const task=label=>parseMeeting(JSON.stringify({clean:label,paths:[],research:{label,goal:label,requirements:'只读',output:'清单'}}))
  const {c,log}=setup(t,{understand:p=>p.本次发言==='请调研'?task('旧要求'):gate.promise})
  await c.send('请调研')
  const edit=c.send('改成只查食品')
  await tick()
  const approval=c.send('确认发送')
  gate.resolve(task('新要求'))
  await Promise.all([edit,approval])
  assert.equal(c.chat.pending.label,'新要求')
  assert.equal(log.some(([op])=>op==='delegate'),false)
})
test('R05 quiet concurrent budget with no model path is visible alongside duration',async t=>{
  const duration=Promise.withResolvers()
  const {c}=setup(t,{understand:p=>p.本次发言==='时长'?duration.promise:{clean:'拍摄预算上限五百元',paths:[],responseMode:'quiet'}})
  c.chat.notes={id:'@recording',title:'定位',type:'map',paths:[['定位','食品测评']]}
  const first=c.send('时长')
  await c.send('预算五百')
  duration.resolve({title:'定位',clean:'三分钟',paths:[['定位','食品测评'],['定位','三分钟']]})
  await first
  assert.deepEqual(c.chat.notes.paths.map(p=>p.at(-1)),['食品测评','三分钟','拍摄预算上限五百元'])
})

test('R06 repeated requests wait for the new answer, cancel never submits another question',async t=>{
  let phase='running'
  const {c,d,log}=setup(t,{history:()=>({phase,result:'新答案'})})
  c.speaker.present(c.chat,'<html><body>旧内容</body></html>','旧页面','旧网页')
  c.chat.answer='旧内容'
  const reads=[]
  c.speaker.audio.read=text=>reads.push(text)
  await c.send('再详细一点')
  await tick()
  const id=c.chat.activeAnswer
  assert.ok(id)
  await c.send('讲一下')
  await c.send('讲一下')
  assert.equal(reads.length,0)
  assert.equal(d.querySelector('.speaker-cancel-read').hidden,false)
  assert.doesNotMatch(d.defaultView.localStorage.getItem('dsh.minutes.1.'+c.chat.id),/readWhenReady/)
  await c.send('不用讲了')
  assert.equal(c.chat.activeAnswer,id)
  assert.equal(log.filter(([op])=>op==='send').length,1)
  assert.equal(log.filter(([op])=>op==='understand').length,0)
  phase='done'
  await c.handoff.refresh(c.chat)
  assert.equal(reads.length,0)
  assert.match(c.chat.answer,/新答案/)
})
test('R06 leaving the meeting or cancelling from the bubble clears only the scheduled read',async t=>{
  const {c,d,open}=setup(t,{history:()=>({phase:'running'})})
  await c.send('什么是语言模型')
  const owner=c.chat
  await c.send('讲一下')
  d.querySelector('.speaker-cancel-read').click()
  assert.ok(!owner.progress.readWhenReady)
  await c.send('讲一下')
  assert.ok(owner.progress.readWhenReady)
  open()
  assert.ok(!owner.progress.readWhenReady)
  assert.ok(owner.activeAnswer)
})
test('R06 no target asks for a subject, failed canvas speech can retry the exact script',async t=>{
  const {c,d,log}=setup(t)
  await c.send('讲一下')
  assert.match(c.chat.say,/想听/)
  c.chat.notes={id:'@recording',type:'points',title:'计划',body:'预算五百元'}
  c.draw(c.chat)
  await c.send('讲一下')
  assert.match(c.board.textContent,/预算五百元/)
  const retry=d.querySelector('.speaker-retry-read')
  assert.equal(retry.hidden,false)
  const calls=[]
  d.defaultView.AudioContext=class {async resume(){} async close(){}}
  d.defaultView.fetch=async(_,options)=>{calls.push(JSON.parse(options.body).text);throw Error('offline')}
  retry.click()
  await tick()
  assert.deepEqual(calls,['计划。预算五百元'])
  assert.equal(log.length,0)
})

for(const cancel of [true,false]) test('R06 streaming reply waits for the complete text, cancel='+cancel,async t=>{
  const gate=Promise.withResolvers()
  const {c,d,log}=setup(t,{understand:async(p,signal,publish)=>{
    publish('前半句')
    await gate.promise
    return {clean:'问题',answer:true,paths:[],say:'前半句和后半句。'}
  }})
  const reads=[]
  c.speaker.audio.read=text=>reads.push(text)
  c.speaker.audio.announce=text=>reads.push(text)
  const answer=c.send('直接回答这个问题')
  await tick()
  await c.send('讲一下')
  await c.send('讲一下')
  assert.match(d.querySelector('#meeting-say span').textContent,/完成后我会讲/)
  assert.deepEqual(reads,[])
  if(cancel) await c.send('不用讲了')
  gate.resolve()
  await answer
  assert.deepEqual(reads,cancel?[]:['前半句和后半句。'])
  assert.equal(c.chat.answer,'前半句和后半句。')
  assert.equal(log.filter(([op])=>op==='understand').length,1)
  assert.equal(d.querySelector('.speaker-cancel-read').hidden,true)
})
