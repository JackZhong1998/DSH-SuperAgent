import { creatorScenario, parseQueries, runQueries } from './tide-evaluation.js'
import { showMaterials } from './tide-materials.js'
import { buildView, states } from './tide-work.js'

// A separate page in the same document keeps the microphone and the live desk mounted.
const paths = {
  history:'M3 5v5h5 M3.6 9a9 9 0 1 1 .3 7 M12 7v5l3 2',
  back:'M14.5 5 7.5 12l7 7', next:'m9 6 6 6-6 6',
  search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15.5 15.5 21 21',
  voice:'M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4',
  text:'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
  task:'M8 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 3h8v4H8zM8 14l2.5 2.5L16 11',
  play:'M8 5v14l11-7Z', pause:'M8 6v12M16 6v12',
  trace:'M5 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5ZM5 8v8m0 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5ZM19 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5ZM19 8v1q0 4-4 4h-5q-5 0-5 3',
  check:'m5 12 4 4L19 6', cross:'m6 6 12 12M18 6 6 18', dot:'M8 12h8',
}
function el(parent,tag,cls='',text='') {
  const node=parent.ownerDocument.createElement(tag)
  node.className=cls
  node.textContent=text
  parent.append(node)
  return node
}
function icon(parent,name,size=18) {
  const svg=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg')
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:size,height:size,stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round',fill:name==='play'?'currentColor':'none','aria-hidden':true})) svg.setAttribute(key,value)
  const path=svg.ownerDocument.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[name])
  svg.append(path)
  parent.prepend(svg)
}
function button(parent,label,fn,cls='',symbol) {
  const b=el(parent,'button',cls,label)
  b.type='button'
  b.onclick=fn
  if (symbol) icon(b,symbol)
  return b
}
const clock=ms=>new Date(ms).toLocaleTimeString('zh-CN',{hour12:false})
const date=ms=>new Date(ms).toLocaleDateString('zh-CN',{dateStyle:'long'})
function day(ms) {
  const yesterday=new Date()
  yesterday.setDate(yesterday.getDate()-1)
  return date(ms)===date(Date.now())?'今天':date(ms)===date(yesterday)?'昨天':date(ms)
}
function duration(ms) {
  const seconds=Math.floor(ms/1000)
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
}
const roles={product:'插件运行',report:'主汇报',execute:'执行',audit:'审核','task-report':'任务汇报',overview:'综合汇报',queue:'调度'}
const stages={start:'开始',end:'已返回',failed:'失败',cancelled:'已取消',status:'状态更新'}
function entry(data,task) {
  const title=task?data.task.title:data.board?.title || data.text?.slice(0,60) || data.materials?.[0]?.name || '未命名输入'
  const when=task?data.updated:data.time
  const kind=task?'task':data.segments?.length || data.live || data.partial?'voice':'text'
  const label=task?states[data.state]:data.live?'收音中':data.partial?'中断保留':kind==='voice'?'语音输入':'输入记录'
  const content=task?[data.task.source,data.task.brief,data.status,data.brief?.headline,...(data.brief?.highlights??[]),data.result?.title]:
    [data.text,data.displayText,data.board?.paragraph,...(data.board?.points??[]).flatMap(p=>[p.lead,p.text]),...(data.answers??[]).flatMap(a=>[a.ask,a.answer]),data.board?.dialogue?.advice]
  const result=task?data.result:data.board
  for (const b of result?.blocks??result?.answer?.sections??[]) content.push(b.heading,b.body,b.script,...(b.items??[]))
  for (const file of (task?data.task:data).materials??[]) content.push(file.name)
  return {data,id:data.id,project:data.task?.project??data.project??'inbox',task,title,when,kind,label,
    search:[title,label,date(when),...content].join(' ').toLowerCase()}
}
// Role instructions are part of the user message. Keep them separate from the runtime system prompt.
function inspectCall(parent,event,data) {
  const {metadata:m={},events=[]}=data
  const start=events.find(e=>e.stage==='start')
  const end=events.find(e=>['end','failed','cancelled'].includes(e.stage))
  const section=title=>{
    const group=el(parent,'section')
    el(group,'h3','',title)
    return group
  }
  const field=(root,title,value)=>{
    const line=el(root,'div','ar-stat')
    el(line,'span','',title)
    el(line,'b','',String(value??'未记录'))
  }
  const block=(root,title,value,expanded=false)=>{
    const panel=el(root,'details','ar-payload')
    el(panel,'summary','',title)
    el(panel,'pre','',typeof value==='string'?value:JSON.stringify(value,null,2))
    panel.open=expanded
  }
  let query=data.input,context,instructions
  const split=data.input?.lastIndexOf('\n')??-1
  if (split>=0) {
    try {
      const payload=JSON.parse(data.input.slice(split+1))
      const key={report:'text',product:'input',overview:'question'}[event.role]??'task'
      if (payload && typeof payload==='object') {
        instructions=data.input.slice(0,split)
        query=payload[key]??payload
        if (payload[key]!=null) {
          context={...payload}
          delete context[key]
        }
      }
    } catch (error) { /* Legacy free-form messages remain visible verbatim. */ }
  }
  const input=section('输入')
  if (event.parent) field(input,'上游会话',event.parent)
  el(input,'pre','',typeof query==='object'?JSON.stringify(query,null,2):query??'未记录')
  if (m.images) field(input,'图片附件',m.images)
  const ctx=section('上下文')
  field(ctx,'模型',[m.provider,m.model??event.model].filter(Boolean).join(' / ')||undefined)
  if (m.effort||event.reasoningEffort) field(ctx,'推理强度',m.effort??event.reasoningEffort)
  field(ctx,'可用工具',m.tools?m.tools.join('、')||'无':undefined)
  block(ctx,'系统提示词',m.system?.filter(Boolean).join('\n\n')||'未记录')
  if (instructions) block(ctx,'角色指令',instructions)
  if (m.developer?.length) block(ctx,'开发者消息',m.developer)
  block(ctx,'嵌入的上下文',context??'未单独记录')
  for (const injected of m.injected??[]) block(ctx,'运行时注入 · '+injected.source,injected.text)
  const process=section('执行过程和最终输出')
  field(process,'调用状态',stages[end?.stage??event.stage])
  if (m.errorCode) field(process,'错误码',m.errorCode)
  for (const step of end?.steps??[]) {
    const line=el(process,'div','ar-step')
    el(line,'time','',step.time?clock(step.time):'')
    el(line,'span','',[step.type,step.name,step.reason].filter(Boolean).join(' · '))
  }
  let output=data.output
  if (output) {
    try { output=JSON.parse(output) }
    catch (error) { /* A text response has no JSON structure. */ }
  }
  if (data.result!==undefined) block(process,'最终输出',data.result,true)
  block(process,'模型原始输出',output??'暂无返回',data.result===undefined)
  const perf=section('性能')
  field(perf,'调用耗时',start&&end?(end.time-start.time)+' ms':undefined)
  field(perf,'首个 Token 耗时',Number.isFinite(m.firstToken) && m.firstToken>=m.stepStart?(m.firstToken-m.stepStart)+' ms':undefined)
  const usage=m.usage??[]
  const messages=end?.steps?.filter(s=>s.type==='assistant/message').length
  for (const [key,label] of [['inputTokens','输入 Token'],['outputTokens','输出 Token'],['cacheReadTokens','缓存命中 Token'],['cacheWriteTokens','缓存写入 Token'],['reasoningTokens','推理 Token']]) {
    const complete=usage.length && usage.length===messages && usage.every(u=>Number.isFinite(u[key]))
    if (complete || ['inputTokens','outputTokens'].includes(key)) field(perf,label,complete?usage.reduce((sum,u)=>sum+u[key],0):undefined)
  }
}

