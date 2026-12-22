// Replay successful canvas edits from the native session. No separate project or task store.
const types = ['map','document','points','table','line','matrix','flow','todo']
export function validate(raw) {
  const edits = JSON.parse(raw)
  if (!Array.isArray(edits) || !edits.length || edits.length > 24 || raw.length > 96000) throw Error('invalid_canvas_batch')
  return edits.map(({id, type, title, body, position}) => {
    if (typeof id !== 'string' || !/^[\p{L}\d_-]{1,64}$/u.test(id)) throw Error('invalid_canvas_id')
    if (type === 'remove') return {id,type}
    if (!types.includes(type) || typeof title !== 'string' || !title.trim() || title.length>160 ||
        typeof body !== 'string' || !body.trim()) throw Error('invalid_canvas_content')
    const rows=body.trim().split('\n')
    if (type==='matrix' && rows.length!==4) throw Error('matrix_requires_four_lines')
    if (type==='line' && (rows.length<2 || rows.some(row=>!row.split('|')[1]?.trim() || !Number.isFinite(Number(row.split('|')[1]))))) throw Error('line_requires_label_pipe_number')
    if (position!==undefined && !['left','right','center','below'].includes(position)) throw Error('invalid_position')
    return {id,type,title,body,...(position ? {position} : {})}
  })
}

export function canvasTool(defineTool) {
  return defineTool({
    name:'tide_canvas',
    description:'仅在用户从【开个会】输入或明确要求更新会议画布时使用。对话提问直接回答。用户口述的想法已由专用速记自动生成脑图。普通记录不调用工具，不重复生成脑图。只在用户明确要求其他形式、指定视角、修改排版或分析方案时调用本工具。用户提出多个视角时每个视角单独建块，同一次提交可放两张脑图和右侧文档。用户选定方案后仅展开选中的分支，未要求时保留原图。按需求独立增改多个区块，保留未提到的内容和决策，区分用户原意与建议。用户要求改为 PPT 式要点时，使用原区块 id，切换为 points 类型，每行一个要点，标题同步更新。流程图必须用 flow，待办清单必须用 todo，列待办不代表派发。不要把排版委派出去。若同时有明确的独立执行任务，分别写清目标、要求、输出物，使用原生 subagent 工具并行下发，结果返回后再更新相关区块。假设、举例和讨论中的任务不得执行。用用户语言简短回应。',
    parameters:{edits:{type:'string',required:true,description:'JSON array of {id,type,title,body,position?}. Stable id for replacement. position left/center/right/below, omit to preserve. map: repeat the full path from the same root on every line, e.g. 产品>主路径>输入 and 产品>分支>调研. Do not infer a product name from the input channel or add placeholders. flow: one step per line in order, parallel branches on the same line separated by |. todo: one actionable item per line prefixed [ ] or [x], never execute checklist entries. document: Markdown. points: one point per line. table: pipe separated with header. line: label|number per line without header. matrix: exactly 4 lines in row order. Remove via {id,type:"remove"}. Example [{"id":"needs","type":"map","title":"用户需求","body":"A>痛点\\nB>目标","position":"left"}]'}},
    output:{
      schema:{type:'string'},
      render:(_,value)=>[{type:'text',text:value}],
      presentationMeta:({edits})=>({tideCanvas:validate(edits)}),
    },
    async execute({edits}) { return '已更新 '+validate(edits).map(e=>e.id).join('、') },
  })
}

