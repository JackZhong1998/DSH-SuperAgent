import { setTimeout as delay } from 'node:timers/promises'
const WORD_EDGE = /[A-Za-z\p{N}]/u
const MAX_PENDING_SPEECH = 16000 * 300

// Shared by the desktop recording route and the offline PCM replay.
export function liveOptions(config) {
  return {
    detector: { ...config, speechPauseSeconds:config.liveSpeechPauseSeconds??.54,
      pauseSeconds:Math.min(.4,config.pauseSeconds), maxSilenceSeconds:Math.min(1.35,config.maxSilenceSeconds??config.maxSegmentSeconds),
      incompleteSilenceSeconds:Math.min(3.6,config.maxSilenceSeconds??config.maxSegmentSeconds),
      maxSegmentSeconds:Math.min(config.maxSegmentSeconds,config.liveFinalSeconds??8.6) },
    transcript:{ previewDelayMs:520, previewIntervalMs:1000, longPreviewMs:1500 }
  }
}

/** Each ASR batch owns a disjoint set of captured speech samples, in recording order. */
export class LiveTranscript {
  constructor({ transcribe, signal, maxSegmentSamples, changed, previewDelayMs=288, previewIntervalMs=800, longPreviewMs=previewIntervalMs, previewGuardMs=240 }) {
    this.longPreview=longPreviewMs*16
    this.previewGuard=previewGuardMs*16; this.previewDelay=previewDelayMs*16; this.previewInterval=previewIntervalMs*16
    Object.assign(this, { transcribe, signal, maxSegmentSamples, changed })
    this.pending = []; this.pendingSize = 0; this.queue = []; this.queuedSize = 0
    this.text = ''; this.revision = 0; this.typedThrough = 0; this.inserted = 0; this.afterText = false
    this.partial = ''; this.previewEnd = 0
    this.semanticEnd = 0; this.deepEnd = 0; this.speaking = false
  }
  snapshot() { return { ...(this.audio ? {audio:{...this.audio}} : {}), ...(this.events ? {events:this.events} : {}), text: this.text, partial: this.partial, typedThrough: this.typedThrough, speaking: this.speaking, semanticEnd: this.semanticEnd, deepEnd: this.deepEnd, revision: this.revision, transcribing: !!this.job, error: this.error } }
  feedLive(detector,samples) {
    this.audio??={input:0,retained:0,preview:0,final:0,previews:0,finals:0}
    this.audio.input+=samples.length
    const regions=detector.feed(samples)
    this.append(regions)
    if (regions.length) this.submit()
    this.preview(detector)
  }
  // An interim window never owns audio or advances a semantic boundary. It may
  // finish during final recognition, but must never overwrite a settled batch.
  preview(detector) {
    if (this.signal.aborted || this.job || this.previewJob || this.pendingSize || detector.activeSince===null) return
    const end=detector.total
    // A continuing transcript already has visible text. Hold its next
    // preview to 480 ms to limit extra calls on short fragments.
    const delay=this.text?Math.max(this.previewDelay,480*16):this.previewDelay
    // A preview resends the entire phrase. Slow down only after three
    // seconds of continuous speech with a usable interim caption.
    const interval=this.partial && end-detector.activeSince>=48000?this.longPreview:this.previewInterval
    if (end<this.previewBlockedUntil || end-detector.activeSince<delay || (this.previewEnd && end-this.previewEnd<interval)) return
    const start=Math.max(detector.emittedEnd,detector.vadOrigin,detector.activeSince-4800,end-Math.max(48000,this.maxSegmentSamples))
    // Avoid a near-empty request or a preview just before a forced final batch.
    if (end-start<Math.min(9600,this.previewDelay) || detector.splitSamples-(end-detector.activeSince)<this.previewGuard) return
    this.previewEnd=end
    const controller=this.previewJob=new AbortController()
    const signal=AbortSignal.any([controller.signal,this.signal,AbortSignal.timeout(2200)])
    void (async()=>{
      try {
        const text=(await this.requestASR(detector.ring.slice(start,end),signal)).trim()
        if (!text || signal.aborted || this.previewJob!==controller) return
        this.partial=text
        this.revision++
        this.changed(this.snapshot())
      } catch (error) {
        // Preserve quota for final recognition if the provider pushes back.
        if ((error?.code??error?.message)==='rate-limited') this.previewBlockedUntil=end+16000*15
      }
      finally { if (this.previewJob===controller) this.previewJob=undefined }
    })()
  }
  // Count attempted ASR payloads even on cancellation and retry. Only
  // detector regions are disjoint. Previews can overlap each other and finals.
  requestASR(samples,signal) {
    if (this.audio) {
      const kind=signal===this.signal?'final':'preview'
      this.audio[kind]+=samples.length
      this.audio[kind+'s']++
    }
    return this.transcribe(samples,signal)
  }
  clearPreview() {
    this.previewJob?.abort()
    this.previewJob=undefined
    if (this.partial) {this.partial='';this.revision++}
    this.previewEnd=0
  }
  activity(speaking) {
    if (this.speaking === speaking) return
    this.speaking = speaking
    if (speaking) this.deepEnd = 0
    this.changed(this.snapshot())
  }
  append(regions) {
    if (this.signal.aborted) return
    for (const region of regions) {
      if (this.audio) this.audio.retained+=region.samples.length
      if (this.pendingSize + this.queuedSize + region.samples.length > MAX_PENDING_SPEECH) {
        this.error ??= 'transcription_backlog'; this.changed(this.snapshot()); continue
      }
      if (region.samples.length > this.maxSegmentSamples) {
        this.submit()
        for (let offset = 0; offset < region.samples.length; offset += this.maxSegmentSamples) {
          this.enqueue([region.samples.subarray(offset, offset + this.maxSegmentSamples)])
        }
        continue
      }
      if (this.pendingSize + region.samples.length > this.maxSegmentSamples) this.submit()
      this.pending.push(region); this.pendingSize += region.samples.length
      if (this.pendingSize >= this.maxSegmentSamples || region.batchBoundary) this.submit()
    }
  }
  submit(boundary = Infinity) {
    if (this.signal.aborted) return
    const chunks = []
    while (this.pending.length && this.pending[0].end <= boundary) {
      const { samples } = this.pending.shift()
      chunks.push(samples); this.pendingSize -= samples.length
    }
    if (chunks.length) this.enqueue(chunks)
  }
  commit(boundary) {
    if (boundary === null) return
    this.submit(boundary)
  }
  /** Capture the exact ASR batch before later speech can enter the queue. */
  checkpoint(boundary,sample) {
    this.submit(boundary)
    const batch = this.tail
    return (mode, current = () => true) => {
      const publish = () => {
        if (this.signal.aborted || !current()) return
        const key = mode === 'deep' ? 'deepEnd' : 'semanticEnd'
        if (!batch || batch.offset <= this[key]) return
        if (batch.offset>Math.max(this.semanticEnd,this.deepEnd)) {
          this.trace?.(mode==='quick'?'语义提交':'静音兜底',{sample,offset:batch.offset,speaking:this.speaking})
        }
        this[key] = batch.offset
        this.changed(this.snapshot())
      }
      if (batch && batch.offset === undefined) batch.listeners.push(publish)
      else publish()
    }
  }
  // A typed passage is an ordered boundary, never audio. Let earlier ASR (including
  // retries) finish before publishing it, without holding up the microphone.
  insert(text, serial) {
    if (!Number.isSafeInteger(serial) || serial !== this.inserted + 1 ||
        typeof text !== 'string' || !text.trim()) throw Error('invalid_text_insert')
    this.submit()
    this.clearPreview()
    this.inserted = serial
    this.enqueue([], {text, serial})
  }
  enqueue(chunks, typed) {
    const size = chunks.reduce((sum, samples) => sum + samples.length, 0)
    this.tail = { listeners: [] }
    this.queue.push({ chunks, size, marker: this.tail, typed }); this.queuedSize += size
    if (this.job) return
    this.job = this.drain(); this.changed(this.snapshot())
  }
  async drain() {
    await Promise.resolve() // Publish the in-flight state before the first request.
    try {
      while (this.queue.length && !this.signal.aborted) {
        const { chunks, size, marker, typed } = this.queue.shift(); this.queuedSize -= size
        if (typed) {
          this.text += (this.text ? '\n' : '') + typed.text
          this.afterText = true
          this.typedThrough = typed.serial
          this.revision++
          marker.offset = this.semanticEnd = this.text.length
          for (const publish of marker.listeners.splice(0)) publish()
          this.changed(this.snapshot())
          continue
        }
        const batch = new Float32Array(size); let offset = 0
        for (const samples of chunks) { batch.set(samples, offset); offset += samples.length }
        try {
          let text
          try {
            text = (await this.requestASR(batch, this.signal)).trim()
          } catch (error) {
            const code=error?.code ?? error?.message
            // Recover a lost long utterance once. Never retry clipped breaths
            // or add another deadline when the next final is already waiting.
            const recover=code==='recognition_deadline' && size>64000 && !this.queue.length
            if (!recover && !['service-unavailable','service-error','timeout'].includes(code)) throw error
            // Keep the batch in place so a retry cannot reorder or duplicate later speech.
            await delay(350, undefined, {signal:this.signal})
            if(recover && this.queue.length) throw error
            text = (await this.requestASR(batch, this.signal)).trim()
          }
          if (this.signal.aborted) break
          if (text) {
            const space = WORD_EDGE.test(this.text.at(-1) ?? '') && WORD_EDGE.test(text[0])
            this.text += (this.afterText ? '\n' : space ? ' ' : '') + text; this.revision++
            this.afterText = false
          }
        } catch (error) {
          if (!this.signal.aborted) {
            const code = error?.code ?? error?.message
            this.error ??= typeof code === 'string' && /^[a-z_-]+$/.test(code) ? code : 'voice_processing_failed'
          }
        }
        this.clearPreview()
        marker.offset = this.text.length
        for (const publish of marker.listeners.splice(0)) publish()
        if (!this.signal.aborted) this.changed(this.snapshot())
      }
    } finally {
      this.job = undefined
      if (!this.signal.aborted) this.changed(this.snapshot())
    }
  }
  async finish() {
    this.clearPreview()
    this.submit()
    if (this.job) await this.job
    this.signal.throwIfAborted()
    return this.text
  }
}
