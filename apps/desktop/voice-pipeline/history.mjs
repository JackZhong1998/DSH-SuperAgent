import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { zstdDecompress } from 'node:zlib'

const decompress = promisify(zstdDecompress)
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u
async function names(directory) {
  try { return await readdir(directory) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

// Only import the pre-role Tide reporting sessions. Quick edits are deltas;
// a deep review contains the entire dictation and all answers so far.
async function recover(home) {
  const directory = join(home, 'sessions', '_no-cwd')
  const snapshots = []
  for (const name of await names(directory)) {
    if (!name.startsWith('tide-') || !uuid.test(name.slice(5))) continue
    try {
      const bytes = await readFile(join(directory, name, 'session.v4.jsonl.zstd'))
      const raw = await decompress(bytes, { maxOutputLength: 16 * 1024 * 1024 })
      const events = raw.toString().trim().split('\n').map(JSON.parse)
      const user = events.find(e => e.type === 'user/message' && e.data.source?.kind === 'user')
      const prompt = user?.data.content[0]?.text
      if (!prompt?.startsWith('你是潮汐的汇报助手。')) continue
      const input = JSON.parse(prompt.split('\n').at(-1))
      if (!input.text?.trim()) continue
      const message = events.find(e => e.type === 'assistant/message')?.data.message
      let board = input.board
      if (message) {
        const output = message.content.filter(b => b.type === 'text').map(b => b.text).join('')
        try {
          const result = JSON.parse(output)
          if (Array.isArray(result.points)) board = result
        } catch { /* Keep the last valid board. */ }
      }
      snapshots.push({ id: name, time: user.time, text: input.text, answers: input.answers ?? [], board })
    } catch { /* A partial legacy log must not hide the other recordings. */ }
  }
  const records = []
  for (const item of snapshots.sort((a,b) => a.time - b.time)) {
    const last = records.at(-1)
    if (last && item.text.startsWith(last.text) && item.time - last.time < 30 * 60_000
        && item.answers.length >= last.answers.length) records.pop()
    records.push(item)
  }
  return records
}

export function createHistory(home) {
  const root = join(home, 'storages', 'tide-history')
  function path(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('invalid_recording_id')
    return join(root, id + '.json')
  }
  async function save(record) {
    const file = path(record.id)
    await mkdir(root, { recursive: true, mode: 0o700 })
    const tmp = file + '.' + randomUUID()
    try {
      await writeFile(tmp, JSON.stringify(record), { mode: 0o600, flag: 'wx' })
      await rename(tmp, file)
    } finally { await rm(tmp, { force: true }) }
  }
  let legacy
  return {
    save,
    async update({ id, board, answers, text }) {
      const record = JSON.parse(await readFile(path(id), 'utf8'))
      await save({ ...record, board, answers, displayText: text })
    },
    async list() {
      legacy ??= await recover(home)
      const records = [...legacy]
      for (const file of await names(root)) {
        if (!file.endsWith('.json') || !uuid.test(file.slice(0, -5))) continue
        try { records.push(JSON.parse(await readFile(join(root, file), 'utf8'))) }
        catch { /* Isolate damaged files. */ }
      }
      return records.sort((a,b) => b.time - a.time)
    },
  }
}
