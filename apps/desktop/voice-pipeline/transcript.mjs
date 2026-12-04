const WORD_EDGE = /[A-Za-z\p{N}]/u
const MAX_PENDING_SPEECH = 16000 * 300

/** Each ASR batch owns a disjoint set of captured speech samples, in recording order. */
export class LiveTranscript {
  constructor({ transcribe, signal, maxSegmentSamples, changed }) {
    Object.assign(this, { transcribe, signal, maxSegmentSamples, changed })
    this.pending = []; this.pendingSize = 0; this.queue = []; this.queuedSize = 0
    this.text = ''; this.revision = 0
  }
  snapshot() { return { text: this.text, revision: this.revision, transcribing: !!this.job, error: this.error } }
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
  enqueue(chunks) {
    const size = chunks.reduce((sum, samples) => sum + samples.length, 0)
    this.queue.push({ chunks, size }); this.queuedSize += size
    if (this.job) return
    this.job = this.drain(); this.changed(this.snapshot())
  }
  async drain() {
    await Promise.resolve() // Publish the in-flight state before the first request.
    try {
      while (this.queue.length && !this.signal.aborted) {
        const { chunks, size } = this.queue.shift(); this.queuedSize -= size
        const batch = new Float32Array(size); let offset = 0
        for (const samples of chunks) { batch.set(samples, offset); offset += samples.length }
        try {
          const text = (await this.transcribe(batch, this.signal)).trim()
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