function attachInspection(card,container,event,readDetail) {
  if (!event.sessionId || !event.project?.startsWith('eval-')) return
  const panel=el(container,'div','ar-inspection')
  card.ontoggle=async()=>{
    if (!card.open || panel.childElementCount) return
    panel.textContent='读取中…'
    try {
      const data=await readDetail(event)
      panel.replaceChildren()
      inspectCall(panel,event,data)
    } catch (error) { panel.textContent='读取失败，收起后重新展开可重试。' }
  }
}

// Only explicit parent sessions form edges. Concurrent siblings share a branch.
function flow(parent,rows,pause,readDetail) {
  const nodes=new Map()
  for (const e of rows) {
    if (!e.sessionId) continue
    if (!nodes.has(e.sessionId)) nodes.set(e.sessionId,{first:e,children:[]})
    nodes.get(e.sessionId).last=e
  }
  const roots=[]
  for (const node of nodes.values()) {
    const upstream=nodes.get(node.first.parent)
    if (upstream && upstream.first.seq<node.first.seq) upstream.children.push(node)
    else roots.push(node)
  }
  if (!roots.length) el(parent,'p','','还没有可关联的 Agent 调用，请查看时间线。')
  function branch(container,node) {
    const {first,last,children}=node
    const li=el(container,'li')
    const card=el(li,'details')
    const head=el(card,'summary')
    head.onclick=pause
    el(head,'b','',roles[first.role]??first.role)
    el(head,'span','',last.stage==='start'?'已开始':stages[last.stage]??last.stage)
    el(head,'small','',[first.model,clock(first.time),first.stage==='start'&&last!==first&&((last.time-first.time)/1000).toFixed(2)+' s'].filter(Boolean).join(' · '))
    if (first.project?.startsWith('eval-')) attachInspection(card,card,first,readDetail)
    else {
      el(card,'p','','会话　'+first.sessionId)
      if (first.parent) el(card,'p','','上游　'+first.parent)
      for (const event of rows.filter(e=>e.parent===first.sessionId && e.summary)) el(card,'p','',event.summary)
      for (const step of last.steps??[]) el(card,'small','',step.type)
    }
    if (children.length) {
      const list=el(li,'ul')
      for (const child of children) branch(list,child)
    }
  }
  const tree=el(parent,'ul','ar-flow')
  for (const node of roots) branch(tree,node)
}