// Keep an ordinary native turn for each explanation, including its final artifact.
const explanationPrompt='你是讲解助手。若有 followUp，这是用户对前一版的反馈，参考当前话题的原问题与回答，直接交付改进后的完整答案。嫌浅时补充机制、具体例子、适用边界，避免只扩写原句。原本为互动页面时保留互动并交付完整新版，除非用户要求改变形式。直接回答问题，禁止派发任务、操作文件或调用画布。需要最新资料、来源或用户明确要求调研时先用只读检索核实，引用实际查阅的链接；无法检索时说明，不伪造来源。先给一句通俗结论，再用例子、对照表或图示解释。若用户要求互动或适合演示机制、参数变化，直接交付一个完整的独立 HTML 文档，放在唯一的 html 代码围栏中，包含 html、body 和结束标签。必须用内联样式和脚本，中文，白底，自适应 320px 宽，提供可操作控件、结果反馈和简短说明。不可使用外部资源、网络、文件、跳转、弹窗或父窗口。数据示例要标明模拟。不要只给生成计划或文件路径。问题和当前话题的参考资料见上方。'
function questionOf(raw) {
  const line=raw?.replace(/^只处理当前话题「[^\n]*」，不要混入其他话题。\n/u,'').split('\n',1)[0]
  if (!line?.startsWith('【问答】')) return
  try {
    const q=JSON.parse(line.slice(4))
    if (typeof q.question==='string' && Number.isInteger(q.topic)) return q
  } catch { /* A literal marker in an ordinary note is not a question. */ }
}
const cache = new WeakMap()
// Keep the current writer separate from the latest completed canvas mutation.
const writers = new WeakMap()
export function snapshot(session, events, inherited=0, scope) {
  const sessionId=session.id
  const ids=scope?new Set(scope.ids):null
  let selected=!scope?.include
  if (ids) session={} // Scoped projections must never reuse another topic’s state.
  let state=cache.get(session)
  if (!state || state.seq>events.length) {
    state={seq:inherited,blocks:[],sources:[],reply:'',failed:false}
    cache.set(session,state)
  }
  while (state.seq<events.length) {
    const event=events[state.seq++]
    if (!event || (event.surfaceOp && event.surfaceOp!=='append')) continue
    const {type,data}=event
    const task=type==='tool/result' && !data.message.isError && data.meta?.tideTask
    if (task) (state.tasks??=[]).push(state.dispatchId?{...task,dispatchId:state.dispatchId}:task)
    if (ids && type==='user/message' && data.source?.rpcId) selected=ids.has(data.source?.rpcId)===scope.include
    if (!selected) continue
    if (type==='user/message' && (data.source?.rpcId || data.source?.kind==='user')) {
      writers.set(state,data.source?.rpcId)
      delete state.questionId
      delete state.dispatchId
      delete state.completedDispatchId
      delete state.completedAnswerId
      state.reply=''
      state.images=[]
      state.failed=false
      const raw=data.content?.filter(b=>b.type==='text').map(b=>b.text).join('')
      const prefix=raw?.match(/^【(?:潮汐|开个会)】/u)?.[0]
      if (prefix && data.source?.rpcId) {
        const body=raw.slice(prefix.length)
        const q=questionOf(body)
        if (body.includes('用户明确要求派发。调用 tide_dispatch')) state.dispatchId=data.source.rpcId
        state.sources.push({id:data.source.rpcId,text:q?.question??body})
        if(q) state.questionId=data.source.rpcId
        if(q) (state.tasks??=[]).push({kind:'answer',id:sessionId,requestId:data.source.rpcId,label:'问答 · '+q.question.slice(0,50),topic:q.topic})
      }
    }
    if (type==='assistant/message') {
      const text=data.message.content.filter(b=>b.type==='text').map(b=>b.text).join('').trim()
      const images=data.message.content.filter(b=>b.type==='image' && b.attachment).map(b=>b.attachment)
      if (text || images.length) {
        state.reply=text
        state.images=images
      }
    }
    if (type==='turn/end') {
      writers.delete(state)
      state.failed=data.reason.kind==='error'
      if (state.dispatchId) state.completedDispatchId=state.dispatchId
      delete state.dispatchId
      if (state.questionId && data.reason.kind==='completed' && state.reply) state.completedAnswerId=state.questionId
      delete state.questionId
    }
    if (type!=='tool/result' || data.message.isError || !Array.isArray(data.meta?.tideCanvas)) continue
    for (const edit of data.meta.tideCanvas) {
      state.canvasRequestId=writers.get(state)
      if (edit.type==='map') state.mappedThrough=state.sources.at(-1)?.id
      const blocks=state.blocks
      const index=blocks.findIndex(b=>b.id===edit.id)
      if (index>=0) blocks.splice(index,1)
      if (edit.type==='remove') continue
      const at={left:0,center:Math.ceil(blocks.length/2),right:blocks.length,below:blocks.length}[edit.position]
      blocks.splice(at ?? (index<0?blocks.length:index),0,edit)
    }
  }
  return state
}

