import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {cases} from './cases.mjs'
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)))
const save=(name,s)=>writeFileSync(new URL(name,import.meta.url),s.trim()+'\n')
const rows=read('baseline.json')
const {fallback:f,reference:r}=read('baseline-summary.json')
const stress=read('baseline-stress.json')
const ratio=v=>v.pass+'/'+v.total
const failures=rows.filter(row=>row.mode==='reference'&&Object.values(row.checks).includes(false))
const escape=s=>s.replaceAll('|','\\|').replaceAll('\n','<br>')
const table=['# 潮汐文字评测集 v1','', '按组新建对话，组内依次提交每条输入。分类列按句号、问号、叹号、分号、换行切句。只有 F3 和 L4 允许下发子任务。']
const review=['轮次,人工验收要求,初审,复审,证据,结论,备注']
for(const [key,name,turns] of cases){
  table.push('', '## '+key+' · '+name,'','| 轮次 | 原样输入 | 参考分类 | 验收要求 | 允许派单 |','|---|---|---|---|---:|')
  for(const [i,[text,gold,criterion,rules]] of turns.entries()){
    const id=key+(i+1)
    table.push('| '+[id,escape(text),gold,criterion,rules?.jobs??0].join(' | ')+' |')
    review.push([id,criterion,'未测','未测','','未测',''].join(','))
  }
}
save('评测集.md',table.join('\n'))
if (!existsSync(new URL('人工复核.csv',import.meta.url))) save('人工复核.csv','\uFEFF'+review.join('\n'))
const lines=['# 潮汐文字输入首轮评测 · 2026-12-18','','**结论：本地原文记录通过，速记脑图未达到验收标准。真实模型、最终文档与并行任务尚未完成验收。**','',
'16 组独立对话，每组 4 轮，共 64 轮、77 个句子。另测一个 120 轮长会话。当前结果仅代表本地代码与 DOM，不包含真实用户的屏幕绘制、云端推理或网络延迟。','',
'## 本地实测','','| 检查项 | 结果 | 解释 |','|---|---:|---|',
'| 原文即时出现 | '+ratio(f.caption)+' | 分类失败时，每轮累计字幕与输入完全一致 |',
'| 同一会话有序提交 | '+ratio(f.inbox)+' | 进入内存收件箱，未测真实模型调用次数 |',
'| 会话事件回读 | '+ratio(f.history)+' | 走原生事件解析，未验证重启后的磁盘恢复 |',
'| 速记原文 | '+ratio(f.recorder)+' | 每轮速记文本完整 |',
'| 改口后只显示有效值 | '+ratio(r.correction)+' | 正确分类后仍保留过期数值或已取消的需求 |',
'| 同一句拆成独立需求 | '+ratio(r.separate)+' | 正确分类后，多个概念仍共用一个叶节点 |',
'| 操作命令不混入脑图 | '+ratio(r.notAnIdea)+' | 输入参考标签，未验证 Flash 能否正确识别指令 |',
'| 重复强调 | '+ratio(r.dedup)+' | 原文保留两次，树形视图合并一次 |','',
'提交到同步 DOM 更新，分类失败组 P50 为 '+f.p50+' ms，P95 为 '+f.p95+' ms，最大 '+f.max+' ms。单次样本按最近秩计算。连续 '+stress.turns+' 轮共 '+stress.characters+' 字符，原文逐轮一致。前 30 轮 P95 为 '+stress.first30+' ms，后 30 轮为 '+stress.last30+' ms。','',
'## 失败证据','','下表来自给定参考标签的对照组，展示的是速记脑图的实际叶子。未运行主 Agent，不能推断它会如何另行生成方案。','',
'| 轮次 | 期望 | 实际叶节点（按树展示顺序） |','|---|---|---|']
for(const row of failures) lines.push('| '+row.id+' | '+row.criterion+' | '+escape(row.leaves.join(' ／ '))+' |')
lines.push('','## 优先修复','','1. 先分开保留原话与当前结论。改口时按对象和字段替换，旧值仍可从原文追溯。N2、N3 需同时检查录入阈值没有被误改。','2. 支持一句话拆多个独立需求，每项附原文位置。只返回一个分类编号无法表达多个项目。','3. 对纯记录单独核算主 Agent 调用。64 轮均进入会话提交路径，不能据此认定发起了 64 次推理。先保留历史，再评估是否需要每次触发回答。','',
'## 未测范围','','尝试用隔离配置运行 A 组，桌面服务监听 127.0.0.1 时返回 EPERM，DeepSeek 域名解析返回 ENOTFOUND。无真实模型输出，分类准确率、推理 P95、15 轮画布输出、意图判定、子任务执行及并行性均未评分。没有计算总通过率。')
save('首轮评测报告.md',lines.join('\n'))

