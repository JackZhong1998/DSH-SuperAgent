import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { JSDOM } from 'jsdom'
import { createProjects, brief } from '../voice-pipeline/projects.mjs'
import { saveDocument } from '../voice-pipeline/feishu.mjs'
import { TideOutlineController } from '../renderer/tide-outline.js'

const task={kind:'page',title:'选题看板',source:'帮我做一个看板',brief:'有标题和内容'}
const doc={...task,kind:'document',title:'方案'}
const draft={title:'看板',blocks:[{type:'paragraph',body:'内容'}],columns:1,accent:'#333'}
const summary={headline:'可以开始录制',highlights:['提词内容就绪'],anchor:0}
const record={project:'inbox',id:'record',time:10000}
const wait=()=>new Promise(resolve=>setImmediate(resolve))
async function setup(t,invoke) {
  const home=await mkdtemp(join(tmpdir(),'tide-desk-'))
  let service=createProjects(home,invoke)
  // Seed a group as stored by the old desktop app. New clients never create groups.
  const db=new DatabaseSync(join(home,'storages','tide-projects','projects.sqlite'))
  db.prepare('INSERT INTO records VALUES(?,?,?)').run('project','legacy',JSON.stringify({name:'旧记录',id:'legacy'}))
  db.close()
  t.after(async()=>{ await service.close(); await rm(home,{recursive:true,force:true}) })
  return {service,restart:async()=>{await service.close();return service=createProjects(home,invoke)}}
}
test('checkpoints recover a single long recording across restarts, with scoped access',async t=>{
  const store=await setup(t)
  const id='legacy'
  for (let i=1;i<=300;i++) store.service.checkpoint(record,'第'+i+'句',{ms:1000*i,end:i*6})
  const db=await store.restart()
  assert.deepEqual(db.unfinished(id),[])
  const [partial]=db.unfinished('inbox')
  assert.equal(partial.segments.length,300)
  assert.ok(partial.text.endsWith('第300句'))
  db.archived(record.id)
  assert.deepEqual(db.unfinished('inbox'),[])
})
test('separate execution, screenshot review, correction, briefing and project overview survive reopening',async t=>{
  const seen=[]
  let n=0
  const store=await setup(t,async(role,input,signal,trace)=>{
    const sessionId=role+'-'+seen.length
    seen.push({role,input})
    trace({stage:'start',role,sessionId})
    trace({stage:'end',role,sessionId,steps:[{type:'turn/end'}]})
    if (role==='execute') return {...draft,title:'看板'+(++n)}
    if (role==='audit') return {pass:n===2,status:n===1?'文字太小':'审核通过',fixes:n===1?['调大文字']:[]}
    return summary
  })
  const db=store.service
  const dispatch={action:'dispatch',recording:'record',parent:'initial',tasks:[task]}
  await db.action(dispatch)
  await db.action(dispatch)
  const sync=()=>db.snapshot('inbox')
  assert.equal(sync().jobs.length,1)
  const {id}=sync().jobs[0]
  for (let i=0;i<2;i++) {
    await wait()
    const [preview]=sync().previews
    assert.equal(preview.result.title,'看板'+(i+1))
    await db.action({action:'preview',ticket:preview.ticket,image:'image'+i})
  }
  await wait()
  const j=sync().jobs[0]
  assert.equal(j.state,'done')
  assert.equal(j.brief.headline,summary.headline)
  assert.equal(seen[1].input.image,'image0')
  assert.deepEqual(seen[2].input.feedback,['调大文字'])
  assert.equal(seen[4].role,'task-report')
  await db.action({action:'overview'})
  assert.equal(seen[5].input.reports[0].brief.headline,summary.headline)
  assert.ok(!('result' in seen[5].input.reports[0]))
  const first=await db.action({action:'version',id,version:1})
  assert.equal(first.result.title,'看板1')
  assert.equal(first.status,'文字太小')
  const other='legacy'
  await assert.rejects(db.action({action:'version',project:other,id,version:1}),/version_missing/)
  assert.equal(db.snapshot(other).jobs.length,0)
  assert.deepEqual(db.context(other,id).focus,undefined)
  const events=await db.action({action:'trace',job:id})
  assert.deepEqual(events.filter(e=>e.stage==='start').map(e=>e.parent),['initial','execute-0','audit-1','execute-2','audit-3'])
  assert.equal((await db.action({action:'trace',project:other})).length,0)
  const item={name:'clip.mov',path:'/local/clip.mov',kind:'视频'}
  await assert.rejects(db.action({action:'materials',id,project:other,materials:[item]}),/missing_task/u)
  await db.action({action:'materials',id,materials:[item,item]})
  assert.equal(seen.length,6)
  const reopened=await store.restart()
  assert.deepEqual(reopened.snapshot('inbox').jobs[0].task.materials,[item])
  await reopened.action({action:'materials',id,materials:[],edit:{key:item.path,role:'风格参考'}})
  assert.equal(reopened.snapshot('inbox').jobs[0].task.materials[0].role,'风格参考')
  await reopened.action({action:'materials',id,materials:[],edit:{key:item.path,role:'移除关联'}})
  assert.deepEqual(reopened.snapshot('inbox').jobs[0].task.materials,[])
  assert.equal(reopened.snapshot('inbox').jobs[0].version,2)
  assert.equal(reopened.context('inbox',id).focus.summary.headline,summary.headline)
  assert.equal(seen.length,6)
})
test('three execution slots and an independent reporting context remain live after stopping a job',async t=>{
  let starts=0
  const {service:db}=await setup(t,async(role,input,signal)=>{
    starts++
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
    signal.throwIfAborted()
  })
  await db.action({action:'dispatch',recording:'r',tasks:Array.from({length:4},(_,i)=>({kind:'document',title:'t'+i,source:'s'+i,brief:'b'+i}))})
  assert.equal(starts,3)
  const active=db.snapshot('inbox').jobs.find(j=>j.state==='running')
  await db.action({action:'stop',id:active.id})
  assert.equal(starts,4)
  assert.equal(db.context('inbox').jobs.length,4)
})
test('overview drops invented, blocked and duplicated destinations',async()=>{
  const tour=['one','one','fake','blocked','two'].map(id=>({id,say:'详细分析'+id}))
  const session={seq:1,eventAt:()=>({type:'assistant/message',data:{message:{content:[{type:'text',text:JSON.stringify({...summary,tour})}]}}})}
  const ctx={agentDefaultModel:{currentSelection:()=>({model:'fixture'})},agents:{create:async()=>({agent:{followup(){},whenIdle(){},session},dispose(){}})}}
  const reports=['one','two','blocked'].map(id=>({id,state:id==='blocked'?id:'done',version:4}))
  const result=await brief(ctx,'overview',{reports},new AbortController().signal,{maxSummaryBytes:10000},x=>x)
  assert.deepEqual(result.tour.map(t=>t.id),['one','two'])
})
test('viewing a past input or version does not execute, speak, or submit new work',async t=>{
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>',{url:'https://tide.invalid/'})
  const jobs=[{id:'a',task,version:1,session:'record',updated:2000,result:draft,state:'done',brief:summary}]
  const calls=[]
  const request=async(op,data)=>{
    calls.push(data.action ?? op)
    if (op==='history') return [{...record,text:'第一句第二句',segments:[{ms:10,end:3},{ms:50,end:6}]}]
    if (data.action==='timeline') return []
    if (data.action==='version') return jobs[0]
    if (data.action==='trace') return [{seq:1,time:2222,role:'audit',stage:'end',job:'a',version:1}]
    return {revision:'rev',projects:[{id:'inbox',name:'测试'}],jobs,previews:[]}
  }
  const c=new TideOutlineController({document:dom.window.document,request,managed:true})
  t.after(async()=>{await c.dispose();dom.window.close()})
  await wait()
  assert.ok(c.todos.hidden)
  c.desk.toggle.click()
  c.todos.querySelector('.desk-job').click()
  assert.ok(c.surface.classList.contains('task-mode'))
  assert.match(c.desk.left.textContent,/可以开始录制/)
  assert.ok(c.todos.hidden)
  c.desk.toggle.click()
  assert.equal(c.todos.hidden,false)
  c.desk.toggle.click()
  assert.ok(c.todos.hidden)
  c.closeResult()
  await c.openHistory()
  const range=c.archive.body.querySelector('[type=range]')
  range.value='1'
  range.oninput()
  assert.match(c.archive.body.textContent,/第二句/)
  c.archive.select(c.archive.entries.find(x=>x.id==='a'))
  await c.archive.trace()
  assert.match(c.archive.body.textContent,/审核/)
  await c.archive.version(c.archive.current,1)
  assert.match(c.archive.body.textContent,/看板/)
  assert.deepEqual(calls,['sync','history','timeline','trace','version'])
})
test('explicit Feishu export uses fixed CLI arguments and accepts only owned document URLs',async()=>{
  const signal=new AbortController().signal
  const url=await saveDocument(draft,signal,async(file,args)=>{
    assert.deepEqual(args.slice(0,-1),['docs','+create','--doc-format','markdown','--content'])
    assert.match(args.at(-1),/看板/)
    return {stdout:'{"url":"https://team.feishu.cn/docx/ABC123"}'}
  })
  assert.equal(url,'https://team.feishu.cn/docx/ABC123')
  await assert.rejects(saveDocument(draft,signal,async()=>({stdout:'https://team.feishu.cn.example.invalid/docx/ABC123'})),/unconfirmed/)
})

