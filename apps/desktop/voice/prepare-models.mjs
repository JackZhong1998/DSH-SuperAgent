/** Download pinned offline assets once; runtime never downloads or uploads audio. */
import { readFile, mkdir, writeFile, rename, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const root = fileURLToPath(new URL('../resources/voice-models/', import.meta.url))
const lock = JSON.parse(await readFile(new URL('./assets.json', import.meta.url), 'utf8'))
async function valid(path, asset) {
  try {
    const info = await stat(path)
    return info.size === asset.bytes && createHash('sha256').update(await readFile(path)).digest('hex') === asset.sha256
  } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}
async function download(name, asset) {
  const path = join(root, name)
  if (await valid(path, asset)) return path
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(120000) })
  if (!response.ok) throw new Error(`Model download failed: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error(`Model hash mismatch: ${name}`)
  const temporary = path + '.download'
  await writeFile(temporary, bytes)
  await rename(temporary, path)
  return path
}
await mkdir(root, { recursive: true })
const archive = await download('kws.tar.bz2', lock.kws)
await promisify(execFile)('tar', ['-xjf', archive, '-C', root])
await download('speaker.onnx', lock.speaker)
await download('wake-vad.onnx', lock.vad)
console.log('Offline wake models prepared and hash-verified. No microphone was accessed.')
