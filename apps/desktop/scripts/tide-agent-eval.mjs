// Summarize metadata only. Never print prompts, tasks, transcripts or generated content.
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
const file = process.argv[2] || join(homedir(),'.dsh/storages/tide-projects/projects.sqlite')
const db = new DatabaseSync(file,{readOnly:true})
const groups = new Map()
try {
  const rows = db.prepare(`
    WITH calls AS (
      SELECT time, json_extract(data,'$.sessionId') AS sid, json_extract(data,'$.stage') AS stage,
        json_extract(data,'$.role') AS role, json_extract(data,'$.mode') AS mode,
        json_extract(data,'$.model') AS model, json_extract(data,'$.reasoningEffort') AS effort
      FROM events WHERE json_extract(data,'$.stage') IN ('start','end','cancelled','failed')
    )
    SELECT s.role, s.mode, s.model, s.effort, e.stage, e.time - s.time AS ms
    FROM calls s LEFT JOIN calls e ON s.sid=e.sid AND e.stage!='start'
    WHERE s.stage='start' ORDER BY s.time
  `).all()
  for (const row of rows) {
    const key=[row.role,row.mode,row.model,row.effort || '未记录'].join(' / ')
    if (!groups.has(key)) groups.set(key,{end:0,failed:0,cancelled:0,unknown:0,times:[]})
    const g=groups.get(key)
    g[row.stage || 'unknown']++
    if (row.stage==='end') g.times.push(row.ms)
  }
} finally { db.close() }
console.log('| 角色 / 模式 / 模型 / 思考 | 正常结束 | 失败 | 取消 | 无结束记录 | P50 秒 | P90 秒 |')
console.log('|---|---:|---:|---:|---:|---:|---:|')
for (const [key,g] of groups) {
  g.times.sort((a,b)=>a-b)
  const p=q=>g.times.length ? (g.times[Math.ceil(q*g.times.length)-1]/1000).toFixed(2) : '—'
  console.log('| '+[key,g.end,g.failed,g.cancelled,g.unknown,p(.5),p(.9)].join(' | ')+' |')
}
