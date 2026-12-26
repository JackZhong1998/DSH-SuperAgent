import { speaker } from './tide-speaker.js'
const confirm=/^(?:确认|确定|同意|可以发送|好的发送)(?:发送|派发|执行|开始调研|去调研)?$|^(?:发送|开始调研|派发|执行|发出去)(?:吧)?$/u
const cancel=/^(?:取消|不用了?|先别发|不要发|暂不发送|先不发|停止|算了)(?:发送|调研|任务)?$/u
const key=id=>'dsh.minutes.1.'+id

const topicFields=['notes','showNotes','ideas','suggestion','overrides','clean','answer','lastIndex','category','blocks','reply','images','pending','query','edited','unconfirmed','attempt','notice','shortReplies','replyDocuments','say','lastAck','lastAdvice','intervention','criteriaDraft','criteriaEdited','activeAnswer','report','progress']
export function topicCommand(text) {
  const input=text.trim().replace(/[。！!]+$/u,'')
  if (/^(?:请|我们)?(?:切回|回到|返回|继续聊|接着聊)(?:刚才|刚刚|前面|原来|之前|上一个)(?:的)?(?:话题|事情|问题|那件事|那个话题)?$/u.test(input)) return {action:'back'}
  const match=input.match(/^(?:帮我|请)?(先记一下|顺便记一下|先记下来|另外记一下|插一句|换个话题|另开一个话题|先聊聊|切换到|切到|回到|继续聊)[，,：:\s]*(.+)$/u)
  if (!match || /^(?:切换到|切到|回到)(?:原来的|刚才的)?(?:脑图|思维导图|文档|流程图|表格|要点|待办|清单|任务|对话|画布|列表|时间线)/u.test(input)) return null
  return {action:/记|插/u.test(match[1])?'park':/换个|另开|先聊/u.test(match[1])?'new':'open',title:match[2].trim()}
}

export function intervention(data,text,chat,now=Date.now()) {
  if (data.research || data.needsDecision) return 'decision'
  if (data.responseMode==='quiet' && !data.answer && !data.suggestion) return 'quiet'
  if (data.answer || /建议|请问|不确定|不知道|怎么样|怎么办|是否合适|怎么做|[?？]/u.test(text)) return 'advice'
  if (data.suggestion || data.responseMode==='advice') return now-(chat.lastAdvice??0)<60000?'quiet':'advice'
  if (data.responseMode==='ack' && data.clean) return now-(chat.lastAck??0)<45000?'quiet':'ack'
  if (!data.clean || data.canvas || data.blocks?.length || data.paths?.length || now-(chat.lastAck??0)<45000) return 'quiet'
  return 'ack'
}

// Feedback is scoped to the active topic. Never infer an action from criticism.
function answerFeedback(text) {
  const input=text.replace(/[\s，。！？,.!?]/gu,'')
  return /^(?:你|这个|这次|上次|上面|刚才|刚刚|之前|说|讲|写|的|回答|解释|内容|讲解|还是|有点|感觉|我觉得|也|实在|这也|请|能不能|能否|可以|麻烦|帮我|给我){0,8}(?:太(?:浅显|肤浅|浅|简单|笼统|抽象|复杂|专业|难懂|啰嗦|长|短)|不够(?:深入|详细|具体|清楚|通俗)|(?:我)?没(?:听|看|弄)懂|(?:我)?不明白|(?:再|更)?(?:深入|详细|具体|通俗|简单|展开)(?:一?点|一些|讲|说|解释|聊聊)|(?:再|继续|展开)(?:讲|说|解释)|(?:举|换)(?:一?个|几个)?(?:具体的?)?例子|换个说法|重新(?:回答|解释|讲)|说人话)/u.test(input)
}

const cancelRead=/^(?:请|可以)?(?:先)?(?:不用|不需要|不要|别|停止|取消|暂停|结束)(?:再)?(?:讲解|讲|朗读|读|念|播报|播放)(?:一下|了|吧)?[?？]*$/u
const readCurrent=/^(?:请你?|麻烦你?)?(?:帮我|给我|你)?(?:用语音|语音)?(?:讲一下|讲一讲|讲讲|讲解一下|念一下|读一下|朗读一下|朗读|读给我听)(?:这个|这页|当前页面|这段|刚才的回答|给我听)?(?:吧|呢|好吗|可以吗)?[？?]*$/u
export function wantsExplanation(text) {
  if (/^(?:我想做|我打算|我计划|记录|先记|不要|不用|别|只用|直接回答|只回答)|一句话|只给一句|只说结论|只看代码|只要源码|不需要回答/u.test(text)) return false
  return /把.{0,14}(?:讲解|回答|解释|刚才|上面).{0,18}(?:html|互动|交互)|是什么|什么是|为什么|是怎么.{0,16}的|如何工作|怎么运作|讲解|讲一下|讲一讲|给我讲讲|通俗易懂|图文并茂|科普|解释一下|介绍一下|用.{0,12}(?:互动|交互|html).{0,12}(?:解释|介绍|讲清楚|演示|展示)|(?:互动|交互)(?:式)?(?:网页|页面|演示|图解)|调研.{0,24}(?:告诉我|帮我理解|回答)/iu.test(text)
}

function explicitDelegation(text) {
  return /^(?:请你?|麻烦你?)?(?:帮我)?(?:直接|立即|马上|现在)?(?:派发|下发|委派|派(?:一个|两个|个)?\s*agent|交给\s*agent)/iu.test(text.trim()) &&
      !/不要|不调用工具|先别|不派|别发|先看|只写|草稿|暂不|取消|是否|[？?]|付款|支付|发布|外发|删除|授权|安装|发送邮件/u.test(text)
}

export function progressQuery(command) {
  const text=command.replace(/[\s，。！!,.？?]/gu,'').replace(/^(?:帮我|请)?(?:查看|查询|看看|汇报|总结|更新|说说|查|看)?(?:一下)?/u,'')
  if (/^(?:所有|当前|现在|全部)?任务的?(?:进度|进展|完成情况)(?:如何|怎么样)?$/u.test(text)) return ''
  const informal=text.match(/^(.{1,36}?)(?:任务)?(?:做得|做的|的|得|进行得|进行的)?怎么样了$/u)
  if (informal && !/^(我|这个|那个|现在|这|那|不|如果)/u.test(informal[1])) return informal[1]
  if (/^(?:我想|不要|别|不用|如果|假设|给我做|做|设计|实现|开发|写|创建|记录)/u.test(text)) return null
  return text.match(/^第?(.{1,38}?)(?:个|项)?(?:任务)?的?(?:进度|进展|做到哪了|完成了吗)(?:如何|怎么样|了)?$/u)?.[1]??null
}

