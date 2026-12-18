import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { TideArchive } from '../renderer/tide-archive.js'
import { creatorScenario,parseQueries,runQueries } from '../renderer/tide-evaluation.js'
import { createProjects } from '../voice-pipeline/projects.mjs'
import { report } from '../voice-pipeline/report.mjs'

const tick=()=>new Promise(resolve=>setImmediate(resolve))
const table='| ID | 用户怎么说 | 做到什么算通过 |\n|---|---|---|\n| S01 | 写方案 | 不泄露标准 |\n| S02 | 改写 | 保留原意 |'
test('the post-ASR queue isolates cases and waits for the entire report, execution, audit and briefing chain',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tide-eval-'))
  const log=[]
  const db=createProjects(dir,async(role,input,signal,trace)=>{
    log.push(role)
    trace({role,stage:'start',sessionId:role+log.length,inputText:JSON.stringify(input)})
    await tick()
    trace({role,stage:'end',sessionId:role+log.length,outputText:'reply'})
    if (role==='execute') return {title:'结果'}
    if (role==='audit') return {pass:true,status:'已审核',fixes:[]}
    return {headline:'已完成'}
  })
  t.after(async()=>{await db.close();await rm(dir,{recursive:true,force:true})})
  const batch={rows:parseQueries(table)}
  const tasks=[{kind:'document',source:'写方案',title:'方案',brief:'写方案'}]
  await runQueries(batch,async(op,data)=>{
    if (op==='desk') return db.action(data)
    if (op==='input') {log.push(data.text);return {id:data.text}}
    if (op==='report') {
      const ctx={agentDefaultModel:{currentSelection:()=>({model:'fixture'})},agents:{create:async()=>({
        agent:{followup(){},whenIdle(){},session:{seq:1,eventAt:()=>({type:'assistant/message',data:{message:{content:[{type:'text',text:JSON.stringify({noop:true,tasks})}]}}})}},dispose(){},
      })}}
      const link={project:data.project,recording:data.recording}
      await report(ctx,data,new AbortController().signal,{maxSummaryBytes:10000,trace:db.trace(link)},x=>x)
      return {parent:link.sessionId,tasks}
    }
  },()=>{},tick)
  assert.deepEqual(log,['写方案','execute','audit','task-report','改写','execute','audit','task-report'])
  assert.notEqual(batch.rows[0].project,batch.rows[1].project)
  assert.equal(db.snapshot('inbox').jobs.length,0)
  const {project,recording}=batch.rows[0]
  const events=await db.action({action:'trace',project,recording})
  const starts=events.filter(e=>e.stage==='start')
  assert.deepEqual(starts.map(e=>e.role),['report','execute','audit','task-report'])
  assert.deepEqual(starts.slice(1).map(e=>e.parent),starts.slice(0,-1).map(e=>e.sessionId))
  const detail=await db.action({action:'evaluation-detail',project,sessionId:starts[0].sessionId})
  assert.match(detail.input,/写方案/)
  assert.doesNotMatch(detail.input,/不泄露标准/)
  assert.match(detail.output,/noop/)
  assert.ok(events.every(e=>!e.inputText&&!e.outputText))
})
test('shared dialogue carries the board, and stopping prevents subsequent submissions',async()=>{
  const batch={shared:true,rows:parseQueries('第一句\n第二句\n第三句')}
  const calls=[]
  await runQueries(batch,async(op,data)=>{
    if (data.action==='evaluation-project') return {id:'eval-one'}
    if (op==='input') return {id:data.text}
    if (op==='report') {
      calls.push(data)
      if (calls.length===2) batch.stop=true
      return {title:'第一轮',points:[]}
    }
  },()=>{})
  assert.equal(calls.length,2)
  assert.equal(calls[1].board.title,'第一轮')
  assert.equal(calls[1].project,calls[0].project)
})
test('an uncertain dispatch stops the batch and malformed tables never become queries',async()=>{
  assert.throws(()=>parseQueries('| ID | 预期 |'))
  const batch={rows:parseQueries('第一条\n第二条')}
  await runQueries(batch,async(op,data)=>{
    if (op==='input') return {id:'one'}
    if (op==='report') return {tasks:[{}]}
    if (data.action==='dispatch') throw new Error('offline')
    return {id:'eval-one'}
  },()=>{})
  assert.equal(batch.rows[0].state,'任务状态未知')
  assert.equal(batch.rows[1].state,undefined)
})
test('archive runs a pasted table and switches between linked calls and timeline',async t=>{
  const dom=new JSDOM('<main><header></header></main>')
  const document=dom.window.document
  const archive=new TideArchive({document,home:document.querySelector('main'),stopSpeech(){},request:async(op,data)=>{
    if (op==='history') return {records:[],jobs:[]}
    if (op==='report') return {noop:true}
    if (data.action==='trace') return ['report','execute'].map((role,i)=>({seq:i+1,role,time:10,sessionId:String(i),parent:i?'0':undefined,stage:'end'}))
    return {id:'eval-case'}
  }},document.querySelector('header'))
  t.after(()=>{archive.dispose();dom.window.close()})
  await archive.open()
  archive.evalButton.click()
  const field=document.querySelector('textarea')
  field.value=table
  field.oninput()
  document.querySelector('.ar-tools .ar-primary').click()
  await tick()
  assert.deepEqual(archive.batch.rows.map(r=>r.state),['待评审','待评审'])
  document.querySelector('.ar-case > button').click()
  document.querySelector('.ar-case .ar-tools button').click()
  await tick()
  assert.equal(document.querySelector('.ar-flow ul b').textContent,'执行')
  const select=document.querySelector('[aria-label="轨迹视图"]')
  select.value='timeline'
  select.onchange()
  assert.equal(document.querySelectorAll('.ar-event').length,2)
})
test('seven creator turns share real project state and show the four inspection sections in both views',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tide-seven-'))
  const dom=new JSDOM('<main><header></header></main>')
  const document=dom.window.document
  const rows=parseQueries(creatorScenario)
  assert.deepEqual(rows.map(r=>r.id),['S01','S02','S03','S04','S05','S06','S07'])
  let n=0
  const db=createProjects(dir,async(role,input,signal,trace)=>{
    const sessionId='test-'+(++n)
    trace({role,stage:'start',sessionId,inputText:JSON.stringify(input)})
    await tick()
    trace({role,stage:'end',sessionId,outputText:'fixture'})
    if (role==='execute') return {title:input.task.title}
    if (role==='audit') return {pass:true,status:'已审核',fixes:[]}
    return {headline:'完成'}
  })
  const request=async(op,data)=>{
    if(op==='history') return {records:[],jobs:[]}
    if(op==='input') return {id:rows.find(r=>r.query===data.text).id}
    if(op==='desk') return db.action(data)
    if(op!=='report') return
    const id=data.recording
    const link={project:data.project,recording:id}
    const task=(kind,source)=>({kind,title:source,brief:source,source})
    const tasks=id==='S03'?[task('topics','选题库')]:id==='S07'?
      [task('recorder','带提词器的录制插件'),task('page','剪辑时间线'),task('page','抖音视频数据看板')]:[]
    const output=JSON.stringify({title:id,points:[{lead:id,text:data.text}],tasks})
    const events=[
      ['step/start',{}],
      ['system/message',{message:{content:[{type:'text',text:'系统测试指令'}]}}],
      ['user/message',{source:{kind:'runtime-context'},content:[{type:'text',text:'注入测试内容'}]}],
      ['request/header',{header:{config:{model:'fixture-model',provider:'test'},tools:[{name:'demo-tool'}]}}],
      ['assistant/message',{stream:[{type:'chunk',time:57,chunk:{type:'text-delta',text:'a'}}],usage:{inputTokens:123,outputTokens:45,cacheReadTokens:0},message:{content:[{type:'text',text:output}]}}],
      ['turn/end',{reason:{kind:'completed'}}],
    ].map(([type,data],time)=>({type,data,time}))
    const session={seq:events.length,eventAt:i=>events[i]}
    const ctx={agentDefaultModel:{currentSelection:()=>({model:'fixture'})},agents:{create:async()=>({agent:{session,followup(){},whenIdle(){}},dispose(){}})}}
    const result=await report(ctx,{...data,...db.context(data.project)},new AbortController().signal,{maxSummaryBytes:50000,trace:db.trace(link),assistantStreamFirstTokenTime:stream=>stream[0].time},x=>x)
    db.recordOutput(link,result)
    return {...result,parent:link.sessionId}
  }
  const ar=new TideArchive({document,home:document.querySelector('main'),request,stopSpeech(){}},document.querySelector('header'))
  t.after(async()=>{ar.dispose();dom.window.close();await db.close();await rm(dir,{recursive:true,force:true})})
  await ar.open()
  ar.evalButton.click()
  Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='自媒体 · 7 轮').click()
  assert.equal(ar.batch.shared,true)
  ar.batch.rows=ar.batch.cases
  await runQueries(ar.batch,request,()=>{},async()=>{
    await tick()
    for(const {ticket} of db.snapshot('inbox').previews) await db.action({action:'preview',ticket,image:'fixture'})
  })
  assert.deepEqual(ar.batch.rows.map(r=>r.jobs?.length??0),[0,0,1,0,0,0,3])
  const {project,recording,result}=ar.batch.rows.at(-1)
  const detail=await db.action({action:'evaluation-detail',project,sessionId:result.parent})
  const payload=JSON.parse(detail.input.split('\n').at(-1))
  assert.equal(payload.board.title,'S06')
  assert.deepEqual(payload.jobs.map(j=>j.title),['选题库'])
  assert.equal(detail.metadata.usage[0].inputTokens,123)
  assert.ok(!detail.input.includes(rows.at(-1).expected))
  await ar.trace(false,{project,id:recording,title:'S07',evaluation:true})
  assert.equal(document.querySelectorAll('[aria-label="切换评测轮次"] button').length,7)
  assert.equal(document.querySelectorAll('.ar-flow > li > ul > li').length,3)
  for(const selector of ['.ar-flow details','.ar-event']) {
    const node=document.querySelector(selector)
    node.open=true
    await node.ontoggle()
    const panel=node.querySelector('.ar-inspection')
    assert.deepEqual(Array.from(panel.querySelectorAll('h3'),h=>h.textContent),['输入','上下文','执行过程和最终输出','性能'])
    for(const value of ['最终输出','57 ms','系统测试指令','注入测试内容','fixture-model','demo-tool','123','45','S06','抖音视频数据看板']) assert.ok(panel.textContent.includes(value),value)
    const view=document.querySelector('[aria-label="轨迹视图"]')
    view.value='timeline'
    view.onchange()
  }
})
