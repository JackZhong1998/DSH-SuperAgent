/** Private local profile storage and bounded worker transport for the primary desktop frame. */
import { Worker } from 'node:worker_threads'
import { readFile, mkdir, writeFile, rename, unlink, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export class WakeService {
  constructor(options) {
    this.options = options
    this.pending = new Map()
    this.nextId = 0
    this.revision = 0
    this.listening = false
    this.enrollmentCount = 0
    this.busy = false
    this.closed = false
  }
  async initialize() {
    if (this.closed) throw new Error('service_closed')
    if (this.error) throw new Error(this.error)
    if (this.initializing) return this.initializing
    this.initializing = this.startWorker().catch(error => { this.initializing = undefined; throw error })
    return this.initializing
  }
  async startWorker() {
    await mkdir(this.options.privateDirectory, { recursive: true, mode: 0o700 })
    await chmod(this.options.privateDirectory, 0o700)
    this.path = join(this.options.privateDirectory, 'profile.json')
    try {
      const saved = JSON.parse(await readFile(this.path, 'utf8'))
      if (saved.version !== 1 || saved.model !== 'eres2net-base-200k-16k' || typeof saved.phrase !== 'string'
        || saved.samples !== 3 || !Array.isArray(saved.embedding) || saved.embedding.length !== 512
        || saved.embedding.some(v => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('profile_invalid')
      if (saved.extra !== undefined && (!Array.isArray(saved.extra) || saved.extra.some(v =>
        !Array.isArray(v) || v.length !== 512 || !v.every(Number.isFinite)))) throw new Error('profile_invalid')
      this.profile = saved
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    this.worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { models: this.options.models, privateDirectory: this.options.privateDirectory, config: this.options.config }, execArgv: [],
    })
    this.worker.on('message', message => {
      const job = this.pending.get(message.id)
      if (!job) return
      clearTimeout(job.timer)
      this.pending.delete(message.id)
      if (message.ok) job.resolve(message.result)
      else job.reject(new Error(message.error))
    })
    this.worker.on('error', error => this.fail(error))
    this.worker.on('exit', code => { if (!this.closed) this.fail(new Error(`worker_exit_${code}`)) })
    await this.call('initialize', { profile: this.profile }, 20000)
    return this.status()
  }
  fail(error) {
    this.listening = false
    this.revision++
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(error) }
    this.pending.clear()
    this.error = error.message
    const worker = this.worker
    this.worker = undefined
    this.termination = worker?.terminate()
  }
  call(method, payload = {}, timeout = 5000) {
    if (!this.worker || this.closed) return Promise.reject(new Error('not_ready'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('worker_timeout')), timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.worker.postMessage({ id, method, payload })
    })
  }
  status() {
    return { ready: !!this.worker && !this.error, registered: !!this.profile, voices: this.profile ? 1 + (this.profile.extra?.length ?? 0) : 0, phrase: this.profile?.phrase ?? '',
      enabled: this.listening, samples: this.enrollmentCount, revision: this.revision,
      speakerThreshold: this.options.config.speakerThreshold, error: this.error }
  }
  async control(method, payload = {}) {
    if (method === 'status') { await this.initialize(); return this.status() }
    if (method === 'sampleAudio') return this.sampleAudio(payload)
    if (method === 'testAudio') return this.testAudio(payload)
    if (!payload || typeof payload !== 'object') throw new Error('invalid_request')
    if (this.busy) throw new Error('operation_busy')
    this.busy = true
    try {
      await this.initialize()
      this.revision++
      this.listening = false
      this.sampling = false
      const wasTesting = this.testing
      this.testing = false
      if (method === 'testStart') {
        await this.call('testStart'); this.testing = true
      } else if (method === 'testFinish') {
        if (!wasTesting) throw new Error('test_inactive')
        return { ...this.status(), report: await this.call('testFinish') }
      } else if (method === 'sampleStart') {
        await this.call('sampleStart')
        this.sampling = true
      } else if (method === 'begin') {
        if (typeof payload.phrase !== 'string') throw new Error('invalid_phrase')
        this.appending = payload.append === true
        if (this.appending && this.profile?.phrase !== payload.phrase) throw new Error('invalid_phrase')
        await this.call('begin', { phrase: payload.phrase })
        this.enrollmentCount = 0
      } else if (method === 'enroll') {
        const samples = validatePcm(payload.samples, 16000 * 10)
        if (samples.length < 16000 * 0.65) throw new Error('voice_too_short')
        const result = await this.call('enroll', { samples })
        this.enrollmentCount = result.samples
        return { ...this.status(), ...result }
      } else if (method === 'commit') {
        const profile = await this.call('commit')
        if (this.appending) {
          if (!this.profile || this.profile.phrase !== profile.phrase) throw new Error('invalid_phrase')
          profile.extra = [this.profile.embedding, ...(this.profile.extra ?? [])]
        }
        const temporary = this.path + '.' + randomUUID()
        await writeFile(temporary, JSON.stringify(profile), { mode: 0o600, flag: 'wx' })
        await rename(temporary, this.path)
        this.profile = profile
        await this.call('activateProfile', { profile })
        this.enrollmentCount = 0
      } else if (method === 'enable') {
        await this.call('enable')
        this.listening = true
      } else if (method === 'disable') await this.call('disable')
      else if (method === 'cancel') {
        await this.call('cancel', { profile: this.profile })
        this.enrollmentCount = 0
      } else if (method === 'delete') {
        await this.call('disable')
        try { await unlink(this.path) } catch (error) { if (error.code !== 'ENOENT') throw error }
        this.profile = undefined
        this.enrollmentCount = 0
        await this.call('cancel', {})
      } else throw new Error('unknown_operation')
      return this.status()
    } finally { this.busy = false }
  }
  async testAudio(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid_audio')
    if (!this.testing || this.busy || this.testFeeding || payload.revision !== this.revision) return { inactive: true }
    const samples = validatePcm(payload.samples, 3200)
    const revision = this.revision
    this.testFeeding = true
    try {
      const result = await this.call('testAudio', { samples }, 5000)
      if (revision !== this.revision || !this.testing) return { inactive: true }
      if (result.complete) this.testing = false
      return result
    } finally { this.testFeeding = false }
  }
  async sampleAudio(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid_audio')
    if (!this.sampling || this.busy || this.sampleFeeding || payload.revision !== this.revision) return { complete: false, inactive: true }
    const samples = validatePcm(payload.samples, 3200)
    const revision = this.revision
    this.sampleFeeding = true
    try {
      const result = await this.call('sampleAudio', { samples }, 1000)
      if (revision !== this.revision || !this.sampling) return { complete: false, inactive: true }
      if (result.complete) this.sampling = false
      return result
    } finally { this.sampleFeeding = false }
  }
  async feed(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid_audio')
    if (!this.listening || this.busy || this.feeding || payload.revision !== this.revision) return { kind: 'inactive' }
    const samples = validatePcm(payload.samples, 3200)
    this.feeding = true
    const revision = this.revision
    try {
      const result = await this.call('feed', { samples }, 1000)
      if (revision !== this.revision || !this.listening) return { kind: 'inactive' }
      if (result.kind === 'accepted') {
        this.listening = false
        this.options.onWake()
      }
      return { ...result, revision }
    } finally { this.feeding = false }
  }
  async dispose() {
    if (this.closed) return
    this.closed = true
    this.testing = false
    this.sampling = false
    this.listening = false
    this.revision++
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(new Error('service_closed')) }
    this.pending.clear()
    if (this.worker) await this.worker.terminate()
    await this.termination
    this.worker = undefined
  }
}

