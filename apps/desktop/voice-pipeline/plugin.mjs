import { supervision,taskCriteria } from './supervision.mjs'
import { classify, compose, understand } from './recorder.mjs'
/** Desktop-only speech pipeline plugin. Authenticated routes reuse DeepSeek providers; no key reaches the page. */
import { canvasTool, conversation } from './canvas.mjs'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SmartTurn, EndpointDetector, localTurnRuntime } from './endpoint.mjs'
import { LiveTranscript, liveOptions } from './transcript.mjs'
const require = createRequire(new URL('../../../node_modules/.pnpm/node_modules/voice-pipeline.js', import.meta.url))
export const name = 'tide-voice-pipeline'
export const inject = ['llm','agentDefaultModel','agents','tools','webServer','sessions','sessionController','sessionQuery','subagents']

/** Encode bounded captured mono PCM for the existing DeepSeek recognizer. */
export function wave(samples) {
  const out = Buffer.alloc(44 + samples.length * 2)
  out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22)
  out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36); out.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((v, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * (v < 0 ? 32768 : 32767)), 44 + i * 2))
  return out
}

async function readJson(request, maxBytes) {
  let size = 0; const chunks = []
  for await (const chunk of request) { size += chunk.length; if (size > maxBytes) throw new Error('request_too_large'); chunks.push(chunk) }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function pcm(value, limit) {
  if (typeof value !== 'string' || value.length > Math.ceil(limit * 4 / 3) * 4) throw new Error('invalid_audio')
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length % 4 || bytes.toString('base64') !== value || bytes.length > limit * 4) throw new Error('invalid_audio')
  const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
  if (samples.some(v => !Number.isFinite(v) || Math.abs(v) > 1.01)) throw new Error('invalid_audio')
  return samples
}

/** Mount only in the user's local desktop profile; no shipped defaults are changed. */
// The bound caller owns every task. No caller-supplied parent/session IDs.
export function meetingTools(defineTool,ctx,supervisor) {
  const jobs=new Map()
  function owner(exec) {
    const session=exec.agent?.session
    if (!session?.id || session.header.origin==='subagent' || ctx.agents.get(session.id)!==exec.agent) throw Error('meeting_owner_required')
    return session
  }
  const output={schema:{type:'string'},render:(_,value)=>[{type:'text',text:value}]}
  return [defineTool({
    name:'tide_dispatch',
    description:'用户明确要求派发或委托会议任务时调用，每项一次。启动独立 DSH 执行 Agent，由 Host 自动逐项验收、补交并同步任务栏。普通记录、待办、仅讨论、引文、未确认的高风险操作不要调用。收到回执后不重复派发。',
    parameters:{
      label:{type:'string',required:true,description:'简短任务名'},
      kind:{type:'string',required:true,enum:['research','execute']},
      text:{type:'string',required:true,description:'目标、用户确认的范围、要求及交付物'},
      criteria:{type:'array',items:{type:'string'},required:true,description:'1 至 8 条可从交付内容核验的要求，每项不超过240字'}
    },
    output:{...output,presentationMeta:(_,value)=>({tideTask:JSON.parse(value)})},
    async execute(args,exec) {
      const session=owner(exec)
      const {label,kind,text}=args
      if (!label.trim() || label.length>80 || !text.trim() || text.length>16000) throw Error('invalid_task')
      const reviewed=taskCriteria(args)
      const key=session.id+'/'+exec.callId
      if (!jobs.has(key)) {
        const job=(async()=>{
          const taskId=randomUUID()
          const {sessionId}=await delegate(ctx,{sessionId:session.id,label,kind,text:reviewed.text},exec.signal)
          const receipt={id:sessionId,taskId,label,kind,spec:text,criteria:reviewed.criteria}
          supervisor.start({id:taskId,parentId:session.id,sessionId,kind,text,criteria:receipt.criteria})
          return JSON.stringify(receipt)
        })()
        jobs.set(key,job)
        job.catch(()=>jobs.delete(key))
        if (jobs.size>512) jobs.delete(jobs.keys().next().value)
      }
      return jobs.get(key)
    }
  }),defineTool({
    name:'tide_task_status',
    description:'读取当前会话已派发任务的进度、补交次数、验收证据和缺口。省略 taskId 列出最近任务。仅查询，不重复派发。',
    parameters:{taskId:{type:'string',description:'tide_dispatch 回执里的 taskId'}},
    output,
    async execute({taskId},exec) {
      const parentId=owner(exec).id
      const view=await ctx.sessionQuery.observeSession(parentId,{signal:exec.signal,projectionMode:'none'})
      let items
      try {
        items=view.events.slice(view.inheritedEventCount??0).filter(e=>e.type==='tool/result' && !e.data.message.isError)
          .map(e=>e.data.meta?.tideTask).filter(t=>t && (!taskId || t.taskId===taskId)).slice(-20)
      } finally {view[Symbol.dispose]()}
      return JSON.stringify(await Promise.all(items.map(async t=>{
        const {phase,round,summary,gap,checks}=await supervisor.status({parentId,sessionId:t.id,taskId:t.taskId},exec.signal)
        return {taskId:t.taskId,label:t.label,phase,round,summary,gap,checks}
      })))
    }
  })]
}

