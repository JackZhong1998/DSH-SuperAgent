import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {streamSpeech} from '../voice-pipeline/plugin.mjs'
import {playback,passages} from '../renderer/tide-tts.js'
import {speaker} from '../renderer/tide-speaker.js'

test('meeting TTS inherits the configured DSH voice, streams PCM and rejects empty audio',async()=>{
  const service={
    snapshot:()=>({selected:'deepseek-tts'}),
    resolve(input){
      assert.deepEqual(input,{text:'早上好'})
      return {provider:{info:{audio:{encoding:'pcm-s16le',sampleRate:24000}}}}
    },
    async *synthesize(){yield Buffer.from([1,2]);yield Buffer.from([3,4])}
  }
  const out=[]
  const res={writeHead(code,h){out.push(code,h['x-sample-rate'],h['cache-control'])},write(data){return out.push(...data)},end(){out.push('done')}}
  const send=()=>streamSpeech(service,'早上好',res,new AbortController().signal)
  await send()
  assert.deepEqual(out,[200,'24000','no-store',1,2,3,4,'done'])
  service.synthesize=async function*(){}
  await assert.rejects(send(),/empty_speech/)
})

test('PCM split across network chunks schedules without gaps or losing the odd byte',async()=>{
  const bytes=new Uint8Array(3201)
  bytes[1]=128
  bytes[3200]=255
  const stream=new ReadableStream({start(c){c.enqueue(bytes);c.enqueue(Uint8Array.of(127));c.close()}})
  const view={fetch:async()=>new Response(stream,{headers:{'x-sample-rate':'8000'}})}
  const starts=[],buffers=[]
  const ctx={currentTime:0,createBuffer(_,n){
    const channel=new Float32Array(n)
    buffers.push(channel)
    return {getChannelData:()=>channel}
  },createBufferSource(){return {connect(){},start(t){starts.push(t);ctx.currentTime=t+.18;queueMicrotask(this.onended)}}}}
  let started=0
  await playback(view,ctx,'你好',new AbortController().signal,()=>started++)
  assert.equal(started,1)
  assert.equal(buffers[0][0],-1)
  assert.equal(buffers[1][0],32767/32768)
  assert.equal(starts[1],starts[0]+.2)
  const text='开会。'.repeat(41)+'海'.repeat(399)+'🐳'
  assert.equal(passages(text).join(''),text)
  assert.ok(passages(text).every(p=>p.length<=400&&p.isWellFormed()))
})

test('silent history and progress, one announcement, voice interruption and manual long reply',async t=>{
  const {window:w}=new JSDOM('<main><div id="meeting-say"><span></span></div><article></article></main>',{url:'https://localhost',pretendToBeVisual:true})
  t.after(()=>w.close())
  const d=w.document,chat={say:'上次会议'},calls=[]
  w.AudioContext=class {async resume(){}async close(){}}
  w.fetch=(_,opts)=>new Promise((resolve,reject)=>{
    calls.push([JSON.parse(opts.body).text,opts.signal])
    opts.signal.addEventListener('abort',()=>reject(opts.signal.reason))
  })
  const c={chat,document:d,view:w,home:d.querySelector('main'),reply:d.querySelector('article'),replyToggle:d.createElement('button')}
  const s=speaker(c,(el,key,fn)=>el?.addEventListener(key,fn),d.querySelector('#meeting-say'),d.querySelector('span'))
  const sync=()=>new Promise(r=>setImmediate(r))
  s.update(chat)
  chat.say='正在整理…'
  s.update(chat,true)
  chat.say='今天聊什么？'
  s.update(chat,true)
  s.update(chat,true)
  await sync()
  assert.deepEqual(calls.map(c=>c[0]),['今天聊什么？'])
  s.audio.voice(true)
  assert.ok(calls[0][1].aborted)
  s.audio.voice(false)
  d.dispatchEvent(new w.CustomEvent('tide:auto-speech',{detail:false}))
  chat.say='新的回复'
  s.update(chat,true)
  await sync()
  assert.equal(calls.length,1)
  d.dispatchEvent(new w.CustomEvent('tide:auto-speech',{detail:true}))
  chat.say='## 会议内容\n接下来要讨论的内容'
  s.update(chat,true)
  await sync()
  assert.equal(calls.length,1)
  d.querySelector('#meeting-presentation .speaker-play').click()
  await sync()
  assert.match(calls[1][0],/接下来要讨论的内容/)
  s.collapse()
  assert.ok(calls[1][1].aborted)
  s.dispose()
})

