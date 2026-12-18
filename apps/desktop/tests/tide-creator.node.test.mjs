import test from 'node:test'
import assert from 'node:assert/strict'
import {openStudio} from '../renderer/tide-studio-core.js'

function workspace(overrides={}){
  const entries=new Map()
  const storage={getItem:key=>entries.get(key),setItem:(key,value)=>entries.set(key,value)}
  const open=()=>openStudio('review',storage,{
    suggest:async()=>[
      {heading:'工具会让人更聪明吗',body:'效率和认知的区别',category:'AI',script:'先看一个实验。'},
      {heading:'复盘时间',body:'回顾',category:'工作',script:'这周做了什么？'},
    ],
    storyboard:async text=>[
      {heading:'全景',body:'房间的清晨',script:text},
      {heading:'特写',body:'屏幕上的时钟',script:''},
    ],
    ...overrides,
  })
  return {...open(),open}
}

test('topic drafts and angles survive reopening without a second inference',async()=>{
  const {run,open}=workspace()
  await run('topics.suggest',{direction:'职场'})
  const s=open().read()
  assert.equal(s.topics[0].angle,'效率和认知的区别')
  assert.equal(s.topics[0].category,'AI')
  assert.equal(s.topics[0].draft,'先看一个实验。')
  assert.equal(s.direction,'职场')
  assert.equal((await run('undo')).topics.length,0)
})

test('storyboards preserve the selected edited script and send each shot once',async()=>{
  const {run,open}=workspace()
  const {topics}=await run('topics.suggest',{direction:'职场'})
  const text='用户修改后的口播稿'
  await run('storyboard',{text,topicId:topics[0].id})
  const s=await run('shots.toCanvas')
  assert.equal(s.cards.length,2)
  assert.equal(s.cards[0].prompt,'全景 · 房间的清晨')
  assert.equal(s.shots[0].voice,text)
  assert.equal(s.topics[1].draft,'这周做了什么？')
  assert.equal(s.topics[0].draft,text)
  await assert.rejects(run('shots.toCanvas'),/已在画布/)
  assert.equal(open().read().cards.length,2)
  assert.equal((await run('undo')).cards.length,0)
})

test('two takes retain their own teleprompter snapshot and do not overwrite the draft',async()=>{
  const {run,open}=workspace()
  const {topicId}=await run('topic.add',{title:'第一条'})
  await run('draft.save',{text:'原稿'})
  await run('record.attach',{topicId,script:'录制一',asset:'a'})
  await run('topic.add',{title:'下一条'})
  await run('record.attach',{topicId,script:'录制二',asset:'b'})
  const {topics}=open().read()
  assert.equal(topics[0].draft,'原稿')
  assert.deepEqual(topics[0].takes.map(t=>t.script),['录制一','录制二'])
  assert.equal(topics[1].takes.length,0)
})

test('an interrupted storyboard cannot overwrite newer edits',async()=>{
  let release
  const {run,read}=workspace({storyboard:()=>new Promise(resolve=>{release=resolve})})
  const pending=run('storyboard',{text:'早期版本'})
  await run('update',{doc:'最新版本'})
  release([{heading:'远景',body:'房间'}])
  await assert.rejects(pending,/项目已变化/)
  assert.equal(read().doc,'最新版本')
  assert.equal(read().shots.length,0)
})

test('quota pressure prunes old undo frames before abandoning an edit',async()=>{
  let snapshot
  const store={getItem:()=>snapshot,setItem:(_,value)=>{
    if(JSON.parse(value).history.length>1)throw new DOMException('quota','QuotaExceededError')
    snapshot=value
  }}
  const model=openStudio('space',store,{})
  await model.run('topic.add',{title:'A'})
  await model.run('topic.add',{title:'B'})
  assert.equal(openStudio('space',store,{}).read().topics.length,2)
  assert.equal((await model.run('undo')).topics.length,1)
})

test('batch imports isolate each storyboard version and share IDs with single shot imports',async()=>{
  const {run,read}=workspace()
  const {topicId}=await run('topic.add',{title:'两套分镜'})
  await run('storyboard',{text:'原稿',topicId})
  const {shots}=await run('storyboard',{text:'二稿',topicId})
  assert.notEqual(shots[0].sequence,shots[2].sequence)
  assert.equal(shots[0].sequence,shots[1].sequence)
  const ids=shots.slice(2).map(s=>s.id)
  await run('shots.toCanvas',{ids:[ids[0]]})
  await run('shots.toCanvas',{ids})
  assert.deepEqual(read().cards.map(c=>c.shotId),ids)
  await assert.rejects(run('shots.toCanvas',{ids:['unknown']}),/已变化/)
  assert.equal(read().cards.length,2)
})
