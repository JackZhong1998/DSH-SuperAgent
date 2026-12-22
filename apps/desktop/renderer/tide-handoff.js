import { standalonePage } from './tide-speaker.js'
import { renderReply } from './tide-markdown.js'

// Keep the destination bound to the meeting, even when another chat is selected underneath.
export function handoff(controller,on) {
  const {document,view,request}=controller
  const el=id=>document.getElementById('meeting-'+id)
  const panel=el('panel'), field=el('query'), related=el('related')
  if (!panel) return
  const checks=el('criteria')
  const readCriteria=value=>value.split('\n').map(s=>s.trim()).filter(Boolean)
  const defaultCriteria=text=>text.trim()?['交付：'+text.trim().split('\n')[0].slice(0,180),'符合任务中的数量、格式和范围限制'].join('\n'):''
  on(checks,'input',()=>{
    const chat=controller.chat
    chat.criteriaDraft=checks.value
    chat.criteriaEdited=true
    controller.meeting?.save(chat)
  })
  const project=el('project'),target=el('target')
  function destinations(chat) {
    const detail={destinations:true,relatedIds:[],projects:[],conversations:[]}
    document.dispatchEvent(new view.CustomEvent('meeting:catalog',{detail}))
    const option=(node,title,id)=>node.append(new view.Option(title,id))
    project.replaceChildren()
    option(project,'默认项目','')
    for (const row of detail.projects) option(project,row.title,row.id)
    project.parentElement.hidden=!detail.projects.length
    project.value=chat.workspaceId||''
    project.onchange=()=>{
      target.replaceChildren()
      option(target,'新建对话','')
      for (const row of detail.conversations.filter(r=>r.project===(project.value||undefined)).sort((a,b)=>b.updatedAt-a.updatedAt)) {
        option(target,row.title,row.id)
      }
      target.parentElement.hidden=target.options.length<2
      render(chat)
    }
    target.onchange=()=>render(chat)
    project.onchange()
  }
  const background=document.createElement('section')
  background.id='meeting-background'
  const heading=document.createElement('h2'), body=document.createElement('div')
  background.append(heading,body)
  controller.surface.prepend(background)
  background.hidden=true
  let revision=0
  const close=()=>{revision++;panel.hidden=true;el('task').setAttribute('aria-expanded','false')}
  on(el('close'),'click',close)
  on(document,'keydown',e=>{if(e.key==='Escape') close()})
  on(document.getElementById('tide-switch'),'click',close)
  function save(chat) {
    if (!chat.id) return
    const {parentId,context,workspaceId,receipts}=chat
    try {view.localStorage.setItem('dsh.handoff.'+chat.id,JSON.stringify({parentId,context,workspaceId,receipts}))}
    catch { /* The live meeting remains usable in a storage-restricted window. */ }
  }
  function render(chat) {
    if (chat!==controller.chat) return
    const busy=!!(chat.handoffSending || chat.generating)
    field.readOnly=busy
    if (checks) {
      checks.readOnly=busy
      if(!chat.criteriaEdited) chat.criteriaDraft=defaultCriteria(chat.query||'')
      if(checks.value!==chat.criteriaDraft) checks.value=chat.criteriaDraft||''
    }
    if (field.value!==(chat.query??'')) field.value=chat.query??''
    el('current').hidden=!chat.parentId
    el('current').disabled=el('fresh').disabled=busy || !field.value.trim()
    el('generate').disabled=busy
    el('destination').textContent=chat.parentId?'当前对话 · '+chat.context:'独立会议 · 发送后创建新对话'
    project.disabled=target.disabled=busy
    el('preset').disabled=busy || !!target.value
    el('preset').parentElement.hidden=!!target.value
    el('fresh').textContent=target.value?'发到所选对话':'发到新对话'
    if (target.value) el('destination').textContent='已有对话沿用原执行模式'
    const result=el('result')
    result.textContent=chat.handoffSending?'正在发送…':chat.generating?'正在整理会议内容…':chat.notice||''
    if (!panel.hidden && !el('history').hidden) {list();void refresh(chat)}
  }
  function links(chat) {
    const rows=new Map()
    for (const item of chat.receipts??[]) {
      const {id,label,requestId}=item
      rows.set(requestId||id,{id,title:label.replace(/^.*? · /,''),requestId,receipt:item})
    }
    const ids=new Set([...rows.values()].map(row=>row.id))
    for (const item of controller.catalog(chat.id,[...ids]).related??[]) {
      if (!ids.has(item.id) && item.id!==chat.parentId) rows.set(item.id,item)
    }
    if (chat.parentId && !ids.has(chat.parentId)) rows.set(chat.parentId,{id:chat.parentId,title:chat.context,source:true})
    return rows
  }
  const labels={reviewing:'验收中',revising:'补充中',blocked:'需关注',queued:'已下发 · 排队中',running:'已下发 · 进行中',done:'已完成',failed:'执行失败',stopped:'已停止'}
  const answerLabels={queued:'等待回答',running:'整理中',done:'已回答',failed:'回答失败',stopped:'已停止'}
  const phaseLabel=(receipt,phase)=>receipt?.kind==='answer'?answerLabels[phase]||'等待回答':labels[phase]
  const final=phase=>['done','stopped','failed','blocked'].includes(phase)
  function report(chat,query) {
    if (controller.chat!==chat) return
    let tasks=chat.receipts??[]
    if (query) {
      const index=query.length===1?'一二三四五六七八九'.indexOf(query):-1
      const ordinal=index>=0?index+1:Number(query)
      const name=query.toLowerCase()
      tasks=ordinal?tasks.slice(ordinal-1,ordinal):tasks.filter(t=>t.label.toLowerCase().includes(name))
      if (!tasks.length) return controller.meeting.say(chat,'没找到对应任务，请说任务名称或列表序号。')
    }
    const priority=t=>['blocked','failed','stopped'].includes(t.phase)?0:t.phase==='done'?2:1
    const summary=tasks.filter(t=>priority(t)===2).length+' / '+tasks.length+' 已完成，'+tasks.filter(t=>!priority(t)).length+' 项需关注'
    const rows=[...tasks].sort((a,b)=>priority(a)-priority(b)).map(t=>'- **'+t.label+'** · '+(phaseLabel(t,t.phase)||'已下发')+' '+(t.gap||t.summary||''))
    if (!tasks.length) return controller.meeting?.say(chat,chat.pending?'任务待确认，尚未下发。':'当前没有已下发的任务。')
    close()
    const focus=[...tasks].sort((a,b)=>priority(a)-priority(b))[0]
    const lead=focus.gap||focus.summary||phaseLabel(focus,focus.phase)||'已下发'
    const done=tasks.filter(t=>priority(t)===2).length
    const attention=tasks.filter(t=>!priority(t)).length
    const chart=tasks.length>1?'\n\n```bars\n已完成|'+done+'\n进行中|'+(tasks.length-done-attention)+'\n需关注|'+attention+'\n```':''
    const guide=attention?'请先查看阻塞原因，再到执行对话补充信息。':done===tasks.length?'打开任务列表可查看每项成果。':'其余任务会在执行结束后自动验收。'
    const name=focus.label.replace(/^(?:调研|执行|原对话|新对话) · /u,'').replace(/\s+/gu,' ').trim()
    const title=Array.from(name).length>18?Array.from(name).slice(0,17).join('')+'…':name
    const state=({done:'已完成',blocked:'需要确认',failed:'执行失败',stopped:'已停止',queued:'排队中',running:'进行中',reviewing:'验收中',revising:'补交中'})[focus.phase]||'已下发'
    const headline=tasks.length===1?title+' · '+state:'已完成 '+done+' / '+tasks.length+' 项'+(attention?'，'+attention+' 项需关注':'')
    const details=tasks.length===1?'## '+name+'\n\n'+lead+'\n\n'+guide:
      '## '+summary+'\n\n'+guide+chart+'\n\n'+rows.join('\n')
    controller.speaker?.present(chat,details,headline)
  }
  function presentResult(chat,receipt,result) {
    if(chat!==controller.chat || controller.home.hidden || !result?.trim()) return
    const label=receipt.originalQuestion || receipt.label.replace(/^(问答|调研|执行|新对话|原对话) · /u,'')
    const page=standalonePage(result)
    const answer=receipt.kind==='answer'
    const first=result.split('\n').find(s=>s.trim()&&!/^(#|```|<)/u.test(s.trim()))?.replace(/[*_]/gu,'').split(/[。！？]/u)[0]
    const headline=page?'互动讲解已就绪':answer && first && first.length<=32?first:answer?'讲解已整理好':'成果已就绪'
    close()
    if (answer) {
      chat.answer=page?page.caption||label:result.slice(0,4000)
      if(receipt.awaitingDisplay) {
        delete receipt.awaitingDisplay
        save(chat)
      }
    }
    const read=answer && chat.activeAnswer===receipt.requestId && chat.progress?.id===receipt.requestId && chat.progress.readWhenReady
    if(read) delete chat.progress.readWhenReady
    controller.speaker?.present(chat,result,headline,label)
    controller.traceIndex.get(receipt.taskId??receipt.requestId)?.mark('成果展示',undefined,{taskId:receipt.taskId})
    if(read) controller.speaker?.narrate(chat)
    controller.meeting?.save(chat)
  }
  function waiting(chat,r) {
    return r.kind==='answer' && r.requestId===chat.activeAnswer && r.awaitingDisplay &&
      !chat.processing && !chat.pending && !controller.board.activeField && panel.hidden && r.phase==='done'
  }
  async function refresh(chat) {
    if (chat!==controller.chat || controller.home.hidden || chat.checkingTasks || (panel.hidden && !chat.alerts?.length && !chat.receipts?.some(r=>!final(r.phase)||waiting(chat,r)))) return
    chat.checkingTasks=true
    try {
      const rows=links(chat)
      const visible=!panel.hidden && !el('history').hidden
      if (visible && related.dataset.keys!==JSON.stringify([...rows.keys(),chat.pending?.requestId])) list()
      const notices=[]
      const ready=[]
      const version=revision
      await Promise.all(Array.from(rows,async ([key,row])=>{
        const target=Array.from(related.children).find(b=>b.dataset.key===key)
        if (visible && final(target?.dataset.phase) && target?.checkedPhase) return
        if (row.source || (!visible && (!row.receipt || final(row.receipt.phase) && !waiting(chat,row.receipt)))) return
        try {
          // The native canvas already carries the committed turn. Match by RPC, never by title.
          const cached=row.receipt?.kind==='answer' && chat.completedAnswer?.requestId===row.requestId && chat.completedAnswer
          let data=cached?{phase:'done',result:cached.result}:await request('history',{sessionId:row.id,progress:true,requestId:row.requestId,parentId:chat.id,taskId:row.receipt?.taskId},controller.events.signal)
          if (row.receipt?.kind==='answer' && data.phase==='done' && !data.page && !data.result?.trim()) {
            data={phase:'failed',gap:'没有收到回答，请重试'}
          }
          if (!labels[data.phase] || chat!==controller.chat) return
          if(row.receipt) delete row.receipt.syncError
          const fresh=row.receipt && !final(row.receipt.phase)
          if (row.receipt && (row.receipt.phase!==data.phase || row.receipt.round!==data.round)) {
            const {taskId,requestId}=row.receipt
            controller.traceIndex.get(taskId??requestId)?.mark(labels[data.phase],undefined,{taskId,phase:data.phase})
            if (chat.progress?.id===requestId && ['failed','blocked','stopped'].includes(data.phase)) delete chat.progress.readWhenReady
            if (fresh && row.receipt.kind==='answer' && data.phase==='done') row.receipt.awaitingDisplay=true
            Object.assign(row.receipt,{phase:data.phase,gap:data.gap,summary:data.summary,checks:data.checks,round:data.round})
            save(chat)
          }
          if (version===revision) {
            const button=Array.from(related.children).find(b=>b.dataset.key===key)
            if (button) {
              button.checkedPhase=true
              button.dataset.phase=data.phase
              button.querySelector('small').textContent=phaseLabel(row.receipt,data.phase)
              button.updateSummary?.(data)
            }
          }
          const result=data.page||data.result
          if (row.receipt && (fresh || waiting(chat,row.receipt)) && data.phase==='done' && result) {
            const receipt=row.receipt
            const answer=receipt.kind==='answer'
            if (answer && chat.activeAnswer===receipt.requestId ||
                !answer && (receipt.kind==='research'||standalonePage(result)) && !chat.activeAnswer) {
              ready.push({receipt,result})
            }
          }
          if (fresh && ['blocked','failed','stopped'].includes(data.phase)) notices.push(row.title+' · '+(data.gap||labels[data.phase]))
        } catch { if(row.receipt) row.receipt.syncError=true }
      }))
      if(ready.length && chat===controller.chat && !chat.pending && !chat.processing && panel.hidden && !controller.board.activeField) {
        const current=ready.find(({receipt})=>(receipt.topic??0)===(chat.topicIndex??0) && (receipt.kind!=='answer'||receipt.requestId===chat.activeAnswer))
        if(current) presentResult(chat,current.receipt,current.result)
      }
      if(notices.length) (chat.alerts??=[]).push(...notices)
      if (chat.alerts?.length && chat===controller.chat && !chat.pending && !chat.processing && !controller.home.hidden) {
        const alerts=chat.alerts.splice(0)
        if (panel.hidden) controller.meeting?.say(chat,alerts.length===1?alerts[0]:alerts.length+' 项任务需要你确认。'+alerts[0],!controller.run)
      }
    } finally {
      chat.checkingTasks=false
      if(chat===controller.chat && chat.progress) controller.speaker?.syncStatus()
    }
  }
  function list() {
    revision++
    controller.speaker?.collapse()
    const chat=controller.chat
    panel.hidden=el('history').hidden=false
    el('task').setAttribute('aria-expanded','true')
    el('editor').hidden=true
    panel.scrollTop=0
    related.replaceChildren()
    const rows=links(chat)
    related.dataset.keys=JSON.stringify([...rows.keys(),chat.pending?.requestId])
    related.parentElement.querySelector('#meeting-digest')?.remove()
    if (!rows.size && !chat.pending) {
      const hint=document.createElement('p')
      hint.textContent='还没有任务。说出目标或新建任务。'
      related.append(hint)
    }
    if (controller.meeting && chat.receipts?.length>1) {
      const digest=document.createElement('button')
      digest.type='button'
      digest.textContent='查看任务汇总 ›'
      digest.onclick=()=>report(chat)
      digest.id='meeting-digest'
      related.before(digest)
    }
    if (chat.pending && !chat.dispatching && !chat.unconfirmed) {
      const mode=document.createElement('select')
      mode.setAttribute('aria-label','执行模式')
      mode.append(new view.Option('默认子任务',''))
      for (const option of el('preset').options) mode.append(option.cloneNode(true))
      mode.value=chat.pending.agentPreset||''
      mode.onchange=()=>{chat.pending.agentPreset=mode.value;controller.meeting.save(chat)}
      related.append(mode)
    }
    for (const item of chat.pending?.items??(chat.pending?[chat.pending]:[])) {
      const pending=document.createElement('button')
      pending.type='button'
      const title=document.createElement('span'), tag=document.createElement('small')
      title.textContent=item.label
      tag.textContent=chat.dispatching?'发送中':chat.unconfirmed?'送达未确认':'未下发 · 待确认'
      pending.append(title,tag)
      const spec=document.createElement('section')
      spec.hidden=false
      spec.className='task-spec'
      const editor=document.createElement('textarea')
      editor.setAttribute('aria-label','任务要求 · '+item.label)
      editor.value=item.text
      editor.maxLength=16000
      editor.readOnly=!!(chat.dispatching||chat.unconfirmed)
      editor.oninput=()=>{
        item.text=editor.value
        if (chat.pending?.items) chat.pending.text=chat.pending.items.map(t=>t.text).join('\n')
        controller.meeting.save(chat)
      }
      if(item.sources?.length) {
        const from=document.createElement('small')
        from.textContent='引用 · '+item.sources.join('、')
        spec.append(from)
      }
      const criteria=document.createElement('textarea')
      criteria.className='meeting-criteria'
      criteria.setAttribute('aria-label','验收标准 · '+item.label)
      criteria.value=(item.criteria??[]).join('\n')
      criteria.readOnly=editor.readOnly
      criteria.oninput=()=>{
        item.criteria=readCriteria(criteria.value)
        controller.meeting.save(chat)
      }
      spec.append(editor,'验收标准 · 每行一条',criteria)
      pending.onclick=()=>{spec.hidden=!spec.hidden}
      related.append(pending,spec)
    }
    for (const [key,row] of rows) {
      const {id}=row
      const button=document.createElement('button'), tag=document.createElement('small')
      const title=document.createElement('span')
      button.dataset.key=key
      button.dataset.phase=row.source?'source':row.receipt?.phase||'queued'
      tag.textContent=row.source?'来源对话':phaseLabel(row.receipt,row.receipt?.phase)||(row.running?'已下发 · 进行中':'已下发')
      title.textContent=row.title||'未命名对话'
      button.type='button'
      if (row.source) button.setAttribute('aria-expanded','false')
      button.append(title,tag)
      const section=document.createElement('section')
      section.hidden=true
      related.append(button,section)
      if (!row.source) {
        const content=document.createElement('div'),open=document.createElement('button')
        open.type='button'
        open.textContent='查看执行对话 ↗'
        open.onclick=()=>{
          close()
          document.getElementById('tide-switch').click()
          document.dispatchEvent(new view.CustomEvent('meeting:target',{detail:{sessionId:id}}))
        }
        const preview=document.createElement('button')
        preview.type='button'
        preview.hidden=true
        preview.textContent='查看成果'
        open.hidden=row.receipt?.kind==='answer'
        section.append(content,open,preview)
        let previous
        button.updateSummary=data=>{
          const result=data.page||data.result
          const complete=data.phase==='done' && !!result?.trim()
          const page=complete && standalonePage(result)
          preview.hidden=!complete
          preview.textContent=page?'打开互动页面':row.receipt?.kind==='answer'?'查看回答':'查看成果'
          preview.onclick=()=>presentResult(chat,row.receipt??{label:row.title},result)
          const summary=page?'互动页面已生成':data.gap||data.summary||data.result?.split('\n').find(line=>line.trim() && !line.startsWith('#'))?.slice(0,100)||phaseLabel(row.receipt,data.phase)||'已下发'
          const fingerprint=JSON.stringify([summary,data.phase,data.round,data.checks])
          if (previous===fingerprint) return
          const headline=document.createElement('div')
          renderReply(headline,summary)
          content.replaceChildren(headline)
          previous=fingerprint
          if (data.round) {
            const rounds=document.createElement('small')
            rounds.textContent='第 '+data.round+' 次补交'
            content.append(rounds)
          }
          for (const [i,criterion] of (row.receipt?.criteria??[]).entries()) {
            const check=data.checks?.[i]
            const line=document.createElement('p')
            line.className='meeting-check'
            line.textContent=(check?(check.met?'✓ ':'未通过 · '):'· ')+criterion
            if(check) {
              const detail=document.createElement('small')
              detail.textContent=check.met?check.evidence:check.gap
              line.append(detail)
            }
            content.append(line)
          }
          if (row.receipt?.spec && !final(data.phase)) {
            const spec=document.createElement('p')
            spec.className='task-spec'
            spec.textContent=row.receipt.spec
            content.append(spec)
          }
        }
        button.updateSummary(row.receipt??{})
        button.setAttribute('aria-expanded','false')
        button.onclick=()=>{
          section.hidden=!section.hidden
          button.setAttribute('aria-expanded',String(!section.hidden))
        }
        continue
      }
      button.onclick=async()=>{
        section.hidden=!section.hidden
        button.setAttribute('aria-expanded',String(!section.hidden))
        if (section.hidden) return
        const content=document.createElement('div'), open=document.createElement('button')
        open.type='button'
        open.textContent='打开对话 ↗'
        open.onclick=()=>{
          document.getElementById('tide-switch').click()
          document.dispatchEvent(new view.CustomEvent('meeting:target',{detail:{sessionId:id}}))
        }
        section.replaceChildren(content,open)
        content.textContent='正在读取…'
        try {
          const {messages}=await request('history',{sessionId:id},controller.events.signal)
          if (!content.isConnected || chat!==controller.chat) return
          content.textContent=messages.length?'':row.running?'正在执行…':'暂无消息'
          for (const {role,text} of messages) {
            const name=document.createElement('b'), reply=document.createElement('div')
            name.textContent=role
            renderReply(reply,text)
            content.append(name,reply)
          }
        } catch {content.textContent='读取失败，收起后可重试'}
      }
    }
  }
  on(el('task'),'click',()=>{if (!panel.hidden) return close();list();void refresh(controller.chat)})
  on(el('back'),'click',()=>{list();void refresh(controller.chat)})
  async function load(chat) {
    chat.historyError=false
    try {
      const {messages}=await request('history',{sessionId:chat.parentId},controller.events.signal)
      chat.messages=messages
      chat.background=messages.map(m=>m.role+'：'+m.text).join('\n')
      if (chat.id || chat.sources?.size) return
      const {text}=await request('brief',{sessionId:chat.parentId,background:chat.background,discussion:''},controller.events.signal)
      chat.brief=text
    } catch {
      chat.historyError=!chat.messages
      chat.brief=chat.messages?.at(-1)?.text || '暂时无法读取来源对话'
    }
    if (chat===controller.chat) {
      renderReply(body,chat.brief)
    }
  }
  function select(chat) {
    close()
    if (chat.id && !chat.loaded) {
      try {
        const saved=JSON.parse(view.localStorage.getItem('dsh.handoff.'+chat.id))
        if (saved) {
          chat.parentId=saved.parentId
          chat.context=saved.context
          chat.workspaceId=saved.workspaceId
          chat.receipts=saved.receipts
        }
      } catch { /* Older meetings without a known source can only open new chats. */ }
    }
    chat.loaded=true
    related.replaceChildren()
    heading.textContent=chat.context||''
    background.hidden=!chat.parentId || !!chat.id || !!chat.sources?.size
    renderReply(body,chat.brief||'正在整理对话背景…')
    if (chat.parentId) chat.loading=load(chat)
    render(chat)
  }
  on(field,'input',()=>{
    const chat=controller.chat
    chat.edited=true
    chat.query=field.value
    chat.notice=''
    render(chat)
    controller.meeting?.save(chat)
  })
  const cBlocks=chat=>controller.meeting?.blocks(chat)??chat.blocks
  async function generate() {
    const chat=controller.chat
    if (chat.generating || chat.handoffSending) return
    chat.generating=true
    render(chat)
    try {
      await chat.loading
      await chat.admission
      const revision=chat.sources?.size??0
      const discussion=Array.from(chat.clean??chat.sources?.values()??[]).join('\n')
      if (!discussion && !chat.background && !chat.overrides) {
        chat.notice='请先补充会议内容，或直接填写指令'
        return
      }
      const material=JSON.stringify({整理结果:cBlocks(chat),手动修改优先:chat.overrides,助手回复:chat.answer||chat.reply,用户发言:discussion})
      const {text}=await request('draft',{sessionId:chat.id??chat.parentId,background:chat.topicIndex?'':chat.background||'',discussion:material},controller.events.signal)
      chat.query=text
      chat.criteriaEdited=false
      chat.edited=false
      chat.notice=(chat.sources?.size??0)!==revision?'会议有新内容，请重新整理':chat.historyError?'未能读取原对话，请核对背景':''
    } catch {chat.notice='整理失败，可手动编辑或重试'}
    finally {chat.generating=false;render(chat);controller.meeting?.save(chat)}
  }
  on(el('generate'),'click',generate)
  on(el('compose'),'click',()=>{
    const chat=controller.chat
    panel.hidden=el('editor').hidden=false
    el('history').hidden=true
    panel.scrollTop=0
    destinations(chat)
    if (!chat.query) {chat.notice='';void generate()}
  })
  async function send(fresh) {
    const chat=controller.chat
    const text=chat.query?.trim()
    if (!text || chat.handoffSending || chat.generating || (!fresh && !chat.parentId)) return
    const criteria=readCriteria(checks?.value??defaultCriteria(text))
    if(!criteria.length || criteria.length>8 || criteria.some(s=>s.length>240)) {
      chat.notice='验收标准需 1 至 8 条，每条最多 240 字。'
      return render(chat)
    }
    chat.handoffSending=true
    let traceTurn
    render(chat)
    try {
      const existing=fresh?target.value:chat.parentId
      const workspaceId=project.options.length>1?project.value||undefined:chat.workspaceId
      const agentPreset=existing?undefined:el('preset').value
      if (!chat.id && controller.meeting) {
        await controller.ensureMeeting(chat,text)
        if (chat===controller.chat) void controller.poll()
      }
      const attempt=chat.attempt
      if (!attempt || attempt.text!==text || JSON.stringify(attempt.criteria)!==JSON.stringify(criteria) || attempt.fresh!==fresh || attempt.agentPreset!==agentPreset || attempt.existing!==existing || attempt.workspaceId!==workspaceId) {
        chat.attempt={text,criteria,fresh,agentPreset,existing,workspaceId,requestId:view.crypto.randomUUID(),sessionId:existing}
      }
      const item=chat.attempt
      traceTurn=controller.traceIndex.get(item.requestId)??controller.textTurn(chat,item.requestId)
      controller.linkTrace(item.requestId,traceTurn)
      traceTurn.mark('请求派发',undefined,{taskId:item.requestId})
      if (!item.sessionId) item.sessionId=(await request('newChat',{workspaceId,agentPreset})).sessionId
      let delivered=false
      if(item.attempted && chat.id) {
        const found=await request('history',{sessionId:chat.id,taskId:item.requestId,receiptOnly:true},controller.events.signal)
        if(found.sessionId!==null && found.sessionId!==item.sessionId) throw Error('unknown_receipt')
        delivered=found.sessionId===item.sessionId
      }
      if(!delivered) {
        item.attempted=true
        controller.meeting?.save(chat)
        await request('dispatch',{sessionId:item.sessionId,text,criteria,requestId:item.requestId,parentId:chat.id})
      }
      traceTurn.mark('派发回执',undefined,{taskId:item.requestId})
      chat.attempt=null
      chat.criteriaEdited=false
      chat.query=''
      chat.edited=false
      chat.notice='已发送'
      if (chat===controller.chat && controller.meeting && !chat.pending && !chat.processing) {
        chat.progress={kind:'task',ids:[item.requestId],started:Date.now(),message:chat.say}
        controller.speaker.audio.announce('任务已派发，有结果我会告诉你。')
      }
      ;(chat.receipts??=[]).unshift({id:item.sessionId,spec:text,criteria,taskId:item.requestId,requestId:item.requestId,label:(existing?'原对话':'新对话')+' · '+text.slice(0,20)})
      save(chat)
      controller.meeting?.save(chat)
      if (chat===controller.chat && !chat.id) void controller.poll()
      if (chat===controller.chat && !panel.hidden) {list();void refresh(chat)}
    } catch {traceTurn?.mark('派发未确认');chat.notice='未确认送达，指令已保留，请核对会话后重试'}
    finally {chat.handoffSending=false;render(chat);controller.meeting?.save(chat)}
  }
  on(el('current'),'click',()=>send(false))
  on(el('fresh'),'click',()=>send(true))
  function changed(chat) {
    if (chat===controller.chat) background.hidden=true
    if (chat.generating || chat.handoffSending) return
    if (chat.edited && chat.query) chat.notice='会议有新内容，已保留你的编辑'
    else {
      chat.criteriaEdited=false
      chat.query=''
      chat.notice=''
      if (chat===controller.chat && !panel.hidden && !el('editor').hidden) chat.notice='会议有新内容，请重新整理'
    }
    render(chat)
  }
  return {select,save,changed,render,refresh,report,close,collapse:()=>{background.hidden=true}}
}
