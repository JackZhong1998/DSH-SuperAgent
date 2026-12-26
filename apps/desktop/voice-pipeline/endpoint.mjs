/** Audio endpoint inference is isolated from the wake worker and cloud transcription. */
import { readFileSync, existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { AudioRing, RATE } from '../voice/engine.mjs'
const require = createRequire(import.meta.url)
const { Vad } = require('../node_modules/sherpa-onnx-node')

// A shared development profile can point at a removed interpreter. Only
// accept a local interpreter and its matching dependencies, never model overrides.
export function localTurnRuntime(python) {
  const file=new URL('./config.local.json',import.meta.url)
  if ((python && existsSync(python)) || !existsSync(file)) return {}
  let local
  try {local=JSON.parse(readFileSync(file,'utf8'))} catch {return {}}
  const valid=path=>typeof path==='string' && isAbsolute(path) && existsSync(path)
  if(!local || !valid(local.python) || !valid(local.pythonDeps)) return {}
  return {python:local.python,pythonDeps:local.pythonDeps}
}

/** One persistent, CPU-only Smart Turn worker. */
export class SmartTurn {
  constructor(config) { this.config = config; this.jobs = new Map(); this.nextId = 0; this.closed = false }
  async ready() {
    if (this.closed) throw new Error('semantic_worker_stopped')
    if (this.starting) return this.starting
    this.starting = new Promise((resolve, reject) => {
      const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/KEY|SECRET|TOKEN|PASSWORD/i.test(key)))
      this.child = spawn(this.config.python, [fileURLToPath(new URL('./smart-turn-worker.py', import.meta.url)), this.config.smartTurnModel, this.config.pythonDeps || ''],
        { env: environment, stdio: ['pipe', 'pipe', 'pipe'] })
      this.exit = new Promise(done => this.child.once('exit', done))
      this.lines = createInterface({ input: this.child.stdout })
      const timer = setTimeout(() => { reject(new Error('semantic_model_timeout')); this.fail() }, 30000)
      this.lines.on('line', line => {
        let message
        try { message = JSON.parse(line) } catch { clearTimeout(timer); reject(new Error('semantic_result_invalid')); this.fail(); return }
        if (message.ready) { clearTimeout(timer); resolve(); return }
        const job = this.jobs.get(message.id)
        if (!job) return
        clearTimeout(job.timer); this.jobs.delete(message.id)
        if (message.error) job.reject(new Error('semantic_inference_failed'))
        else if (!Number.isFinite(message.probability) || message.probability < 0 || message.probability > 1) job.reject(new Error('semantic_result_invalid'))
        else job.resolve(message)
      })
      this.child.stderr.on('data', () => { /* Dependency warnings stay off the user transcript. */ })
      this.child.once('error', () => { clearTimeout(timer); reject(new Error('semantic_python_unavailable')); this.fail() })
      this.child.once('exit', () => { clearTimeout(timer); reject(new Error('semantic_worker_stopped')); this.fail() })
    })
    return this.starting
  }
  async predict(samples) {
    await this.ready()
    if (this.closed) throw new Error('semantic_worker_stopped')
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.jobs.delete(id); reject(new Error('semantic_inference_timeout')); this.fail() }, 5000)
      this.jobs.set(id, { resolve, reject, timer })
      const pcm = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64')
      this.child.stdin.write(JSON.stringify({ id, pcm }) + '\n', error => { if (error) this.fail() })
    })
  }
  fail() {
    this.closed = true
    for (const job of this.jobs.values()) { clearTimeout(job.timer); job.reject(new Error('semantic_worker_stopped')) }
    this.jobs.clear(); this.child?.stdin.end(); this.child?.kill()
  }
  async dispose() {
    this.fail(); this.lines?.close()
    const force = setTimeout(() => this.child?.kill('SIGKILL'), 1500)
    try { await this.exit } finally { clearTimeout(force) }
  }
}

const WINDOW = 512, PAD = Math.round(RATE * .12), SEMANTIC_WINDOW = RATE * 8

