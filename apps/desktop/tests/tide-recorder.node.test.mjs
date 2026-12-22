import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {classify,parseLabels} from '../voice-pipeline/recorder.mjs'
import {IdeaRecorder} from '../renderer/tide-recorder.js'
import {TideOutlineController} from '../renderer/tide-outline.js'
import {snapshot} from '../voice-pipeline/canvas.mjs'

const tick=()=>new Promise(resolve=>setImmediate(resolve))
test('raw speech paints before session creation resolves, then Flash groups while main is blocked',async t=>{
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"></main></body></html>')
  let release,done
  const c=new TideOutlineController({document:dom.window.document,request:async(op)=>{
    if(op==='create') return new Promise(resolve=>{release=resolve})
    if(op==='classify') return new Promise(resolve=>{done=resolve})
    if(op==='canvas') return {blocks:[{type:'map',id:'other',title:'既有脑图',body:'A>B'}]}
    return {}
  }})
  t.after(()=>{c.dispose();dom.window.close()})
  const raw='先不要自动发布。预算从 500 改成 300。转化率要 > 20%。'
  const start=performance.now()
  const pending=c.send(raw)
  assert.match(c.board.textContent,/先不要自动发布。/)
  assert.match(c.board.textContent,/转化率要 > 20%。/)
  t.diagnostic('input to synchronous DOM update (ms): '+(performance.now()-start).toFixed(2))
  await tick()
  done({labels:['约束','修正','目标']})
  await tick()
  assert.match(c.board.textContent,/修正预算从 500 改成 300。/)
  release({sessionId:'root'})
  await pending
  await tick()
  assert.match(c.board.textContent,/既有脑图/)
  assert.match(c.board.textContent,/先不要自动发布。/)
})
test('a slow or failed batch cannot drop newer text or duplicate the same recording',async()=>{
  let reject
  const r=new IdeaRecorder(async(_,p)=>p.lines[0]==='A'?new Promise((_,fail)=>{reject=fail}):{labels:['修正']},()=>{},new AbortController().signal)
  r.append('1','A')
  r.append('2','B')
  r.append('2','B')
  assert.deepEqual(r.block().paths,[['原话','A'],['原话','B']])
  reject(Error('timeout'))
  await tick()
  assert.deepEqual(r.block().paths,[['原话','A'],['修正','B']])
})
test('recorder uses Flash with reasoning off, returns only validated labels, and gets no tools or full chat',async()=>{
  const ctx={agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-v4-pro'})},
    llm:{prepareCall:async config=>({config,async *stream(input){
      assert.equal(input.model,'deepseek-flash')
      assert.equal(input.reasoningEffort,'off')
      assert.equal(input.messages.length,1)
      assert.equal(input.tools,undefined)
      yield {type:'text-delta',index:0,text:'[1,4]'}
      yield {type:'finish',reason:{kind:'stop'}}
    }})}}
  assert.deepEqual((await classify(ctx,{lines:['用户需要快速记录','不能改写数字']},new AbortController().signal)).labels,['用户需求','约束'])
  for (const raw of ['[0]','[0,99]','["改成1000",0]','[null,0]']) assert.throws(()=>parseLabels(raw,2))
})
test('restoring a conversation only replays its own Tide sources',()=>{
  const user=(rpcId,text)=>({type:'user/message',data:{source:{kind:'user',rpcId},content:[{type:'text',text}]}})
  const events=[user('a','【潮汐】父会话'),user('b','普通对话'),user('c','【潮汐】不能超过50元')]
  assert.deepEqual(snapshot({},events,1).sources,[{id:'c',text:'不能超过50元'}])
})
test('reopening does not resubmit old text and new ideas survive a late custom map',async()=>{
  const labels=new Map()
  const storage={getItem:key=>labels.get(key),setItem:(key,value)=>labels.set(key,value)}
  let calls=0
  const create=()=>new IdeaRecorder(async()=>{calls++;return {labels:['约束']}},()=>{},new AbortController().signal,storage)
  const first=create()
  first.append('1','不要自动发布')
  await tick()
  const reopened=create()
  reopened.append('1','不要自动发布',false)
  assert.deepEqual(reopened.block().paths,[['约束','不要自动发布']])
  assert.equal(calls,1)
  reopened.append('2','预算是 300 元')
  assert.deepEqual(reopened.block('1').paths,[['原话','预算是 300 元']])
})

test('initial views respect explicit format and existing content, only direct plugin orders become drafts',async()=>{
  const {meetingDefaults}=await import('../voice-pipeline/recorder.mjs')
  const result={clean:'记录',research:null,tasks:[],format:'map',paths:[['今日','出行','买票'],['今日','取件']],title:'今日'}
  const route=(本次发言,input={})=>meetingDefaults(result,{本次发言,...input})
  assert.equal(route('我打算做一本相册').format,'points')
  assert.equal(route('我打算做一本相册',{脑图:result.paths}),result)
  assert.equal(route('我想用思维导图整理行程'),result)
  assert.equal(route('明天有两件事，买票、取件').blocks[0].body,'[ ] 买票\n[ ] 取件')
  assert.equal(route('请帮我开发一款日历插件').research.kind,'execute')
  for(const phrase of ['不要帮我做个日历插件','帮我写一个日历插件的需求','帮我做一个日历插件吗','我想开发日历插件','帮我做插件，先别派发'])
    assert.equal(route(phrase).research,null)
})

test('a first idea needs no unsolicited answer and separate agents never share the same order',async()=>{
  const {meetingDefaults}=await import('../voice-pipeline/recorder.mjs')
  const base={clean:'记录',answer:true,say:'长回复',title:'想法',paths:[],tasks:[]}
  const route=本次发言=>meetingDefaults(base,{本次发言})
  assert.equal(route('我准备搭建一个花园。').answer,false)
  assert.equal(route('我准备搭建一个花园，怎么做？'),base)
  const pair=route('请派两个助手，一个研究花期，另一个制作日历')
  assert.deepEqual(pair.tasks.map(t=>t.kind),['research','execute'])
  assert.ok(!pair.tasks[0].text.includes('日历'))
})
