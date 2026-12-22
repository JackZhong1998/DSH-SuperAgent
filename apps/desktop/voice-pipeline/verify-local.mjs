/** Real-profile smoke: local endpoint models, authenticated route and existing DeepSeek ASR/LLM. */
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { followTranscript } from '../renderer/tide-outline.js'
const require = createRequire(new URL('../../../node_modules/.pnpm/node_modules/verify.js', import.meta.url))
const { runProfile } = await import(require.resolve('@deepseek-ai/dsh/profile-boot'))
const { loadProfileDirectory, loadLayeredEnv } = await import(require.resolve('@deepseek-ai/dsh-app-boot'))
const authentication = await import(require.resolve('@deepseek-ai/dsh-host-authentication-desktop'))
const home = process.env.DSH_HOME
const directory = home + '/profiles/desktop'
const anchor = require.resolve('@deepseek-ai/dsh/package.json')
const profile = loadProfileDirectory('dsh', directory, anchor)
for (const patch of profile.patches ?? []) {
  for (const entry of patch.insert ?? []) {
    if (entry.id==='tide-voice-pipeline') entry.name=new URL('./plugin.mjs',import.meta.url).href
  }
}
const application = await runProfile({ environment: loadLayeredEnv('dsh'), profile: 'desktop', resolvedProfile: { profile, installAnchor: anchor },
  patchFiles: [], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'] })
const { ctx } = application
try {
  const secret = randomBytes(32).toString('base64url')
  await ctx.plugin(authentication, { readSecret: () => secret }).await()
  const origin = `http://127.0.0.1:${ctx.webServer.port}`
  const call = async (operation, payload) => {
    const response = await fetch(`${origin}/tide-voice/${operation}`, { method: 'POST', headers: { cookie: `dsh-desktop-session=${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
    const value = await response.json(); if (!value.ok) throw new Error(value.error); return value.value
  }
  console.log('MODEL_READY', await call('ready', {}))
  const { id } = await call('start', {live:true})
  const streamAbort = new AbortController(), live = []
  const nativeFetch = globalThis.fetch
  globalThis.fetch = (url, init) => {
    const target = new URL(url, origin)
    return nativeFetch(target, target.origin === origin ? { ...init, headers: { ...init?.headers, cookie: `dsh-desktop-session=${secret}` } } : init)
  }
  const following = followTranscript(id, value => { live.push(value); if (value.text) console.log('LIVE_TEXT_BEFORE_FINISH', value.text) }, streamAbort.signal).catch(error => { if (!streamAbort.signal.aborted) throw error })
  const bytes = await readFile(new URL('../resources/voice-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/test_wavs/zh_1.wav', import.meta.url))
  // Locate RIFF data instead of assuming an unextended 44-byte header.
  let offset = 12, audio
  while (offset + 8 <= bytes.length) { const length = bytes.readUInt32LE(offset + 4); if (bytes.toString('ascii', offset, offset + 4) === 'data') { audio = bytes.subarray(offset + 8, offset + 8 + length); break } offset += 8 + length + (length % 2) }
  const samples = new Float32Array(audio.length / 2)
  samples.forEach((_, i) => { samples[i] = audio.readInt16LE(i * 2) / 32768 })
  const send = async stream => {
    for (let offset = 0; offset < stream.length; offset += 3200) {
      const chunk = stream.subarray(offset, offset + 3200)
      const state = await call('audio', { id, pcm: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('base64') })
      assert.equal(state.complete, undefined, 'ASR must not end capture')
      await new Promise(resolve => setTimeout(resolve, 80))
    }
  }
  const stream = new Float32Array(samples.length + 16000 * 6); stream.set(samples)
  await send(stream)
  const deadline = Date.now() + 90000
  while (!live.some(value => value.text) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 200))
  assert.ok(live.some(value => value.text), 'SSE must return real text before finish')
  await send(new Float32Array(16000 * 8))
  await send(samples)
  console.log('ASR_RESULT', JSON.stringify(await call('finish', { id })))
  streamAbort.abort(); await following; globalThis.fetch = nativeFetch
} finally { await application.shutdown.shutdown(0) }
