/** Offline keyword spotting and speaker verification, owned by one inference worker. */
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pinyin } from 'pinyin-pro'
const require = createRequire(import.meta.url)
const { KeywordSpotter, SpeakerEmbeddingExtractor, Vad } = require('sherpa-onnx-node')
export const RATE = 16000
export const MODEL_ID = 'eres2net-base-200k-16k'

/** Normalize an embedding; malformed native output is never accepted. */
export function normalize(vector) {
  if (!vector.length || [...vector].some(v => !Number.isFinite(v))) throw new Error('invalid_embedding')
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0))
  if (norm < 1e-8) throw new Error('invalid_embedding')
  return Array.from(vector, v => v / norm)
}
/** Compare normalized vectors of the same model dimension. */
export function similarity(a, b) {
  if (Array.isArray(b[0])) return b.reduce((best, voice) => Math.max(best, similarity(a, voice)), -Infinity)
  if (a.length !== b.length) throw new Error('embedding_dimension')
  return a.reduce((sum, v, i) => sum + v * b[i], 0)
}
/** Convert Chinese syllables and English lexicon entries to the model's tokens. */
export function keywordTokens(phrase, directory) {
  const text = phrase.trim().normalize('NFC')
  if (text.length < 4 || text.length > 40 || !/^[\p{Script=Han}A-Za-z\s'-]+$/u.test(text)) throw new Error('invalid_phrase')
  const vocabulary = new Set(readFileSync(join(directory, 'tokens.txt'), 'utf8').split('\n').map(line => line.split(' ')[0]))
  const lexicon = new Map(readFileSync(join(directory, 'en.phone'), 'utf8').split('\n').map(line => {
    const [word, ...phones] = line.trim().split(/\s+/)
    return [word.toUpperCase(), phones]
  }))
  const units = text.match(/[\p{Script=Han}]+|[A-Za-z'-]+/gu) ?? []
  const tokens = []
  for (const unit of units) {
    if (/\p{Script=Han}/u.test(unit)) {
      const initials = pinyin(unit, { type: 'array', pattern: 'initial' })
      const syllables = pinyin(unit, { type: 'array', toneType: 'symbol' })
      for (let i = 0; i < initials.length; i++) {
        if (initials[i]) tokens.push(initials[i])
        // Model tokens use written pinyin (xué -> x + ué), not phonetic finals (üé).
        tokens.push(syllables[i].slice(initials[i].length))
      }
    } else {
      const phones = lexicon.get(unit.toUpperCase())
      if (!phones?.length) throw new Error('english_word_missing')
      tokens.push(...phones)
    }
  }
  if (!tokens.length || tokens.some(token => !vocabulary.has(token))) throw new Error('unsupported_pronunciation')
  return { phrase: text, line: `${tokens.join(' ')} :1.5 #0.35 @WAKE` }
}

/** Fixed-size audio ring indexed in absolute stream samples. */
export class AudioRing {
  constructor(capacity = RATE * 12) { this.buffer = new Float32Array(capacity); this.total = 0 }
  append(samples) {
    for (const sample of samples) this.buffer[this.total++ % this.buffer.length] = sample
  }
  slice(start, end) {
    if (start < Math.max(0, this.total - this.buffer.length) || end > this.total || end <= start) throw new Error('audio_expired')
    const result = new Float32Array(end - start)
    for (let i = start; i < end; i++) result[i - start] = this.buffer[i % this.buffer.length]
    return result
  }
}

export class WakeEngine {
  constructor(models, privateDirectory, config = {}) {
    this.directory = join(models, 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20')
    this.privateDirectory = privateDirectory
    this.threshold = config.speakerThreshold ?? 0.50
    this.enrollmentThreshold = Math.max(0.65, this.threshold)
    this.deadlineMs = config.verificationDeadlineMs ?? 500
    this.vad = new Vad({ sileroVad: { model: join(models, 'wake-vad.onnx'), threshold: 0.5,
      minSilenceDuration: 0.3, minSpeechDuration: 0.1, maxSpeechDuration: 10, windowSize: 512 },
      sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: false }, 12)
    this.speaker = new SpeakerEmbeddingExtractor({ model: join(models, 'speaker.onnx'), numThreads: 2, provider: 'cpu', debug: false })
    this.embed(new Float32Array(RATE).fill(0.01)) // Load kernels before microphone admission.
    this.reset()
  }
  reset() {
    this.alternate=undefined; this.ring = new AudioRing(); this.streamOrigin = 0; this.stream = this.kws?.createStream()
    this.testRing=undefined;this.testProfile=undefined;this.testDecision=undefined;this.pendingCandidate=undefined
  }
  configure(phrase) {
    const converted = keywordTokens(phrase, this.directory)
    mkdirSync(this.privateDirectory, { recursive: true, mode: 0o700 })
    const path = join(this.privateDirectory, 'keywords.txt')
    const temporary = path + '.pending'
    writeFileSync(temporary, converted.line + '\n', { mode: 0o600 })
    renameSync(temporary, path)
    const model = name => join(this.directory, `${name}-epoch-13-avg-2-chunk-8-left-64${name === 'decoder' ? '' : '.int8'}.onnx`)
    this.kws = new KeywordSpotter({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: {
      transducer: { encoder: model('encoder'), decoder: model('decoder'), joiner: model('joiner') },
      tokens: join(this.directory, 'tokens.txt'), numThreads: 2, provider: 'cpu', debug: false,
    }, keywordsFile: path, keywordsScore: 1.5, keywordsThreshold: 0.35, numTrailingBlanks: 1, maxActivePaths: 4 })
    this.phrase = converted.phrase
    this.reset()
    const warm = this.kws.createStream()
    warm.acceptWaveform({ sampleRate: RATE, samples: new Float32Array(RATE) })
    while (this.kws.isReady(warm)) this.kws.decode(warm)
    return this.phrase
  }
  embed(samples) {
    const stream = this.speaker.createStream()
    stream.acceptWaveform({ sampleRate: RATE, samples })
    stream.inputFinished()
    if (!this.speaker.isReady(stream)) throw new Error('voice_too_short')
    return normalize(this.speaker.compute(stream, false))
  }
  segment(result, ring = this.ring, origin = this.streamOrigin) {
    if (!result.timestamps?.length) throw new Error('keyword_timestamps_missing')
    // Sherpa timestamps are stream-relative; start_time is the segment offset after resets.
    const begin = Math.max(0, Math.floor((result.start_time + result.timestamps[0] - 0.15) * RATE) + origin)
    const end = Math.min(ring.total, Math.ceil((result.start_time + result.timestamps.at(-1) + 0.22) * RATE) + origin)
    const samples = ring.slice(begin, end)
    if (samples.length < RATE * 0.65) throw new Error('voice_too_short')
    const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
    if (rms < 0.004) throw new Error('voice_too_quiet')
    return { samples, begin, end, recordingStart: Math.max(begin, Math.floor((result.start_time + result.timestamps.at(-1)) * RATE) + origin) }
  }
  /** Start one short enrollment sample; silence detection is separate from keyword validation. */
  beginSample() {
    // Endpoint detection must not be reset by keyword candidate re-localization.
    this.sampleVad ??= new Vad({ sileroVad: { model: join(this.directory, '..', 'wake-vad.onnx'), threshold: 0.5,
      minSilenceDuration: 0.3, minSpeechDuration: 0.1, maxSpeechDuration: 10, windowSize: 512 },
      sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: false }, 12)
    this.sampleVad.reset()
    this.samplePending = []
    this.sampleTotal = 0
    this.sampleLastSpeech = 0
    this.sampleHasSpeech = false
  }
  /** End enrollment automatically after speech and a pause, or after eight seconds without completion. */
  sampleAudio(samples) {
    this.samplePending.push(...samples)
    while (this.samplePending.length >= 512) {
      this.sampleVad.acceptWaveform(Float32Array.from(this.samplePending.splice(0, 512)))
      this.sampleTotal += 512
      if (this.sampleVad.isDetected()) { this.sampleHasSpeech = true; this.sampleLastSpeech = this.sampleTotal }
    }
    while (!this.sampleVad.isEmpty()) this.sampleVad.pop()
    return { complete: this.sampleTotal >= RATE * 8 || (this.sampleHasSpeech && this.sampleTotal - this.sampleLastSpeech >= RATE * 0.65),
      speech: this.sampleHasSpeech }
  }
  /** Exercise the production streaming detector without activating recording or changing a profile. */
  beginTest() {
    this.reset(); this.beginSample(); this.testDecision = undefined; this.testRing = new AudioRing(RATE * 10)
    this.testPeak = 0; this.testMaxRms = 0; this.testClipped = 0; this.testSamples = 0
  }
  testAudio(samples, profile) {
    this.testRing.append(samples);this.testProfile = profile
    for (const v of samples) { this.testPeak = Math.max(this.testPeak, Math.abs(v)); if (Math.abs(v) >= 0.99) this.testClipped++ }
    this.testSamples += samples.length
    const rms = Math.sqrt(samples.reduce((sum, v) => sum + v*v, 0) / samples.length)
    this.testMaxRms = Math.max(this.testMaxRms, rms)
    if (!this.testDecision) { const d = this.feed(samples, profile); if (d.kind !== 'none') this.testDecision = d }
    return this.sampleAudio(samples)
  }
  testReport() {
    const d = this.testDecision
    const result = { capture: this.testMaxRms < 0.004 ? 'quiet' : 'received', speech: !!this.sampleHasSpeech,
      keyword: d ? 'pass' : 'miss', segment: d ? (Number.isFinite(d.score) ? 'pass' : 'fail') : 'skipped',
      speaker: Number.isFinite(d?.score) ? (d.score >= this.threshold ? 'pass' : 'fail') : 'skipped',
      outcome: d?.kind === 'accepted' ? 'pass' : d?.kind === 'timeout' ? 'timeout' : Number.isFinite(d?.score) ? 'speaker' : d ? 'segment' : this.testMaxRms < 0.004 ? 'quiet' : !this.sampleHasSpeech ? 'no_speech' : 'keyword',
      reason: d?.reason, score: d?.score, verificationMs: d?.verificationMs, threshold: this.threshold,
      candidateWaitMs:d?.candidateWaitMs,attempts:d?.attempts,
      audioSeconds: this.testSamples / RATE, peak: this.testPeak, maxRms: this.testMaxRms,
      clippingRatio: this.testSamples ? this.testClipped / this.testSamples : 0,
      segmentSeconds: d?.keywordEndSample ? (d.keywordEndSample-d.keywordStartSample)/RATE : undefined,
      deadlineMs: this.deadlineMs }
    const comparison = { keyword: 'miss', speaker: 'skipped' }
    if (this.testRing?.total && this.sampleHasSpeech) {
      const started=performance.now()
      try {
        const segment=this.locate(this.testRing.slice(0,this.testRing.total))
        comparison.keyword='pass';comparison.segmentSeconds=segment.samples.length/RATE
        comparison.score=similarity(this.embed(segment.samples),this.testProfile)
        comparison.speaker=comparison.score>=this.threshold?'pass':'fail'
      } catch(error) { comparison.reason=error.message }
      comparison.computeMs=performance.now()-started
    }
    result.comparison=comparison
    this.reset(); this.sampleVad?.reset(); this.testDecision = undefined; this.testRing=undefined;this.testProfile=undefined
    return result
  }
  locate(samples, recentOnly = false) {
    this.vad.reset()
    for (let i = 0; i + 512 <= samples.length; i += 512) this.vad.acceptWaveform(samples.subarray(i, i + 512))
    this.vad.flush()
    const regions = []
    while (!this.vad.isEmpty()) {
      const region = this.vad.front(false)
      regions.push({ start: region.start, end: region.start + region.samples.length })
      this.vad.pop()
    }
    this.vad.reset()
    if (!regions.length) throw new Error('voice_too_quiet')
    for (const region of regions.reverse()) {
      const onset = Math.max(0, region.start - Math.round(RATE * 0.5))
      const end = Math.min(samples.length, region.end + Math.round(RATE * 0.3))
      const stream = this.kws.createStream()
      const ring = new AudioRing(RATE * 12)
      ring.append(samples)
      stream.acceptWaveform({ sampleRate: RATE, samples: new Float32Array(8000) })
      stream.acceptWaveform({ sampleRate: RATE, samples: samples.slice(onset, end) })
      stream.acceptWaveform({ sampleRate: RATE, samples: new Float32Array(RATE * 0.5) })
      let matched
      while (this.kws.isReady(stream)) {
        this.kws.decode(stream)
        const hit = this.kws.getResult(stream)
        if (hit.keyword) matched = this.segment(hit, ring, onset - 8000)
      }
      if (matched && (!recentOnly || samples.length - matched.end <= RATE * 0.8)) return matched
    }
    throw new Error('keyword_not_heard')
  }
  enroll(samples, previous) {
    if (!this.kws) throw new Error('phrase_required')
    const { samples: voice } = this.locate(samples)
    const started = performance.now()
    const embedding = this.embed(voice)
    if (previous.length && Math.max(...previous.map(v => similarity(embedding, v))) < this.enrollmentThreshold) throw new Error('enrollment_mismatch')
    return { embedding, inferenceMs: performance.now() - started, speechSeconds: voice.length / RATE }
  }
  feed(samples, profile) {
    if (!this.kws || !this.stream) throw new Error('phrase_required')
    this.ring.append(samples)
    // Offset the second decoder by one microphone frame to catch chunk-boundary misses.
    // Both decoders share the same recent-phrase and speaker verification.
    if (!this.alternate) {
      this.alternate=this.kws.createStream()
      this.alternate.acceptWaveform({sampleRate:RATE,samples:new Float32Array(1280)})
    }
    this.alternate.acceptWaveform({sampleRate:RATE,samples})
    this.stream.acceptWaveform({ sampleRate: RATE, samples })
    if(this.pendingCandidate){
      if(this.ring.total<this.pendingCandidate.nextAttempt)return {kind:'none'}
      return this.verifyCandidate(profile)
    }
    for (const decoder of [this.stream,this.alternate]) while (this.kws.isReady(decoder)) {
      this.kws.decode(decoder)
      const result = this.kws.getResult(decoder)
      if (!result.keyword) continue
      this.pendingCandidate={detectedAt:this.ring.total,nextAttempt:this.ring.total,attempts:0}
      return this.verifyCandidate(profile)
    }
    if (this.ring.total - this.streamOrigin >= RATE * 8) {
      this.alternate=undefined
      this.streamOrigin = this.ring.total - RATE * 2
      this.stream = this.kws.createStream()
      this.stream.acceptWaveform({ sampleRate: RATE, samples: this.ring.slice(this.streamOrigin, this.ring.total) })
    }
    return { kind: 'none' }
  }
  verifyCandidate(profile){
    const pending=this.pendingCandidate,started=performance.now()
    pending.attempts++
    let decision
    try{
      const windowStart=Math.max(0,this.ring.total-RATE*6)
      const segment=this.locate(this.ring.slice(windowStart,this.ring.total),true)
      const score=similarity(this.embed(segment.samples),profile)
      const verificationMs=performance.now()-started
      decision={kind:verificationMs>this.deadlineMs?'timeout':score>=this.threshold?'accepted':'rejected',score,verificationMs,
        candidateWaitMs:(this.ring.total-pending.detectedAt)/RATE*1000,attempts:pending.attempts,
        recordingStartSample:windowStart+segment.recordingStart,keywordEndSample:windowStart+segment.end,
        keywordStartSample:windowStart+segment.begin,audioSample:this.ring.total}
    }catch(error){
      // A candidate may arrive before its last phoneme is captured. Retry only this
      // candidate, for at most 320 ms; speaker mismatch is never retried or weakened.
      if(['keyword_not_heard','voice_too_short','voice_too_quiet'].includes(error.message)&&this.ring.total-pending.detectedAt<RATE*.32){
        pending.nextAttempt=this.ring.total+RATE*.16
        return {kind:'none'}
      }
      decision={kind:'rejected',reason:error.message,candidateWaitMs:(this.ring.total-pending.detectedAt)/RATE*1000,attempts:pending.attempts}
    }
    this.alternate=undefined;this.pendingCandidate=undefined;this.streamOrigin=this.ring.total;this.stream=this.kws.createStream()
    return decision
  }
}
