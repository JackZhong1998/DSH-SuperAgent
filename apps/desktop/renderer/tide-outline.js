import { Resampler } from './tide-audio.js'
import { meeting,progressQuery,reviseNote,topicCommand } from './tide-meeting.js'
import { handoff } from './tide-handoff.js'
import { IdeaRecorder } from './tide-recorder.js'
import { renderReply } from './tide-markdown.js'
import { paint } from './tide-canvas.js'
import { composer } from './tide-materials.js'
const messages = {
  zh: { listening: '正在听你说…', processing: '正在转写并整理要点…', empty: '没听清，请再说一次。', error: '转写未完成，请检查登录和网络后重新唤醒', transcript: '语音和文字原文',
    errors: { recognition_deadline:'部分语音识别超时，请核对原文。', pipeline_not_enabled: '语音转写服务未启用，请重启应用', 'service-unavailable': 'DeepSeek 转写服务不可用，请检查网络后重新唤醒', 'rate-limited': '转写请求过于频繁，请稍后重新唤醒', timeout: '转写请求超时，请检查网络', transcription_backlog: '转写积压，部分语音未转写，录音仍在继续', audio_backlog: '音频处理跟不上，已结束录音，请重试', semantic_python_unavailable: '语义断句服务未就绪，请重启应用', semantic_model_timeout: '语义模型加载超时，请重启应用', recording_expired: '本次录音已过期，请重新唤醒', summary_format_invalid: '要点生成失败，已保留转写文字', summary_incomplete: '要点生成未完成，已保留转写文字', 'sign-in-required': '请先在工作台登录 DeepSeek', 'api-key-invalid': 'DeepSeek 凭证不可用，请在工作台检查', voice_processing_failed: '转写服务未完成，请检查 DeepSeek 登录与网络' } },
  en: { listening: 'Listening…', processing: 'Transcribing and organizing…', empty: 'No speech recognized. Please try again.', error: 'Transcription failed. Check sign-in and network, then wake again.', transcript: 'Voice and text transcript', errors: {} },
}
function base64(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
  let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

export class TideOutlineController {
  constructor({document, request, follow, facilitate=false}) {
    this.document=document
    this.view=document.defaultView
    this.home=document.getElementById('tide-home')
    this.request=request
    this.follow=follow
    this.text=messages[(document.body.dataset.tideLocale || document.documentElement.lang).startsWith('zh')?'zh':'en']
    this.events=new this.view.AbortController()
    this.surface=document.createElement('div')
    this.surface.id='tide-outline'
    this.home.append(this.surface)
    const add=(tag,cls)=>{
      const el=document.createElement(tag)
      el.className=cls
      this.surface.append(el)
      return el
    }
    this.board=add('div','board')
    this.board.id='tide-board'
    this.board.hidden=true
    this.replyToggle=add('button','reply-toggle')
    this.replyToggle.type='button'
    this.replyToggle.setAttribute('aria-controls','meeting-reply')
    this.replyToggle.onclick=()=>this.toggleReply(!this.showReply)
    this.reply=add('div','reply')
    this.reply.id='meeting-reply'
    this.toggleReply(false)
    this.live=add('p','live')
    this.live.setAttribute('aria-label',this.text.transcript)
    this.status=add('p','meeting-status')
    this.surface.prepend(this.status)
    this.status.setAttribute('role','status')
    this.chats=new Map()
    this.chat={}
    const on=(el,name,fn)=>el?.addEventListener(name,fn,{signal:this.events.signal})
    on(document,'tide:recording-start',e=>{
      if (this.run?.probe) this.cancel()
      this.start(e.detail)
    })
    on(document,'tide:recording-audio',e=>this.enqueue(e.detail.samples))
    on(document,'tide:recording-stop',()=>this.finish(this.run))
    on(document,'tide:recording-discard',()=>this.cancel())
    this.handoff=handoff(this,on)
    if (facilitate) {
      this.meeting=meeting(this,on)
      const composer=document.getElementById('tide-composer')
      if(composer) {
        this.live.tabIndex=0
        const row=document.createElement('div')
        row.className='meeting-input-history'
        row.append(this.live,this.meeting.delivery)
        composer.prepend(row)
      }
    }
    const toggle=document.getElementById('meeting-toggle')
    const menu=document.getElementById('meeting-list')
    const rows=document.getElementById('meeting-items')
    const close=()=>{
      menu.hidden=true
      toggle.setAttribute('aria-expanded','false')
    }
    this.traces=[]
    this.traceIndex=new Map()
    this.textOwner=null
    this.noteOrigins=new WeakMap()
    on(document.getElementById('meeting-eval'),'click',()=>{close();evaluateMeeting(this)})
    on(document.getElementById('voice-inspect'),'click',()=>{
      close()
      inspectVoice(this)
    })
    const open=({mode,sessionId})=>{
      close()
      const catalog=this.catalog()
      let next
      if (mode==='resume' && sessionId) next=this.chats.get(sessionId) ?? {id:sessionId,context:catalog.meetings.find(m=>m.id===sessionId)?.context}
      else if (mode==='context' && sessionId && catalog.context)
        next={parentId:sessionId,context:catalog.context,workspaceId:catalog.workspaceId}
      else next={workspaceId:catalog.workspaceId}
      if (this.run) {
        document.dispatchEvent(new this.view.CustomEvent('tide:finish-recording',{detail:{reason:'navigation'}}))
        void this.finish(this.run)
      }
      this.selectMeeting(next)
      document.getElementById('tide-return').click()
    }
    on(document,'meeting:open',event=>open(event.detail))
    on(document.getElementById('meeting-new'),'click',()=>open({mode:'new'}))
    on(toggle,'click',()=>{
      if (!menu.hidden) return close()
      rows.replaceChildren()
      const meetings=this.catalog().meetings
      for (const item of meetings) {
        const button=document.createElement('button')
        button.type='button'
        const image=document.createElement('span')
        image.className='tide-mode-orb'
        image.setAttribute('aria-hidden','true')
        const name=document.createElement('span')
        name.textContent=item.title
        button.title=item.title
        const date=document.createElement('small')
        date.textContent=item.running?'●':new Date(item.updatedAt).toLocaleDateString(undefined,{month:'numeric',day:'numeric'})
        button.append(image,name,date)
        if(item.id===this.chat.id) button.setAttribute('aria-current','true')
        button.onclick=()=>open({mode:'resume',sessionId:item.id})
        rows.append(button)
      }
      menu.hidden=false
      toggle.setAttribute('aria-expanded','true')
    })
    on(document,'pointerdown',event=>{
      if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) close()
    })
    on(document,'keydown',event=>{
      if (!menu.hidden && event.key==='Escape') {close();toggle.focus()}
    })
    on(document.getElementById('tide-switch'),'click',()=>{
      close()
      this.token=undefined
      this.view.clearTimeout(this.timer)
      void this.finish(this.run)
    })
    on(document.getElementById('tide-return'),'click',()=>void this.poll())
    on(this.view,'pagehide',()=>this.dispose())
    if (document.getElementById('tide-composer')) this.composer=composer(this,on)
  }
  catalog(meetingId,relatedIds=[]) {
    const detail={meetings:[],meetingId,relatedIds}
    this.document.dispatchEvent(new this.view.CustomEvent('meeting:catalog',{detail}))
    return detail
  }
  toggleReply(open) {
    this.showReply=open
    this.replyToggle.textContent=open?'收起 AI 说明':'查看 AI 说明'
    this.replyToggle.setAttribute('aria-expanded',String(open))
  }
  selectMeeting(chat) {
    if(chat!==this.chat) this.speaker?.cancelRead()
    this.toggleReply(false)
    this.board.activeField?.blur()
    this.view.clearTimeout(this.timer)
    this.token=undefined
    this.chat=chat
    if (chat.id) this.chats.set(chat.id,chat)
    chat.seq=undefined
    this.handoff?.select(chat)
    this.meeting?.select(chat)
    if (!this.speaker) renderReply(this.reply,chat.reply ?? '')
    this.reply.scrollTop=0
    this.live.textContent=this.status.textContent=''
    this.draw(chat)
    this.caption(chat)
    this.composer?.restore()
  }
  draw(chat) {
    if (chat!==this.chat) return
    if (this.board.activeField) {this.board.deferred=true;return}
    if (this.meeting) {
      paint(this.board,this.meeting.blocks(chat))
      return this.meeting.annotate(chat)
    }
    const blocks=chat.blocks ?? []
    const notes=chat.recorder?.block(blocks.some(b=>b.type==='map') ? chat.mappedThrough : undefined)
    paint(this.board,notes ? [...blocks,notes] : blocks)
  }
  recorder(chat) {
    let storage
    try {storage=this.view.localStorage} catch { /* Opaque or private origin. */ }
    return chat.recorder ??= new IdeaRecorder(this.request,()=>this.draw(chat),this.events.signal,storage)
  }
  caption(chat) {
    if (chat!==this.chat) return
    const run=this.run?.chat===chat ? this.run : undefined
    const parts=[...(chat.raw ?? (this.meeting?[]:chat.sources?.values() ?? []))]
    if (run) {
      parts.push((run.raw.slice(run.sent)+(run.partial||'')).trim())
      for (const item of run.typed) if (item.serial>run.through) parts.push(item.text)
    }
    const text=parts.filter(Boolean).join('\n')
    if (this.live.textContent===text) return
    const follow=this.live.scrollHeight-this.live.clientHeight-this.live.scrollTop<20
    this.live.textContent=text
    if (follow) this.live.scrollTop=this.live.scrollHeight
  }
  submitText(text,chat=this.chat) {
    const run=this.run
    if (!run || run.chat!==chat) return this.send(text,chat)
    const item={serial:run.typed.length+1,text,submittedAt:Date.now()}
    run.typed.push(item)
    this.caption(chat)
    if (run.finishing) return
    if (run.pending.length) run.queue.push(Float32Array.from(run.pending.splice(0)))
    run.queue.push(item)
    void this.pump(run)
  }
  releaseTyped(run) {
    // Text submitted during finalization or after the last acknowledged
    // insertion must survive a stopped or failed microphone.
    for (const item of run.typed.slice(run.committedThrough)) {
      void this.send(item.text,run.chat).catch(()=>this.composer?.recover(item.text,run.chat))
    }
  }
  newTrace(kind) {
    const trace=new VoiceTrace(kind)
    this.traces.unshift(trace)
    if (this.traces.length>20) {
      const old=this.traces.pop()
      for (const [id,turn] of this.traceIndex) if (turn.trace===old) this.traceIndex.delete(id)
    }
    return trace
  }
  linkTrace(id,turn) {
    if (!id || !turn || !this.traces.includes(turn.trace)) return
    this.traceIndex.set(id,turn)
    if(this.traceIndex.size>600) this.traceIndex.delete(this.traceIndex.keys().next().value)
  }
  textTurn(chat,requestId,control=false) {
    let trace=this.traces[0]
    if(this.textOwner!==chat || trace?.kind!=='文字') {
      trace=this.newTrace('文字')
      this.textOwner=chat
    }
    return trace.turn(undefined,requestId,undefined,{control})
  }
  noteOrigin(chat,turn,correction=false) {
    if (!turn) return
    let topics=this.noteOrigins.get(chat)
    if(!topics) this.noteOrigins.set(chat,topics=new Map())
    const topic=chat.topicIndex??0
    const prior=topics.get(topic)
    if(correction) turn.revise(prior)
    topics.set(topic,{id:turn.id,revision:turn.revision})
  }
  control(text) {
    const turn=this.textTurn(this.chat,this.view.crypto.randomUUID(),true)
    return this.send(text,this.chat,turn)
  }
  send(text,chat=this.chat,turn) {
    const requestId=turn?.id??this.view.crypto.randomUUID()
    if (this.meeting) {
      turn??=this.textTurn(chat,requestId)
      this.linkTrace(requestId,turn)
      return this.meeting.send(chat,requestId,text,turn)
    }
    this.handoff?.changed(chat)
    chat.sources ??= new Map()
    chat.sources.set(requestId,text)
    this.caption(chat)
    this.recorder(chat).append(requestId,text)
    // Sequence inbox admissions, never wait for an Agent or its children to finish.
    const sent=(chat.admission ?? Promise.resolve()).then(()=>this.admit(text,chat,requestId))
    chat.admission=sent.catch(()=>{})
    return sent
  }
  async ensureMeeting(chat,title) {
    chat.creating ??= chat.id ? Promise.resolve({sessionId:chat.id}) : this.request('create',{parentId:chat.parentId,workspaceId:chat.workspaceId,title:title.slice(0,48)})
    try {
      const {sessionId}=await chat.creating
      chat.id=sessionId
      this.handoff?.save(chat)
      try {this.view.localStorage.setItem('dsh.meeting.'+sessionId,'1')} catch { /* Native title remains available. */ }
      this.chats.set(sessionId,chat)
      return sessionId
    } finally {if(!chat.id) delete chat.creating}
  }
  async admit(text,chat,requestId,title=text) {
    if (!text.trim()) return
    const turn=this.traceIndex.get(requestId)
    turn?.mark('准备提交会话')
    chat.sendError=false
    if (chat===this.chat) this.status.textContent=''
    try {
      const sessionId=await this.ensureMeeting(chat,title)
      if(chat.topicIndex) {
        const topic=chat.topics[chat.topicIndex-1]
        if(!topic.requests.includes(requestId)) topic.requests.push(requestId)
        text='只处理当前话题「'+topic.title+'」，不要混入其他话题。\n'+text
      }
      const item=chat.deliveries?.get(requestId)
      let known=false
      if(item?.attempted) {
        turn?.mark('查询会话回执')
        const receipt=await this.request('history',{sessionId,requestId,receiptOnly:true},this.events.signal)
        if(receipt.sessionId!==null && receipt.sessionId!==sessionId) throw Error('unknown_receipt')
        known=receipt.sessionId===sessionId
      }
      if(!known) {
        if(item) item.attempted=true
        await this.request('send',{sessionId,requestId,text})
      }
      turn?.mark('会话已接收')
      if (chat===this.chat) void this.poll()
    } catch (error) {
      turn?.mark('会话提交失败')
      chat.sources?.delete(requestId)
      chat.recorder?.remove(requestId)
      this.caption(chat)
      chat.sendError=true
      if (!chat.id) delete chat.creating
      if (!this.meeting && chat===this.chat) this.status.textContent=chat.parentId && !chat.id?'未能继承对话，请等当前轮次完成后重试':'未发送，请检查对话后重试'
      throw error
    }
  }
  async poll() {
    const chat=this.chat
    if (this.home.hidden || this.events.signal.aborted) return
    void this.handoff?.refresh(chat)
    if (!chat.id) {
      this.view.clearTimeout(this.timer)
      if (chat.receipts?.length) this.timer=this.view.setTimeout(()=>this.poll(),1800)
      return
    }
    const token=this.token=Symbol()
    this.view.clearTimeout(this.timer)
    try {
      const scope=chat.topics?{include:!!chat.topicIndex,ids:chat.topicIndex?chat.topics[chat.topicIndex-1].requests:chat.topics.flatMap(t=>t.requests)}:undefined
      const data=await this.request('canvas',{sessionId:chat.id,seq:chat.seq,...(scope?{scope}:{})},this.events.signal)
      if (token!==this.token || chat!==this.chat) return
      if (data.blocks) chat.completedAnswer=data.completedAnswerId && data.reply
        ? {requestId:data.completedAnswerId,result:data.reply} : undefined
      if (data.tasks?.length && this.handoff) {
        const known=new Set(chat.receipts?.map(t=>t.taskId||t.requestId))
        const fresh=data.tasks.filter(t=>!known.has(t.taskId||t.requestId)).map(t=>({...t,id:t.id||chat.id}))
        if (fresh.length) {
          for (const item of fresh) {
            const owner=this.traceIndex.get(item.dispatchId)
            if(!owner || !item.taskId) continue
            this.meeting?.dispatched(chat,item.dispatchId)
            this.linkTrace(item.taskId,owner)
            owner.mark('派发回执',undefined,{taskId:item.taskId})
          }
          ;(chat.receipts??=[]).unshift(...fresh.reverse())
          const job=chat.progress
          if (job?.kind==='dispatch' && !job.announced && fresh.some(t=>t.dispatchId===job.id)) {
            job.announced=true
            this.meeting?.save(chat)
            this.speaker?.audio.announce('任务已派发，有结果我会告诉你。')
          }
          this.handoff.save(chat)
          this.handoff.render(chat)
          void this.handoff.refresh(chat)
        }
      }
      if (chat.progress?.kind==='dispatch' && data.completedDispatchId===chat.progress.id &&
          !chat.receipts?.some(t=>t.dispatchId===chat.progress.id)) {
        this.meeting.say(chat,data.reply||'没有收到派发回执，请检查任务要求。',false)
        this.meeting.save(chat)
      }
      if (data.blocks) {
        const viewTurn=this.traceIndex.get(data.canvasRequestId)
        const changedView=viewTurn && JSON.stringify(chat.blocks)!==JSON.stringify(data.blocks)
        chat.blocks=data.blocks
        chat.mappedThrough=data.mappedThrough
        if (data.sources) {
          chat.sources=new Map([...data.sources.map(row=>[row.id,row.text]),...(chat.sources ?? [])])
          if (this.meeting) this.meeting.restore(chat,data.sources)
          else for (const row of data.sources) this.recorder(chat).append(row.id,row.text,false)
          this.caption(chat)
        }
        this.draw(chat)
        if (changedView) viewTurn.mark(this.board.activeField?'手动编辑中，延后绘制':'视图更新',undefined,{blocks:data.blocks.length})
        if (!this.speaker && data.reply!==chat.reply) this.toggleReply(!/^已(?:生成|更新|整理|完成|按|记下|记录|创建)/u.test(data.reply||''))
        // A restored native answer may already be complete without an active local request.
        // Present the final artifact through its receipt instead of exposing the HTML fence.
        if (this.meeting && chat.completedAnswer && !chat.activeAnswer && !chat.pending && !chat.processing &&
            (!chat.say || chat.say.startsWith('暂时无法整理') || chat.report?.text===data.reply)) {
          const row=chat.receipts?.find(r=>r.kind==='answer' && r.requestId===data.completedAnswerId && (r.topic??0)===(chat.topicIndex??0))
          if(row) {
            chat.activeAnswer=row.requestId
            if(chat.say!==data.reply) row.awaitingDisplay=true
          }
        }
        chat.reply=this.meeting && (chat.activeAnswer || chat.completedAnswer || /^已记录[。！!]?$/u.test(data.reply))?'':data.reply || ''
        chat.images=data.images??[]
        if (this.speaker) this.speaker.update(chat,chat.seq!==undefined && !chat.say && chat.intervention!=='quiet')
        else renderReply(this.reply,chat.reply)
        chat.seq=data.seq
        chat.failed=data.failed
      }
      if (chat.say==='正在整理画布…' && !data.running && (chat.blocks?.length || chat.reply || chat.failed)) this.meeting?.say(chat,'')
      if (!this.run && !chat.sendError) this.status.textContent=chat.failed?'生成失败，请在工作台查看':''
    } catch {
      if (chat===this.chat) this.status.textContent='会话暂不可用'
    } finally {
      if (token===this.token && !this.home.hidden && !this.events.signal.aborted)
        this.timer=this.view.setTimeout(()=>this.poll(),1200)
    }
  }
  start(detail) {
    if (this.run && !this.run.finishing) return
    // The host keeps one ASR stream per peer. Capture now, but open the
    // next stream only after the previous one has delivered its final text.
    const previous=this.run?.done
    const run=this.run={captureId:detail?.captureId,chat:this.chat,abort:new AbortController(),queue:[],pending:[],revision:-1,sent:0,raw:'',typed:[],through:0,committedThrough:0}
    run.trace=this.newTrace('语音')
    this.caption(run.chat)
    this.status.textContent=this.speaker?'':this.text.listening
    const begin=()=>{
      run.abort.signal.throwIfAborted()
      run.trace.sentAt=Date.now()
      return this.request('start',{live:true},run.abort.signal)
    }
    run.ready=(previous?previous.then(begin):begin()).then(({id,clock})=>{
      run.trace.calibrate(clock,run.trace.sentAt,Date.now())
      run.id=id
      if (run.abort.signal.aborted) {void this.request('cancel',{id}).catch(()=>{});return}
      if (this.follow) void this.follow(id,value=>this.transcript(value,run),run.abort.signal)
        .catch(error=>{if (!run.finishing) this.failure(error,run)})
      void this.pump(run)
    }).catch(error=>this.failure(error,run))
    if (detail?.samples?.length) this.enqueue(detail.samples)
  }
  transcript(value,run) {
    if (this.run!==run || this.chat!==run.chat || run.abort.signal.aborted || typeof value.text!=='string' || value.revision<run.revision) return
    if (!run.finishing) this.speaker?.audio.voice(!!value.speaking)
    run.trace?.receive(value.events,value.audio)
    run.transcribing=value.transcribing
    run.asrError=value.error
    const changed=run.raw!==value.text || (run.partial||'')!==(value.partial||'')
    const typed=(value.typedThrough??run.through)!==run.through
    run.revision=value.revision
    run.raw=value.text
    run.partial=value.partial??''
    run.through=value.typedThrough ?? run.through
    this.status.textContent=value.error?(this.text.errors[value.error]||this.text.error):''
    const boundary=Math.max(value.semanticEnd ?? 0,value.deepEnd ?? 0)
    if (!run.finishing && boundary>run.sent) this.commit(run,value.text,boundary)
    this.caption(run.chat)
    if (changed && !typed && (run.raw || run.partial)) run.trace?.caption()
    if (!run.finishing && run.raw.length>run.sent) this.meeting?.anticipate(run,run.raw.slice(run.sent).trim())
  }
  commit(run,text,end) {
    const part=text.slice(run.sent,end).trim()
    if (!part) return
    run.sent=end
    const inserted=run.through>run.committedThrough
    run.committedThrough=run.through
    const input=inserted || (this.meeting && topicCommand(part)) ? part : this.composer?.withFiles(part,run.chat) ?? part
    const submittedAt=inserted?run.typed[run.through-1]?.submittedAt:undefined
    const turn=run.trace?.turn(end,this.view.crypto.randomUUID(),run.revision,{inserted,submittedAt})
    void this.send(input,run.chat,turn).catch(()=>this.composer?.recover(input,run.chat))
  }
  enqueue(samples) {
    const run = this.run; if (!run || run.finishing || run.abort.signal.aborted) return
    if (run.trace) run.trace.origin??=Date.now()-samples.length/16
    run.pending.push(...samples)
    // 80 ms during live capture. Coalesce bursts of buffered wake audio.
    while (run.pending.length >= 1280) run.queue.push(Float32Array.from(run.pending.splice(0, Math.min(run.pending.length, 3200))))
    if (run.queue.reduce((n,item)=>n+(item.length??0),0)>(run.id?64000:480000)) { this.failure(new Error('audio_backlog'), run); return }
    void this.pump(run)
  }
  async pump(run) {
    if (run.pumping || !run.id || run.abort.signal.aborted) return
    run.pumping = true
    let release
    run.drain = new Promise(resolve => { release = resolve })
    try {
      while (run.queue.length && !run.abort.signal.aborted) {
        const next=run.queue.shift()
        const value=next instanceof Float32Array
          ? await this.request('audio',{id:run.id,pcm:base64(next)},run.abort.signal)
          : await this.request('insert',{id:run.id,text:next.text,serial:next.serial},run.abort.signal)
        if (this.run !== run && !run.finishing) return
        this.transcript(value, run)
      }
    } catch (error) { if (!run.abort.signal.aborted) this.failure(error, run) }
    finally { run.pumping = false; release() }
  }
  finish(run) {
    if (!run || run.finishing) return run?.done
    run.finishing=true
    run.done=this.finalize(run)
    return run.done
  }
  async finalize(run) {
    if (run.pending.length) run.queue.push(Float32Array.from(run.pending))
    try {
      await run.ready
      await run.drain
      if (run.abort.signal.aborted || !run.id) return
      await this.pump(run)
      if (run.abort.signal.aborted) return
      const result=await this.request('finish',{id:run.id},run.abort.signal)
      if (run.abort.signal.aborted) return
      run.trace?.receive(result.events,result.audio)
      run.asrError=result.error||run.asrError
      const finalChanged=run.raw!==result.text && !!result.text && result.typedThrough===run.through
      run.raw=result.text
      run.partial=''
      run.through=result.typedThrough ?? run.through
      this.commit(run,result.text,result.text.length)
      if (finalChanged) run.trace?.caption()
      this.releaseTyped(run)
      if (this.run===run) {
        this.run=null
        this.document.dispatchEvent(new this.view.CustomEvent('tide:processing-complete',{detail:{captureId:run.captureId}}))
        if (run.chat!==this.chat) return
        this.caption(run.chat)
        this.status.textContent=result.error?(this.text.errors[result.error]||this.text.error):!result.text && !run.typed.length?this.text.empty:''
      }
    } catch(error) {this.failure(error,run)}
  }
  failure(error,run) {
    if (run.abort.signal.aborted) return
    if (this.run!==run) {
      run.abort.abort()
      if (run.id) void this.request('cancel',{id:run.id}).catch(()=>{})
      this.releaseTyped(run)
      return
    }
    this.cancel()
    this.document.dispatchEvent(new this.view.CustomEvent('tide:finish-recording',{detail:{reason:'processing-error',captureId:run.captureId}}))
    this.document.dispatchEvent(new this.view.CustomEvent('tide:processing-error',{detail:{captureId:run.captureId}}))
    this.status.textContent=this.text.errors[error.message] || this.text.error
  }
  cancel() {
    const run=this.run
    if (!run) return
    this.run=null
    this.speaker?.endListening()
    this.speaker?.audio.voice(false)
    run.abort.abort()
    this.meeting?.discard(run)
    if (run.id) void this.request('cancel',{id:run.id}).catch(()=>{})
    this.releaseTyped(run)
    this.caption(run.chat)
    this.status.textContent=''
  }
  dispose() {
    this.cancel()
    this.events.abort()
    this.view.clearTimeout(this.timer)
    paint(this.board,[])
    this.speaker?.dispose()
    this.inspector?.remove()
    this.live.remove()
    this.surface.remove()
  }
}
/** Read authenticated SSE transcript snapshots independently of PCM uploads. */
export async function followTranscript(id, onValue, signal) {
  const response = await fetch('/tide-voice/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }), signal })
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('pipeline_not_enabled')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let end
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, end); buffer = buffer.slice(end + 2)
        const data = event.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
        if (data) onValue(JSON.parse(data))
      }
      if (buffer.length > 2 ** 23) throw new Error('transcript_stream_invalid')
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

