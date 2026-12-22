/** The worker alone owns native models and transient enrollment embeddings. */
import { parentPort, workerData } from 'node:worker_threads'
import { WakeEngine, normalize, MODEL_ID } from './engine.mjs'
let engine
let enrollment = []
const voices = saved => [saved.embedding, ...(saved.extra ?? [])].map(normalize)
let profile
let enabled = false
let enrolling = false
let testing = false
parentPort.on('message', message => {
  const { id, method, payload } = message
  if (!['testStart', 'testAudio', 'testFinish'].includes(method)) testing = false
  try {
    let result
    if (method === 'initialize') {
      engine = new WakeEngine(workerData.models, workerData.privateDirectory, workerData.config)
      if (payload.profile) {
        if (payload.profile.model !== MODEL_ID || payload.profile.embedding.length !== engine.speaker.dim) throw new Error('profile_model_mismatch')
        engine.configure(payload.profile.phrase)
        profile = voices(payload.profile)
      }
      result = { ready: true }
    } else if (!engine) throw new Error('not_ready')
    else if (method === 'testStart') {
      if (!profile) throw new Error('profile_required')
      if (enrolling) throw new Error('enrollment_active')
      enabled = false; testing = true; engine.beginTest(); result = { started: true }
    } else if (method === 'testAudio') {
      if (!testing) throw new Error('test_inactive')
      const endpoint = engine.testAudio(new Float32Array(payload.samples), profile)
      if (endpoint.complete) { testing = false; result = { complete: true, report: engine.testReport() } }
      else result = { complete: false }
    } else if (method === 'testFinish') {
      if (!testing) throw new Error('test_inactive')
      testing = false; result = engine.testReport()
    } else if (method === 'begin') {
      enabled = false
      const phrase = engine.configure(payload.phrase)
      enrollment = []
      enrolling = true
      result = { phrase, samples: 0 }
    } else if (method === 'sampleStart') {
      if (!enrolling || enrollment.length >= 3) throw new Error('enrollment_required')
      engine.beginSample()
      result = { started: true }
    } else if (method === 'sampleAudio') {
      if (!enrolling) throw new Error('enrollment_required')
      result = engine.sampleAudio(new Float32Array(payload.samples))
    } else if (method === 'enroll') {
      if (!enrolling) throw new Error('enrollment_required')
      if (enrollment.length >= 3) throw new Error('enrollment_complete')
      const entry = engine.enroll(new Float32Array(payload.samples), enrollment)
      enrollment.push(entry.embedding)
      result = { samples: enrollment.length, inferenceMs: entry.inferenceMs, speechSeconds: entry.speechSeconds }
    } else if (method === 'commit') {
      if (enrollment.length !== 3) throw new Error('enrollment_incomplete')
      const embedding = normalize(enrollment[0].map((_, i) => enrollment.reduce((sum, v) => sum + v[i], 0) / enrollment.length))
      result = { version: 1, model: MODEL_ID, phrase: engine.phrase, embedding, enrolledAt: new Date().toISOString(), samples: 3 }
    } else if (method === 'activateProfile') {
      profile = voices(payload.profile)
      enrolling = false
      enrollment = []
      engine.configure(payload.profile.phrase)
      enabled = false
      result = { ready: true }
    } else if (method === 'enable') {
      if (!profile) throw new Error('profile_required')
      if (enrolling) throw new Error('enrollment_active')
      engine.reset()
      enabled = true
      result = { enabled }
    } else if (method === 'disable') {
      enabled = false
      engine.reset()
      result = { enabled }
    } else if (method === 'cancel') {
      enabled = false
      enrolling = false
      enrollment = []
      if (payload.profile) { profile = voices(payload.profile); engine.configure(payload.profile.phrase) }
      else { profile = undefined; engine.reset() }
      result = { enabled }
    } else if (method === 'feed') {
      if (!enabled || !profile) throw new Error('not_listening')
      result = engine.feed(new Float32Array(payload.samples), profile)
      if (result.kind === 'accepted') enabled = false
    } else throw new Error('unknown_operation')
    parentPort.postMessage({ id, ok: true, result })
  } catch (error) { parentPort.postMessage({ id, ok: false, error: error.message }) }
})