const latest=read('offline.json')
const current=read('offline-summary.json')
const long=read('stress.json')
if(!latest.every((v,i)=>v.query===rows[i]?.query && v.id===rows[i].id && v.mode===rows[i].mode) || latest.length!==rows.length)
  throw Error('baseline and current inputs differ')
const compare=['# 潮汐文字需求复测 · 2026-12-18','',
'沿用首轮 16 组、64 轮原始输入和原判定条件。每轮从桌面主页输入框提交，在 JSDOM 中检查速记脑图。对照组传入句子分类，不提供任何拆分位置或更正目标。降级组关闭模型分类，用相同规则额外检查节点。','',
'| 项目 | 首轮 | 复测 |','|---|---:|---:|',
'| 原文逐轮一致 | '+ratio(f.caption)+' | '+ratio(current.fallback.caption)+' |',
'| 改口后新值生效且旧值不再显示 | '+ratio(r.correction)+' | '+ratio(current.reference.correction)+' |',
'| 一句话拆出独立需求 | '+ratio(r.separate)+' | '+ratio(current.reference.separate)+' |',
'| 操作命令不入图（参考分类） | '+ratio(r.notAnIdea)+' | '+ratio(current.reference.notAnIdea)+' |',
'| 关闭分类时同步 DOM 更新 P95 | '+f.p95+' ms | '+current.fallback.p95+' ms |',
'| 连续 120 轮原文一致，DOM 更新 P95 | '+stress.p95+' ms | '+long.p95+' ms |','',
'## 逐项证据','','每行显示当轮全部叶节点。原始表述仍保存在累计字幕。下表仅核对指定对象，不代表整张图已完成人工复核。','',
'| 轮次 | 检查 | 参考分类 | 关闭分类 | 复测叶节点 |','|---|---|---|---|---|']
for(const row of latest.filter(v=>v.mode==='reference' && (v.rules.split||v.rules.obsolete))){
  const fallback=latest.find(v=>v.mode==='fallback'&&v.id===row.id)
  const rule=row.rules
  const ok=rule.obsolete ? fallback.leaves.some(s=>s.includes(rule.active))&&!fallback.leaves.some(s=>s.includes(rule.obsolete))
    :rule.split.every(v=>fallback.leaves.some(s=>s.includes(v)&&rule.split.filter(w=>s.includes(w)).length===1))
  const pass=v=>v?'通过':'失败'
  compare.push('| '+[row.id,row.criterion,pass(row.checks.correction??row.checks.separate),pass(ok),escape(row.leaves.join(' ／ '))].join(' | ')+' |')
}
compare.push('','## 结论边界','','本地规则会尝试匹配明确的同一字段和单位。对象不清时保留候选，复杂指代、不同对象使用相似名称、引用或反讽仍需人工复核。对照组及降级组都不证明真实模型准确率。分句归组模型、最终文档、主 Agent 并行委派、磁盘持久化和屏幕实际绘制均未实测。','',
'复跑顺序为 node run.mjs、node stress.mjs、node report.mjs。首轮基线保存在 baseline.json，复测逐轮结果保存在 offline.json。')
save('复测报告.md',compare.join('\n'))