/** Reject malformed audio before it reaches native inference. */
export function validatePcm(value, limit) {
  if (!(value instanceof Float32Array) || value.length === 0 || value.length > limit
    || value.some(v => !Number.isFinite(v) || Math.abs(v) > 1.01)) throw new Error('invalid_audio')
  return value
}

/** Register only a narrow, primary-frame IPC API; no paths or embeddings cross to the page. */
export function installWakeDetection({ ipcMain, appRoot, privateDirectory, config, assertSender, onWake }) {
  const service = new WakeService({ models: join(appRoot, 'resources', 'voice-models'), privateDirectory, config, onWake })
  const handle = async (event, method, payload) => {
    assertSender(event)
    if (typeof method !== 'string' || !['status', 'begin', 'sampleStart', 'sampleAudio', 'testStart', 'testAudio', 'testFinish', 'enroll', 'commit', 'enable', 'disable', 'cancel', 'delete'].includes(method)) throw new Error('unknown_operation')
    return service.control(method, payload)
  }
  ipcMain.handle('dsh-desktop:wake-control', handle)
  ipcMain.handle('dsh-desktop:wake-audio', (event, payload) => { assertSender(event); return service.feed(payload) })
  return {
    async dispose() {
      ipcMain.removeHandler('dsh-desktop:wake-control')
      ipcMain.removeHandler('dsh-desktop:wake-audio')
      await service.dispose()
    },
  }
}
