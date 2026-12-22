import {readFileSync,writeFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'
import {setTimeout as wait} from 'node:timers/promises'
import {TideOutlineController} from '../renderer/tide-outline.js'
import {conversation} from '../voice-pipeline/canvas.mjs'
import {cases} from './cases.mjs'
import {boot} from './live.mjs'
const html=readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8')
const save=(name,content)=>writeFileSync(new URL(name,import.meta.url),content)
const live=process.argv.includes('--live')
const group=process.argv.find(arg=>arg.startsWith('--group='))?.slice(8)
const selected=cases.filter(([id])=>!group||group===id)
if(!selected.length) throw Error('Unknown group')
const rows=[]
const prefix=(live?'live':'offline')+(group?'-'+group:'')
const persist=()=>save(prefix+'.json',JSON.stringify(rows,null,2)+'\n')
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const elapsed=t=>Number((performance.now()-t).toFixed(2))
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function fixture(id) {
  const events=[]
  const ctx={
    sessions:{get:()=>undefined},agents:{get:()=>undefined},
    sessionQuery:{observeSession:async()=>({events,header:{},[Symbol.dispose](){}})},
    sessionController:{
      create:async()=>({sessionId:id}),
      prompt:async({content,requestId})=>{
        events.push({type:'user/message',surfaceOp:'append',data:{source:{kind:'user',rpcId:requestId},content}})
        return {accepted:true}
      },
    },
  }
  return (op,p)=>conversation(ctx,op,p,new AbortController().signal)
}
async function replay([id,name,turns],mode,host) {
  const dom=new JSDOM(html,{url:'https://localhost'})
  const {document}=dom.window
  const field=document.getElementById('tide-draft')
  const inbox=[],history=[]
  const route=host?.request ?? fixture(id)
  let gold,labels,started,classifiedMs,previous=[],error
  const c=new TideOutlineController({document,request:async(op,p)=>{
    if(op==='classify'){
      if(mode==='fallback') throw Error('offline')
      if(mode==='reference') return {labels:gold}
      try {
        const result=await route(op,p)
        labels=result.labels
        classifiedMs=elapsed(started)
        return result
      } catch(e) {error=e.code??e.name;throw e}
    }
    if(op==='send') inbox.push(p)
    return route(op,p)
  }})
  try {
    for(const [i,[query,expected,criterion,rules={}]] of turns.entries()) {
      gold=expected.split(' ');labels=classifiedMs=error=undefined
      const parts=query.split(/(?<=[。！？；])|\n+/u).map(s=>s.trim()).filter(Boolean)
      if(gold.length!==parts.length) throw Error('Label count mismatch '+id+(i+1))
      history.push(query)
      field.value=query
      field.dispatchEvent(new dom.window.Event('input'))
      started=performance.now()
      field.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter'}))
      const inputMs=elapsed(started)
      const immediate=c.live.textContent===history.join('\n')
      await c.chat.admission
      await tick()
      if(c.chat.sendError || !inbox[i]) throw Error('admission_failed')
      const result=host?await host.settle(c.chat.id,inbox[i].requestId):null
      while(c.chat.recorder.busy && elapsed(started)<5000) await wait(10)
      await c.poll()
      const checks={
        caption:immediate && c.live.textContent===history.join('\n'),
        inbox:equal(inbox.map(x=>x.text),history) && new Set(inbox.map(x=>x.sessionId)).size===1,
        history:equal((await route('canvas',{sessionId:c.chat.id})).sources.map(s=>s.text),history),
        recorder:equal(c.chat.recorder.rows.map(r=>r.text),history.flatMap(s=>s.split(/(?<=[。！？；])|\n+/u).map(x=>x.trim()).filter(Boolean))),
        speed:inputMs<=100,
      }
      const leaves=[...c.board.querySelectorAll('[data-id="@recording"] li')].filter(li=>!li.querySelector('ul')).map(li=>li.textContent)
      const blocks=c.chat.blocks??[]
      const visible=[...c.board.children].map(el=>el.dataset.type)
      if(mode!=='fallback'){
        if(rules.obsolete) checks.correction=leaves.some(l=>l.includes(rules.active))&&!leaves.some(l=>l.includes(rules.obsolete))
        if(rules.split) checks.separate=rules.split.every(v=>leaves.some(l=>l.includes(v)&&rules.split.filter(w=>l.includes(w)).length===1))
        if(rules.once) checks.dedup=leaves.filter(l=>l===rules.once).length===1
        if(gold.every(v=>v==='指令')) checks.notAnIdea=!leaves.includes(query)
      }
      if(host){
        checks.turn=result.reason==='completed'
        checks.labels=equal(labels,gold)
        checks.jobs=result.children.length===(rules.jobs??0)
        if(rules.types) checks.layout=equal(rules.exact?visible:blocks.map(b=>b.type),rules.types)
        if(rules.stable) checks.stable=previous.length>=rules.stable&&equal(previous.slice(0,rules.stable),blocks.slice(0,rules.stable))
        const body=blocks.at(-1)?.body??''
        if(rules.include) checks.include=rules.include.every(v=>body.includes(v))
        if(rules.omit) checks.omit=!!body&&!body.includes(rules.omit)
        if(rules.cells) checks.cells=rules.cells.every((cell,j)=>body.split('\n')[j]?.includes(cell))
        if(rules.clarify) checks.clarify=/[？?]/u.test(c.reply.textContent)&&equal(previous,blocks)
      }
      previous=structuredClone(blocks)
      rows.push({mode,id:id+(i+1),name,query,criterion,gold,rules,checks,inputMs,classifiedMs,error,labels,leaves,
        ...(host?{session:c.chat.id,turnMs:elapsed(started),result,blocks,visible,reply:c.reply.textContent}:{})})
      if(host) persist()
    }
  } finally {c.dispose();dom.window.close()}
}
const host=live?await boot():null
try{
  for(const mode of live?['live']:['fallback','reference']) for(const item of selected) await replay(item,mode,host)
  persist()
  const stats={}
  for(const mode of new Set(rows.map(r=>r.mode))){
    const list=rows.filter(r=>r.mode===mode)
    const timing=list.map(r=>r.inputMs).sort((a,b)=>a-b)
    const percentile=p=>timing[Math.ceil(p*timing.length)-1]
    const summary=stats[mode]={turns:list.length,p50:percentile(.5),p95:percentile(.95),max:timing.at(-1)}
    for(const key of new Set(list.flatMap(r=>Object.keys(r.checks)))){
      const scope=list.filter(r=>r.checks[key]!==undefined)
      summary[key]={pass:scope.filter(r=>r.checks[key]).length,total:scope.length,fail:scope.filter(r=>!r.checks[key]).map(r=>r.id)}
    }
  }
  save(prefix+'-summary.json',JSON.stringify(stats,null,2)+'\n')
  console.log(JSON.stringify(stats))
}finally{await host?.close()}
