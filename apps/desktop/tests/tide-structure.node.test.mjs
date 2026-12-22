import {test} from 'node:test'
import assert from 'node:assert/strict'
import {IdeaRecorder,fragments} from '../renderer/tide-recorder.js'
import {classify,parseStructure} from '../voice-pipeline/recorder.mjs'

const tick=()=>new Promise(resolve=>setImmediate(resolve))
function recorder(request=async()=>{throw Error('offline')},storage) {
  return new IdeaRecorder(request,()=>{},new AbortController().signal,storage)
}
const leaves=r=>r.block()?.paths.map(p=>p.at(-1))??[]
test('edits replace only a specific numeric value and keep raw text, qualifier and other fields',()=>{
  const r=recorder()
  r.append('1','基础版预算 200 元，专业版预算 700 元。')
  r.append('2','专业版预算改成 900 元。')
  r.append('3','900 是全年上限，不是每个月。')
  assert.deepEqual(leaves(r),['基础版预算 200 元','专业版预算改成 900 元。','900 是全年上限，不是每个月。'])
  assert.equal(r.rows[0].text,'基础版预算 200 元，专业版预算 700 元。')
  r.remove('2')
  assert.match(leaves(r).join(),/700 元/)
})
test('a new month, hypothetical change, quoted example or unresolved referent never deletes named facts',()=>{
  const r=recorder()
  r.append('a','五月收入 100 元，六月收入 200 元。')
  for(const [i,text] of ['七月收入改为 400 元。','如果五月收入改成 800 元，再讨论。','他说“六月收入改成 600 元”。','改为 300 元。','六月收入不要改成 88 元。'].entries()){
    r.append('b'+i,text)
    assert.ok(leaves(r).includes('五月收入 100 元'))
    assert.ok(leaves(r).includes('六月收入 200 元。'))
  }
})
test('a different named object with the same unit is not replaced by a generic overlap',()=>{
  const r=recorder()
  r.append('a','广告预算 100 元。')
  r.append('b','采购预算改为 200 元。')
  assert.deepEqual(leaves(r),['广告预算 100 元。','采购预算改为 200 元。'])
})
test('list and quote boundaries retain qualifiers, quoted punctuation and 0',()=>{
  assert.deepEqual(fragments('禁止删除文件、发布内容。').map(p=>p.group),['禁止','禁止'])
  assert.deepEqual(fragments('显示“苹果、橙子”，预算 0 元。').map(p=>p.text),['显示“苹果、橙子”','预算 0 元。'])
  assert.equal(fragments('如果网络中断，先保存原文。').length,1)
  assert.equal(fragments('预算 1,000 元。').length,1)
})
test('ordinal removal requires an unambiguous group',()=>{
  const r=recorder()
  r.append('a','有两个渠道，线上和线下。')
  r.append('b','有两个阶段，试用和上线。')
  r.append('c','去掉第二个。')
  assert.ok(leaves(r).includes('线下')&&leaves(r).includes('上线'))
  r.append('d','删除第二个阶段。')
  assert.ok(leaves(r).includes('线下')&&!leaves(r).includes('上线'))
})
test('bad labels, references, duplicate operations and invented fragments are rejected atomically',()=>{
  for(const edit of [[[0,2,8,0]],[[0,0,8,10]],[[0,0,8,0],[0,0,8,0]],[[0,0,4,0]],[[0,0,'rewrite',0]]]){
    assert.throws(()=>parseStructure(JSON.stringify({labels:[8],edits:edit}),[['改成8天']],['7天']))
  }
})
test('Flash structured response routes subclauses, persists references, and replays without calls',async()=>{
  const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
  const ctx={agentDefaultModel:{currentSelection:()=>({provider:'deepseek-account',model:'deepseek-v4-pro'})},
    llm:{prepareCall:async config=>({config,async *stream(input){
      assert.equal(input.reasoningEffort,'off')
      const batch=JSON.parse(input.messages[0].content[0].text)
      assert.deepEqual(batch.prior,['下载时间 30 秒。'])
      assert.deepEqual(batch.parts,[['下载时间改为 15 秒','请画图。']])
      yield {type:'text-delta',index:0,text:'{"labels":[8],"edits":[[0,0,8,0],[0,1,9,-1]]}'}
      yield {type:'finish',reason:{kind:'stop'}}
    }})}}
  const r=recorder(async(_,p,signal)=>p.lines[0].includes('30')?{labels:['约束']}:classify(ctx,p,signal),storage)
  r.append('1','下载时间 30 秒。');await tick()
  r.append('2','下载时间改为 15 秒，请画图。');await tick()
  assert.deepEqual(leaves(r),['下载时间改为 15 秒'])
  const reopened=recorder(undefined,storage)
  for(const row of r.rows) reopened.append(row.id,row.text,false)
  assert.deepEqual(reopened.block(),r.block())
})
test('an explicit correction within a single utterance keeps its siblings and original words',()=>{
  const r=recorder()
  const source='交付时间 20 天，不对，交付时间改为 15 天，预算 0 元。'
  r.append('one',source)
  assert.deepEqual(leaves(r),['交付时间改为 15 天','预算 0 元。'])
  assert.equal(r.rows[0].text,source)
})
test('the active view keeps January, missing March and the enrollment setting across changes',()=>{
  const r=recorder()
  r.append('1','一月转化率 10.46%，二月 12%，三月暂时没有数据。')
  r.append('2','刚刚说错了，二月应是 11.8%。')
  r.append('3','录入声纹阈值 65%，唤醒阈值 60%。')
  r.append('4','只把唤醒改成 50%，录入不动。')
  r.append('5','刚才的唤醒值再改为 55%。')
  assert.deepEqual(leaves(r),['一月转化率 10.46%','二月应是 11.8%。','三月暂时没有数据。','录入声纹阈值 65%','刚才的唤醒值再改为 55%。'])
})
