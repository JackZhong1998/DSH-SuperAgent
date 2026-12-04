/** Reproducible offline candidate-computation benchmark, not end-to-end microphone latency. */
import { WakeEngine } from './engine.mjs'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node')
const directory = await mkdtemp(join(tmpdir(), 'tide-wake-bench-'))
const models = fileURLToPath(new URL('../resources/voice-models/', import.meta.url))
try {
  const engine = new WakeEngine(models, directory)
  const results = []
  for (const [phrase, file] of [['LIGHT UP', 'en_0.wav'], ['文森特卡索', 'zh_3.wav']]) {
    engine.configure(phrase)
    const wav = sherpa.readWave(join(engine.directory, 'test_wavs', file), false)
    const enrolled = engine.enroll(wav.samples, [])
    const latencies = []
    for (let run = 0; run < 20; run++) {
      engine.reset()
      for (let i = 0; i < 16000 * 5; i += 1280) engine.feed(new Float32Array(Math.min(1280, 16000 * 5 - i)), enrolled.embedding)
      let accepted = false
      for (let i = 0; i < wav.samples.length; i += 1280) {
        const decision = engine.feed(wav.samples.slice(i, i + 1280), enrolled.embedding)
        if (decision.kind === 'accepted') { latencies.push(decision.verificationMs); accepted = true; break }
      }
      if (!accepted) throw new Error(`Benchmark did not accept fixture ${file}`)
    }
    latencies.sort((a, b) => a - b)
    results.push({ fixture: file, runs: 20, candidateComputeMs: {
      p50: latencies[9], p95: latencies[18], maximum: latencies[19],
    } })
  }
  console.log(JSON.stringify({ cpu: cpus()[0].model, architecture: process.arch, runtime: process.version,
    scope: 'cached candidate localization plus speaker verification; excludes microphone and UI; upstream fixture self-enrollment, not live accuracy',
    memory: process.memoryUsage(), results }, null, 2))
} finally { await rm(directory, { recursive: true, force: true }) }