export async function readAnswer(response,onText) {
  const reader=response.body.getReader(),decoder=new TextDecoder()
  let pending=''
  try {
    while (true) {
      const {value,done}=await reader.read()
      if (done) throw Error('incomplete_recording_labels')
      pending+=decoder.decode(value,{stream:true})
      let end
      while ((end=pending.indexOf('\n'))>=0) {
        const item=JSON.parse(pending.slice(0,end))
        pending=pending.slice(end+1)
        if (typeof item.delta==='string') onText(item.delta)
        else if (item.ok) return item.value
        else throw Error(item.error||'voice_processing_failed')
      }
      if (pending.length>2000000) throw Error('voice_processing_failed')
    }
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock()}
}

if (typeof document !== 'undefined' && document.getElementById('tide-home')) {
  const request = async (operation, payload, signal, onText) => {
    if (['start','audio','insert','finish'].includes(operation)) {
      signal=AbortSignal.any([signal,AbortSignal.timeout(operation==='finish'?25000:10000)])
    }
    if (payload.receiptOnly || ['send','dispatch','delegate','create','newChat'].includes(operation)) {
      const timeout=AbortSignal.timeout(payload.receiptOnly?8000:30000)
      signal=signal?AbortSignal.any([signal,timeout]):timeout
    }
    const headers={'content-type':'application/json'}
    if (onText) headers.accept='application/x-ndjson'
    const response = await fetch(`/tide-voice/${operation}`, {method:'POST',headers,body:JSON.stringify(payload),signal})
    if (onText && response.headers.get('content-type')?.includes('application/x-ndjson')) return readAnswer(response,onText)
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error(response.status === 404 ? 'pipeline_not_enabled' : 'voice_processing_failed')
    const result = await response.json()
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  new TideOutlineController({ document, request, follow: followTranscript, facilitate:true })
}

// All wall clocks are on the same machine. The capture origin is estimated
// from the first PCM delivery, including buffered audio from wake detection.
const audioEventNames=new Set(['人声检出','人声结束','连续分片','语义判断','语义判断失败','语义提交','静音兜底','ASR 定稿','ASR 预览'])

/** Bounded, window-local measurements. Request IDs link receipts without recording message content. */
export class VoiceTrace {
  start=Date.now()
  rows=[]
  serial=0
  turns=0
  constructor(kind='语音') { this.kind=kind }
  add(name,fields={}) {
    const row={name,at:Date.now(),...fields}
    this.rows.push(row)
    if (this.rows.length>600) {this.rows.shift();this.truncated=true}
    return row
  }
  // Estimate the renderer minus host clock offset, excluding host processing time.
  calibrate(clock,sent,received) {
    if(!clock || ![sent,received,clock.in,clock.out].every(Number.isFinite)) return
    const transit=received-sent-(clock.out-clock.in)
    if(transit<0 || clock.out<clock.in) return
    this.shift=((sent-clock.in)+(received-clock.out))/2
    this.uncertainty=transit/2
  }
  receive(events=[],audio) {
    // Snapshots may overlap or skip events when the renderer falls behind.
    const keys=['input','retained','preview','final','previews','finals']
    if(audio && keys.every(k=>Number.isSafeInteger(audio[k]) && audio[k]>=(this.audio?.[k]??0))) {
      this.audio=Object.fromEntries(keys.map(k=>[k,audio[k]]))
    }
    for (const e of events) {
      if (e.serial<=this.serial) continue
      if (e.serial>this.serial+1) this.add('部分事件缺失')
      this.serial=e.serial
      const audioAt=e.sample!=null && this.origin!=null?Math.round(this.origin+e.sample/16):undefined
      if (e.name==='人声检出') this.onset??=audioAt
      if (e.name==='人声结束') this.end=audioAt
      // Never copy a transcript, PCM data or an error message into diagnostic rows.
      const fields={audioAt}
      for(const key of ['sample','duration','offset','probability','threshold','inferenceMs','resumed','speaking'])
        if(typeof e[key]==='boolean'||Number.isFinite(e[key])) fields[key]=e[key]
      if(['取消','失败'].includes(e.status)) fields.status=e.status
      for(const key of ['at','started']) if(Number.isFinite(e[key])) fields[key]=e[key]+(this.shift??0)
      if(!Number.isFinite(e.at)) fields.missing=true
      this.add(audioEventNames.has(e.name)?e.name:'未知音频事件',fields)
    }
  }
  caption() {
    const at=Date.now()
    const base=this.last??this.onset
    this.add('字幕更新',{at,elapsed:base==null?undefined:at-base,firstCaption:this.last==null})
    this.last=at
  }
  model(timings=[],forecast,turn,shift=this.shift) {
    const rows=[]
    for (const t of timings) {
      if(!Number.isFinite(t.started)||!Number.isFinite(t.at)) {this.add('模型时间缺失',{turnId:turn?.id});continue}
      const name=(forecast?'预测 · ':'')+(t.name==='AI 回答'?'AI 回答':'AI 理解')
      const fields={turnId:turn?.id,turn:turn?.number,revision:turn?.revision,started:t.started+(shift??0)}
      if (Number.isFinite(t.first)) rows.push(this.add(name+'首字',{...fields,at:t.first+(shift??0)}))
      rows.push(this.add(name,{...fields,at:t.at+(shift??0)}))
    }
    return rows
  }
  turn(offset,id,asrRevision,{inserted=false,control=false,submittedAt}={}) {
    const boundary=offset==null?null:this.rows.findLast(r=>r.offset===offset && !r.turnId)
    const typed=this.kind==='文字'||inserted
    const base=typed?(submittedAt??Date.now()):boundary?.audioAt
    const number=++this.turns
    const trace=this
    const turn={id,number,trace,revision:1,
      mark(name,at=Date.now(),fields={}) {
        return trace.add(name,{turn:number,turnId:id,revision:turn.revision,at,
          elapsed:base==null?undefined:at-base,...fields})
      },
      revise(prior) {
        turn.revision=prior?prior.revision+1:1
        for(const row of trace.rows) if(row.turnId===id) row.revision=turn.revision
        turn.mark('修正记录',undefined,{parentId:prior?.id,missingParent:!prior})
      }
    }
    if(boundary) {
      Object.assign(boundary,{turnId:id,turn:number,revision:1})
      if(boundary.sample!=null) for(const row of this.rows) {
        if(!row.turnId && row.sample===boundary.sample && ['语义判断','语义判断失败','人声结束'].includes(row.name))
          Object.assign(row,{turnId:id,turn:number,revision:1})
      }
    }
    turn.mark(control?'按钮操作':typed?'文字提交':boundary?'提交发言':'手动提交',typed?base:undefined,{asrRevision,sample:boundary?.sample})
    return turn
  }
}

function inspectVoice(c) {
  const d=c.document
  c.inspector?.remove()
  const dialog=c.inspector=d.createElement('dialog')
  dialog.id='voice-details'
  d.body.append(dialog)
  function el(parent,tag,text) {
    const item=d.createElement(tag)
    if (text!=null) item.textContent=text
    parent.append(item)
    return item
  }
  const head=el(dialog,'header')
  el(head,'strong','语音与文字链路')
  const picker=el(head,'select')
  picker.setAttribute('aria-label','选择输入记录')
  const refresh=el(head,'button','刷新')
  const probe=el(head,'button','实测 ASR 和画布')
  const sample=el(head,'select')
  sample.setAttribute('aria-label','测试音源')
  for(const name of replayNames) el(sample,'option',name)
  const reference=el(dialog,'input')
  reference.setAttribute('aria-label','校对参考文本')
  reference.value=humanReference
  sample.onchange=()=>{reference.value=replayReference(sample.selectedIndex)}
  const probeStatus=el(dialog,'p','可校对上方参考文本。原速回放会新建测试会议，调用当前 ASR 和 AI。')
  probeStatus.setAttribute('role','status')
  probe.onclick=async()=>{
    if (c.run || c.testingAudio) {probeStatus.textContent='请等待当前录音或测试结束。';return}
    sample.disabled=reference.disabled=probe.disabled=c.testingAudio=true
    try {
      await replaySpeech(c,text=>{probeStatus.textContent=text},sample.selectedIndex,reference.value)
    } catch(error) {probeStatus.textContent='测试未完成 · '+error.message}
    finally {sample.disabled=reference.disabled=probe.disabled=c.testingAudio=false;picker.replaceChildren();reload()}
  }
  el(head,'button','关闭').onclick=()=>dialog.remove()
  dialog.onclose=()=>dialog.remove()
  const summary=el(dialog,'section')
  const outcome=el(dialog,'p')
  const outcomes=new Set(['取消待确认任务','未派发，已取消','忽略重复确认','确认已过期','过滤未入画布','另存话题','非当前会议','手动编辑中，延后绘制','画布不可见','没有本地画布内容','等待远端画布','视图更新','想法更新','处理失败','理解失败','成果展示','待确认任务','派发回执','派发未确认','会话提交失败','请求讲解','追问讲解','等待原回答','朗读当前内容','查询进度','安静记录','原话写入'])
  const tip=el(dialog,'p')
  const scroll=el(dialog,'div')
  const table=el(scroll,'table')
  const labels=['未复核','判断正确','误断句','漏断句','抢话']
  function render() {
    const t=c.traces[Number(picker.value)]
    summary.replaceChildren()
    table.replaceChildren()
    if (!t) {tip.textContent='还没有输入记录。发送文字或说一句话后，点击刷新。';return}
    const rows=t.rows.slice().sort((a,b)=>a.at-b.at)
    const last=t.rows.findLast(r=>r.turn===t.turns && outcomes.has(r.name))
    outcome.textContent=last?'最近输入 #'+last.turn+' · '+last.name:''
    const ms=n=>Number.isFinite(n)&&n>=0?Math.round(n)+' ms':'—'
    const distribution=list=>{
      if (!list.length) return '—'
      list=list.filter(n=>Number.isFinite(n) && n>=0)
      if(!list.length) return '—'
      list.sort((a,b)=>a-b)
      const percentile=p=>Math.round(list[Math.ceil(list.length*p)-1])
      return percentile(.5)+' / '+percentile(.95)
    }
    const values=name=>rows.filter(r=>r.name===name && r.elapsed>=0).map(r=>r.elapsed)
    const asr=rows.filter(r=>r.name.startsWith('ASR') && !r.missing)
    const reviewed=rows.filter(r=>r.label)
    const a=t.audio
    const seconds=n=>(n/16000).toFixed(2)+' s'
    const predictions=rows.filter(r=>r.name==='发起预测').length
    const reused=rows.filter(r=>r.name==='复用预测').length
    for (const [title,value] of [
      ['记录',t.turns+' 轮'],
      ['开始处理',distribution(values('开始处理'))],
      ['理解完成',distribution(values('理解完成'))],
      ...(t.kind==='文字'?[]:[
        ['采集 / VAD 保留',a?seconds(a.input)+' / '+seconds(a.retained):'—'],
        ['预览音频',a?seconds(a.preview)+' · '+a.previews+' 次':'—'],
        ['定稿音频',a?seconds(a.final)+' · '+a.finals+' 次':'—'],
        ['预测复用 / 发起',predictions && !t.truncated?reused+' / '+predictions:'—'],
        ...(t.probe?['首个有效字','末字稳定','画布首次符合'].map(name=>[name,ms(rows.find(r=>r.name===name)?.elapsed)]):[])
      ]),
      ['首条字幕',ms(rows.find(r=>r.firstCaption)?.elapsed)],
      ['字幕更新间隔',distribution(rows.filter(r=>r.name==='字幕更新' && !r.firstCaption).map(r=>r.elapsed))],
      ['语义断句',distribution(rows.filter(r=>r.name==='语义判断' && !r.missing && r.audioAt!=null && !r.resumed).map(r=>r.at-r.audioAt).filter(ms=>ms>=0))],
      ['语义模型推理',distribution(rows.filter(r=>r.name==='语义判断' && Number.isFinite(r.inferenceMs)).map(r=>r.inferenceMs))],
      ['ASR 请求',(a?a.previews+a.finals:asr.length)+' 次'],
      ['定稿失败',asr.filter(r=>r.name==='ASR 定稿' && r.status && r.status!=='取消').length+' 次'],
      ['ASR 预览接口',distribution(asr.filter(r=>r.name==='ASR 预览' && !r.status).map(r=>r.at-r.started))],
      ['ASR 定稿接口',distribution(asr.filter(r=>r.name==='ASR 定稿' && !r.status).map(r=>r.at-r.started))],
      ['提交',distribution(values('提交发言'))],
      ['回复首字',distribution(values('回复首字'))],
      ['回复写入',distribution(values('回复写入'))],
      ['想法更新',distribution(values('想法更新'))],
      ['视图更新',distribution(values('视图更新'))],
      ['复核正确',reviewed.length?Math.round(100*reviewed.filter(r=>r.label===1).length/reviewed.length)+'%（'+reviewed.length+' 条）':'—']
    ]) {
      if(t.kind==='文字' && ['首条字幕','字幕更新间隔','语义断句','语义模型推理','ASR 请求','定稿失败','ASR 预览接口','ASR 定稿接口','提交','复核正确'].includes(title)) continue
      const card=el(summary,'div')
      el(card,'small',title)
      el(card,'b',value)
    }
    const counts=labels.slice(2).map((name,i)=>name+' '+reviewed.filter(r=>r.label===i+2).length).join(' · ')
    tip.textContent=(t.kind==='文字'?'双数值为 P50 / P95（毫秒），从文字提交算起。— 表示未测。':'双数值为 P50 / P95（毫秒）。首条字幕与首个有效字从人声检出算起。末字稳定和画布首次符合从人声结束算起，仅回放核对。VAD 保留含边缘保护，预览和定稿按请求累计，含重叠、取消和重试。提交、回复与想法从估算的人声结束算起。首字为模型返回，写入为页面更新。文字从提交算起。仅本窗口最近 20 组，每组最多 600 条事件。— 表示未测。'
      +'  '+counts)+(t.truncated?' · 较早事件已截断':'')+
        (t.uncertainty!=null?' · 时钟校准误差估计 ±'+ms(t.uncertainty):' · 时钟未校准')
    const header=el(el(table,'thead'),'tr')
    for (const col of ['相对时间','事件','耗时','详情','断句复核']) el(header,'th',col)
    const body=el(table,'tbody')
    for (const r of rows) {
      const tr=el(body,'tr')
      const clock=r.at-(t.origin??t.start)
      el(tr,'td',r.missing?'—':(clock/1000).toFixed(3)+' s')
      el(tr,'td',(r.turn?'#'+r.turn+'  ':'')+r.name)
      el(tr,'td',ms(r.missing?undefined:r.started!=null?r.at-r.started:r.elapsed??(r.audioAt!=null?r.at-r.audioAt:undefined)))
      const parts=[]
      if(r.turnId) parts.push('输入 '+r.turnId.slice(0,8)+' v'+r.revision)
      if(r.parentId) parts.push('关联 '+r.parentId.slice(0,8))
      if(r.missingParent) parts.push('原轮次缺失')
      if(r.taskId) parts.push('任务 '+r.taskId.slice(0,8))
      if(r.phase) parts.push(r.phase)
      if(r.topic!=null) parts.push('话题 '+r.topic)
      if(r.blocks!=null) parts.push(r.blocks+' 个内容块')
      if(r.paths!=null) parts.push(r.paths+' 条路径')
      if(r.asrRevision!=null) parts.push('转写 v'+r.asrRevision)
      if(r.sample!=null) parts.push('采样点 '+r.sample)
      if(r.missing) parts.push('时间缺失')
      if (r.started!=null) parts.push('起点 '+((r.started-(t.origin??t.start))/1000).toFixed(3)+' s')
      if (r.duration!=null) parts.push('音频 '+ms(r.duration))
      if (r.probability!=null) parts.push('结束概率 '+(100*r.probability).toFixed(1)+'% / 阈值 '+Math.round(100*r.threshold)+'%')
      if (r.inferenceMs!=null) parts.push('推理 '+ms(r.inferenceMs))
      if (r.resumed || r.speaking) parts.push('已续说')
      if (r.status) parts.push(r.status)
      el(tr,'td',parts.join(' · '))
      const cell=el(tr,'td')
      if (r.name==='语义判断' || r.name==='语义判断失败' || (r.name==='静音兜底' && !rows.some(x=>x.sample===r.sample && x.name.startsWith('语义判断')))) {
        const select=el(cell,'select')
        select.setAttribute('aria-label','复核 '+(clock/1000).toFixed(3)+' 秒')
        for (const label of labels) el(select,'option',label)
        select.selectedIndex=r.label??0
        select.onchange=()=>{r.label=select.selectedIndex;render()}
      }
    }
  }
  function reload() {
    const prev=picker.selectedIndex>0?picker.selectedOptions[0]?.trace:null
    picker.replaceChildren()
    for (const t of c.traces) {
      const option=el(picker,'option',t.kind+' · '+new Date(t.start).toLocaleTimeString('zh-CN'))
      option.trace=t
      option.value=String(option.index)
      if (t===prev) option.selected=true
    }
    render()
  }
  picker.onchange=render
  refresh.onclick=reload
  reload()
  if (dialog.showModal) dialog.showModal()
  else dialog.open=true
}

// Isolated probes use the same text path as a settled utterance, without admission or delegation.
function evaluateMeeting(c) {
  const cases=[
    ['想法','我想做一个离线的语音笔记工具','要点'],
    ['隐式视图','我今天有三件事，买牛奶、整理书桌、还书','待办'],
    ['指定视图','把读书计划按阅读、摘录、复习整理成思维导图','脑图'],
    ['指定视图','请把会议目标和验收标准整理成一篇文档','文档'],
    ['隐式建议','首版只支持离线使用，我不太确定这样是否合适','建议'],
    ['明确建议','语音记录总是漏字，给我一些优化建议','建议'],
    ['调研','请派一个 Agent 调研两款开源转写工具，交付对比表','调研'],
    ['执行','请派 Agent 实现一个倒计时页面，交付 HTML','执行'],
    ['多任务','分别派两个 Agent，一个调研离线笔记工具，一个编写会议纪要模板','多任务'],
    ['进度','汇报所有任务进度','全部进度'],
    ['指定任务','查看第二项任务进度','单项进度'],
    ['纠正','刚刚说的那点删掉','删除末条'],
    ['纠正','刚刚说错了，改成支持离线缓存','更正末条'],
    ['任务追问','帮我看看视频剪辑的怎么样了','单项进度'],
    ['插件','帮我做一个选题管理插件，交付可运行的版本','执行'],
    ['切换视图','把刚才的两条要点改成思维导图','脑图'],
    ['否定','先别派任务，只记录我想做一个播客','要点']
  ]
  const d=c.document
  const add=(node,tag,text)=>{
    const el=d.createElement(tag)
    el.textContent=text
    node.append(el)
    return el
  }
  const dialog=add(d.body,'dialog','')
  dialog.id='meeting-evaluation'
  const abort=new c.view.AbortController()
  dialog.onclose=()=>{abort.abort();dialog.remove()}
  const header=add(dialog,'header','')
  add(header,'strong','意图与交付评测')
  const run=add(header,'button','运行 '+cases.length+' 条')
  add(header,'button','关闭').onclick=()=>dialog.close()
  add(dialog,'p','调用当前模型，仅测试理解，不派发任务。进度查询走本地规则。')
  const score=add(dialog,'b','')
  const list=add(dialog,'div','')
  const types={map:'脑图',points:'要点',todo:'待办',document:'文档',flow:'流程图'}
  run.onclick=async()=>{
    run.disabled=true
    list.replaceChildren()
    let hits=0,errors=0,total=0
    for (const [kind,text,expected] of cases) {
      if (abort.signal.aborted) return
      const row=add(list,'details','')
      const label=add(row,'summary',kind+' · '+text)
      const started=Date.now()
      let actual
      try {
        const progress=progressQuery(text)
        if(kind==='纠正') {
          const note={type:'points',body:'支持照片\n支持地图'}
          const result=reviseNote(note,text)?.next?.body
          actual=result==='支持照片'?'删除末条':result==='支持照片\n支持离线缓存'?'更正末条':'纠正失败'
          add(row,'pre',note.body+' → '+result)
        } else if (progress!==null) actual=progress?'单项进度':'全部进度'
        else {
          const data=await c.request('understand',{本次发言:text,已有组件:[],之前的发言:'',...(kind==='切换视图'?{展示形式:'points',脑图:[['笔记','支持照片'],['笔记','支持地图']]}:{})},abort.signal)
          actual=data.tasks?.length>1?'多任务':data.research?data.research.kind==='execute'?'执行':'调研':
            data.suggestion||data.answer?'建议':types[data.blocks?.[0]?.type||data.viewType]||
            (data.paths?.length?types[data.format]:data.say?'建议':'未识别')
          if(kind==='切换视图' && !['照片','地图'].every(word=>JSON.stringify([data.paths,data.blocks]).includes(word))) actual='内容缺失'
          add(row,'pre',JSON.stringify(data,null,2))
        }
      } catch {actual='请求失败';errors++}
      if (actual===expected) hits++
      total++
      label.textContent=(actual===expected?'✓ ':'× ')+kind+' · '+actual+' / 预期'+expected+' · '+(Date.now()-started)+' ms'
      add(row,'p',text)
      score.textContent='命中 '+hits+' / '+total+'（'+Math.round(hits*100/total)+'%） · 请求失败 '+errors
    }
    run.disabled=false
  }
  add(dialog,'h3','当前会议 · 建议复核')
  const advice=c.chat.advice??[]
  const ratings=add(dialog,'p','')
  const rate=()=>{
    ratings.textContent=['时机合适','内容有用'].map((name,i)=>{
      const values=advice.map(a=>a.review?.[i]).filter(Boolean)
      return name+' '+(values.length?Math.round(100*values.filter(v=>v===1).length/values.length)+'%（'+values.length+'）':'未评')
    }).join(' · ')
  }
  const chat=c.chat
  for(const entry of advice) {
    const group=add(dialog,'details','')
    add(group,'summary',entry.input)
    add(group,'pre',entry.reply)
    ;['时机合适','内容有用'].forEach((name,i)=>{
      const select=add(add(group,'label',name),'select','')
      for(const option of ['未评','是','否']) add(select,'option',option)
      select.selectedIndex=entry.review?.[i]||0
      select.onchange=()=>{
        ;(entry.review??=[])[i]=select.selectedIndex
        rate()
        c.meeting?.save(chat)
      }
    })
  }
  rate()
  add(dialog,'h3','当前会议 · 任务复核')
  const tasks=c.chat.receipts??[]
  if (!tasks.length) add(dialog,'p','下发任务后可复核目标、执行和汇报。')
  const dimensions=['任务总结准确','总结易懂','执行符合要求','汇报易懂']
  const stats=add(dialog,'p','')
  const reviews=[]
  const update=()=>{
    stats.textContent=dimensions.map((name,i)=>{
      const values=reviews.map(r=>r[i]).filter(Boolean)
      return name+' '+(values.length?Math.round(100*values.filter(v=>v===1).length/values.length)+'%（'+values.length+'）':'—')
    }).join(' · ')
  }
  for(const task of tasks) {
    const group=add(dialog,'details','')
    add(group,'summary',task.label)
    add(group,'pre',[task.spec,task.summary,task.gap].filter(Boolean).join('\n')||'暂无摘要')
    const key='dsh.review.'+(task.taskId||task.requestId||task.id)
    let values=[]
    try {values=JSON.parse(c.view.localStorage.getItem(key)||'[]')} catch {}
    reviews.push(values)
    dimensions.forEach((name,i)=>{
      const label=add(group,'label',name)
      const select=add(label,'select','')
      for(const option of ['未评','是','否']) add(select,'option',option)
      select.selectedIndex=values[i]||0
      select.onchange=()=>{
        values[i]=select.selectedIndex
        update()
        try {c.view.localStorage.setItem(key,JSON.stringify(values))} catch {stats.textContent+=' · 未保存'}
      }
    })
  }
  if (tasks.length) update()
  dialog.showModal?.()
  if (!dialog.open) dialog.open=true
}

// Replay PCM at microphone cadence through the normal capture controller.
// TTS generation time is excluded from the capture clock.
const humanReference='文森特·卡索是全球知名的法国性格派演员。'
const syntheticReference='我想做一款旅行笔记，支持照片和地图，请帮我整理成要点。'

const correctionReference='我想做一款旅行笔记，先支持视频，不对，改成照片，再加上地图。'
const replayNames=['真人录音','合成语音','模拟风扇','模拟伴奏节拍','旁人讲话叠加','长停顿','合成连续改口']
const replayReference=index=>index===1?syntheticReference:index===6?correctionReference:humanReference

// Deterministic 16 kHz fixtures shared by the desktop and offline evaluation.
// The rhythm is a noise stress test, not a recorded song.
export function replayPCM(audio,index,other) {
  const pause=index===5?48000:0
  const pcm=new Float32Array(audio.length+pause+32000)
  const split=Math.floor(audio.length/2)
  pcm.set(audio.subarray(0,split))
  pcm.set(audio.subarray(split),split+pause)
  if(index===4) {
    for(let i=0;i<Math.min(audio.length,other.length);i++) pcm[i]+=.45*other[i]
  }
  if(index===2 || index===3) {
    let seed=7,noise=0
    for(let i=0;i<pcm.length;i++) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      noise=.86*noise+.14*(seed/2147483648-1)
      const t=i/16000
      pcm[i]+=index===2 ? .025*noise+.007*Math.sin(2*Math.PI*95*t)
        : (.11*noise+.035*Math.sin(2*Math.PI*90*t))*Math.exp(-16*(t%.5))
    }
  }
  return pcm.map(n=>Math.max(-1,Math.min(1,n)))
}