test('report snapshots are keyed by recording and text position and never leak across projects',async t=>{
  const store=await setup(t)
  const db=store.service
  const id='legacy'
  const action={action:'board',recording:'r',project:id,offset:3}
  const board={title:'第一点',points:[{lead:'一',text:'试试'}]}
  await db.action({...action,board})
  await db.action({...action,offset:8,board:{...board,title:'两点'}})
  await db.action({...action,offset:8,board:{...board,title:'修改'}})
  const service=await store.restart()
  assert.deepEqual((await service.action({action:'timeline',project:id,recording:'r'})).map(f=>f.board.title),['第一点','修改'])
  assert.deepEqual(await service.action({action:'timeline',recording:'r'}),[])
  assert.equal(service.snapshot(id).recent.title,'修改')
  assert.ok(!JSON.stringify(service.snapshot('inbox')).includes('试试'))
})
test('cross-task presentation changes views only on acceptance, keeps a stop button and returns home',async t=>{
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>')
  const jobs=['a','b'].map(id=>({id,task:{...task,title:id},version:1,state:'done',brief:summary,result:{...draft,title:id}}))
  const tour=jobs.map(j=>({id:j.id,version:j.version,say:'讲解'+j.id}))
  const utterances=[]
  dom.window.speechSynthesis={speak:u=>utterances.push(u),cancel(){}}
  dom.window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}}
  const c=new TideOutlineController({document:dom.window.document,managed:true,request:async(op,{action})=>{
    if (action==='overview') return {result:{...summary,tour},reports:jobs}
    return {revision:'rev',projects:[{id:'inbox',name:'测试'}],jobs,previews:[]}
  }})
  t.after(async()=>{await c.dispose();dom.window.close()})
  await wait()
  await c.desk.aggregate()
  assert.equal(utterances.length,0)
  c.desk.overview.querySelector('.tide-invite button').click()
  assert.equal(c.desk.selected.id,'a')
  assert.equal(utterances[0].text,'讲解a')
  utterances[0].onend()
  assert.equal(c.desk.selected.id,'b')
  assert.equal(c.desk.left.querySelector('article button').isConnected,true)
  utterances[1].onend()
  assert.equal(c.playing,undefined)
  c.closeResult()
  assert.equal(c.desk.overview.hidden,false)
})

