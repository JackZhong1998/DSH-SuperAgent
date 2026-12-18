import {openStudio,tools,targetTool} from "../renderer/tide-studio-core.js"
const data = new Map()
const storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
const host = {
  news:async()=>[{url:'https://example.org/a',title:'测试新闻',date:'2026-01-01'}],
  suggest:async()=>['选题 A','选题 B'],
  write:async t=>t.title+' 的稿件',
  generate:async p=>p.reference ? 'video1':'image1'
}
const open = () => openStudio('test',storage,host)
const {run,read} = open()
function assert(ok){if(!ok) throw Error('验证失败')}
await run('clip.add',{asset:'a',duration:10})
await run('seek',{time:4})
await run('split')
assert(read().clips[1].begin===4)
await run('trim',{value:3})
assert(read().clips[1].end===7)
await run('remove')
assert(read().clips.length===1)
await run('undo')
assert(open().read().clips.length===2)
await run('canvas.add',{kind:'image',prompt:'雨夜'})
await run('canvas.generate')
await run('canvas.add',{kind:'video',prompt:'推镜',parent:read().cardId})
await run('canvas.generate')
assert(read().cards[1].asset==='video1')
await run('news.refresh')
await run('news.refresh')
assert(read().news.length===1)
await run('topics.suggest',{url:read().news[0].url,direction:'产品'})
await run('select',{list:'topics',id:read().topics[0].id})
await run('draft.write')
assert(read().topics[0].draft==='选题 A 的稿件')
await run('record.attach',{script:read().topics[0].draft,asset:'take1'})
assert(open().read().topics[0].takes[0].asset==='take1')
assert(!openStudio('other',storage,host).read().topics.length)

tools.forEach((name,i)=>assert(targetTool('帮我打开'+name)===i))
assert(targetTool('以后再做一个剪辑时间线')===-1)
assert(targetTool('打开时间线，删除第三段并导出')===-1)
assert(targetTool('帮我做一个能自动更新的数据看板')===-1)
assert(targetTool('打开自媒体工作台。')===0)
