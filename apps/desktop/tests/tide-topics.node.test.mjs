import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { buildView } from '../renderer/tide-work.js'
import { TideOutlineController } from '../renderer/tide-outline.js'
import { selectReportModel, parseReport } from '../voice-pipeline/report.mjs'
import { artifact } from '../voice-pipeline/work.mjs'

const blocks = Array.from({length:6},(_,i)=>({type:'topic',category:i%2?'观察':'沟通',heading:'标题'+i,body:'切入角度'+i,script:'具体口播内容'+i}))
const result = artifact('topics',{title:'职场成长',blocks})
const make = t => {
  const dom=new JSDOM('<html lang="zh"><body><main id="tide-home"><header class="tide-header"></header></main></body></html>',{url:'https://example.test'})
  t.after(()=>dom.window.close())
  return dom.window.document
}

test('six routing policies apply to both DeepSeek providers and leave third parties intact',()=>{
  for (const provider of ['deepseek-account','deepseek-official']) for (const model of ['deepseek-v4-pro','deepseek-flash']) {
    for (const [role,mode,reasoningEffort] of [['report','quick','off'],['report','deep','high'],['execute','deep','high'],['audit','quick','high'],['task-report','quick','off'],['overview','quick','high']]) {
      assert.deepEqual(selectReportModel({provider,model},role,mode),{provider,model:role==='execute'?'deepseek-v4-pro':'deepseek-flash',reasoningEffort})
    }
  }
  const third={provider:'custom',model:'other'}
  assert.equal(selectReportModel(third,'execute','deep'),third)
})

test('board requests use the topic plugin only when grounded in a topic request',()=>{
  for (const [source,kind] of [['帮我做一个选题看板','topics'],['帮我做选题库','topics'],['帮我做预算看板','page']]) {
    const task={kind:'page',source,title:source,brief:source}
    assert.equal(parseReport(JSON.stringify({title:'委派',points:[],tasks:[task]}),source).tasks[0].kind,kind)
  }
})

test('a generic page, duplicate titles or reused scripts fail the topic contract',()=>{
  for (const b of [{type:'paragraph'}, {...blocks[1],body:''}, {...blocks[1],category:''}, {...blocks[1],heading:'标题 0'}, {...blocks[1],script:blocks[0].script}]) {
    assert.throws(()=>artifact('topics',{title:'选题库',blocks:[blocks[0],b]}),/missing_topic|invalid_artifact/)
  }
})

test('browse, shortlist, filter, edit, reopen, isolate revisions and transfer the latest script',t=>{
  const doc=make(t)
  let sent
  const open=(storageId='job.1')=>buildView(doc,result,{storageId,use:text=>{sent=text}}).root
  let root=open()
  const one=s=>root.querySelector(s)
  const count=()=>root.querySelectorAll('article').length
  assert.equal(count(),6)
  assert.equal(one('textarea'),null)
  one('.save').click()
  one('footer select').value='已入选'
  one('footer select').onchange()
  one('.tools button:nth-child(2)').click()
  assert.equal(count(),1)
  one('.title').click()
  const script=root.querySelectorAll('textarea')[1]
  script.value='今天的最新版'
  script.oninput()
  root=open()
  one('.tools button:nth-child(4)').click()
  assert.equal(count(),1)
  assert.equal(one('.save').getAttribute('aria-pressed'),'true')
  one('.search').value='不存在'
  one('.search').oninput()
  assert.equal(count(),0)
  one('.empty button').click()
  one('.tools select').value='沟通'
  one('.tools select').onchange()
  assert.equal(count(),3)
  one('.search').value='最新版'
  one('.search').oninput()
  assert.equal(count(),1)
  one('footer button').click()
  one('.editor .primary').click()
  assert.equal(sent,'今天的最新版')
  assert.equal(open('job.2').querySelector('.save').getAttribute('aria-pressed'),'false')
  assert.doesNotMatch(buildView(doc,result).markup,/最新版/)
})

test('new topics can start without a script and survive reopening',t=>{
  const doc=make(t)
  const open=()=>buildView(doc,result,{storageId:'job.1'}).root
  const root=open()
  root.querySelector('.primary').click()
  const title=root.querySelector('.editor input')
  title.value='新想法'
  title.oninput()
  assert.equal(root.querySelector('.editor .primary').disabled,true)
  root.querySelector('.editor button.push').click()
  assert.match(open().textContent,/新想法/)
})

test('desktop opens an old topic delivery at full width with an optional brief',async t=>{
  const document=make(t)
  const jobs=[{id:'old',task:{kind:'topics',title:'选题'},version:1,state:'done',result:{title:'旧选题',blocks}}]
  const c=new TideOutlineController({document,managed:true,request:async()=>({revision:'r',jobs,previews:[]})})
  try {
    await new Promise(resolve=>setImmediate(resolve))
    c.desk.open(jobs[0])
    assert.ok(c.surface.classList.contains('plugin-wide'))
    assert.ok(c.delivery.lastChild.shadowRoot.querySelector('.library'))
    c.delivery.querySelector('.plugin-summary').click()
    assert.ok(!c.surface.classList.contains('plugin-wide'))
    c.closeResult()
  } finally { await c.dispose() }
})

test('24 topics with long scripts fit the screenshot limit without executing model content',t=>{
  const rows=Array.from({length:24},(_,i)=>({...blocks[0],heading:'<script>坏标题</script>'+i,script:'稿'.repeat(7900)+i,body:'角度'.repeat(2000)}))
  const {markup}=buildView(make(t),artifact('topics',{title:'测试',blocks:rows}))
  assert.ok(markup.length<180000)
  assert.doesNotMatch(markup,/<script|<img|<iframe|<textarea|onclick=/i)
})

test('rewrite offers a preview, protects concurrent edits and persists an accepted script',async t=>{
  const doc=make(t)
  const open=()=>buildView(doc,result,{storageId:'job.1',run:async p=>({text:p.script+'新版'})}).root
  const root=open()
  root.querySelector('.title').click()
  const [,,feedback,preview]=root.querySelectorAll('textarea')
  const script=root.querySelectorAll('textarea')[1]
  const [generate,accept]=root.querySelectorAll('details button')
  feedback.value='更简洁'
  await generate.onclick()
  assert.notEqual(script.value,preview.value)
  script.value='我自己编辑';script.oninput()
  accept.click()
  assert.equal(script.value,'我自己编辑')
  await generate.onclick()
  accept.click()
  const restored=open()
  restored.querySelector('.title').click()
  assert.equal(restored.querySelectorAll('textarea')[1].value,'我自己编辑新版')
})
test('agent blocks render plain text and restore the previous result',async t=>{
  const doc=make(t)
  const block={type:'agent',heading:'早报',label:'写作',body:'输入原文',steps:['提炼要点']}
  const app=artifact('page',{title:'新闻',blocks:[block]})
  assert.throws(()=>artifact('page',{title:'新闻',blocks:[{...block,steps:[]}]}))
  const open=()=>buildView(doc,app,{storageId:'news.1',run:async p=>({text:'<b>'+p.input})}).root
  const root=open(),input=root.querySelector('textarea')
  input.value='原文';input.oninput()
  await root.querySelector('button').onclick()
  assert.equal(open().querySelector('output').textContent,'<b>原文')
  assert.equal(root.querySelector('output b'),null)
})