test('archive has one icon, no project picker, preserves the desk and opens legacy trace in its original scope',async t=>{
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>')
  const calls=[]
  const archived={...record,project:'legacy',text:'旧输入',board:{points:[],title:'选题记录'}}
  const c=new TideOutlineController({document:dom.window.document,managed:true,request:async(op,data)=>{
    calls.push({op,...data})
    if (op==='history') return {records:[archived],jobs:[]}
    if (data.action==='trace') return []
    return {revision:'test',jobs:[],previews:[]}
  }})
  t.after(async()=>{await c.dispose();dom.window.close()})
  await wait()
  const header=c.home.querySelector('.tide-header')
  assert.equal(header.querySelectorAll('button:not([hidden] *)').length,1)
  assert.equal(c.desk.nav.hidden,true)
  assert.equal(header.querySelector('select'),null)
  assert.equal(header.textContent,'')
  assert.ok(header.querySelector('[aria-label="历史记录"] svg'))
  c.original.textContent='保持当前输入'
  c.archive.trigger.click()
  await wait()
  assert.ok(c.home.hasAttribute('data-archive'))
  assert.equal(c.home.querySelector('dialog'),null)
  assert.ok(calls.find(x=>x.op==='history').all)
  assert.match(c.archive.body.textContent,/旧输入/)
  c.archive.traceButton.click()
  await wait()
  const trace=calls.find(x=>x.action==='trace')
  assert.equal(trace.recording,archived.id)
  assert.equal(trace.project,archived.project)
  c.document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape'}))
  assert.ok(c.archive.page.hidden)
  assert.equal(c.original.textContent,'保持当前输入')
  assert.equal(calls.some(x=>['cancel','finish','dispatch','create'].includes(x.action??x.op)),false)
})

