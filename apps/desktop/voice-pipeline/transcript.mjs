import { setTimeout as delay } from 'node:timers/promises'
const WORD_EDGE = /[A-Za-z\p{N}]/u
const MAX_PENDING_SPEECH = 16000 * 300

/** Each ASR batch owns a disjoint set of captured speech samples, in recording order. */
export class LiveTranscript {
  constructor({ transcribe, signal, maxSegmentSamples, changed }) {
    Object.assign(this, { transcribe, signal, maxSegmentSamples, changed })
    this.pending = []; this.pendingSize = 0; this.queue = []; this.queuedSize = 0
    this.text = ''; this.revision = 0
    this.semanticEnd = 0; this.deepEnd = 0; this.speaking = false
  }
  snapshot() { return { text: this.text, speaking: this.speaking, semanticEnd: this.semanticEnd, deepEnd: this.deepEnd, revision: this.revision, transcribing: !!this.job, error: this.error } }
  activity(speaking) {
    if (this.speaking === speaking) return
    this.speaking = speaking
    if (speaking) this.deepEnd = 0
    this.changed(this.snapshot())
  }
  append(regions) {
    if (this.signal.aborted) return
    for (const region of regions) {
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
  checkpoint(boundary) {
    this.submit(boundary)
    const batch = this.tail
    return (mode, current = () => true) => {
      const publish = () => {
        if (this.signal.aborted || !current()) return
        const key = mode === 'deep' ? 'deepEnd' : 'semanticEnd'
        if (!batch || batch.offset <= this[key]) return
        this[key] = batch.offset
        this.changed(this.snapshot())
      }
      if (batch && batch.offset === undefined) batch.listeners.push(publish)
      else publish()
    }
  }
  enqueue(chunks) {
    const size = chunks.reduce((sum, samples) => sum + samples.length, 0)
    this.tail = { listeners: [] }
    this.queue.push({ chunks, size, marker: this.tail }); this.queuedSize += size
    if (this.job) return
    this.job = this.drain(); this.changed(this.snapshot())
  }
  async drain() {
    await Promise.resolve() // Publish the in-flight state before the first request.
    try {
      while (this.queue.length && !this.signal.aborted) {
        const { chunks, size, marker } = this.queue.shift(); this.queuedSize -= size
        const batch = new Float32Array(size); let offset = 0
        for (const samples of chunks) { batch.set(samples, offset); offset += samples.length }
        try {
          let text
          try {
            text = (await this.transcribe(batch, this.signal)).trim()
          } catch (error) {
            if (!['service-unavailable','service-error','timeout'].includes(error?.code ?? error?.message)) throw error
            // Keep the batch in place so a retry cannot reorder or duplicate later speech.
            await delay(350, undefined, {signal:this.signal})
            text = (await this.transcribe(batch, this.signal)).trim()
          }
          if (this.signal.aborted) break
          if (text) {
            const space = WORD_EDGE.test(this.text.at(-1) ?? '') && WORD_EDGE.test(text[0])
            this.text += (space ? ' ' : '') + text; this.revision++
          }
        } catch (error) {
          if (!this.signal.aborted) {
            const code = error?.code ?? error?.message
            this.error ??= typeof code === 'string' && /^[a-z_-]+$/.test(code) ? code : 'voice_processing_failed'
          }
        }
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
    this.submit()
    if (this.job) await this.job
    this.signal.throwIfAborted()
    return this.text
  }
}