export class TideArchive {
  constructor(c,header) {
    this.c=c
    this.view=c.document.defaultView
    this.trigger=button(header,'',()=>this.open(),'tide-archive-trigger')
    this.trigger.title='历史记录'
    this.trigger.setAttribute('aria-label',this.trigger.title)
    icon(this.trigger,'history',21)
    const page=this.page=el(c.home,'section','tide-archive')
    page.setAttribute('aria-label','历史记录')
    page.hidden=true
    button(page,'收音中 · 结束录音',()=>c.finishVoice(),'ar-recording')
    const sidebar=el(page,'aside','ar-sidebar')
    this.back=button(sidebar,'返回潮汐',()=>this.close(),'ar-back','back')
    const mast=el(sidebar,'div','ar-mast')
    el(mast,'h1','','历史记录')
    button(mast,'全部轨迹',()=>{page.setAttribute('data-reading','');void this.trace(true)},'ar-mobile')
    const field=el(sidebar,'label','ar-search')
    icon(field,'search',17)
    this.search=el(field,'input')
    this.search.type='search'
    this.search.placeholder='搜索输入、任务和成果'
    this.search.setAttribute('aria-label',this.search.placeholder)
    this.search.oninput=()=>this.filter()
    const tabs=el(sidebar,'div','ar-tabs')
    this.tabs=['all','inputs','tasks'].map((key,i)=>button(tabs,['全部','输入','任务'][i],()=>{
      this.tab=key
      this.filter()
    }))
    this.list=el(sidebar,'div','ar-list')
    const right=el(page,'section','ar-reader')
    const bar=el(right,'div','ar-bar')
    button(bar,'记录',()=>this.toList(),'ar-mobile','back')
    this.contentButton=button(bar,'记录详情',()=>this.detail())
    this.traceButton=button(bar,'执行轨迹',()=>this.trace())
    this.batch={cases:[],rows:[],source:'',shared:false}
    this.evalButton=button(bar,'批量评测',()=>this.evaluation())
    this.body=el(right,'div','ar-scroll')
    this.onKey=e=>{
      if (page.hidden || c.home.hidden) return
      if (e.key==='Escape') {
        e.preventDefault()
        if (this.search.value && e.target===this.search) { this.search.value='';this.filter() }
        else if (this.isNarrow() && page.hasAttribute('data-reading')) this.toList()
        else this.close()
      }
    }
    c.document.addEventListener('keydown',this.onKey)
  }
  isNarrow() { return this.view.matchMedia?.('(max-width: 720px)').matches }
  toList() {
    this.page.removeAttribute('data-reading')
    this.detail()
    this.list.querySelector('[aria-current=true]')?.focus()
  }
  stop() {
    this.view.clearInterval(this.playTimer)
    this.view.clearTimeout(this.traceTimer)
    this.release?.()
    this.release=undefined
  }
  close() {
    if (this.page.hidden) return
    this.load=undefined
    this.paintBatch=()=>{}
    this.stop()
    this.page.hidden=true
    this.c.home.removeAttribute('data-archive')
    this.body.replaceChildren()
    this.list.replaceChildren()
    this.entries=[]
    this.current=undefined
    this.trigger.focus()
  }
  dispose() {
    this.batch.stop=true
    this.close()
    this.c.document.removeEventListener('keydown',this.onKey)
    this.page.remove()
    this.trigger.remove()
  }
  async open(tab='all',id) {
    const token=this.load={}
    this.c.stopSpeech()
    this.stop()
    this.page.hidden=false
    this.c.home.setAttribute('data-archive','')
    this.page.toggleAttribute('data-reading',!!id || !this.isNarrow())
    this.back.focus()
    this.search.value=''
    this.tab=tab
    this.current=undefined
    this.entries=[]
    this.body.replaceChildren()
    this.list.textContent='正在读取…'
    try {
      await this.c.saving
      const result=await this.c.request('history',{all:true})
      if (token!==this.load) return
      const records=result.records??result
      const jobs=result.jobs??this.c.jobs.jobs
      this.entries=[...records.map(r=>entry(r,false)),...jobs.map(j=>entry(j,true))].sort((a,b)=>b.when-a.when)
      this.filter(id)
    } catch {
      if (token!==this.load) return
      this.list.textContent='历史记录读取失败'
      button(this.list,'重试',()=>this.open(tab,id),'ar-link')
    }
  }
  filter(id,quote) {
    const term=this.search.value.trim().toLowerCase()
    this.tabs.forEach((b,i)=>b.setAttribute('aria-pressed',this.tab===['all','inputs','tasks'][i]))
    this.rows=this.entries.filter(item=>(this.tab==='all' || item.task===(this.tab==='tasks')) && item.search.includes(term))
    this.current=this.rows.find(item=>item.id===(id??this.current?.id))??this.rows[0]
    this.limit=Math.max(50,this.rows.indexOf(this.current)+1)
    this.drawList()
    this.list.scrollTop=0
    this.detail(quote??term)
    if (id) this.focusItem()
  }
  drawList() {
    this.list.replaceChildren()
    let label
    for (const item of this.rows.slice(0,this.limit)) {
      if (day(item.when)!==label) el(this.list,'h3','',label=day(item.when))
      const row=button(this.list,'',()=>this.select(item),'ar-row')
      row.setAttribute('aria-current',this.current===item)
      icon(row,item.kind,19)
      const line=el(row,'span')
      el(line,'b','',item.title)
      const extra=item.data.segments?.length?' · '+duration(item.data.segments.at(-1).ms):''
      el(line,'small','',clock(item.when).slice(0,5)+'　'+item.label+extra)
    }
    if (this.rows.length>this.limit) button(this.list,'显示更多',()=>{this.limit+=50; this.drawList()},'ar-link')
    if (!this.rows.length) el(this.list,'p','ar-muted',this.search.value?'没有匹配的记录':this.tab==='tasks'?'暂无任务':'暂无记录')
  }
  focusItem() { this.list.querySelector('[aria-current=true]')?.scrollIntoView?.({block:'nearest'}) }
  select(item,quote) {
    if (!item) return
    this.page.setAttribute('data-reading','')
    this.current=item
    if (!this.rows.includes(item)) { this.tab='all';this.search.value='';this.filter(item.id,quote); return }
    this.limit=Math.max(this.limit,this.rows.indexOf(item)+1)
    this.drawList()
    this.focusItem()
    this.detail(quote??this.search.value)
  }
  reader(trace=false) {
    this.stop()
    this.paintBatch=()=>{}
    this.body.replaceChildren()
    this.body.scrollTop=0
    this.evalButton.setAttribute('aria-pressed','false')
    this.contentButton.setAttribute('aria-pressed',!trace)
    this.traceButton.setAttribute('aria-pressed',trace)
    return el(this.body,'article','ar-article')
  }
  empty(parent,title,copy,symbol='history') {
    const empty=el(parent,'div','ar-empty')
    icon(empty,symbol,39)
    el(empty,'h2','',title)
    el(empty,'p','',copy)
  }
  detail(quote='') {
    const item=this.current, box=this.reader()
    if (!item) {
      this.empty(box,this.search.value?'没有找到相关记录':'还没有记录',this.search.value?'试试其他关键词，或切换到全部记录。':'回到潮汐，直接说出你的想法。每次输入和任务都会保存在这里。')
      return
    }
    const data=item.data
    el(box,'small','ar-meta',date(item.when)+'　'+clock(item.when)+'　·　'+item.label)
    el(box,'h1','',item.title)
    if (item.task) this.task(box,item)
    else this.input(box,item,quote)
    showMaterials(box,item.task?data.task.materials:data.materials)
    const linked=this.entries.filter(x=>x.task!==item.task && (item.task?
      x.id===data.session || x.data.focusId===item.id : x.data.session===item.id || x.id===data.focusId))
    if (linked.length) {
      el(box,'h2','',item.task?'关联输入':'关联任务')
      for (const x of linked) {
        const link=button(box,'',()=>this.select(x,item.task && data.session===x.id?data.task.source:''),'ar-relation')
        icon(link,x.kind)
        el(link,'span','',x.title)
        el(link,'small','',item.task?(data.session===x.id?'最初委派':'后续补充'):x.label)
        icon(el(link,'i'),'next',16)
      }
    }
  }
  player(parent,items,index,update,interrupt=()=>{}) {
    const bar=el(parent,'div','ar-player')
    const play=button(bar,'',()=>{
      if (playing) return pause()
      interrupt()
      playing=true
      setIcon()
      if (+range.value===items.length-1) range.value=0
      emit()
      this.playTimer=this.view.setInterval(()=>{
        if (+range.value>=items.length-1) {pause();return}
        range.stepUp()
        emit()
      },1500)
    })
    const range=el(bar,'input')
    Object.assign(range,{type:'range',min:0,max:items.length-1,value:index})
    range.setAttribute('aria-label','回放位置')
    const label=el(bar,'span')
    let playing=false
    function setIcon() {
      play.replaceChildren()
      icon(play,playing?'pause':'play',16)
      play.setAttribute('aria-label',playing?'暂停回放':'开始回放')
    }
    setIcon()
    play.disabled=range.disabled=items.length===1
    const pause=()=>{this.view.clearInterval(this.playTimer);playing=false;setIcon()}
    const emit=()=>{
      const i=Number(range.value)
      range.style.setProperty('--progress',(100*i/Math.max(1,items.length-1))+'%')
      label.textContent=update(items[i],i)
    }
    range.oninput=()=>{interrupt();pause();emit()}
    emit()
  }
  input(box,item,quote) {
    const r=item.data, segments=r.segments??[]
    const text=r.text??''
    if (segments.length) {
      const player=el(box,'section','ar-replay')
      const caption=el(player,'div','ar-caption')
      el(caption,'b','','文字回放')
      const progress=el(caption,'small')
      const excerpt=el(player,'p','ar-excerpt')
      const files=el(player,'div','ar-segment-files')
      const snapshot=el(player,'div','ar-snapshot')
      let frames,offset
      const show=()=>{
        const expanded=snapshot.querySelector('details')?.open??false
        snapshot.replaceChildren()
        const board=frames?.findLast(f=>f.offset<=offset)?.board
        if (!board?.points.length) return
        const group=el(snapshot,'details')
        group.open=expanded
        if (board.format==='text' && board.paragraph) {
          el(group,'summary','','当时的正文')
          el(group,'p','ar-text',board.paragraph)
          return
        }
        el(group,'summary','','当时的要点 · '+board.points.length)
        for (const p of board.points) el(group,'p','',[p.lead,p.text].filter(Boolean).join('　'))
      }
      const start=quote?text.toLowerCase().indexOf(quote.toLowerCase()):0
      this.player(player,segments,Math.max(0,segments.findIndex(s=>s.end>start)),(s,i)=>{
        progress.textContent='第 '+(i+1)+' / '+segments.length+' 段'
        excerpt.textContent=text.slice(segments[i-1]?.end??0,s.end)
        excerpt.scrollTop=0
        files.replaceChildren()
        const previous=segments[i-1]?.ms ?? -1
        for(const x of r.materials??[]) {
          if(x.ms>previous && (x.ms<=s.ms || i===segments.length-1)) {
            const row=el(files,'small','',duration(x.ms)+' · '+x.kind+' · '+x.name)
            row.title=x.path || x.url || x.name
          }
        }
        offset=s.end
        show()
        return duration(s.ms)+' / '+duration(segments.at(-1).ms)
      })
      void this.api('timeline',{project:item.project,recording:item.id}).then(rows=>{ frames=rows; show() }).catch(()=>{})
    }
    const board=r.board
    if (board?.format==='text' && board.paragraph) {
      el(box,'h2','','正文')
      el(box,'p','ar-text',board.paragraph)
    } else if (board?.points?.length) {
      el(box,'h2','','要点')
      for (const p of board.points) {
        const row=el(box,'div','ar-point')
        el(row,'b','',p.lead)
        if (p.text) el(row,'span','',p.text)
      }
    }
    if ((text || r.displayText) && item.title!==(r.displayText||text)) {
      el(box,'h2','','输入原文')
      el(box,'p','ar-text',r.displayText||text)
    }
    if (board?.dialogue?.advice) {el(box,'h2','','建议'); el(box,'p','',board.dialogue.advice)}
    for (const a of r.answers??[]) { el(box,'h2','',a.ask); el(box,'p','',a.answer) }
    for (const s of board?.answer?.sections??[]) { el(box,'h2','',s.heading); el(box,'p','',s.body) }
  }
  api(action,data) { return this.c.request('desk',{action,...data}) }
  task(box,item) {
    const j=item.data
    if (j.brief) {
      el(box,'p','ar-summary',j.brief.headline)
      for (const p of j.brief.highlights??[]) el(box,'div','ar-point',p)
      if (j.brief.next) {el(box,'h2','','下一步');el(box,'p','',j.brief.next)}
    } else if (j.status) el(box,'p','',j.status)
    if (j.task.source) {el(box,'h2','','委派原文');el(box,'p','ar-text',j.task.source)}
    const actions=el(box,'div','ar-actions')
    if (this.c.desk && item.project===this.c.desk.project) button(actions,'打开当前任务',()=>{
      this.close()
      const job=this.c.jobs.jobs.find(x=>x.id===j.id)??j
      this.c.desk.open(job)
      if (job.result) this.c.desk.archiveOrigin={tab:this.tab,id:item.id}
    },'ar-primary')
    for (let v=j.version;v>0;v--) button(actions,'查看版本 '+v,()=>this.version(item,v),'ar-link')
  }
  async version(item,v) {
    const box=this.reader()
    button(box,item.evaluation?'返回批量评测':'返回任务记录',()=>item.evaluation?this.evaluation():this.detail(),'ar-link','back')
    try {
      const j=await this.api('version',{id:item.id,project:item.project,version:v})
      if (!box.isConnected) return
      el(box,'h1','',j.result.title)
      el(box,'small','ar-meta','版本 '+v+' · 只读　'+(j.status||states[j.state]))
      if (j.result.answer) for (const section of j.result.answer.sections) {
        el(box,'h2','',section.heading)
        el(box,'p','',section.body)
      } else {
        const shadow=el(box,'div','ar-version').attachShadow({mode:'open'})
        const output=buildView(this.c.document,{...j.result,plugin:undefined})
        el(shadow,'style','',output.styles)
        output.root.querySelectorAll('button,input,textarea').forEach(node=>{node.disabled=true})
        shadow.append(output.root)
        this.release=output.dispose
      }
    } catch { el(box,'p','','无法读取该版本') }
  }
  evaluation() {
    const box=this.reader()
    this.contentButton.setAttribute('aria-pressed','false')
    this.evalButton.setAttribute('aria-pressed','true')
    const batch=this.batch
    el(box,'h1','','批量评测')
    const field=el(box,'textarea','ar-query')
    field.placeholder='每行一条需求，或粘贴语音通用 Agent 评测集的 Markdown 表格'
    field.setAttribute('aria-label','评测需求')
    field.value=batch.source
    el(box,'small','ar-eval-note','评测会消耗模型额度，提示词与模型输出会保存在本机。')
    const tools=el(box,'div','ar-tools')
    const file=el(tools,'input')
    file.type='file'
    file.accept='.md,.txt'
    file.hidden=true
    const load=button(tools,'导入文件',()=>file.click())
    const preset=button(tools,'自媒体 · 7 轮',()=>{
      field.value=creatorScenario
      mode.value='shared'
      batch.shared=true
      batch.subset=subset.value=''
      field.oninput()
    })
    const mode=el(tools,'select')
    mode.setAttribute('aria-label','上下文')
    el(mode,'option','','逐条独立').value='single'
    el(mode,'option','','连续对话').value='shared'
    mode.value=batch.shared?'shared':'single'
    mode.onchange=()=>{batch.shared=mode.value==='shared'}
    const subset=el(box,'input','ar-subset')
    subset.placeholder='全部用例，或输入指定编号，如 S01、S02'
    subset.setAttribute('aria-label','指定用例编号')
    subset.value=batch.subset??''
    subset.oninput=()=>{batch.subset=subset.value;render()}
    function selected() {
      const keys=new Set(subset.value.toUpperCase().split(/[，、,\s]+/u).filter(Boolean))
      if (!keys.size) return batch.cases
      const rows=batch.cases.filter(row=>keys.has(row.id.toUpperCase()))
      return new Set(rows.map(row=>row.id.toUpperCase())).size===keys.size?rows:[]
    }
    const start=button(tools,'开始评测',async()=>{
      if (batch.running) return
      batch.running=true
      batch.stop=false
      batch.rows=selected().map(row=>({...row}))
      this.paintBatch()
      try { await runQueries(batch,this.c.request,()=>this.paintBatch()) }
      finally { batch.running=false; this.paintBatch() }
    },'ar-primary')
    const stop=button(tools,'本条后停止',()=>{batch.stop=true;this.paintBatch()})
    const exportButton=button(tools,'导出结果',()=>{
      const url=this.view.URL.createObjectURL(new Blob([JSON.stringify(batch.rows,null,2)],{type:'application/json'}))
      const a=el(box,'a')
      a.href=url
      a.download='tide-eval-'+Date.now()+'.json'
      a.click()
      a.remove()
      this.view.setTimeout(()=>this.view.URL.revokeObjectURL(url),1000)
    })
    const notice=el(box,'small','ar-eval-note')
    notice.setAttribute('aria-live','polite')
    const list=el(box,'section','ar-cases')
    const render=()=>{
      if (!box.isConnected) return
      field.disabled=mode.disabled=load.disabled=preset.disabled=batch.running
      subset.disabled=batch.running
      const pending=selected()
      start.disabled=batch.running || !pending.length
      start.textContent=(batch.rows.length?'重新评测':'开始评测')+(pending.length?' · '+pending.length:'')
      stop.hidden=!batch.running
      stop.disabled=batch.stop
      exportButton.hidden=!batch.rows.length
      const rows=batch.rows.length?batch.rows:pending
      const count=rows.filter(r=>r.ms!==undefined).length
      notice.textContent=batch.error || (batch.cases.length && !pending.length?'请检查用例编号。':'') || (batch.rows.length?
        (batch.stop?'已停止后续派发 · ':'')+count+' / '+rows.length+' 条已结束 · '+rows.filter(r=>r.verdict==='通过').length+' 条人工通过':
        rows.length+' 条 · 按顺序调用模型，仅发送需求原文。需手动准备的页面和账号不会自动创建。')
      list.replaceChildren()
      for (const row of rows) {
        const line=el(list,'div','ar-case')
        const open=button(line,'',()=>{row.open=item.open=!item.open;open.setAttribute('aria-expanded',row.open)})
        el(open,'small','',row.id)
        el(open,'span','',row.query)
        el(open,'small','',row.verdict||row.state||'待运行')
        const item=el(line,'details')
        item.open=!!row.open
        open.setAttribute('aria-expanded',item.open)
        el(item,'summary','','查看详情')
        if (row.setup) el(item,'p','','前置条件　'+row.setup)
        if (row.expected) el(item,'p','','通过标准　'+row.expected)
        if (row.error) el(item,'p','','请求异常　'+row.error)
        if (row.recording) {
          const actions=el(item,'div','ar-tools')
          button(actions,'执行轨迹',()=>this.trace(false,{project:row.project,id:row.recording,title:row.id+' · '+row.query,evaluation:true}))
          if (row.ms!==undefined) el(actions,'small','',(row.ms/1000).toFixed(1)+' 秒')
          if (row.result && row.ms!==undefined) {
            for (const value of ['通过','不通过','缺少前置条件']) {
              const b=button(actions,value,()=>{row.verdict=row.verdict===value?undefined:value;render()})
              b.setAttribute('aria-pressed',row.verdict===value)
            }
            for (const job of row.jobs??[]) {
              if (job.version) button(item,'查看成果 · '+job.title,()=>this.version({id:job.id,project:row.project,evaluation:true},job.version),'ar-link')
            }
            el(item,'pre','',JSON.stringify({report:row.result,jobs:row.jobs},null,2))
          }
        }
      }
    }
    this.paintBatch=render
    field.oninput=()=>{
      batch.source=field.value
      batch.rows=[]
      batch.error=''
      try {
        batch.cases=parseQueries(batch.source)
        if (batch.cases.some(r=>r.query.length>48000)) throw new Error('query_too_long')
      } catch (error) {
        batch.cases=[]
        batch.error=error.message==='query_too_long'?'每条最多 48000 字':'表格格式有误，请检查「用户怎么说」列。'
      }
      render()
    }
    file.onchange=async()=>{
      const selected=file.files[0]
      if (!selected) return
      try {
        const source=await selected.text()
        if (!batch.running && box.isConnected) { batch.subset=subset.value='';field.value=source;field.oninput() }
      } catch (error) { notice.textContent='文件读取失败，请重新选择文件。' }
      file.value=''
    }
    render()
  }

