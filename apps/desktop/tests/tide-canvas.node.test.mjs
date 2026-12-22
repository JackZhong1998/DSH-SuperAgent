import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {canvasTool,conversation,snapshot,validate} from '../voice-pipeline/canvas.mjs'
import {paint} from '../renderer/tide-canvas.js'
import {TideOutlineController} from '../renderer/tide-outline.js'
const require=createRequire(new URL('../../../node_modules/.pnpm/node_modules/test.js',import.meta.url))
const {defineTool}=await import(require.resolve('@deepseek-ai/dsh-tools'))
const blocks=[
  {id:'needs',type:'map',title:'用户需求',body:'A>表达\nB>整理\nC>执行',position:'left'},
  {id:'path',type:'map',title:'产品路径',body:'主路径>提出想法>选择方案\n分支路径>调研',position:'center'},
  {id:'brief',type:'document',title:'需求背景',body:'## 背景\n**原始**想法',position:'right'},
]
test('native tool output reconstructs two independent maps and a document, updating only the document',async()=>{
  const tool=canvasTool(defineTool)
  const event=edits=>({type:'tool/result',surfaceOp:'append',data:{message:{},meta:tool.output.presentationMeta({edits:JSON.stringify(edits)},'ok')}})
  const events=[event(blocks)], session={}
  const dom=new JSDOM('<main></main>')
  const board=dom.window.document.querySelector('main')
  paint(board,snapshot(session,events).blocks)
  assert.deepEqual([...board.children].map(el=>el.dataset.id),['needs','path','brief'])
  const first=board.firstChild
  events.push(event([{...blocks[2],body:'<script>bad</script>'}]))
  paint(board,snapshot(session,events).blocks)
  assert.equal(board.firstChild,first)
  assert.equal(board.querySelector('script'),null)
  assert.match(board.textContent,/bad/)
  events.push(event([{id:'path',type:'remove'}]))
  assert.deepEqual(snapshot({},events).blocks.map(b=>b.id),['needs','brief'])
  assert.throws(()=>validate('[{"id":"bad","type":"line","title":"line","body":"no data"}]'))
  dom.window.close()
})
test('a persisted child receives native queued prompts, with the observation released',async()=>{
  const calls=[]
  const ctx={sessions:{get(){}},agents:{get(){}},sessionQuery:{observeSession:async()=>({header:{origin:'subagent'},[Symbol.dispose](){calls.push('disposed')}})},subagents:{prompt:r=>calls.push(r)}}
  await conversation(ctx,'send',{sessionId:'child',text:'继续',requestId:crypto.randomUUID()},new AbortController().signal)
  assert.equal(calls[0].childSessionId,'child')
  assert.equal(calls[0].delivery,'queue')
  assert.equal(calls[1],'disposed')
})
test('voice boundaries and the composer follow the selected chat without resending the final transcript',async t=>{
  const dom=new JSDOM(readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8'))
  const d=dom.window.document
  d.body.insertAdjacentHTML('afterbegin','<div id="root"><div data-chat-session-id="task"></div></div>')
  const sent=[]
  const c=new TideOutlineController({document:d,request:async(op,p)=>{
    if(op==='start') return {id:'r'}
    if(op==='finish') return {text:'先画脑图再写文档'}
    if(op==='send') sent.push([p.sessionId,p.text])
    return {}
  }})
  t.after(()=>{c.dispose();dom.window.close()})
  d.dispatchEvent(new dom.window.CustomEvent('meeting:open',{detail:{mode:'resume',sessionId:'task'}}))
  let complete=0
  d.addEventListener('tide:processing-complete',()=>complete++)
  c.start({})
  await c.run.ready
  for (let i=1;i<3;i++) c.transcript({text:'先画脑图',revision:i,deepEnd:4},c.run)
  await c.finish(c.run)
  assert.equal(complete,1)
  const input=d.querySelector('#tide-draft')
  input.value='只更新右边'
  input.dispatchEvent(new dom.window.Event('input'))
  d.querySelector('#tide-composer').requestSubmit()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(sent,[['task','先画脑图'],['task','再写文档'],['task','只更新右边']])
  assert.equal(input.value,'')
})
test('a mixed-format canvas keeps the same grid and rejects malformed chart data',()=>{
  const dom=new JSDOM('<main></main>')
  const board=dom.window.document.querySelector('main')
  const edits=['points','flow','line','matrix','table'].map((type,i)=>({
    type,id:type,title:type,body:['目标\n要求','提出需求\n选定方案','一月|5\n二月|9','A\nB\nC\nD','目标|要求\n画布|组合'][i],
  }))
  paint(board,validate(JSON.stringify(edits)))
  assert.equal(board.querySelectorAll('section').length,5)
  assert.equal(board.querySelectorAll('svg circle').length,2)
  assert.equal(board.querySelectorAll('[data-type=matrix] p').length,4)
  assert.equal(board.querySelectorAll('th').length,2)
  assert.throws(()=>validate(JSON.stringify([{...edits[3],body:'A\nB'}])))
  dom.window.close()
})
test('the desktop route admits ordinary inputs through the native session and returns the persisted canvas',async t=>{
  const {apply}=await import('../voice-pipeline/plugin.mjs')
  const {Readable}=await import('node:stream')
  let route
  const registered=new Map()
  const disposers=[],inbox=[]
  const ctx={
    effect(fn){disposers.push(fn())},
    get(name){return name==='speechToText'?{}:undefined},
    tools:{register(def){registered.set(def.name,def);return ()=>registered.delete(def.name)}},
    webServer:{register(def){route=def;return ()=>{}}},
    agents:{get:()=>({status:'running'})},sessions:{get:()=>undefined},
    sessionController:{create:async()=>({sessionId:'main'}),prompt:async req=>{inbox.push(req);return {accepted:true}}},
    sessionQuery:{observeSession:async()=>({header:{},events:[{type:'tool/result',data:{message:{},meta:tool.output.presentationMeta({edits:JSON.stringify(blocks)},'ok')}}],[Symbol.dispose](){}})},
  }
  await apply(ctx,{python:'python3',smartTurnModel:'missing',sileroModel:'missing',pauseSeconds:.6,completionThreshold:.7,cloudTimeoutMs:1000,maxSegmentSeconds:15})
  const tool=registered.get('tide_canvas')
  assert.ok(registered.has('tide_dispatch') && registered.has('tide_task_status'))
  t.after(async()=>{for(const fn of disposers.reverse()) await fn()})
  const peer={principal:{kind:'owner'},signal:new AbortController().signal}
  async function call(op,body){
    const req=Readable.from([Buffer.from(JSON.stringify(body))])
    req.method='POST';req.url='/tide-voice/'+op
    let data
    const res={writeHead(){return res},end(text){data=JSON.parse(text)}}
    await route.handler(req,res,peer)
    assert.ok(data.ok,data.error)
    return data.value
  }
  const sample=Readable.from([Buffer.from('{}')])
  sample.method='POST'
  sample.url='/tide-voice/sample'
  let wav
  await route.handler(sample,{writeHead(){return this},end(data){wav=data;this.writableEnded=true}},peer)
  assert.equal(wav.toString('ascii',0,4),'RIFF')
  assert.equal(wav.readUInt32LE(24),16000)
  assert.ok(wav.length>16000*2)
  const {sessionId}=await call('create',{})
  await call('send',{sessionId,requestId:crypto.randomUUID(),text:'两张脑图和文档'})
  assert.equal(inbox[0].sessionId,'main')
  assert.equal(inbox[0].mode,'queue')
  const canvas=await call('canvas',{sessionId})
  assert.deepEqual(canvas.blocks,blocks)
  assert.equal(canvas.running,true)
})

test('desktop canvas formats quotes and emphasis without interpreting HTML or changing the source',()=>{
  const board=new JSDOM('<main></main>').window.document.querySelector('main')
  const body='> **原话** <img src=x>'
  paint(board,[{...blocks[2],body},{id:'summary',type:'points',title:'要点',body:'- **目标** 记录'}])
  assert.equal(board.querySelector('blockquote').textContent,'原话 <img src=x>')
  assert.equal(board.querySelector('img'),null)
  assert.equal(board.querySelector('ol strong').textContent,'目标')
  assert.equal(board.querySelector('ol').textContent,'目标 记录')
})

test('map joins split edges once and preserves unrelated roots',()=>{
  const board=new JSDOM('<main></main>').window.document.querySelector('main')
  const body='潮汐>主路径\n潮汐>分支\n主路径>口述>导出\n分支>调研'
  paint(board,[{...blocks[0],body}])
  assert.deepEqual([...board.querySelectorAll('span')].map(el=>el.textContent),['潮汐','主路径','口述','导出','分支','调研'])
  paint(board,[{...blocks[0],body:'用户>需求\n目标>记录'}])
  assert.equal(board.querySelectorAll('section>div>ul>li').length,2)
})

test('recording uses a single shared topic and one curved connector per edge',()=>{
  const board=new JSDOM('<main></main>').window.document.querySelector('main')
  const paths=[['用户需求','用户需求是','快速记录'],['用户需求','用户需求是','保留原话。']]
  paint(board,[{id:'@recording',type:'map',title:'我的想法',paths}])
  assert.equal(board.querySelector('.topic').textContent,'用户需求')
  assert.equal(board.querySelectorAll('.branches>li').length,2)
  assert.equal(board.querySelectorAll('svg path').length,2)
  assert.equal(board.querySelector('.branches>li:last-child span').textContent,'保留原话。')
  assert.equal(paths[0][1],'用户需求是')
  paint(board,[{id:'@recording',type:'map',title:'我的想法',paths:[...paths,['路径','提交']]}])
  assert.equal(board.querySelector('.topic').textContent,'我的想法')
  assert.equal(board.querySelectorAll('svg path').length,5)
})

test('context meeting forks once, independent meeting creates in workspace and both keep native titles',async()=>{
  const calls=[]
  const sessionController={
    async fork(r){calls.push(r);return {sessionId:'forked'}},
    async create(r){calls.push(r);return {sessionId:'fresh'}},
    async rename(r){calls.push(r)},
  }
  await conversation({sessionController},'create',{parentId:'source',title:'目标讨论'})
  await conversation({sessionController},'create',{workspaceId:'w',title:'新议题'})
  assert.deepEqual(calls,[{sessionId:'source'},{sessionId:'forked',title:'会议 · 目标讨论'},{workspaceId:'w'},{sessionId:'fresh',title:'会议 · 新议题'}])
})

test('history filters internal blocks and dispatch routes unmarked tasks to native queues',async()=>{
  const sent=[]
  const ctx={sessions:{get(){}},agents:{get(){}},sessionQuery:{observeSession:async id=>({
    header:{origin:id==='child'?'subagent':undefined},
    events:[
      {type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'目标'}]}},
      {type:'user/message',data:{source:{kind:'agent-message'},content:[{type:'text',text:'仅做只读调研。内部规则\n主题：纪要格式'},{type:'text',text:'hidden'}]}},
      {type:'assistant/message',data:{message:{content:[{type:'tool-call',name:'send_message',arguments:JSON.stringify({agent:'lead',message:'支持列表'})}]}}},
      {type:'assistant/message',data:{message:{content:[{type:'reasoning',text:'hidden'},{type:'text',text:'已记录'}]}}},
      {type:'tool/result',data:{message:{content:[{type:'text',text:'hidden'}]}}},
    ],[Symbol.dispose](){},
  })},sessionController:{prompt:p=>sent.push(p)},subagents:{prompt:p=>sent.push(p)}}
  assert.deepEqual((await conversation(ctx,'history',{sessionId:'A'})).messages,[{role:'用户',text:'目标'},{role:'助手',text:'已记录'}])
  assert.deepEqual((await conversation(ctx,'history',{sessionId:'child'})).messages,[{role:'用户',text:'目标'},{role:'任务',text:'纪要格式'},{role:'调研回复',text:'支持列表'},{role:'助手',text:'已记录'}])
  for(const sessionId of ['A','child']) await conversation(ctx,'dispatch',{sessionId,text:'海盐',requestId:crypto.randomUUID()})
  assert.equal(sent[0].sessionId,'A')
  assert.equal(sent[1].childSessionId,'child')
  assert.equal(sent[1].delivery,'queue')
  assert.deepEqual(sent.map(p=>p.content[0].text),['海盐','海盐'])
})