// In-flight deliveries must never be evicted. Older receipts can be recovered from session events.
export function deliveryLedger() {
  const jobs=new Map(),settled=new Set()
  const lookup=(parent,id)=>jobs.get(parent+'/'+id)
  function once(parent,id,start) {
    const key=parent+'/'+id
    if (!jobs.has(key)) {
      const job=Promise.resolve().then(start)
      jobs.set(key,job)
      job.then(()=>{
        settled.add(key)
        if(settled.size>512) {
          const oldest=settled.values().next().value
          settled.delete(oldest)
          jobs.delete(oldest)
        }
      },()=>jobs.delete(key))
    }
    return jobs.get(key)
  }
  return {lookup,once}
}

export async function apply(ctx, config) {
  const deliveries=deliveryLedger()
  const supervisor=supervision(ctx,config)
  let synthesisReady
  async function synthesis() {
    if (!ctx.get('textToSpeech')) {
      const plugin=await import(require.resolve('@deepseek-ai/dsh-text-to-speech'))
      await ctx.plugin(plugin.default,{defaultProvider:'deepseek-tts'}).await()
    }
    const service=ctx.get('textToSpeech')
    const {selected,providers}=service.snapshot()
    if (selected==='deepseek-tts' && !providers.some(p=>p.id===selected)) {
      const provider=await import(require.resolve('@deepseek-ai/dsh-text-to-speech-deepseek'))
      await ctx.plugin(provider).await()
    }
    return service
  }
  const { defineTool } = await import(require.resolve('@deepseek-ai/dsh-tools'))
  ctx.effect(() => ctx.tools.register(canvasTool(defineTool)))
  for(const tool of meetingTools(defineTool,ctx,supervisor)) ctx.effect(()=>ctx.tools.register(tool))
  for (const key of ['python', 'smartTurnModel', 'sileroModel']) if (typeof config[key] !== 'string' || !config[key]) throw new Error(`Missing ${key}`)
  for (const key of ['pauseSeconds', 'completionThreshold', 'cloudTimeoutMs', 'maxSegmentSeconds']) {
    if (!Number.isFinite(config[key]) || config[key] <= 0) throw new Error(`Invalid ${key}`)
  }
  if (config.completionThreshold > 1 || config.maxSegmentSeconds < 1 || config.maxSegmentSeconds > 120) throw new Error('Invalid endpoint configuration')
  if (config.maxSilenceSeconds !== undefined && (!Number.isFinite(config.maxSilenceSeconds) || config.maxSilenceSeconds <= config.pauseSeconds)) throw new Error('Invalid review pause')
  if (!ctx.get('speechToText')) {
    const speech = await import(require.resolve('@deepseek-ai/dsh-experimental-speech-to-text'))
    const deepseekSpeech = await import(require.resolve('@deepseek-ai/dsh-speech-to-text-deepseek'))
    await ctx.plugin(speech.default, { defaultProvider: 'deepseek-asr', autoOrder: ['deepseek-asr'] }).await()
    await ctx.plugin(deepseekSpeech).await()
  }
  for (const [key,file] of [['smartTurnModel','smart-turn-v3.2-cpu.onnx'],['sileroModel','silero_vad.onnx']]) {
    const local=fileURLToPath(new URL('../resources/voice-models/semantic-turn/'+file,import.meta.url))
    if (!existsSync(config[key]) && existsSync(local)) config={...config,[key]:local}
  }
  if (process.env.DSH_DESKTOP_DEV_APP === '1') config={...config,...localTurnRuntime(config.python)}
  const smart = new SmartTurn(config)
  ctx.effect(() => () => smart.dispose())
  const recordings = new Map()
  const jobs = new Set()
  const remove = (id) => {
    const recording = recordings.get(id)
    if (recording) { recordings.delete(id); recording.abort.abort(); recording.stream?.end() }
  }
  const notify = (recording, type, value) => {
    const stream = recording.stream
    if (!stream || stream.destroyed || stream.writableEnded) return
    // SSE updates are complete snapshots, so a slow reader only needs the latest one.
    if (stream.writableNeedDrain) { recording.ssePending = { stream, type, value }; return }
    stream.write(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`)
  }
  const transcribe = async (samples, signal) => {
    const task = (async () => {
      const service = ctx.get('speechToText')
      const spec = service.resolve({ audio: wave(samples), providerId: 'deepseek-asr', language: 'auto' })
      const result = await service.transcribe(spec, AbortSignal.any([signal, AbortSignal.timeout(config.cloudTimeoutMs)]))
      return result.text
    })()
    jobs.add(task)
    try { return await task } finally { jobs.delete(task) }
  }
  ctx.effect(() => async () => { for (const id of recordings.keys()) remove(id); await Promise.allSettled(jobs);  })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/tide-voice', auth: 'required',
    handler: async (request, response, peer) => {
      if (request.method !== 'POST' || peer?.principal.kind !== 'owner') { response.writeHead(403).end(); return }
      const operation = new URL(request.url, 'http://localhost').pathname.slice('/tide-voice/'.length)
      const task = (async () => {
        const receivedAt=Date.now()
        const payload = await readJson(request, 750000)
        if (operation==='sample') {
          const sample=payload.background===true?'zh_1.wav':'zh_3.wav'
          const file=new URL('../resources/voice-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/'+sample,import.meta.url)
          const wav=await readFile(file)
          response.writeHead(200,{'content-type':'audio/wav','cache-control':'no-store'})
          response.end(wav)
          return
        }
        if (operation==='tts') {
          const abort=new AbortController()
          const cancel=()=>abort.abort()
          response.once('close',cancel)
          try {
            synthesisReady??=synthesis().catch(error=>{synthesisReady=undefined;throw error})
            return await streamSpeech(await synthesisReady,payload.text,response,AbortSignal.any([peer.signal,abort.signal,AbortSignal.timeout(90000)]))
          } finally {response.off('close',cancel)}
        }
        if (operation==='understand' && request.headers?.accept==='application/x-ndjson') {
          const abort=new AbortController()
          const cancel=()=>abort.abort()
          response.once('close',cancel)
          try {
            const signal=AbortSignal.any([peer.signal,abort.signal,AbortSignal.timeout(25000)])
            response.writeHead(200,{'content-type':'application/x-ndjson','cache-control':'no-store'})
            const send=value=>response.write(JSON.stringify(value)+'\n')
            const value=await understand(ctx,payload,signal,delta=>send({delta}))
            send({ok:true,value:{...value,clock:{in:receivedAt,out:Date.now()}}})
            response.end()
            return
          } catch (error) {
            if (!response.destroyed) response.end(JSON.stringify({ok:false,error:/^[a-z_-]+$/.test(error.message)?error.message:'voice_processing_failed'})+'\n')
            return
          } finally {response.off('close',cancel)}
        }
        if (operation==='understand') {
          const value=await understand(ctx,payload,AbortSignal.any([peer.signal,AbortSignal.timeout(25000)]))
          return {...value,clock:{in:receivedAt,out:Date.now()}}
        }
        if (operation==='history' && payload.progress && payload.parentId && payload.taskId) return supervisor.status(payload,peer.signal)
        if (operation==='history' && payload.receiptOnly) {
          const job=deliveries.lookup(payload.sessionId,payload.taskId||payload.requestId)
          return job ? {sessionId:(await job).sessionId} : conversation(ctx,'history',payload,peer.signal)
        }
        if (operation==='send' || operation==='dispatch' || operation==='delegate') {
          const {sessionId,requestId,label,text}=payload
          const parentId=operation==='dispatch' && payload.parentId || sessionId
          if (!sessionId || !/^[a-f0-9-]{36}$/.test(requestId)) throw Error('invalid_input')
          const job=deliveries.once(parentId,requestId,async()=>{
            if (operation==='delegate') {
              if (typeof label!=='string' || !label.trim() || typeof text!=='string' || !text.trim() || text.length>16000) throw Error('invalid_task')
              const kind=payload.kind==='execute'?'execute':'research'
              const reviewed=taskCriteria(payload)
              const child=await delegate(ctx,{sessionId,label,text:reviewed.text,kind},peer.signal)
              supervisor.start({id:requestId,parentId,sessionId:child.sessionId,kind,text,criteria:reviewed.criteria})
              return {sessionId:child.sessionId,result:child}
            }
            const task=operation==='dispatch' && payload.parentId
            if (task && (typeof text!=='string'||!text.trim())) throw Error('invalid_task')
            const reviewed=task?taskCriteria(payload):payload
            const result=await conversation(ctx,operation,{...payload,text:reviewed.text},peer.signal)
            if (task) supervisor.start({id:requestId,targetRequest:requestId,parentId,sessionId,text,criteria:reviewed.criteria,kind:'execute'})
            return {sessionId,result}
          })
          return (await job).result
        }
        if (operation==='brief' || operation==='draft') return compose(ctx,operation,payload,AbortSignal.any([peer.signal,AbortSignal.timeout(30000)]))
        if (operation==='classify') return classify(ctx,payload,AbortSignal.any([peer.signal,AbortSignal.timeout(3500)]))
        if (['create','canvas','history','newChat'].includes(operation)) return conversation(ctx,operation,payload,peer.signal)
        if (operation === 'ready') { await smart.ready(); return { ready: true, provider: 'deepseek-asr' } }
        if (operation === 'start') {
          const existing = [...recordings].find(([, r]) => r.peer === peer)
          if (existing) remove(existing[0])
          if (recordings.size >= 4) throw new Error('recording_busy')
          // SmartTurn.predict awaits readiness independently of audio ingestion.
          void smart.ready().catch(()=>{})
          const id = randomUUID(), abort = new AbortController()
          const live = payload.live === true
          // A preview can be revised. A final cut mid-word cannot. Prefer the
          // detected pause over a fixed 1.6 s cut, with a bound for monologues.
          const options = liveOptions(config)
          const detectorConfig = live ? options.detector : { ...config, speechPauseSeconds:.2, maxSilenceSeconds:config.maxSilenceSeconds??config.maxSegmentSeconds }
          const interval = detectorConfig.maxSegmentSeconds
          if (!Number.isFinite(interval) || interval < 1) throw new Error('invalid_interval')
          const recording = { id, peer, abort, live, detector: new EndpointDetector(detectorConfig, smart), busy: false }
          // Keep a bounded numeric tail so SSE coalescing cannot drop adjacent measurements.
          const events=[]
          let serial=0
          const trace=(name,fields)=> {
            events.push({serial:++serial,name,at:Date.now(),...fields})
            if (events.length>20) events.shift()
          }
          const measured=async (samples,signal)=>{
            const started=Date.now()
            const name=signal===abort.signal?'ASR 定稿':'ASR 预览'
            let ok=false
            try {
              const result=signal===abort.signal
                ? await liveFinal(transcribe,samples,signal)
                : await transcribe(samples,signal)
              ok=true
              return result
            } finally {
              trace(name,{started,duration:Math.round(samples.length/16),status:ok?'':signal.aborted?'取消':'失败'})
            }
          }
          recording.transcript = new LiveTranscript({ transcribe:live?measured:transcribe, signal: abort.signal, ...options.transcript,
            maxSegmentSamples: Math.round(interval * 16000), changed: value => {
              notify(recording, 'transcript', value)
            } })
          if (live) {
            recording.detector.trace=recording.transcript.trace=trace
            recording.transcript.events=events
          }
          peer.signal.addEventListener('abort', () => remove(id), { once: true, signal: abort.signal })
          recordings.set(id, recording)
          return live?{id,clock:{in:receivedAt,out:Date.now()}}:{id}
        }
        const recording = recordings.get(payload.id)
        if (!recording || recording.peer !== peer) throw new Error('recording_expired')
        if (operation === 'events') {
          const previous = recording.stream
          recording.stream = response; recording.ssePending = undefined
          previous?.end()
          response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'connection': 'keep-alive' })
          response.flushHeaders()
          response.on('drain', () => {
            const pending = recording.ssePending
            if (pending?.stream === response) {
              recording.ssePending = undefined
              notify(recording, pending.type, pending.value)
            }
          })
          const heartbeat = setInterval(() => {
            if (!response.writableNeedDrain && !response.writableEnded && !response.destroyed) response.write(': keepalive\n\n')
          }, 15000)
          heartbeat.unref()
          notify(recording, 'transcript', recording.transcript.snapshot())
          response.once('close', () => {
            clearInterval(heartbeat)
            if (recording.stream === response && !response.writableEnded) remove(payload.id)
          })
          return { streaming: true }
        }
        if (operation === 'cancel') { remove(payload.id); return { cancelled: true } }
        if (recording.busy) throw new Error('recording_busy')
        recording.busy = true
        try {
          if (operation === 'insert') {
            recording.transcript.append(recording.detector.splitForText())
            recording.transcript.insert(payload.text, payload.serial)
            return recording.transcript.snapshot()
          }
          if (operation === 'audio') {
            const samples = pcm(payload.pcm, 16000)
            if (recording.live) recording.transcript.feedLive(recording.detector,samples)
            else recording.transcript.append(recording.detector.feed(samples))
            // Smart Turn runs off the PCM path; an answer refers only to the captured boundary.
            const semantic = recording.live
              ? recording.detector.observe(recording.transcript, recording.abort.signal)
              : recording.detector.check(recording.abort.signal).then(boundary => recording.transcript.commit(boundary))
            jobs.add(semantic); void semantic.then(() => jobs.delete(semantic), () => jobs.delete(semantic))
            // Full text is emitted by SSE, not copied into each audio reply.
            return {}
          }
          if (operation === 'finish') {
            recording.transcript.append(recording.detector.finish())
            const text = await recording.transcript.finish()
            const { error, typedThrough, audio } = recording.transcript.snapshot()
            return { text, typedThrough, ...(recording.live?{events:recording.transcript.events,audio}:{}), ...(error ? {error} : {}) }
          }
          throw new Error('unknown_operation')
        } finally { recording.busy = false; if (operation === 'finish') remove(payload.id) }
      })()
      jobs.add(task)
      try {
        const result = await task
        if (!response.writableEnded && operation !== 'events' && operation !== 'tts') { response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify({ ok: true, value: result })) }
      }
      catch (error) {
        if (response.headersSent) {response.destroy();return}
        const safe = /^[a-z_-]+$/.test(error.message) ? error.message : error.code ?? 'voice_processing_failed'
        if (!response.destroyed) { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ok: false, error: safe })) }
      } finally { jobs.delete(task) }
    } }))
}

export async function delegate(ctx,{sessionId,label,text,kind},signal) {
  const live=ctx.agents.get(sessionId)
  const found=live?{agent:live}:await ctx.sessionController.resolveAgent(sessionId)
  if ('error' in found) throw found.error
  if (!ctx.subagents.getProvider('spawn')) throw Error('missing_spawn_provider')
  const started=await ctx.subagents.startActivation({
    parent:found.agent,provider:'spawn',label:label.slice(0,80),delivery:'parent',signal,
    prompt:[{type:'text',text:(kind==='execute'?'你是执行 Agent。直接完成下列已确认任务并交付成果和验证依据。严格限于授权范围，不对外发消息、不发布、不付费、不删除、不改权限。需要额外授权时报告阻塞。':'仅做只读调研。不要修改文件或对外发消息。明确区分可核实的事实和推断，无法访问资料时说明限制。严格按以下主题列出的原对象逐项比较，不得替换比较对象。')+'\n主题：'+label+'\n'+text}],
  })
  // Delivery and completion are owned by the native manager beyond the HTTP acknowledgement.
  started.result.catch(()=>{})
  return {sessionId:started.childId}
}

// Keep credentials and provider selection in the host. Begin the response only
// after the first audio bytes so auth failures still have a JSON error body.
const greetingDirectory=join(homedir(),process.platform==='darwin'?'Library/Caches':'.cache','dsh-meeting','greeting')
const greetingJobs=new Map()
async function greetingAudio(service,spec,directory) {
  const {id,audio}=spec.provider.info
  const key=createHash('sha256').update(JSON.stringify([id,spec.voice,spec.text,audio.sampleRate])).digest('hex')
  const file=join(directory,key+'.pcm')
  if (greetingJobs.has(file)) return greetingJobs.get(file)
  const job=(async()=>{
    const cached=await readFile(file).catch(()=>null)
    if (cached?.length && cached.length%2===0) return cached
    // Finish this one fixed phrase even when the speaker interrupts playback.
    const chunks=[]
    for await (const chunk of service.synthesize(spec,AbortSignal.timeout(30000))) chunks.push(Buffer.from(chunk))
    const pcm=Buffer.concat(chunks)
    if (!pcm.length || pcm.length%2) throw Error('empty_speech')
    const temp=file+'.'+randomUUID()
    try {
      await mkdir(directory,{recursive:true,mode:0o700})
      await writeFile(temp,pcm,{mode:0o600})
      await rename(temp,file)
    } catch {await unlink(temp).catch(()=>{})}
    return pcm
  })()
  greetingJobs.set(file,job)
  try {return await job} finally {greetingJobs.delete(file)}
}

export async function streamSpeech(service,text,response,signal,directory=greetingDirectory) {
  if (typeof text!=='string' || !text.trim() || text.length>5000) throw Error('invalid_speech')
  // Use the same provider and saved voice as the DSH reader.
  const spec=service.resolve({text})
  const {sampleRate,encoding}=spec.provider.info.audio
  if (encoding!=='pcm-s16le') throw Error('unsupported_audio')
  const stream=text==='你好，我在听。'
    ? [await greetingAudio(service,spec,directory)]
    : service.synthesize(spec,signal)
  let started=false
  for await (const chunk of stream) {
    signal.throwIfAborted()
    if (!chunk.byteLength) continue
    if (!started) {
      response.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store','x-sample-rate':String(sampleRate)})
      started=true
    }
    if (!response.write(chunk)) await once(response,'drain',{signal})
  }
  if (!started) throw Error('empty_speech')
  response.end()
}

// Keep an isolated breath or clipped syllable from occupying two cloud timeouts.
// Real words still go through ASR. A missed batch is surfaced to the user.
export async function liveFinal(transcribe,samples,signal,budget=samples.length<8000?2600:samples.length>64000?8000:5500) {
  const timeout=AbortSignal.timeout(budget)
  const combined=AbortSignal.any([signal,timeout])
  try {
    const text=await transcribe(samples,combined)
    combined.throwIfAborted()
    return text
  } catch(error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw Error('recognition_deadline')
    throw error
  }
}