  async trace(all=!this.current,item=this.current) {
    const box=this.reader(true)
    const filter=all?{all:true}:{project:item.project,[item.task?'job':'recording']:item.id}
    const top=el(box,'div','ar-trace-head')
    const scope=el(top,'select')
    scope.setAttribute('aria-label','轨迹范围')
    if (item) el(scope,'option','',item.task?'当前任务':'本次输入').value='selected'
    el(scope,'option','','全部轨迹').value='all'
    scope.value=all?'all':'selected'
    scope.onchange=()=>this.trace(scope.value==='all',item)
    const role=el(top,'select')
    role.setAttribute('aria-label','角色筛选')
    el(role,'option','','全部角色').value=''
    for (const [key,title] of Object.entries(roles)) el(role,'option','',title).value=key
    let graph=true
    const view=el(top,'select')
    view.setAttribute('aria-label','轨迹视图')
    el(view,'option','','流程图').value='graph'
    el(view,'option','','时间线').value='timeline'
    view.onchange=()=>{graph=view.value==='graph';render()}
    const live=button(top,'实时跟踪',()=>toggle(!tracking),'ar-live')
    live.setAttribute('aria-pressed','true')
    el(box,'h1','',all?'全部执行轨迹':item.title)
    if (!all && item?.evaluation) {
      const turns=el(box,'div','ar-tools')
      turns.setAttribute('aria-label','切换评测轮次')
      for (const row of this.batch.rows.filter(r=>r.project===item.project && r.recording)) {
        const b=button(turns,row.id,()=>this.trace(false,{project:row.project,id:row.recording,title:row.id+' · '+row.query,evaluation:true}))
        b.setAttribute('aria-pressed',row.recording===item.id)
        b.title=row.query
      }
    }
    const content=el(box,'section','','正在读取…')
    let tracking=true, events=[], generation=0
    const toggle=value=>{
      tracking=value
      generation++
      live.textContent=value?'实时跟踪':'恢复跟踪'
      live.setAttribute('aria-pressed',value)
      this.stop()
      if (tracking) void poll()
    }
    const pause=()=>{ if (tracking) toggle(false) }
    const readDetail=e=>this.api('evaluation-detail',{project:e.project,recording:e.recording,sessionId:e.sessionId})
    const render=()=>{
      const rows=events.filter(e=>!role.value || role.value===e.role)
      content.replaceChildren()
      const sessions=new Map(events.filter(e=>e.sessionId).map(e=>[e.sessionId,e.role]))
      if (!rows.length) this.empty(content,'暂无执行轨迹','Agent 开始处理后，执行步骤会显示在这里。','trace')
      else if (graph) flow(content,rows,pause,readDetail)
      else {
        const player=el(content,'div','ar-replay')
        const feed=el(content,'div','ar-events')
        const caption=el(player,'div','ar-caption')
        el(caption,'b','','轨迹回放')
        const summary=el(caption,'small')
        const cards=rows.map(e=>{
          const card=el(feed,'details','ar-event')
          const head=el(card,'summary')
          const name=roles[e.role]??e.role
          const from=roles[sessions.get(e.parent)]
          const failed=['failed','cancelled'].includes(e.stage)||e.state==='blocked'
          const done=e.stage==='end'||e.state==='done'
          icon(el(head,'i',failed?'failed':done?'done':''),failed?'cross':done?'check':'dot',14)
          const copy=el(head,'span')
          el(copy,'b','',from && from!==name?from+' → '+name:name)
          el(copy,'em','',states[e.state]||stages[e.stage]||e.stage)
          const task=all && e.job && this.entries.find(x=>x.task && x.id===e.job)
          const description=[task?.title,e.summary||[e.model,e.reasoningEffort].filter(Boolean).join(" · ")].filter(Boolean).join(' · ')
          if (description) el(copy,'small','',description)
          el(head,'time','',clock(e.time))
          icon(el(head,'span','ar-arrow'),'next',15)
          const more=el(card,'div','ar-event-more')
          el(more,'p','',[date(e.time),'#'+e.seq,e.mode,e.version && '版本 '+e.version].filter(Boolean).join(' · '))
          if (e.sessionId) el(more,'p','','会话　'+e.sessionId)
          if (e.parent) el(more,'p','','上游　'+e.parent)
          if (e.project?.startsWith('eval-') && e.sessionId) attachInspection(card,more,e,readDetail)
          else for (const step of e.steps??[]) el(more,'div','','#'+step.seq+'　'+step.type+(step.time?'　'+clock(step.time):''))
          const j=this.entries.find(x=>x.id===e.job)
          if (j && e.version && e.version<=j.data.version) button(more,'版本 '+e.version,()=>{this.select(j);void this.version(j,e.version)},'ar-link')
          const r=this.entries.find(x=>x.id===e.recording)
          if (r) button(more,'查看输入',()=>this.select(r),'ar-link')
          head.onclick=pause
          return card
        })
        this.player(player,rows,rows.length-1,(e,i)=>{
          cards.forEach((card,k)=>card.toggleAttribute('data-current',k===i))
          summary.textContent=clock(e.time)+'　'+roles[e.role]+' · '+(states[e.state]||stages[e.stage])
          if (!tracking) cards[i].scrollIntoView?.({block:'nearest'})
          return (i+1)+' / '+rows.length
        },pause)
      }
      if (events.length>=250) button(content,'更早的事件',()=>{pause();void poll(events[0].seq)},'ar-link')
      if (filter.before) button(content,'回到最新',()=>toggle(true),'ar-link')
    }
    role.onchange=()=>{pause();render()}
    const poll=async before=>{
      const token=++generation
      filter.before=before
      try {
        const result=await this.api('trace',filter)
        if (!box.isConnected || token!==generation) return
        if (events.at(-1)?.seq!==result.at(-1)?.seq || !events.length || !tracking) {
          events=result
          render()
        }
      } catch {
        if (token!==generation || !box.isConnected) return
        toggle(false)
        content.textContent='轨迹读取失败，请点击恢复跟踪。'
        events=[]
      }
      if (tracking && box.isConnected) this.traceTimer=this.view.setTimeout(poll,2200)
    }
    await poll()
  }
}