test('task progress matches each request in a shared session and ignores unrelated turns',async()=>{
  const events=[]
  const ctx={sessions:{get(){}},agents:{get(){}},sessionQuery:{observeSession:async()=>({events,[Symbol.dispose](){}})}}
  const progress=requestId=>conversation(ctx,'history',{sessionId:'chat',progress:true,requestId})
  const start=rpcId=>events.push({type:'user/message',data:{source:{rpcId}}})
  const end=kind=>events.push({type:'turn/end',data:{reason:{kind}}})
  start('a')
  events.push({type:'assistant/message',data:{message:{content:[{type:'text',text:'结论 A'}]}}})
  end('completed')
  start('b')
  assert.deepEqual(await progress('a'),{phase:'done',result:'结论 A'})
  assert.deepEqual(await progress('b'),{phase:'running'})
  assert.deepEqual(await progress('c'),{phase:'queued'})
  end('error')
  assert.deepEqual(await progress('b'),{phase:'failed'})
})

test('registered meeting tools deduplicate calls, supervise children and restrict status to the current parent',async()=>{
  const {meetingTools}=await import('../voice-pipeline/plugin.mjs')
  const agent={session:{id:'parent',header:{origin:'user'}}}
  const events=[],started=[],reviews=[]
  const ctx={
    agents:{get:()=>agent},
    subagents:{getProvider:()=>true,startActivation:async s=>{
      started.push(s)
      return {childId:'child',result:Promise.resolve()}
    }},
    sessionQuery:{observeSession:async id=>{
      assert.equal(id,'parent')
      return {events,inheritedEventCount:1,[Symbol.dispose](){}}
    }}
  }
  const [dispatch,status]=meetingTools(defineTool,ctx,{
    start:t=>reviews.push(t),
    status:async q=>{assert.equal(q.parentId,'parent');assert.equal(q.sessionId,'child');return {phase:'done',summary:'已核对'}}
  })
  const exec={agent,callId:'call1',signal:new AbortController().signal}
  const args={label:'写提示语',kind:'execute',text:'只写文案',criteria:['两句']}
  const [a,b]=await Promise.all([dispatch.execute(args,exec),dispatch.execute(args,exec)])
  assert.equal(a,b)
  assert.equal(started.length,1)
  assert.equal(reviews.length,1)
  assert.match(started[0].prompt[0].text,/两句/)
  const meta=dispatch.output.presentationMeta(args,a)
  assert.equal(meta.tideTask.taskId,reviews[0].id)
  events.push({type:'tool/result',data:{message:{},meta:{tideTask:{taskId:'inherited'}}}},
    {type:'tool/result',data:{message:{},meta}})
  assert.equal(snapshot({},events,1).tasks[0].id,'child')
  assert.deepEqual(JSON.parse(await status.execute({taskId:'inherited'},exec)),[])
  assert.equal(JSON.parse(await status.execute({},exec))[0].summary,'已核对')
  agent.session.header.origin='subagent'
  await assert.rejects(dispatch.execute(args,exec),/meeting_owner_required/)
})

test('previews only HTML presented by the matching turn, keeping the review text separate',async()=>{
  const page='<html><body>互动测试</body></html>'
  const path='/work/demo.html'
  const events=[
    {type:'user/message',data:{source:{rpcId:'a'}}},
    {type:'deliverables/presented',data:{files:[{path}] }},
    {type:'turn/end',data:{reason:{kind:'completed'}}},
    {type:'user/message',data:{source:{rpcId:'b'}}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:path}]}}},
    {type:'turn/end',data:{reason:{kind:'completed'}}},
  ]
  const fs={lstat:()=>({type:'file',size:100}),resolve:p=>p,processPath:p=>p,readBytes:p=>{assert.equal(p,path);return new TextEncoder().encode(page)}}
  const ctx={fs,sessions:new Map(),agents:new Map(),sessionQuery:{observeSession:async()=>({events,[Symbol.dispose](){}})}}
  const read=requestId=>conversation(ctx,'history',{sessionId:'chat',progress:true,requestId})
  assert.deepEqual(await read('a'),{phase:'done',result:'',page})
  assert.deepEqual(await read('b'),{phase:'done',result:path})
  fs.lstat=()=>({type:'symlink'})
  assert.equal((await read('a')).page,undefined)
})