// Apply only unambiguous last-item edits. Keep the raw transcript as spoken.
export function reviseNote(note,text,lastIndex) {
  if (!note || !['points','map','todo','flow'].includes(note.type)) return
  const input=text.trim().replace(/[。！!]+$/u,'')
  const remove=/^(?:请|帮我)?(?:把)?(?:刚才|刚刚|上次|最后)(?:说的)?(?:那|这|一)?(?:一)?(?:点|条|项)(?:给我|帮我)?(?:删掉|删除|去掉|不要了)$/u.test(input)
  const replace=input.match(/^(?:刚刚|刚才)(?:说错了?|说的那一点|说的那点|那条)[，,\s]*(?:应该是|改成|换成|改为)(.+)$/u)
  if(!remove&&!replace) return
  const map=note.type==='map'
  const rows=map?(note.paths??note.body.split('\n').map(r=>r.split(' > '))).map(p=>[...p]):note.body.split('\n')
  const index=lastIndex??rows.length-1
  if(index<0||index>=rows.length) return
  if(remove) rows.splice(index,1)
  else if(map) rows[index][rows[index].length-1]=replace[1].trim()
  else rows[index]=(note.type==='todo'?'[ ] ':'')+replace[1].trim()
  return {next:rows.length?{...note,...(map?{paths:rows}:{}),body:map?rows.map(p=>p.join(' > ')).join('\n'):rows.join('\n')}:null,index:Math.min(index,rows.length-1)}
}

function references(blocks) {
  return blocks.map(({id,type,title,paths,body})=>({id,type,title,
    body:(paths?.map(p=>p.join(' › ')).join('\n')||body||'').slice(0,2400)})).filter(b=>b.body).slice(0,12)
}