test('independent eyelids and lips leave the rest of the full portrait intact',async()=>{
  const {expression}=await import('../renderer/tide-speaker.js')
  const base={width:256,data:new Uint8ClampedArray(256*256*4).fill(220)}
  const frame={data:base.data.slice()}
  const pixel=(x,y)=>frame.data[4*(y*256+x)]
  expression(base,frame,1,0)
  assert.ok(pixel(104,137)<220 && pixel(149,122)<220)
  assert.equal(pixel(135,152),220)
  expression(base,frame,0,1)
  assert.equal(pixel(104,137),220)
  assert.ok(pixel(135,152)<220)
  assert.equal(pixel(90,90),220)
  expression(base,frame,0,0)
  assert.deepEqual(frame.data,base.data)
})

test('show and speak greeting only at first capture, keep greeting out of notes',t=>{
  const {window:w}=new JSDOM('<main><button id="tide-return"></button><div id="meeting-say"><span></span></div><article></article></main>',{url:'https://localhost'})
  t.after(()=>w.close())
  const d=w.document,chat={say:'之前的建议'},calls=[]
  const c={chat,document:d,view:w,home:d.querySelector('main'),reply:d.querySelector('article'),replyToggle:d.createElement('button')}
  const s=speaker(c,(el,key,fn)=>el?.addEventListener(key,fn),d.querySelector('#meeting-say'),d.querySelector('span'))
  s.audio.announce=text=>calls.push(text)
  d.querySelector('button').click()
  assert.equal(d.querySelector('span').textContent,'之前的建议')
  assert.equal(calls.length,0)
  d.dispatchEvent(new w.Event('tide:recording-start'))
  assert.equal(d.querySelector('span').textContent,'你好，我在听。')
  d.dispatchEvent(new w.Event('tide:recording-stop'))
  assert.equal(d.querySelector('span').textContent,'之前的建议')
  d.dispatchEvent(new w.Event('tide:recording-start'))
  assert.deepEqual(calls,['你好，我在听。'])
  assert.equal(chat.say,'之前的建议')
  assert.deepEqual(chat.shortReplies,['之前的建议'])
  s.dispose()
})

test('fixed greeting shares synthesis and reuses disk audio per voice only',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const dir=await mkdtemp(tmpdir()+'/hello-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  let voice='stella',calls=0
  const service={
    resolve:({text})=>({text,voice,provider:{info:{id:'test',audio:{sampleRate:24000,encoding:'pcm-s16le'}}}}),
    async *synthesize(){calls++;yield Buffer.from([1,2])},
  }
  const send=(text='你好，我在听。')=>streamSpeech(service,text,{writeHead(){},write(b){assert.deepEqual([...b],[1,2]);return true},end(){}},new AbortController().signal,dir)
  await Promise.all([send(),send()])
  await send()
  assert.equal(calls,1)
  voice='tide'
  await send()
  await send('其他回复')
  await send('其他回复')
  assert.equal(calls,4)
})
test('listening moves the fins and eyes independently of the hand and face outline',async()=>{
  const {expression}=await import('../renderer/tide-speaker.js')
  const base={width:256,data:Uint8ClampedArray.from({length:256*256*4},(_,i)=>(i%4===0?i>>10:(i>>2)%256))}
  const out={data:base.data.slice()}
  expression(base,out,0,0,{attention:1,gaze:1,breath:.6})
  const changed=(x,y)=>out.data[(y*256+x)*4]!==base.data[(y*256+x)*4]
  assert.ok(changed(46,158)&&changed(214,126)&&changed(107,135))
  assert.ok(!changed(109,168)&&!changed(138,170))
})