test('the archive reads legacy groups but the desk cannot create a new group',async t=>{
  const {service}=await setup(t)
  assert.deepEqual(service.archiveGroups().sort(),['inbox','legacy'])
  await assert.rejects(service.action({action:'create',name:'unsupported'}))
  service.event({project:'legacy',recording:'old'},{role:'report',stage:'end'})
  assert.equal((await service.action({action:'trace'})).length,0)
  assert.equal((await service.action({action:'trace',all:true}))[0].recording,'old')
})

test('speech changes the actual task view, skips repeated boundaries and keeps internal notes out of the desk',async t=>{
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>')
  const jobs=['每日选题看板页面','每日选题与口播文案'].map((title,i)=>({
    id:'j'+i,task:{title,kind:i?'topics':'page'},state:i?'blocked':'fixing',status:'内部审核截图长文',version:1,attempt:2,
    result:{...draft,blocks:[{type:'topic',heading:'试一试',script:'一二三'}]},brief:{headline:'执行中断',highlights:['内部审核截图长文']}
  }))
  const calls=[]
  const c=new TideOutlineController({document:dom.window.document,managed:true,request:async(op,p)=>{
    calls.push(op)
    if (op==='start') return {id:'r'}
    if (p.action==='sync') return {revision:'x',jobs,previews:[]}
    return {}
  }})
  t.after(async()=>{await c.dispose();dom.window.close()})
  await wait()
  assert.doesNotMatch(c.todos.textContent,/内部审核|修改中|第 2 轮|执行中断/)
  c.start({});await wait()
  let text='',revision=0
  function speak(sentence) {
    text+=sentence
    c.transcript({text,revision:++revision,semanticEnd:text.length},c.run)
  }
  c.previousBoard={title:'原来的汇报',format:'text',paragraph:'保留这一段。',points:[{lead:'重点',text:'保留这一段。'}]}
  speak('帮我打开每日选题看板。')
  assert.equal(c.desk.selected.id,'j0')
  assert.ok(c.todos.hidden && !c.surface.classList.contains('has-tasks'))
  speak('下一个视图。')
  assert.equal(c.desk.selected.id,'j1')
  assert.match(c.desk.left.textContent,/篇口播稿/)
  assert.match(c.desk.left.textContent,/预计口播时长/)
  assert.doesNotMatch(c.desk.left.textContent,/内部审核|执行中断/)
  c.transcript({text,revision,deepEnd:text.length},c.run)
  assert.equal(c.desk.selected.id,'j1')
  speak('展开任务列表。')
  assert.equal(c.todos.hidden,false)
  speak('切换到第一个任务。')
  assert.equal(c.desk.selected.id,'j0')
  assert.ok(c.todos.hidden)
  speak('换一个视图。')
  assert.equal(c.desk.selected.id,'j1')
  speak('打开第一个。')
  assert.equal(c.desk.selected.id,'j0')
  speak('回到首页。')
  assert.equal(c.content.querySelector('.tide-paragraph').textContent,'保留这一段。')
  assert.equal(c.desk.selected,undefined)
  assert.ok(c.todos.hidden)
  assert.ok(!calls.includes('report'))
})