// Only the native present tool's receipt can nominate a file, never assistant prose.
async function presentedPage(fs,path,signal) {
  if (!fs || !path) return
  try {
    const entry=await fs.lstat(path,{},signal)
    if (entry?.type!=='file' || entry.size>500000) return
    const target=await fs.resolve(path,{signal})
    if (fs.processPath(target)!==path) return
    const bytes=await fs.readBytes(target,signal,500000)
    const page=new TextDecoder().decode(bytes).trim()
    if (/^(?:<!doctype html\s*>\s*)?<html(?:\s|>)/iu.test(page) &&
        /<body(?:\s|>)/iu.test(page) && /<\/html>$/iu.test(page)) return page
  } catch { signal?.throwIfAborted() } // Removed or inaccessible files retain the text report.
}

export async function conversation(ctx,operation,payload,signal) {
  const controller=ctx.sessionController
  if (operation==='newChat') {
    const {agentPreset,workspaceId}=payload
    if (agentPreset && !['standard','ptc','minimal','cordis'].includes(agentPreset)) throw Error('invalid_preset')
    return controller.create({...(workspaceId?{workspaceId}:{}),...(agentPreset?{agentPreset}:{})})
  }
  if (operation==='create') {
    const created=payload.parentId
      ? await controller.fork({sessionId:payload.parentId})
      : await controller.create(payload.workspaceId?{workspaceId:payload.workspaceId}:{})
    const title=payload.title?.replace(/\s+/g,' ').trim().split(/[。！？]/u).find(Boolean)?.slice(0,20)
    if (title && controller.rename) {
      // Never retry a successful fork solely because naming it failed.
      try {await controller.rename({sessionId:created.sessionId,title:'会议 · '+title})}
      catch { /* The client keeps the native id independently of the title. */ }
    }
    return created
  }
  const {sessionId}=payload
  if (typeof sessionId!=='string' || !sessionId) throw Error('invalid_session')
  const session=ctx.sessions.get(sessionId)
  const running=ctx.agents.get(sessionId)?.status==='running'
  if (operation==='canvas' && session && payload.seq===session.seq) return {running}
  const view=await ctx.sessionQuery.observeSession(sessionId,{signal,projectionMode:'none'})
  try {
    if (operation==='history' && payload.receiptOnly) {
      const {taskId,requestId}=payload
      if (!/^[a-f0-9-]{36}$/.test(taskId||requestId)) throw Error('invalid_input')
      const events=view.events.slice(view.inheritedEventCount??0)
      const match=events.findLast(e=>e && (!e.surfaceOp || e.surfaceOp==='append') &&
        (taskId ? e.type==='meeting/task-status' && e.data.id===taskId :
          e.type==='user/message' && e.data.source?.rpcId===requestId))
      return {sessionId:match?(taskId?match.data.sessionId:sessionId):null}
    }
    if (operation==='history' && payload.progress) {
      // A quiet session might still be queued. Only its own turn/end proves completion.
      let presented, matched=false, phase='queued', result='', report=''
      for (const event of view.events.slice(view.inheritedEventCount??0)) {
        if (!event) continue
        const {type,data,surfaceOp}=event
        if (surfaceOp && surfaceOp!=='append') continue
        if (type==='user/message') {
          if (matched && payload.requestId) continue
          if (payload.requestId && data.source?.rpcId!==payload.requestId) continue
          matched=true
          phase='running'
          presented=undefined
          result=report=''
        }
        if (!matched) continue
        if (type==='deliverables/presented') {
          presented=data.files?.find(f=>typeof f.path==='string' && /\.html?$/iu.test(f.path))?.path??presented
        }
        if (type==='assistant/message') {
          const blocks=data.message.content
          const text=blocks.filter(b=>b.type==='text').map(b=>b.text).join('').trim()
          if (text) result=text
          for (const b of blocks) {
            if (b.type!=='tool-call' || b.name!=='send_message') continue
            try {
              const {agent,message}=JSON.parse(b.arguments)
              if (agent==='lead' && typeof message==='string' && message.trim()) report=message.trim()
            } catch { /* Incomplete tool input is not a report. */ }
          }
        }
        if (type==='turn/end') {
          phase=({completed:'done',error:'failed',interrupted:'stopped',aborted:'stopped'})[data.reason.kind]??'stopped'
          if (payload.requestId) break
        }
      }
      if (phase!=='done') return {phase}
      const page=await presentedPage(ctx.fs,presented,signal)
      return {phase,result:report||result,...(page?{page}:{})}
    }
    if (operation==='history') {
      const messages=[]
      for (const {type,data,surfaceOp} of view.events) {
        if (surfaceOp && surfaceOp!=='append') continue
        const child=view.header.origin==='subagent'
        if (child && type==='user/message' && data.source?.kind==='agent-message') {
          // Only the meeting's user-facing assignment, never internal relay instructions.
          const assignment=data.content.find(b=>b.type==='text' && b.text.startsWith('仅做只读调研。'))
          const text=assignment?.text.split('\n主题：').slice(1).join('\n主题：').trim()
          if (text) messages.push({role:'任务',text})
        }
        const user=type==='user/message' && data.source?.kind==='user'
        if (!user && type!=='assistant/message') continue
        const blocks=user?data.content:data.message.content
        if (child && !user) {
          for (const block of blocks) {
            if (block.type!=='tool-call' || block.name!=='send_message') continue
            try {
              const {message,agent}=JSON.parse(block.arguments)
              if (agent==='lead' && typeof message==='string' && message.trim()) messages.push({role:'调研回复',text:message.trim()})
            } catch { /* Incomplete arguments are not visible messages. */ }
          }
        }
        const text=blocks.filter(b=>b.type==='text').map(b=>b.text).join('').trim()
        if (text) messages.push({role:user?'用户':'助手',text})
      }
      return {messages}
    }
    if (operation==='canvas') {
      if (payload.seq===view.events.length) return {running}
      const {sources,...state}=snapshot(session ?? view,view.events,view.inheritedEventCount,payload.scope)
      return {...state,running,...(payload.seq===undefined ? {sources} : {})}
    }
    if (!['send','dispatch'].includes(operation) || typeof payload.text!=='string' || !payload.text.trim() || !/^[a-f0-9-]{36}$/.test(payload.requestId)) throw Error('invalid_input')
    if (operation==='dispatch' && /^【(?:开个会|潮汐)】/u.test(payload.text)) throw Error('reserved_meeting_prefix')
    const instruction=operation==='send' && questionOf(payload.text)?'\n'+explanationPrompt:''
    const content=[{type:'text',text:operation==='send'?'【开个会】'+payload.text+instruction:payload.text}]
    const requestId=payload.requestId
    if (view.header.origin==='subagent') {
      return ctx.subagents.prompt({childSessionId:sessionId,requestId,delivery:'queue',content},signal)
    }
    return controller.prompt({sessionId,requestId,mode:'queue',content},signal)
  } finally {view[Symbol.dispose]()}
}
