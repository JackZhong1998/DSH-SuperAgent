/** Consume wake-owned PCM without opening another microphone; show only a plain top-aligned outline. */
import { publishOrbState } from './tide-orb.js'
const messages = {
  zh: { listening: '正在听你说…', processing: '正在转写并整理要点…', empty: '没有识别到内容，请再说一次', error: '转写未完成，请检查登录和网络后重新唤醒', transcript: '语音原文',
    errors: { pipeline_not_enabled: '语音转写服务未启用，请重启应用', 'service-unavailable': 'DeepSeek 转写服务不可用，请检查网络后重新唤醒', 'rate-limited': '转写请求过于频繁，请稍后重新唤醒', timeout: '转写请求超时，请检查网络', transcription_backlog: '转写积压，部分语音未转写，录音仍在继续', audio_backlog: '音频处理跟不上，已结束录音，请重试', semantic_python_unavailable: '语义断句服务未就绪，请重启应用', semantic_model_timeout: '语义模型加载超时，请重启应用', recording_expired: '本次录音已过期，请重新唤醒', summary_format_invalid: '要点生成失败，已保留转写文字', summary_incomplete: '要点生成未完成，已保留转写文字', 'sign-in-required': '请先在工作台登录 DeepSeek', 'api-key-invalid': 'DeepSeek 凭证不可用，请在工作台检查', voice_processing_failed: '转写服务未完成，请检查 DeepSeek 登录与网络' } },
  en: { listening: 'Listening…', processing: 'Transcribing and organizing…', empty: 'No speech recognized. Please try again.', error: 'Transcription failed. Check sign-in and network, then wake again.', transcript: 'Transcript', errors: {} },
}
function base64(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
  let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

/** Render model strings as text, never HTML. */
export function renderOutline(document, target, outline) {
  target.replaceChildren()
  const title = document.createElement('h1'); title.textContent = outline.title; target.append(title)
  const list = document.createElement('ul')
  for (const point of outline.points) {
    const row = document.createElement('li'), lead = document.createElement('strong'), text = document.createElement('span')
    lead.textContent = point.lead; text.textContent = point.text ? ` · ${point.text}` : ''
    row.append(lead, text); list.append(row)
  }
  target.append(list)
}

export class TideOutlineController {
  constructor({ document, request, follow }) {
    this.document = document; this.request = request; this.follow = follow; this.generation = 0
    const locale = document.body.dataset.tideLocale ?? document.documentElement.lang
    this.text = locale.startsWith('zh') ? messages.zh : messages.en
    this.home = document.getElementById('tide-home')
    this.surface = document.createElement('section'); this.surface.id = 'tide-outline'; this.surface.hidden = true
    this.content = document.createElement('div'); this.content.className = 'outline-content'
    this.status = document.createElement('p'); this.status.className = 'outline-status'; this.status.setAttribute('role', 'status')
    this.original = document.createElement('p'); this.original.className = 'outline-transcript'; this.original.hidden = true; this.original.setAttribute('aria-label', this.text.transcript)
    this.surface.append(this.original, this.content, this.status); this.home.append(this.surface)
    this.onStart = event => { this.start(event.detail) }
    this.onAudio = event => { this.enqueue(event.detail.samples) }
    this.onStop = () => { if (this.run && !this.run.finishing) void this.finish(this.run) }
    this.onCancel = () => { void this.cancel() }
    document.addEventListener('tide:recording-start', this.onStart)
    document.addEventListener('tide:recording-audio', this.onAudio)
    document.addEventListener('tide:recording-stop', this.onStop)
    document.addEventListener('tide:recording-discard', this.onCancel)
    this.onSwitch = () => { void this.cancel() }
    document.getElementById('tide-switch')?.addEventListener('click', this.onSwitch)
    this.onHide = () => { void this.dispose() }
    document.defaultView.addEventListener('pagehide', this.onHide, { once: true })
  }
  start(detail) {
    void this.cancel()
    const run = { generation: ++this.generation, abort: new AbortController(), queue: [], pending: [], pumping: false, finishing: false }
    this.run = run; this.surface.hidden = false; this.content.replaceChildren(); this.original.hidden = true
    this.status.textContent = ''
    publishOrbState(this.document,'pipeline','listen')
    run.ready = this.request('start', {}, run.abort.signal).then(value => {
      run.id = value.id
      if (this.run !== run) { void this.request('cancel', { id: run.id }).catch(() => {}); return }
      run.revision = -1
      if (this.follow) run.events = this.follow(run.id, value => this.transcript(value, run), run.abort.signal)
        .catch(error => { if (!run.abort.signal.aborted && !run.finishing) this.failure(error, run) })
      void this.pump(run)
    }).catch(error => { if (!run.abort.signal.aborted) this.failure(error, run) })
    if (detail.samples?.length) this.enqueue(detail.samples)
  }
  transcript(value, run) {
    if (this.run !== run || run.abort.signal.aborted) return
    if(value.phase==='summary'){run.summarizing=true;publishOrbState(this.document,'pipeline','summary')}
    else if(!run.summarizing&&value.transcribing!==undefined)publishOrbState(this.document,'pipeline',value.transcribing?'asr':run.finishing?'asr':'listen')
    if (typeof value.text === 'string' && value.revision >= run.revision) {
      run.revision = value.revision; this.original.textContent = value.text; this.original.hidden = !value.text
    }
    if (value.error && !run.finishing) this.status.textContent = this.text.errors[value.error] ?? this.text.error
  }
  enqueue(samples) {
    const run = this.run; if (!run || run.finishing || run.abort.signal.aborted) return
    run.pending.push(...samples)
    while (run.pending.length >= 3200) run.queue.push(Float32Array.from(run.pending.splice(0, 3200)))
    if (run.queue.length > 20) { this.failure(new Error('audio_backlog'), run); return }
    void this.pump(run)
  }
  async pump(run) {
    if (run.pumping || !run.id || run.abort.signal.aborted) return
    run.pumping = true
    let release
    run.drain = new Promise(resolve => { release = resolve })
    try {
      while (run.queue.length && this.run === run && !run.abort.signal.aborted) {
        const value = await this.request('audio', { id: run.id, pcm: base64(run.queue.shift()) }, run.abort.signal)
        if (this.run !== run) return
        this.transcript(value, run)
      }
    } catch (error) { if (!run.abort.signal.aborted) this.failure(error, run) }
    finally { run.pumping = false; release() }
  }
  async finish(run) {
    if (run.finishing || run.abort.signal.aborted) return
    run.finishing = true; this.status.textContent = ''
    publishOrbState(this.document,'pipeline','asr')
    if (run.pending.length) { run.queue.push(Float32Array.from(run.pending)); run.pending = [] }
    try {
      await run.ready
      if (!run.id || this.run !== run) return
      if (run.pumping) {
        // Drain the existing pump through an explicit completion promise.
        await run.drain
      }
      await this.pump(run)
      if (this.run !== run || run.abort.signal.aborted) return
      const value = await this.request('finish', { id: run.id }, run.abort.signal)
      if (this.run !== run) return
      this.original.textContent = value.text; this.original.hidden = !value.text
      if (value.outline) { renderOutline(this.document, this.content, value.outline); this.status.textContent = '' }
      else this.status.textContent = value.error ? this.text.errors[value.error] ?? this.text.error : this.text.empty
      this.run = undefined; run.abort.abort()
      publishOrbState(this.document,'pipeline',value.outline?'idle':'wait',this.status.textContent)
      this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:processing-complete'))
    } catch (error) { if (!run.abort.signal.aborted) this.failure(error, run) }
  }
  failure(error, run) {
    if (this.run !== run) return
    this.status.textContent = this.text.errors[error.message] ?? this.text.error
    void this.cancel()
    publishOrbState(this.document,'pipeline','wait',this.status.textContent)
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:finish-recording', { detail: { reason: 'processing-error' } }))
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:processing-error'))
  }
  async cancel() {
    const run = this.run; this.run = undefined
    publishOrbState(this.document,'pipeline','idle')
    if (!run) return
    run.abort.abort(); run.queue = []; run.pending = []
    if (run.id) await this.request('cancel', { id: run.id }).catch(() => {})
  }
  async dispose() {
    await this.cancel()
    for (const [name, listener] of [['tide:recording-start', this.onStart], ['tide:recording-audio', this.onAudio], ['tide:recording-stop', this.onStop], ['tide:recording-discard', this.onCancel]]) this.document.removeEventListener(name, listener)
    this.document.getElementById('tide-switch')?.removeEventListener('click', this.onSwitch)
    this.document.defaultView.removeEventListener('pagehide', this.onHide)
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

if (typeof document !== 'undefined' && document.getElementById('tide-home')) {
  const request = async (operation, payload, signal) => {
    const response = await fetch(`/tide-voice/${operation}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal })
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error(response.status === 404 ? 'pipeline_not_enabled' : 'voice_processing_failed')
    const result = await response.json()
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  new TideOutlineController({ document, request, follow: followTranscript })
}