/** Silero extracts speech; Smart Turn can propose an ASR boundary, never a recording boundary. */
export class EndpointDetector {
  constructor(config, smartTurn) {
    this.config = config; this.smartTurn = smartTurn
    const segmentSeconds = config.maxSegmentSeconds
    this.splitSamples = Math.floor((segmentSeconds - .4) * RATE / WINDOW) * WINDOW
    // Proactively flush long uninterrupted speech before the native buffer can wrap.
    const bufferSeconds = Math.ceil(Math.max(8, segmentSeconds) + 2)
    this.vad = new Vad({ sileroVad: { model: config.sileroModel, threshold: 0.5, minSilenceDuration: config.speechPauseSeconds ?? 0.2,
      minSpeechDuration: 0.1, maxSpeechDuration: bufferSeconds, windowSize: WINDOW }, sampleRate: RATE,
      numThreads: 1, provider: 'cpu', debug: false }, bufferSeconds + 1)
    this.ring = new AudioRing(bufferSeconds * RATE)
    this.pending = new Float32Array(); this.total = 0; this.activeSince = null
    this.vadOrigin = 0
    this.emittedEnd = 0; this.speechEnd = 0; this.checkedEnd = 0; this.semanticInFlight = false
  }
  collect(regions, tailLimit = this.total, batchBoundary = false) {
    while (!this.vad.isEmpty()) {
      const segment = this.vad.front(false)
      const start = this.vadOrigin + segment.start
      const end = Math.min(tailLimit, start + segment.samples.length)
      this.vad.pop()
      if (end <= start) continue
      const left = Math.max(this.emittedEnd, this.vadOrigin, this.ring.total - this.ring.buffer.length, start - PAD)
      const right = Math.min(tailLimit, end + PAD)
      if (right > left) {
        regions.push({ samples: this.ring.slice(left, right), end: right, batchBoundary })
        this.emittedEnd = right
      }
      this.trace?.(batchBoundary?'连续分片':'人声结束', {sample:end, duration:Math.round((end-start)/16)})
      this.speechEnd = Math.max(this.speechEnd, end)
    }
  }
  frame(samples, regions) {
    this.vad.acceptWaveform(samples); this.total += WINDOW
    this.collect(regions)
    if (!this.vad.isDetected()) { this.activeSince = null; return }
    if (this.activeSince === null) {
      if (this.pause) this.pause.resumed=true
      this.trace?.('人声检出', { sample:this.total })
    }
    this.activeSince ??= this.total
    if (this.total - this.activeSince >= this.splitSamples) {
      // Keep Silero's state across ASR batches. Flushing an active native
      // segment mid-word can leave its next circular-buffer offset negative.
      // collect() later clips against emittedEnd, so no sample is sent twice.
      const left=Math.max(this.vadOrigin,this.emittedEnd,this.activeSince-Math.round(.3*RATE))
      regions.push({samples:this.ring.slice(left,this.total),end:this.total,batchBoundary:true})
      this.emittedEnd=this.total
      this.trace?.('连续分片',{sample:this.total,duration:Math.round((this.total-left)/16)})
      this.activeSince=this.total
    }
  }
  feed(samples) {
    this.ring.append(samples)
    const joined = new Float32Array(this.pending.length + samples.length), regions = []
    joined.set(this.pending); joined.set(samples, this.pending.length)
    let offset = 0
    for (; offset + WINDOW <= joined.length; offset += WINDOW) this.frame(joined.subarray(offset, offset + WINDOW), regions)
    this.pending = joined.slice(offset)
    return regions
  }
  // A flush terminates the native detector's current sample buffer. Reset
  // its clock and translate subsequent timestamps back to recording offsets.
  splitForText() {
    const regions = this.finish()
    this.vad.reset()
    this.vadOrigin = this.total = this.ring.total
    this.activeSince = null
    this.checkedEnd = this.speechEnd = 0
    if (this.pause) this.pause.resumed=true
    this.pause = undefined
    return regions
  }
  finish() {
    const regions = [], end = this.ring.total
    if (this.pending.length) {
      const last = new Float32Array(WINDOW); last.set(this.pending)
      this.vad.acceptWaveform(last); this.pending = new Float32Array()
    }
    this.vad.flush(); this.collect(regions, end)
    return regions
  }
  /** Start ASR alongside Smart Turn. Long silence can recover a missed semantic end. */
  async observe(transcript, signal) {
    const end = this.speechEnd
    if(this.pause && this.activeSince!==null) this.pause.resumed=true
    transcript.activity(this.activeSince !== null)
    const quiet = () => this.activeSince === null && this.speechEnd === end
    if (!end || !quiet()) return
    const seconds = (this.total - end) / RATE
    if (seconds < this.config.pauseSeconds) return
    if (this.pause?.end !== end) {
      this.pause = { end, publish: transcript.checkpoint(this.emittedEnd,end) }
    }
    const pause = this.pause
    // Use the model's configured completion decision for this pause. Missing
    // inference still uses the short fallback, so a failed worker cannot stall ASR.
    const limit=pause.incomplete ? this.config.incompleteSilenceSeconds??this.config.maxSilenceSeconds : this.config.maxSilenceSeconds
    if (!pause.reviewed && seconds >= limit) {
      pause.reviewed = true
      pause.publish('deep', quiet)
    }
    if (this.checkedEnd === end || this.semanticInFlight) return
    const boundary = await this.check(signal)
    // If the speaker resumes while inference or ASR is pending, merge
    // this pause into the continuing phrase instead of interrupting them.
    if (boundary !== null) pause.publish('quick', () => !pause.resumed && this.activeSince===null)
  }
  async check(signal) {
    const end = this.speechEnd
    if (!end || this.checkedEnd === end || this.semanticInFlight || this.activeSince !== null
      || this.total - end < this.config.pauseSeconds * RATE) return null
    const boundary = this.emittedEnd
    this.checkedEnd = end; this.semanticInFlight = true
    try {
      const tail = this.ring.slice(Math.max(0, this.total - SEMANTIC_WINDOW), this.total)
      const started=Date.now()
      const { probability, inferenceMs } = await this.smartTurn.predict(tail)
      this.trace?.('语义判断',{sample:end,started,probability,threshold:this.config.completionThreshold,
        inferenceMs, resumed:this.activeSince!==null || end!==this.speechEnd})
      signal.throwIfAborted()
      if(this.pause?.end===end) this.pause.incomplete=probability<this.config.completionThreshold
      return probability >= this.config.completionThreshold ? boundary : null
    } catch (error) {
      this.trace?.('语义判断失败',{sample:end})
      throw error
    } finally { this.semanticInFlight = false }
  }
}
