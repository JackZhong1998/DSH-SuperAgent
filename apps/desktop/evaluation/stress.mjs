import {readFileSync,writeFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {TideOutlineController} from '../renderer/tide-outline.js'
import assert from 'node:assert/strict'

const queries=[]
for(let n=1;n<=20;n++) queries.push(
  '第'+n+'轮，我在考虑新用户第'+n+'次打开画布时的体验。',
  '这次要能先输入文字，稍后再用语音补充。',
  '第'+n+'个场景的原话展示目标是 '+(n+50)+' 毫秒。',
  '刚才第'+n+'个场景改成 '+(n+30)+' 毫秒。',
  '不要自动发布。',
  '保留原文和新的时间限制，后面我们再做选择。')
const dom=new JSDOM(readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8'))
const d=dom.window.document
const field=d.querySelector('#tide-draft')
const sent=[],ms=[]
const c=new TideOutlineController({document:d,request:async(op,p)=>{
  if(op==='classify') throw Error('offline')
  if(op==='create') return {sessionId:'long'}
  if(op==='send') sent.push(p.text)
  return {}
}})
try{
  for(const text of queries){
    field.value=text
    field.dispatchEvent(new dom.window.Event('input'))
    const start=performance.now()
    field.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter'}))
    ms.push(Number((performance.now()-start).toFixed(2)))
    await c.chat.admission
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.live.textContent,queries.slice(0,ms.length).join('\n'))
  }
  assert.deepEqual(sent,queries)
  assert.deepEqual(c.chat.recorder.rows.map(r=>r.text),queries)
  const p95=a=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1]
  const result={turns:queries.length,characters:queries.join('').length,first30:p95(ms.slice(0,30)),last30:p95(ms.slice(-30)),p95:p95(ms),max:Math.max(...ms)}
  console.log(result)
  writeFileSync(new URL('stress.json',import.meta.url),JSON.stringify({...result,ms,queries},null,2)+'\n')
}finally{c.dispose();dom.window.close()}