// A character score ignores punctuation. The built-in references are
// single utterances, so also check for an extra stop or semantic split.
export function replaySplit(reference,actual,turns) {
  const stops=text=>text.trim().replace(/[。！？!?]+$/u,'').match(/[。！？!?]+/gu)?.length??0
  return stops(reference)===0 && (turns>1 || stops(actual)>0)
}

export function characterError(reference,actual) {
  const chars=text=>Array.from(text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu,''))
  const expected=chars(reference),received=chars(actual)
  if(!expected.length) return null
  let row=Array.from({length:received.length+1},(_,i)=>i)
  for(let i=1;i<=expected.length;i++) {
    const next=[i]
    for(let j=1;j<=received.length;j++) next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+Number(expected[i-1]!==received[j-1]))
    row=next
  }
  return {errors:row.at(-1),length:expected.length}
}

export async function replaySpeech(c,status,sample=0,reference=replayReference(Number(sample))) {
  const {view,document:d}=c
  const original=c.chat
  const index=Number(sample)
  const synthetic=index===1 || index===6
  const text=replayReference(index)
  status('准备中文测试音频…')
  const response=await view.fetch(synthetic?'/tide-voice/tts':'/tide-voice/sample',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(synthetic?{text}:{}),signal:view.AbortSignal.timeout(20000)})
  if (response.headers.get('content-type')?.includes('json')) {
    const error=(await response.json()).error
    throw Error((synthetic?'语音合成':'读取录音')+'失败 · '+error)
  }
  if(!response.ok) throw Error('测试音频请求失败 · '+response.status)
  const bytes=await response.arrayBuffer()
  let audio,other
  if(synthetic) {
    const rate=Number(response.headers.get('x-sample-rate'))
    if(!(rate>=8000 && rate<=96000)) throw Error('语音合成采样率异常')
    const pcm=new Int16Array(bytes)
    const convert=new Resampler(rate)
    const data=[]
    for(let i=0;i<pcm.length;i+=4096) data.push(...convert.push(Float32Array.from(pcm.subarray(i,i+4096),n=>n/32768)))
    audio=Float32Array.from(data)
  } else {
    const context=new view.OfflineAudioContext(1,16000,16000)
    audio=(await context.decodeAudioData(bytes)).getChannelData(0)
    if(index===4) {
      const second=await view.fetch('/tide-voice/sample',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({background:true}),signal:view.AbortSignal.timeout(20000)})
      if(!second.ok) throw Error('旁人录音读取失败')
      other=(await context.decodeAudioData(await second.arrayBuffer())).getChannelData(0)
    }
  }
  if(!audio.length || audio.length>480000) throw Error('测试音频长度异常')
  const samples=replayPCM(audio,index,other)
  if(c.run || c.chat!==original || c.home.hidden || c.events.signal.aborted) throw Error('当前会议已切换或正在录音')
  d.getElementById('meeting-new').click()
  if (c.chat===original) throw Error('无法新建测试会议')
  c.start({})
  const run=c.run
  run.probe=run.trace.probe=true
  const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu,'')
  const expected=normalize(reference)
  const matches=value=>(synthetic?['旅行','照片','地图']:['法国','演员']).every(word=>value.includes(word))
  const boardMatches=()=>matches(c.board.textContent) && (index!==6 || !c.board.textContent.includes('视频'))
  let first,complete,boardAt
  // Inspect only this replay's DOM. A tentative match that disappears
  // before stop must not qualify as the settled transcript or board.
  const inspect=()=>{
    if(c.run!==run || c.chat!==run.chat) return
    const shown=normalize(c.live.textContent)
    const now=Date.now()
    if(expected && shown.startsWith(Array.from(expected)[0])) first??=now
    complete=expected && shown===expected ? complete??now : undefined
    boardAt=!c.board.hidden && boardMatches() ? boardAt??now : undefined
  }
  const observer=new view.MutationObserver(inspect)
  for(const node of [c.live,c.board]) observer.observe(node,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden']})
  const wait=ms=>new Promise(resolve=>view.setTimeout(resolve,ms))
  try {
    await run.ready
    const started=view.performance.now()
    status('正在按原速输入 · '+(synthetic?text:replayNames[index]))
    for(let i=0;i<samples.length;i+=1280) {
      const chunk=samples.subarray(i,i+1280)
      await wait(Math.max(0,started+(i+chunk.length)/16-view.performance.now()))
      if (c.run!==run || run.finishing) throw Error('语音回放中断')
      c.enqueue(chunk)
    }
    status('等待语义提交及画布更新…')
    const deadline=Date.now()+30000
    while(c.run===run && Date.now()<deadline) {
      if(!run.pumping && !run.queue.length && !run.transcribing && !run.chat.processing &&
         (run.asrError || (run.sent && run.sent===run.raw.length && c.board.textContent))) break
      await wait(120)
    }
    if(c.run!==run || run.finishing) throw Error('会议或录音已切换')
    inspect()
    observer.disconnect()
    const beforeFinish=run.raw
    const live=boardAt!=null && run.sent>0 && run.sent===beforeFinish.length && run.trace.rows.some(r=>r.name==='想法更新')
    await c.finish(run)
    await run.chat.admission
    if(c.chat!==run.chat) throw Error('会议已切换')
    const result=run.raw
    const match=matches(result) && boardMatches()
    const trace=run.trace
    const record=(name,at,base)=>{
      if(at!=null && base!=null && at>=base) trace.add(name,{at,elapsed:at-base})
    }
    record('首个有效字',first,trace.onset)
    if(normalize(result)===expected) record('末字稳定',complete,trace.end)
    if(live && match) record('画布首次符合',boardAt,trace.end)
    const failed=run.trace.rows.some(r=>r.name==='ASR 定稿'&&r.status)
    const cer=characterError(reference,result)
    const score=cer?' · 字错率 '+(100*cer.errors/cer.length).toFixed(1)+'%（'+cer.errors+'/'+cer.length+'，忽略标点）':' · 无参考文本'
    const split=replaySplit(reference,result,trace.turns)
    const ok=!split && cer?.errors===0 && live && result===beforeFinish && match && !failed && !run.asrError && !run.chat.sendError && !run.abort.signal.aborted
    status((ok?'通过':'需复核')+score+(split?' · 句中出现分句，请核对':'')+(run.asrError?' · '+run.asrError:'')+' · 停录前更新'+(live?'成功':'未完成')+' · 关键内容'+(match?'一致':'有遗漏')+' · 转写文本「'+result+'」 · 画布「'+c.board.textContent.slice(0,150)+'」')
  } finally {
    observer.disconnect()
    if(c.run===run && !run.finishing) c.cancel()
  }
}