test('installed workflow uses persisted steps after restart, rejects stale versions and ignores injected instructions',async t=>{
  const inputs=[]
  const store=await setup(t,async(role,input,signal,trace)=>{
    if(role==='execute')return {...draft,blocks:[{type:'agent',heading:'早报',body:'粘贴原文',label:'生成',steps:['去重','写作']}]}
    if(role==='audit')return {pass:true,status:'通过',fixes:[]}
    if(role!=='product')return summary
    inputs.push(input)
    trace({stage:'start',role,sessionId:'step'+inputs.length})
    return input.step+'结果'
  })
  await store.service.action({action:'dispatch',recording:'r',tasks:[task]})
  await wait()
  const [preview]=store.service.snapshot('inbox').previews
  await store.service.action({action:'preview',ticket:preview.ticket,image:'image'})
  await wait()
  const db=await store.restart()
  const [j]=db.snapshot('inbox').jobs
  const data={action:'product',id:j.id,version:j.version,operation:'workflow',index:0,input:'原文',steps:['伪造']}
  await assert.rejects(db.action({...data,version:999}),/product_unavailable/)
  await assert.rejects(db.action({...data,operation:'rewrite'}),/unknown_product_action/)
  assert.deepEqual(await db.action(data),{text:'写作结果'})
  assert.deepEqual(inputs.map(i=>i.step),['去重','写作'])
  assert.equal(inputs[1].previous,'去重结果')
  assert.equal(db.snapshot('inbox').jobs.length,1)
})

test('report shortcuts preserve scope, reading position and history origin',async t=>{
  const dom=new JSDOM('<html lang="zh"><main id="tide-home"><header class="tide-header"></header></main></html>')
  const jobs=[{id:'a',task:{...task,project:'inbox'},session:'record',version:1,result:draft,state:'done'},
    {id:'b',task:doc,session:'other',version:1,result:draft,state:'done'}]
  const recent={recording:'record',title:'需求',format:'text',paragraph:'确认需求',points:[]}
  const c=new TideOutlineController({document:dom.window.document,managed:true,request:async(op,data)=>{
    if (op==='history') return {records:[],jobs}
    if (data.action==='overview') return {result:summary,reports:jobs}
    return {revision:'r',jobs,previews:[],recent}
  }})
  t.after(async()=>{await c.dispose();dom.window.close()})
  await wait()
  assert.equal(c.desk.results.textContent,'打开选题看板')
  c.content.scrollTop=74
  c.desk.results.querySelector('button').click()
  assert.ok(c.surface.classList.contains('plugin-wide'))
  c.content.scrollTop=0
  c.delivery.querySelector('.tide-back').click()
  assert.equal(c.content.scrollTop,74)
  assert.ok(c.todos.hidden)
  await c.desk.aggregate()
  assert.ok(c.todos.contains(c.desk.overview))
  assert.equal(c.content.hidden,false)
  assert.match(c.content.textContent,/确认需求/)
  await c.archive.open('tasks','a')
  c.archive.body.querySelector('.ar-actions .ar-primary').click()
  assert.equal(c.desk.selected.id,'a')
  c.delivery.querySelector('.tide-back').click()
  await wait()
  assert.equal(c.archive.page.hidden,false)
  assert.equal(c.archive.current.id,'a')
})