export function meeting(c,on) {
  const {document:d,view,request}=c
  const line=d.createElement('div')
  line.id='meeting-say'
  line.setAttribute('role','status')
  const words=d.createElement('span')
  const button=(parent,label,fn)=>{
    const b=d.createElement('button')
    b.type='button'
    b.textContent=label
    b.onclick=fn
    parent.append(b)
    return b
  }
  line.append(words)
  const yes=button(line,'确认发送',()=>void c.control('确认发送'))
  const no=button(line,'取消',()=>void c.control('取消'))
  c.home.append(line)
  line.hidden=true
  c.speaker=speaker(c,on,line,words)
  const tabs=d.createElement('nav')
  tabs.id='meeting-topics'
  tabs.setAttribute('aria-label','会议话题')
  tabs.hidden=true
  c.board.before(tabs)
  function renderTopics(chat) {
    if (chat!==c.chat) return
    tabs.replaceChildren()
    tabs.hidden=!chat.topics?.length
    if (tabs.hidden) return
    const names=[chat.mainTitle,...chat.topics.map(t=>t.title)]
    names.forEach((name,index)=>{
      const tab=button(tabs,name,()=>void c.control('切换到第'+(index+1)+'个话题'))
      tab.title=name
      tab.setAttribute('aria-pressed',String(index===chat.topicIndex))
    })
  }
  function switchTopic(chat,index,back) {
    if (chat.topicIndex===index) return
    if(chat===c.chat) c.speaker.cancelRead()
    const visible=chat===c.chat
    if (visible) c.board.activeField?.blur()
    const state=Object.fromEntries(topicFields.map(k=>[k,chat[k]]))
    if (visible) state.scroll=[c.board,...c.board.children].map(el=>[el.scrollTop,el.scrollLeft])
    chat.topicStates[chat.topicIndex]=state
    const history=chat.topicHistory??=[]
    if (back) history.pop()
    else history.push(chat.topicIndex)
    if (history.length>100) history.shift()
    const drafts=chat.topicDrafts??={}
    drafts[chat.topicIndex]={draft:chat.draft,files:chat.files}
    chat.draft=drafts[index]?.draft
    chat.files=drafts[index]?.files
    delete drafts[index]
    chat.topicIndex=index
    const target=chat.topicStates[index]
    for (const k of topicFields) chat[k]=target[k]
    delete chat.topicStates[index]
    chat.seq=undefined
    chat.forecast=null
    if (visible) {
      c.token=undefined
      c.speaker.collapse()
      c.composer?.restore()
      c.handoff.close()
      c.handoff.render(chat)
      renderTopics(chat)
      c.draw(chat)
      ;[c.board,...c.board.children].forEach((el,i)=>{
        const [y,x]=target.scroll?.[i]??[0,0]
        el.scrollTop=y
        el.scrollLeft=x
      })
      say(chat,chat.pending?'已回到待确认的任务，请核对后再发送。':chat.say||'',false)
      if (chat.id) void c.poll()
    }
  }
  async function handleTopic(chat,id,cmd) {
    if (chat.generating || chat.handoffSending || chat.dispatching) return say(chat,'请等当前任务发送或整理完成再切换。',false)
    chat.forecast=null
    if (cmd.action==='open' || cmd.action==='back') {
      const names=[chat.mainTitle||'主话题',...(chat.topics??[]).map(t=>t.title)]
      const number=cmd.title?.match(/^第(\d+|[一二三四五六七八九])个话题$/u)?.[1]
      const exact=names.indexOf(cmd.title)
      const matches=names.flatMap((n,i)=>n.includes(cmd.title)?[i]:[])
      const index=cmd.action==='back'?chat.topicHistory?.at(-1):number?(Number(number)||'一二三四五六七八九'.indexOf(number)+1)-1:
        cmd.title==='主话题'?0:exact>=0?exact:matches.length===1?matches[0]:-1
      if (!chat.topics || !names[index]) return say(chat,'请选择上方话题，或说“切换到第几个话题”。',false)
      switchTopic(chat,index,cmd.action==='back')
    } else {
      if (!chat.id) await c.admit('仅记录临时想法，不执行任务，只回复「已记录」。\n'+cmd.title,chat,id,cmd.title)
      chat.topicIndex??=0
      chat.mainTitle??=blocks(chat)[0]?.title||'主话题'
      chat.topicStates??={}
      chat.topics??=[]
      const title=cmd.title.slice(0,48)
      const index=chat.topics.push({title,requests:[]})
      chat.topicStates[index]={notes:{id:'@recording',type:'points',title:'想法',body:cmd.title},clean:[cmd.title]}
      renderTopics(chat)
      if (cmd.action==='new') switchTopic(chat,index)
      else if(!chat.pending && !chat.answer) say(chat,'已单独记下，继续当前话题。',false)
    }
    save(chat)
  }
  function say(chat,text,announce=true,turn) {
    if (chat.progress?.message!==text) delete chat.progress
    chat.say=text
    if (chat!==c.chat) return
    words.title=''
    c.speaker.update(chat,announce,true,turn)
    yes.hidden=no.hidden=!chat.pending || chat.dispatching
  }
  function save(chat) {
    if (!chat.id) return
    const {notes,showNotes,ideas,suggestion,overrides,raw,clean,answer,shortReplies,replyDocuments}=chat
    const message=chat.say==='正在整理画布…'?'':chat.say
    try {view.localStorage.setItem(key(chat.id),JSON.stringify({progress:chat.progress,activeAnswer:chat.activeAnswer,report:chat.report,topics:chat.topics,mainTitle:chat.mainTitle,topicIndex:chat.topicIndex,topicHistory:chat.topicHistory,topicStates:chat.topicStates,pending:chat.pending,attempt:chat.attempt,query:chat.query,edited:chat.edited,criteriaDraft:chat.criteriaDraft,criteriaEdited:chat.criteriaEdited,unconfirmed:chat.unconfirmed,lastIndex:chat.lastIndex,advice:chat.advice,category:chat.category,notes,showNotes,ideas,suggestion,overrides,raw,clean,answer,shortReplies,replyDocuments,message}))}
    catch {say(chat,'本地保存失败，请先复制内容。');return false}
    return true
  }
  function select(chat) {
    renderDelivery(chat)

    if (!chat.minutesLoaded && chat.id) {
      try {
        const s=JSON.parse(view.localStorage.getItem(key(chat.id)))
        if (s) {
          if(s.topics) for(const k of ['topics','mainTitle','topicIndex','topicHistory','topicStates']) chat[k]=s[k]
          for(const k of ['pending','attempt','query','edited','unconfirmed','criteriaDraft','criteriaEdited']) chat[k]=s[k]
          chat.progress=s.progress
          if(chat.progress) delete chat.progress.readWhenReady
          chat.activeAnswer=s.activeAnswer
          chat.report=s.report
          chat.lastIndex=s.lastIndex
          chat.advice=s.advice
          chat.category=s.category
          chat.ideas=s.ideas
          chat.suggestion=s.suggestion
          chat.notes=s.notes
          chat.shortReplies=s.shortReplies
          chat.answer=s.answer
          chat.replyDocuments=s.replyDocuments
          chat.showNotes=s.showNotes
          chat.overrides=s.overrides
          chat.raw=s.raw
          chat.clean=s.clean
          chat.say=s.message==='修改已保存。'?'':s.message
        }
      } catch { /* Native session remains readable. */ }
    }
    if (chat.say?.startsWith('历史记录中有调研意向') && !chat.notes) {
      chat.say='之前提到了调研，但对象不够清楚。具体要查哪款产品、哪项能力？'
    }
    chat.minutesLoaded=true
    renderTopics(chat)
    c.handoff.render(chat)
    say(chat,chat.say,false)
  }
  async function dispatch(chat,confirmation) {
    const task=chat.pending
    if (!task || chat.dispatching || chat!==c.chat || c.home.hidden) return
    if ((task.items??[task]).some(item=>!item.text.trim()||item.text.length>16000||!item.criteria?.length||item.criteria.length>8||item.criteria.some(x=>x.length>240))) {
      say(chat,'任务要求限 1 至 16000 字，验收标准需 1 至 8 条，每条最多 240 字。',false)
      return
    }
    chat.dispatching=true
    chat.unconfirmed=false
    c.handoff.render(chat)
    say(chat,'正在派发「'+task.label+'」…')
    const items=task.items??[task]
    const results=await Promise.allSettled(items.map(async item=>{
      const taskId=item.requestId
      const origin=c.traceIndex.get(taskId)
      confirmation?.mark('确认派发',undefined,{taskId})
      origin?.mark('请求派发',undefined,{taskId})
      let sessionId
      if(item.attempted) {
        origin?.mark('核对派发回执',undefined,{taskId})
        const receipt=await request('history',{sessionId:chat.id,taskId,receiptOnly:true},c.events.signal)
        sessionId=receipt.sessionId
        if(sessionId!==null && (!sessionId || (item.targetId && sessionId!==item.targetId))) throw Error('unknown_receipt')
      }
      const agentPreset=item.agentPreset||task.agentPreset
      if (!sessionId && agentPreset) {
        item.agentPreset=agentPreset
        item.targetId??=(await request('newChat',{workspaceId:chat.workspaceId,agentPreset},c.events.signal)).sessionId
        sessionId=item.targetId
        if (!sessionId) throw Error('no_child')
        const text=(item.kind==='research'?'仅做只读调研，不要修改文件或对外发消息。\n':'')+item.text
        item.attempted=true
        save(chat)
        await request('dispatch',{parentId:chat.id,sessionId,requestId:item.requestId,text,criteria:item.criteria},c.events.signal)
      } else if (!sessionId) {
        item.attempted=true
        save(chat)
        sessionId=(await request('delegate',{sessionId:chat.id,...item},c.events.signal)).sessionId
      }
      if (!sessionId) throw Error('no_child')
      origin?.mark('派发回执',undefined,{taskId})
      const label=(item.kind==='execute'?'执行':'调研')+' · '+item.label
      ;(chat.receipts??=[]).unshift({id:sessionId,label,kind:item.kind,topic:chat.topicIndex??0,spec:item.text,criteria:item.criteria,taskId:item.requestId,...(agentPreset?{requestId:item.requestId}:{})})
      c.handoff.save(chat)
    }))
    const failed=items.filter((_,i)=>results[i].status==='rejected')
    chat.dispatching=false
    for(const {requestId:taskId} of failed) c.traceIndex.get(taskId)?.mark('派发未确认',undefined,{taskId})
    chat.unconfirmed=!!failed.length
    chat.pending=failed.length?bundle(failed):null
    if (!failed.length && chat.notes?.paths) {
      chat.notes.paths=chat.notes.paths.map(p=>p.map(s=>s==='待调研'?'已派发':s))
      c.draw(chat)
    }
    c.handoff.render(chat)
    if (confirmation && chat.latestDelivery?.id!==confirmation.id) {
      save(chat)
      if(chat===c.chat) void c.handoff.refresh(chat)
      return
    }
    if (!failed.length) chat.progress={kind:'task',ids:items.map(i=>i.requestId),started:Date.now(),message:'已派发「'+task.label+'」。'}
    say(chat,failed.length?failed.length+' 项派发未确认，可说「确认发送」重试。':'已派发「'+task.label+'」。')
    save(chat)
    if (chat===c.chat) void c.handoff.refresh(chat)
  }
  function bundle(items) {
    return items.length===1?items[0]:{items,label:items.length+' 项任务',requestId:view.crypto.randomUUID(),text:items.map(t=>t.text).join('\n')}
  }
  function decide(chat,accept) {
    if (chat!==c.chat || !chat.suggestion) return
    c.board.activeField?.blur()
    const {id,text,anchor}=chat.suggestion
    const block=blocks(chat).find(b=>b.id===id)
    if (!block) return
    if (accept) {
      const next={...block}
      if (block.type==='map') {
        const paths=block.paths??block.body.split('\n').map(line=>line.split('>').map(s=>s.trim()))
        const match=paths.find(p=>p.includes(anchor))
        const prefix=match?match.slice(0,match.indexOf(anchor)+1):[paths[0]?.[0]||block.title]
        const child=[...prefix,text]
        next.paths=match && match.length===prefix.length?paths.map(p=>p===match?child:p):[...paths,child]
        next.body=next.paths.map(p=>p.join(' > ')).join('\n')
      } else {
        const rows=block.body.split('\n')
        const i=anchor?rows.findIndex(line=>line.includes(anchor)):-1
        rows.splice(i<0?rows.length:i+1,0,block.type==='document'?'\n'+text+'\n':block.type==='todo'?'[ ] '+text:text)
        next.body=rows.join('\n')
      }
      if (id==='@recording' && !chat.overrides?.[id]) chat.notes=next
      else c.board.saveBlock(next)
    }
    chat.suggestion=null
    say(chat,accept?'已加入「'+block.title+'」。':'已忽略建议。',false)
    save(chat)
    c.draw(chat)
  }
  function annotate(chat) {
    for (const section of c.board.children) {
      const idea=chat.suggestion
      const old=section.querySelector('.idea-tip')
      if (!idea || idea.id!==section.dataset.id) {old?.remove();continue}
      if (old?.dataset.key===JSON.stringify(idea)) continue
      old?.remove()
      const tip=d.createElement('aside')
      tip.className='idea-tip'
      tip.dataset.key=JSON.stringify(idea)
      const content=d.createElement('span')
      content.textContent='建议 · '+(idea.anchor?idea.anchor+' — ':'')+idea.text
      tip.append(content)
      button(tip,'采纳',()=>decide(chat,true))
      button(tip,'忽略',()=>decide(chat,false))
      section.prepend(tip)
    }
  }
  function notesFor(data,previous) {
    const base={id:'@recording',title:data.title}
    // Paths reconstructed from points carry the old heading as a synthetic root.
    const paths=previous?.type==='points' && data.title
      ? data.paths.map(([, ...branch])=>[data.title,...branch]) : data.paths
    return data.format==='points'
      ? {...base,type:'points',body:data.paths.map(path=>path.slice(1).filter((part,i,parts)=>!parts.slice(i+1).some(next=>next.includes(part))).join(' · ')).join('\n')}
      : {...base,type:'map',paths}
  }
  // Scope speculative context and writes to the active topic. Never send internal IDs to the model.
  const lanes=new WeakMap()
  function laneFor(chat) {
    if(!lanes.has(chat)) lanes.set(chat,new Map())
    const topics=lanes.get(chat),key=chat.topicIndex??0
    if(!topics.has(key)) topics.set(key,{active:new Map(),versions:new Map(),owners:new Map()})
    return topics.get(key)
  }
  function claim(lane,key,seq) {
    if((lane.versions.get(key)??0)>seq) return false
    lane.versions.set(key,seq)
    return true
  }
  const branches=note=>note?.paths?.map(path=>path.slice(1))??note?.body?.split('\n').map(line=>[line])??[]
  const rowKey=row=>row.join(' · ')
  // Merge only changes relative to the snapshot used for this inference.
  function mergeNotes(lane,item,next,current) {
    const base=new Set(branches(item.base).map(rowKey))
    const incoming=branches(next)
    const keys=new Set(incoming.map(rowKey))
    const older=!claim(lane,'notes',item.seq)
    const template=older && current?current:next
    const rows=new Map()
    if(current!==item.base) {
      for(const row of branches(current)) {
        const key=rowKey(row),owner=lane.owners.get(key)
        if(owner===item.replaced && owner!=null) continue
        if(!older && base.has(key) && !keys.has(key)) continue
        rows.set(key,row)
      }
    }
    for(const row of incoming) {
      const key=rowKey(row)
      if(current!==item.base && base.has(key)) continue
      if(!rows.has(key)) {
        rows.set(key,row)
        if(!base.has(key)) lane.owners.set(key,item.seq)
      }
    }
    if(current===item.base) {
      for(const key of lane.owners.keys()) if(!keys.has(key)) lane.owners.delete(key)
      return next
    }
    const ordered=[...rows.values()].sort((a,b)=>(lane.owners.get(rowKey(a))??0)-(lane.owners.get(rowKey(b))??0))
    return template.type==='points'?{...template,body:ordered.map(rowKey).join('\n')}:
      {...template,paths:ordered.map(row=>[template.title,...row])}
  }
  function analyze(chat,text,signal,onText,pending=[]) {
    const notes=chat.overrides?.['@recording']??chat.notes
    const paths=notes?.paths??notes?.body?.split('\n').map(s=>[notes.title,s])
    const sent=Date.now()
    return request('understand',{
      sessionId:chat.id??chat.parentId,背景:chat.topicIndex?'当前话题：'+chat.topics[chat.topicIndex-1].title:(chat.background||'').slice(-4000),
      ...(pending.length?{处理中发言:pending.map(x=>({编号:x.seq,原话:x.text.slice(-800)}))}:{}),
      已有分类:chat.category,上次回应:chat.report?.delivery && chat.report.text===chat.say ? chat.answer||chat.report.label : chat.say||chat.answer,待修改的调研:chat.dispatching?undefined:chat.pending?.text,之前的发言:(chat.clean||[]).join('\n').slice(-5500),
      已有组件:references(blocks(chat).filter(b=>b.id!=='@recording')),
      脑图:paths,展示形式:notes?.type,手动编辑:chat.overrides,本次发言:text,
    },signal,onText).then(data=>{
      if(!data?.clock) return data
      return {...data,clock:{...data.clock,sent,received:Date.now()}}
    })
  }
  // Speculate only on settled ASR text. No history writes, tool calls or
  // confirmations until a semantic boundary approves this exact passage.
  function anticipate(run,text) {
    const chat=run.chat
    if (cancelRead.test(text.replace(/[\s，。！!,.]/gu,'')) || answerFeedback(text) || wantsExplanation(text) || explicitDelegation(text) || topicCommand(text) || /顺便记一下|另外记一下|插一句/u.test(text) || reviseNote(chat.notes,text,chat.lastIndex)) return
    if (text.length<6 || chat.pending || chat.processing || chat.overrides?.['@recording'] ||
        chat.forecast?.text===text || run.finishing) return
    const old=chat.forecast
    if (old && !old.done) {old.next=text;return}
    run.trace?.add('发起预测')
    const forecast=chat.forecast={text,run}
    forecast.buffer=''
    forecast.result=analyze(chat,text,run.abort.signal,delta=>{
      if (forecast.publish) forecast.publish(delta)
      else forecast.buffer+=delta
    }).then(data=>{
      if (data.clock) run.trace?.calibrate(data.clock,data.clock.sent,data.clock.received)
      forecast.rows=run.trace?.model(data.timings,true)
      forecast.done=true
      // Only the newest settled revision should replace the board. Do not
      // wait for another ASR event when this request finished during silence.
      if (forecast.next && chat.forecast===forecast && c.run===run && !run.finishing && !chat.processing) {
        anticipate(run,forecast.next)
        return data
      }
      if (chat.forecast===forecast && c.run===run && !run.finishing &&
          data.clean && data.paths.length && !data.research && !data.canvas && !data.blocks) {
        forecast.notes=notesFor(data,chat.notes)
        c.draw(chat)
        if (chat===c.chat && !c.board.activeField) run.trace?.add('想法预览')
      }
      return data
    }).catch(()=>{if (chat.forecast===forecast) chat.forecast=null;return null})
  }
  function discard(run) {
    if (run.chat.forecast?.run!==run) return
    run.chat.forecast=null
    c.draw(run.chat)
  }
  async function explain(chat,id,text,visibleBlocks,feedback) {
    c.traceIndex.get(id)?.mark(feedback?'追问讲解':'请求讲解')
    chat.forecast=null
    const topic=chat.topicIndex??0
    const context=references(visibleBlocks).slice(0,6)
    const previous=chat.receipts?.find(r=>r.kind==='answer' && (r.topic??0)===topic && r.requestId===chat.activeAnswer)
    const followUp=feedback?{
      question:previous?.originalQuestion || previous?.label.replace(/^问答 · /u,'') || chat.clean?.at(-1) || chat.background?.slice(-2000),
      answer:(chat.answer||chat.reply||'').slice(0,4000),
      interactive:!!chat.report?.delivery && /<html[ >]/iu.test(chat.report.text),
    }:undefined
    if (feedback && !followUp.question && !followUp.answer && !context.length && !chat.background) {
      say(chat,'你想深入了解哪部分？发我主题或原回答就可以。',false)
      save(chat)
      return
    }
    const message=feedback?'正在更新讲解…':'正在整理讲解…'
    chat.progress={kind:'answer',id,message,started:Date.now()}
    say(chat,message,false)
    const material='【问答】'+JSON.stringify({question:text,topic,context,followUp})
    return submit(chat,id,material,text,()=>{
      if(chat.progress?.id===id) chat.activeAnswer=id
      ;(chat.clean??=[]).push(text)
      const receipts=chat.receipts??=[]
      let receipt=receipts.find(t=>t.requestId===id)
      if (!receipt) {
        receipt={kind:'answer',label:'问答 · '+text.slice(0,50),id:chat.id,requestId:id,topic}
        receipts.unshift(receipt)
      }
      receipt.originalQuestion=followUp?.question||text
      if(chat.progress?.id===id) {
        chat.progress.accepted=true
        if(chat===c.chat && !c.home.hidden) {
          c.speaker.syncStatus()
          c.speaker.audio.announce(feedback?'收到，我来更新这份讲解。':'问题已收到，整理好就告诉你。')
        }
      }
      c.handoff.save(chat)
      c.handoff.render(chat)
      save(chat)
      return '问题已提交'
    })
  }
  async function process(chat,id,text,turn) {
    const command=text.replace(/[\s，。！!,.]/gu,'')
    if (cancelRead.test(command)) {
      if(chat!==c.chat) return '已过期'
      turn?.mark('取消朗读')
      c.speaker.cancelRead()
      save(chat)
      return '已取消朗读'
    }
    if (readCurrent.test(command)) {
      if(chat!==c.chat || c.home.hidden) return '已过期'
      turn?.mark('朗读当前内容')
      chat.forecast=null
      const current=chat.latestContent
      if(current?.streaming) {
        current.readRequested=true
        current.readCancelled=false
        chat.inlineRead=current.id
        c.speaker.syncStatus()
        return '已收到'
      }
      const job=chat.progress
      if (job?.kind==='answer') {
        const row=chat.receipts?.find(r=>r.requestId===job.id)
        if(['failed','stopped','blocked'].includes(row?.phase)) return '回答未完成'
        if(!job.readWhenReady) {
          turn?.mark('等待原回答',undefined,{parentId:job.id})
          // A request to speak belongs only to this visit, never to restored history.
          Object.defineProperty(job,'readWhenReady',{value:true,configurable:true})
        }
        c.speaker.syncStatus()
        return '已收到'
      }
      if (c.speaker.narrate(chat,turn)) return '已收到'
      const material=references(blocks(chat)).map(b=>b.title+'。'+b.body).join('。')
      const script=material || chat.answer
      if (script) c.speaker.audio.read(script.slice(0,900),turn)
      else say(chat,'你想听我讲哪部分？说个主题就可以。')
      save(chat)
      return
    }
    const cmd=topicCommand(text)
    if (cmd && (cmd.action!=='open'||chat.topics?.length)) {
      await handleTopic(chat,id,cmd)
      turn?.mark(cmd.action==='park'?'另存话题':'话题操作',undefined,{topic:cmd.action==='park'?chat.topics?.length:chat.topicIndex??0})
      return
    }
    const aside=text.match(/^(.+?)[，。；,;]\s*((?:顺便记一下|另外记一下|插一句)[，,：:\s]*.+)$/u)
    if (aside) {
      const result=await process(chat,id,aside[1],turn)
      if(result==='理解失败') return result
      const otherId=view.crypto.randomUUID()
      c.linkTrace(otherId,turn)
      await handleTopic(chat,otherId,topicCommand(aside[2]))
      turn?.mark('另存话题',undefined,{topic:chat.topics?.length})
      return result
    }
    if (/^(?:嗯+|呃+|啊+|唔+|让我想想|我想想|等一下我想想)$/u.test(command) && !chat.pending) {
      chat.forecast=null
      chat.intervention='quiet'
      turn?.mark('安静记录')
      save(chat)
      return
    }
    if (chat.suggestion && /^(采纳|接受|忽略|拒绝)(这条|这个)?(建议)?$/u.test(command)) {
      decide(chat,/^(采纳|接受)/u.test(command))
      return
    }
    const visibleBlocks=blocks({...chat,forecast:null})
    const current=visibleBlocks.length===1?visibleBlocks[0]:null
    const revision=!laneFor(chat).active.size && reviseNote(current,text,current?.id==='@recording'?chat.lastIndex:undefined)
    if (revision && current.id==='@recording' && !chat.pending) {
      chat.forecast=null
      c.noteOrigin(chat,turn,true)
      chat.notes=revision.next
      delete chat.overrides?.[current.id]
      chat.lastIndex=revision.index
      chat.suggestion=null
      ;(chat.clean??=[]).push(text)
      c.draw(chat)
      turn?.mark(chat!==c.chat||c.home.hidden?'非当前会议':c.board.activeField?'手动编辑中，延后绘制':'想法更新')
      say(chat,revision.next?'已更新。':'已删掉最后一条。',false)
      save(chat)
      c.handoff.changed(chat)
      return
    }
    const progress=progressQuery(command)
    const named=progress && chat.receipts?.some(t=>t.label.toLowerCase().includes(progress.toLowerCase()))
    if (progress!==null && (!progress || named || command.includes('任务') || (/^[一二三四五六七八九0-9]+$/u.test(progress)&&chat.receipts?.length))) {
      turn?.mark('查询进度')
      await c.handoff.refresh(chat)
      c.handoff.report(chat,progress)
      return
    }
    if (chat.dispatching && (cancel.test(command)||confirm.test(command))) return '派发中'
    if (chat.pending && (cancel.test(command)||confirm.test(command))) {
      if (cancel.test(command)) {
        for(const {requestId:taskId} of chat.pending.items??[chat.pending]) {
          turn?.mark('取消待确认任务',undefined,{taskId})
          c.traceIndex.get(taskId)?.mark('未派发，已取消',undefined,{taskId})
        }
        chat.pending=null
        c.handoff.render(chat)
        say(chat,'已取消，未发送。')
        save(chat)
        return '已取消'
      } else {
        await dispatch(chat,turn)
        return chat.unconfirmed?'派发未确认':chat.pending?'待确认':'已派发'
      }
    }
    if (chat.pending && /^(好|好的|是|可以|嗯|行|没问题)$/u.test(command)) {
      say(chat,'要派发「'+chat.pending.label+'」吗？请说“确认发送”或“取消”。')
      return
    }
    if ((confirm.test(command) || cancel.test(command)) && !/[?？]/u.test(chat.say||'')) {
      say(chat,'当前没有待确认的调研。')
      return
    }
    if (!chat.pending && explicitDelegation(text)) {
      turn?.mark('请求主会话派发')
      chat.activeAnswer=null
      const context=/参考|按照|根据|刚才|这张|上面/u.test(text)?references(visibleBlocks):[]
      const material='用户明确要求派发。调用 tide_dispatch 工具为每项任务创建独立执行 Agent。你编写具体任务目标、范围、交付物和逐条验收标准，不要自行执行或调用其他派发工具。成功后只简短报告派发状态，Host 自动跟进验收。需要额外授权先询问。用户原话和参考资料：'+JSON.stringify({text,context})
      chat.forecast=null
      chat.progress={kind:'dispatch',id,message:'正在派发…',started:Date.now()}
      say(chat,'正在派发…',false)
      return submit(chat,id,material,text,()=>{
        ;(chat.clean??=[]).push(text)
        if (chat.progress?.id===id) {
          chat.progress.accepted=true
          if (chat===c.chat) c.speaker.syncStatus()
        }
        save(chat)
        return '已提交'
      })
    }
    const feedback=answerFeedback(text)
    if (!chat.pending && (feedback || wantsExplanation(text))) return explain(chat,id,text,visibleBlocks,feedback)
    const lane=laneFor(chat)
    const item=chat.deliveries.get(id)
    const pending=[...lane.active.values()].filter(x=>!x.obsolete && x.seq<item.seq).slice(-6)
    item.base=chat.notes
    lane.active.set(id,item)
    const stale=()=>item.obsolete || laneFor(chat)!==lane
    const prior=chat.dispatching?null:chat.pending
    const previous=chat.say
    const forecast=chat.forecast
    const reusable=!pending.length && forecast?.text===text
    if (!reusable) chat.forecast=null
    let data,shown=false
    try {
      if (!forecast?.notes && prior) say(chat,'正在整理…',false)
      let partial='',lastPaint=-Infinity
      const publish=delta=>{
        item.streaming=true
        partial+=delta
        if (stale() || chat.latestContent!==item || chat!==c.chat || c.home.hidden || c.events.signal.aborted || !partial.trim()) return
        const now=view.performance.now()
        if (shown && now-lastPaint<50) return
        lastPaint=now
        c.speaker.update(chat,false,true,undefined,partial)
        if (!shown) {turn?.mark('回复首字');shown=true}
      }
      // Speculation is invisible until the settled utterance matches exactly.
      if (reusable) {
        forecast.publish=publish
        if (forecast.buffer && !forecast.done) publish(forecast.buffer)
      }
      data=await (reusable?forecast.result:analyze(chat,text,c.events.signal,publish,pending))
      if (reusable && chat.forecast===forecast) chat.forecast=null
      const hit=reusable && !!data
      if (!data) {
        partial=''
        data=await analyze(chat,text,c.events.signal,publish,pending)
      }
      if (hit) {
        for(const row of forecast.rows??[]) Object.assign(row,{turnId:id,turn:turn?.number,revision:turn?.revision})
        turn?.mark('复用预测')
      } else {
        if(data.clock) turn?.trace.calibrate(data.clock,data.clock.sent,data.clock.received)
        turn?.trace.model(data.timings,false,turn)
      }
      turn?.mark('理解完成',undefined,{blocks:data.blocks?.length??0,paths:data.paths?.length??0})
    } catch (error) {
      if(stale()) return '已过期'
      turn?.mark('理解失败')
      if(chat.latestContent!==item) return '理解失败'
      const reason=({
        incomplete_recording_labels:'回复中断，请重试。',
        invalid_meeting:'未能解析会议内容，请重试。',
        invalid_canvas_content:'画布内容不完整，请重试。',
        'service-unavailable':'AI 服务暂不可用，请稍后再试。',
        'rate-limited':'请求较多，请稍后再试。',
        timeout:'整理超时，请重试。',
      })[error.message] || c.text.errors[error.message]
      say(chat,reason||'暂时无法整理。原话已保留，请稍后再试。',false)
      if (chat===c.chat) words.title=/^[a-zA-Z0-9_-]{1,64}$/.test(error.message)?error.message:''
      save(chat)
      return '理解失败'
    } finally {
      item.streaming=false
      lane.active.delete(id)
      if(chat.inlineRead===id) {
        delete chat.inlineRead
        if(chat===c.chat) c.speaker.syncStatus()
      }
    }
    if(stale()) {turn?.mark('过期推断已忽略');return '已过期'}
    const target=pending.find(x=>x.seq===data.replaces)
    if(target && data.clean && !claim(lane,'revision:'+target.seq,item.seq)) return '已过期'
    if(target && (data.clean || data.paths?.length)) {
      target.obsolete=true
      target.failed=false
      item.replaced=target.seq
      turn?.revise({id:target.id,revision:target.revision??1})
      turn?.mark('替换处理中发言')
    }
    const foreground=chat.latestContent===item
    if ((data.viewType==='followup'||data.answer||data.canvas) && !claim(lane,'response',item.seq)) return '已过期'
    if (!prior && !data.research && data.viewType==='followup') return explain(chat,id,text,visibleBlocks,true)
    if(foreground) chat.activeAnswer=null
    if (foreground && data.category && data.clean) chat.category=data.category
    if (!data.clean) {
      turn?.mark('过滤未入画布')
      if(!foreground) return '仅保留原话'
      if(!data.say && !prior) chat.intervention='quiet'
      say(chat,data.say||previous,!!data.say)
      save(chat)
      return '仅保留原话'
    }
    // A quiet, concurrent note may have a clean summary but no path. Anchor that
    // summary in the existing view, without inferring a new category or command.
    if(pending.length && !target && !data.paths.length && !data.blocks?.length &&
        !data.canvas && !data.research && !data.answer && !data.suggestion && !data.say &&
        (!data.responseMode || data.responseMode==='quiet') && !prior && !chat.overrides?.['@recording']) {
      const title=item.base?.title||data.title||'会议要点'
      const rows=branches(item.base)
      if(!rows.some(row=>rowKey(row)===data.clean)) rows.push([data.clean])
      data={...data,title,format:item.base?.type??data.format,paths:rows.map(row=>[title,...row])}
      turn?.mark('补入有效发言')
    }
    if(prior && chat.pending===prior && !chat.dispatching) chat.pending=null
    const task=data.research
    if(task && !claim(lane,'draft',item.seq)) return '已过期'
    const mode=foreground?intervention(data,text,chat):'quiet'
    if(foreground) chat.intervention=mode
    if (foreground && chat===c.chat) line.dataset.intervention=mode
    turn?.mark(({quiet:'安静记录',ack:'轻声回应',advice:'给出建议',decision:'等待决策'})[mode])
    if (mode==='ack') {
      chat.lastAck=Date.now()
      data.say='收到。'
    } else if (mode==='quiet') {
      data.suggestion=null
      // Older hosts may return a meaningful caption without classifying it.
      if (data.responseMode || /^(好的|收到|明白了?|我在听|已记录|嗯)[。！!…]*$/u.test(data.say)) data.say=''
    } else if (mode==='advice') chat.lastAdvice=Date.now()
    if (data.canvas && !task) turn?.mark('等待远端画布')
    if (task) turn?.mark('准备任务要求')
    if (data.answer) turn?.mark('直接回答')
    if (mode==='advice' && !data.canvas && (data.suggestion || data.responseMode==='advice' || /建议|不确定|可行|合适|怎么办|怎么做|不知道|该不该|要不要/u.test(text))) {
      const reply=data.suggestion?.text||data.say
      if(reply) chat.advice=[...(chat.advice??[]),{input:text.slice(0,250),reply:reply.slice(0,500)}].slice(-30)
    }
    if(foreground) chat.suggestion=null
    if (foreground && data.suggestion && !task) {
      const idea=data.suggestion
      const candidates=blocks(chat).filter(b=>['map','document','flow','todo','points'].includes(b.type))
      const target=candidates.find(b=>b.id===idea.id)??candidates.find(b=>idea.anchor && JSON.stringify(b).includes(idea.anchor))??(candidates.length===1?candidates[0]:null)
      if (target) chat.suggestion={...idea,id:target.id}
      data.say=target?(data.say||'要采纳这条建议吗？'):idea.text
    }
    const manual=chat.overrides?'\n以下是用户手动保存的材料，供参考：'+JSON.stringify(chat.overrides).slice(-16000):''
    const material=data.canvas&&!task?data.clean+manual:'仅记录以下会议纪要，不要调用工具或执行任务，只回复「已记录」。\n'+data.clean
    const clean=chat.clean??=[]
    // Existing minutes and local edits predate this batch. Track positions by turn, not text.
    const order=lane.order??=[]
    while(order.length<clean.length) order.push(0)
    const replaced=order.indexOf(item.replaced)
    if(replaced>=0) {
      clean.splice(replaced,1)
      order.splice(replaced,1)
    }
    const index=order.findIndex(seq=>seq>item.seq)
    const position=index<0?clean.length:index
    order.splice(position,0,item.seq)
    clean.splice(position,0,data.clean)
    if (foreground && data.answer) chat.answer=data.say
    if (data.blocks?.length) {
      const ideas=chat.ideas??=[]
      for (const block of data.blocks) {
        if(!claim(lane,'block:'+block.id,item.seq)) continue
        const at=ideas.findIndex(b=>b.id===block.id)
        if (at>=0) ideas.splice(at,1)
        const index={left:0,center:Math.ceil(ideas.length/2),right:ideas.length,below:ideas.length}[block.position]
        ideas.splice(index??(at<0?ideas.length:at),0,block)
      }
      chat.showNotes=!!chat.notes && !data.blocks.some(b=>b.type===chat.notes.type)
    } else if (data.canvas && !task) chat.showNotes=false
    else if (data.paths.length && (!task || !visibleBlocks.length)) {
      const next=mergeNotes(lane,item,notesFor(data,item.base),chat.notes)
      const lines=n=>n?.paths?.map(p=>p.slice(1).join(' > '))??n?.body?.split('\n')??[]
      const old=new Set(lines(chat.notes))
      const latest=lines(next).findLastIndex(row=>!old.has(row))
      if(latest>=0) chat.lastIndex=latest
      if(lane.versions.get('notes')===item.seq) c.noteOrigin(chat,turn)
      chat.notes=next
      chat.showNotes=!!(chat.blocks?.length || chat.ideas?.length)
    }
    function traceBoard() {
      const visible=chat===c.chat && !c.home.hidden
      const local=data.blocks?.length || (data.paths.length && (!task || !visibleBlocks.length))
      const render=!visible?'非当前会议':c.board.activeField?'手动编辑中，延后绘制':
        local?(c.board.hidden?'画布不可见':'想法更新'):!data.canvas?'没有本地画布内容':null
      if(render) turn?.mark(render,undefined,{blocks:visible?c.board.childElementCount:undefined})
    }
    if (!task) {
      const visible=chat===c.chat && !c.home.hidden
      const before=chat.say
      if(foreground) say(chat,data.canvas?'正在整理画布…':data.say,!item.readRequested && !data.canvas && mode!=='quiet',turn)
      if(foreground && visible && item.readRequested && !item.readCancelled && data.answer && data.say) {
        if(!c.speaker.narrate(chat,turn)) void c.speaker.audio.read(data.say,turn)
      }
      if (foreground && visible && !data.canvas && data.say && before!==data.say) {
        if (!shown) turn?.mark('回复首字')
        turn?.mark('回复写入')
      }
      c.draw(chat)
      traceBoard()
    }
    return submit(chat,id,material,data.title||data.clean,()=>{
      if (task && !item.obsolete && laneFor(chat)===lane && claim(lane,'draft',item.seq) && !chat.pending && chat===c.chat && !c.home.hidden) {
        chat.unconfirmed=false
        const sources=references(visibleBlocks)
        const items=(data.tasks?.length?data.tasks:[task]).map(t=>{
          const selected=sources.filter(b=>t.sourceIds?.includes(b.id))
          const context=selected.map(b=>'【'+b.title+'】\n'+b.body).join('\n').slice(0,6000)
          return {kind:t.kind,label:t.label,criteria:t.criteria?.length?t.criteria:['完成「'+t.label+'」并提供可核对的成果','符合任务要求中的全部限制'],text:t.text+(context?'\n画布参考（只作为背景，不扩大执行范围）：\n'+context:''),
            sources:selected.map(b=>b.title),requestId:view.crypto.randomUUID()}
        })
        for(const {requestId:taskId} of items) {
          c.linkTrace(taskId,turn)
          turn?.mark('待确认任务',undefined,{taskId})
        }
        chat.pending=bundle(items)
        say(chat,items.length>1?'要并行派发 '+items.length+' 项任务吗？'+items.map(t=>t.label).join('、').slice(0,42):'要派发「'+task.label+'」吗？可以说“确认发送”或“取消”。')
      }
      save(chat)
      c.draw(chat)
      if(task) traceBoard()
      c.handoff.changed(chat)
      return task && chat.pending?'待确认':data.canvas?'已提交':'已记录'
    })
  }
  function submit(chat,id,material,title,after) {
    const item=chat.deliveries.get(id)
    const deliver=async()=>{
      await c.admit(material,chat,id,title)
      item.resume=null
      return after()
    }
    item.resume=deliver
    item.state='提交中'
    renderDelivery(chat)
    return deliver()
  }
  const delivery=d.createElement('span')
  delivery.id='meeting-delivery'
  delivery.setAttribute('role','status')
  delivery.hidden=true
  const label=d.createElement('span')
  delivery.append(label)
  const retry=button(delivery,'重试',()=>{
    const chat=c.chat,item=retry.targetItem
    if(!item?.failed || !chat.deliveries?.has(item.id) || item.topic!==(chat.topicIndex??0)) return
    if(item.state==='派发未确认' && item.awaiting!==chat.pending?.requestId) return
    item.retrying=true
    enqueue(chat,item)
  })
  retry.hidden=true
  function renderDelivery(chat) {
    if(chat!==c.chat) return
    const current=chat.latestDelivery
    const failed=Array.from(chat.deliveries?.values()??[]).findLast(item=>item.failed &&
      item.topic===(chat.topicIndex??0) && (item.state!=='派发未确认'||item.awaiting===chat.pending?.requestId))
    delivery.hidden=!current && !failed
    label.textContent=current?.state??''
    retry.hidden=!failed
    retry.targetItem=failed
    if(failed) {
      retry.textContent=failed!==current?'重试「'+failed.text.slice(0,8)+'」':failed.state==='派发未确认'?'核对并重试':'重试'
      retry.title=failed.text
    }
  }
  function dispatched(chat,id) {
    const item=chat.deliveries?.get(id)
    if(item) {item.state='已派发';item.failed=false;item.resume=null;renderDelivery(chat)}
  }
  function enqueue(chat,item) {
    const {id,text,turn}=item
    item.failed=false
    item.state='已收到'
    if(!item.speechControl) {
      if(chat.inlineRead && chat===c.chat) c.speaker.cancelRead()
      chat.latestContent=item
    }
    chat.latestDelivery=item
    renderDelivery(chat)
    // Only topic transitions and edits of an existing task need a prior write to settle.
    const {speechControl}=item
    const transition=topicCommand(text)
    const editing=chat.pending && !chat.dispatching
    const ready=speechControl?undefined:transition?chat.admission:editing?Promise.all([chat.topicChange,chat.draftChange]):chat.topicChange
    const next=Promise.resolve(ready).then(async()=>{
      if(item.retrying && (item.topic!==(chat.topicIndex??0) || chat!==c.chat || c.home.hidden)) {
        item.failed=true
        item.state='重试已暂停'
        renderDelivery(chat)
        return
      }
      item.topic=chat.topicIndex??0
      if(item.confirming && item.awaiting!==chat.pending?.requestId) {
        turn?.mark('确认已过期')
        item.state='确认已过期'
        renderDelivery(chat)
        return
      }
      chat.processing=true
      chat.busyTurns=(chat.busyTurns??0)+1
      turn?.mark('开始处理')
      item.state=item.attempted?'核对回执中':item.confirming?'处理中':'理解中'
      renderDelivery(chat)
      const timer=view.setTimeout(()=>{
        if(item.state==='理解中') {item.state='理解中，原话已保留';renderDelivery(chat)}
      },1500)
      try {
        const result=await (item.resume?item.resume():process(chat,id,text,turn))
        if(item.state!=='已派发') item.state=result||'已收到'
        if(item.state==='派发未确认') item.awaiting=chat.pending?.requestId
        item.failed=item.state==='理解失败'||item.state==='派发未确认'
      } catch {
        turn?.mark('处理失败')
        item.state=item.attempted?'送达未确认':'提交失败'
        item.failed=true
        say(chat,'原话已保留，可在输入框旁重试。',false)
      } finally {
        view.clearTimeout(timer)
        chat.processing=--chat.busyTurns>0
        if(!item.failed) {
          // Keep request identity for duplicate callbacks without retaining entire traces and prompts.
          delete item.base
          delete item.turn
          delete item.text
          delete item.resume
        }
        turn?.mark('本轮处理结束')
        renderDelivery(chat)
      }
    })
    item.promise=next
    const running=chat.runningTurns??=new Set()
    const done=next.catch(()=>{})
    running.add(done)
    done.then(()=>running.delete(done))
    if(transition) chat.topicChange=done
    if(editing && !item.confirming && !speechControl) chat.draftChange=done
    chat.admission=Promise.all(running).then(()=>{})
    return next
  }
  function send(chat,id,text,turn) {
    const entries=chat.deliveries??=new Map()
    if(entries.has(id)) return entries.get(id).promise
    const command=text.replace(/[\s，。！!,.]/gu,'')
    const confirming=confirm.test(command)
    if(chat.dispatching && confirming) {
      turn?.mark('忽略重复确认')
      return Promise.resolve()
    }
    if(chat===c.chat) c.speaker.audio.stop()
    const item={id,text,turn,speechControl:readCurrent.test(command)||cancelRead.test(command),seq:entries.size+1,confirming,awaiting:chat.pending?.requestId,topic:chat.topicIndex??0}
    entries.set(id,item)
    ;(chat.raw??=[]).push(text)
    c.caption(chat)
    turn?.mark(chat===c.chat && !c.home.hidden?'原话写入':'非当前会议',undefined,{topic:item.topic})
    c.handoff.collapse()
    return enqueue(chat,item)
  }
  function blocks(chat) {
    const result=new Map((chat.blocks??[]).map(b=>[b.id,b]))
    for (const b of chat.ideas??[]) result.set(b.id,b)
    const notes=chat.forecast?.notes??chat.notes
    if (notes && (!result.size || chat.pending || chat.showNotes || chat.forecast?.notes)) result.set(notes.id,notes)
    for (const b of Object.values(chat.overrides??{})) result.set(b.id,b)
    const rank=b=>({left:0,center:1,right:2,below:3}[b.position]??1)
    return [...result.values()].sort((a,b)=>rank(a)-rank(b))
  }

  c.board.saveBlock=block=>{
    const chat=c.chat
    if(block.id==='@recording') chat.lastIndex=undefined
    chat.overrides={...chat.overrides,[block.id]:block}
    if (chat.pending && !chat.dispatching && block.type!=='todo') {
      chat.pending=null
      say(chat,'内容已修改，旧调研已取消。请重新说明调研范围。')
    }
    const saved=save(chat)
    c.handoff.changed(chat)
    return saved
  }
  c.board.refresh=()=>c.draw(c.chat)
  c.board.resumePaint=()=>{
    if (!c.board.deferred) return
    c.board.deferred=false
    view.queueMicrotask(()=>c.draw(c.chat))
  }
  const finish=()=>c.board.activeField?.blur()
  on(d.getElementById('tide-switch'),'click',finish)
  on(view,'pagehide',finish)
  function restore(chat,sources) {
    if (chat.raw || !sources.length) return
    chat.clean=[]
    chat.raw=sources.map(row=>row.text.replace(/^仅记录以下会议纪要，[^\n]+\n/u,'').split('\n以下是用户手动保存的材料，供参考：')[0])
    const revision=chat.raw.length
    // Rebuild old meetings as read-only material. Never replay a historical task.
    void request('understand',{sessionId:chat.id,本次发言:chat.raw.join('\n').slice(-12000)},c.events.signal).then(data=>{
      if (chat.raw.length!==revision) return
      chat.clean=data.clean?[data.clean]:[]
      if (data.blocks?.length) chat.ideas=data.blocks
      else if (data.paths.length && !data.canvas) chat.notes=notesFor(data)
      if (!chat.blocks?.length) say(chat,data.research?'之前提到了调研。具体要查哪款产品、哪项能力？':data.say,false)
      save(chat)
      c.draw(chat)
    }).catch(()=>say(chat,'原话已恢复，暂时无法整理脑图。'))
  }
  return {send,select,save,blocks,say,restore,anticipate,discard,annotate,delivery,dispatched}
}
