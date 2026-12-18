import { showMaterials } from './tide-materials.js'
import { buildView, states } from './tide-work.js'

const finished = j => ['done','blocked','stopped'].includes(j.state)
function add(parent, tag, text='', cls='') {
  const el = parent.ownerDocument.createElement(tag)
  el.className = cls
  el.textContent = text
  parent.append(el)
  return el
}
function button(parent, label, fn) {
  const b=add(parent,'button',label)
  b.type='button'
  b.onclick=fn
  return b
}
function highlights(parent, brief) {
  add(parent,'h2',brief.headline)
  for (const item of brief.highlights ?? []) add(parent,'p',item)
  if (brief.next) { add(parent,'small','下一步'); add(parent,'p',brief.next) }
}

const shortState = j => ({done:'已完成',stopped:'已取消',blocked:'待处理',queued:'等待中'})[j.state] ?? '进行中'
const concise = text => typeof text==='string' && text.length<=28 && !/截图|审核|执行中断|交付|服务|返工|模型|版本|待修|像素|验收|重试|未完成|中断/u.test(text) ? text : ''
function renderBrief(box,j,delivery) {
  const result=j.result, sections=result?.answer?.sections??result?.blocks??[]
  const topics=sections.filter(s=>s.type==='topic')
  const cards=topics.length?topics:sections
  const data=cards.map(s=>({index:sections.indexOf(s),title:s.heading || (s.type==='prompter'?'提词器':s.body?.slice(0,24)),
    count:Array.from((s.script||s.body||'').replace(/\s/gu,'')).length})).filter(row=>row.title)
  const draft=j.state!=='done'
  const fallback=topics.length ? (draft?'已有选题草稿，可先挑一篇':'选题和口播稿已就绪') :
    j.task.kind==='recorder'?'把稿子放进提词器，边看边录':draft?'可以先预览当前草稿':'从右侧查看成果'
  const lead=concise(j.brief?.headline)
  const title=!result ? j.state==='blocked'?'暂时没有可预览的成果':j.state==='stopped'?'任务已取消':'成果将在右侧显示' :
    lead && lead!==j.task.title ? lead : fallback
  add(box,'p',title,'brief-headline')
  if (!result) return
  const root=delivery.querySelector('div')?.shadowRoot??delivery
  const articles=()=>root.querySelectorAll('article')
  if (data.length) {
    const figures=add(box,'div','','brief-stats')
    const metric=(value,label)=>{
      const figure=add(figures,'div')
      add(figure,'b',String(value))
      add(figure,'span',label)
    }
    const timed=topics.length && topics.every(s=>s.script?.trim())
    const seconds=n=>Math.max(1,Math.round(n/4))
    const total=data.reduce((sum,x)=>sum+x.count,0)
    metric(data.length,topics.length?'篇口播稿':result.answer?'个章节':'个内容块')
    if (timed) metric(seconds(total),'秒 · 预计总时长')
    else if (total) metric(total.toLocaleString('zh-CN'),topics.length?'字文案':'字正文')
    const max=Math.max(...data.map(x=>x.count))
    const graph=add(box,'section','','brief-graph')
    add(graph,'small',timed?'预计口播时长 · 按每分钟 240 字':topics.length?'稿件长度 · 字':'内容导航')
    const jump=row=>{
      const article=root.querySelector('.library') ? root.querySelector('article[data-index="'+row.index+'"]') : articles()[row.index]
      if (!article) return
      for (const target of articles()) target.removeAttribute('data-located')
      article.setAttribute('data-located','')
      article.scrollIntoView?.({block:'center',behavior:'smooth'})
    }
    for (const row of data.slice(0,5)) {
      const line=button(graph,'',()=>jump(row))
      line.title='定位到「'+row.title+'」'
      add(line,'span',row.title.replace(/^选题[一二三四五六七八九十0-9]+[：:、]/u,''))
      if (max) {
        add(line,'b',timed?seconds(row.count)+' 秒':String(row.count))
        const track=add(line,'i')
        add(track,'i').style.width=(100*row.count/max)+'%'
      } else add(line,'b','→')
    }
    if (data.length>5) add(graph,'small','另有 '+(data.length-5)+' 项，见右侧')
  }
  const tip=concise(j.brief?.next) || j.brief?.highlights?.find(concise)
  if (tip && tip!==title) add(box,'p',tip,'brief-tip')
}

// The window is a subscriber. Closing it must never stop background jobs.
export class TideDesk {
  constructor(c,renderOutline) {
    Object.assign(this,{c,renderOutline,view:c.document.defaultView,project:'inbox',jobs:[],tickets:new Set()})
    this.collapsed=true
    this.nav=add(c.home.querySelector('.tide-header'),'div','','desk-actions')
    this.total=button(this.nav,'汇总进展',()=>this.aggregate())
    this.toggle=button(this.nav,'',()=>{ this.collapsed=!this.collapsed; this.c.drawTasks() })
    this.toggle.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 2 2 4-4M12 6h9M3 12l2 2 4-4M12 12h9M3 18l2 2 4-4M12 18h9"/></svg>'
    this.menu=add(c.todos,'details','','desk-menu')
    const more=add(this.menu,'summary','•••')
    more.setAttribute('aria-label','更多任务操作')
    this.menu.append(this.total)
    this.nav.hidden=true
    c.surface.classList.add('managed')
    c.surface.append(c.delivery)
    this.left=add(c.turn,'section','','desk-left')
    this.left.hidden=true
    c.turn.insertBefore(this.left,c.panel)
    this.results=add(c.turn,'div','','desk-results')
    this.overview=add(c.panel,'section','','desk-overview')
    this.overview.hidden=true
  }
  api(action,data={}) { return this.c.request('desk',{action,project:this.project,...data}) }
  startDaily() {
    try {
      const plans=JSON.parse(this.view.localStorage.getItem('tide.daily.topics.v1') || '[]')
      if (plans.length) void this.command('migrate',{plans,project:'inbox'})
    } catch { /* No preferences stored. */ }
    void this.sync()
    this.timer=this.view.setInterval(()=>void this.sync(),1400)
  }
  async sync() {
    if (this.pending || this.disposed) return
    const project=this.project
    this.pending=true
    try {
      const data=await this.api('sync',{revision:this.revision})
      if (!data.jobs || this.disposed || project!==this.project) return
      if (!this.revision && data.recent && !this.c.run && !this.selected && !this.c.content.childElementCount) {
        const c=this.c
        this.reportSession=data.recent.recording
        c.previousBoard=data.recent
        this.renderOutline(c.document,c.content,data.recent,c.copy)
        c.surface.hidden=c.panel.hidden=false
        c.surface.classList.add('has-report')
        c.expand(false)
      }
      this.revision=data.revision
      const old=this.selected
      for (const j of data.jobs) {
        const prior=this.jobs.find(o=>o.id===j.id)
        j.announced=prior ? prior.announced : j.status
      }
      if (this.revision && this.collapsed && data.jobs.some(j=>j.result && j.state==='done' &&
        this.jobs.some(old=>old.id===j.id && old.state!=='done'))) this.toggle.dataset.unread=''
      this.jobs=data.jobs
      for (const preview of data.previews) void this.preview(preview)
      if (old && !this.touring) {
        const j=this.jobs.find(o=>o.id===old.id)
        if (j && (j.version!==old.version || !j.result && shortState(old)!==shortState(j))) {
          const collapsed=this.collapsed
          this.open(j)
          this.collapsed=collapsed
        }
        else if (j) { this.selected=j; if (j.updated!==old.updated || j.reporting!==old.reporting || j.feishu!==old.feishu || j.brief?.headline!==old.brief?.headline) this.describe(j) }
      }
      this.c.drawTasks()
    } catch {
      // A later heartbeat retries without interrupting dictation.
    } finally { this.pending=false }
  }
  async preview({ticket,result}) {
    if (this.tickets.has(ticket)) return
    this.tickets.add(ticket)
    let image
    try { image=await this.view.dshTidePreview?.render(buildView(this.c.document,result).markup) }
    catch { /* The host blocks visual approval without a screenshot. */ }
    try { await this.api('preview',{ticket,image}) }
    catch { this.revision=undefined }
    finally { this.tickets.delete(ticket) }
  }
  async command(action,data) {
    try { await this.api(action,data); await this.sync() }
    catch { this.c.surface.hidden=false; this.c.feedback.textContent='任务操作未完成，请检查本地服务' }
  }
  summary() { return undefined } // authoritative task context is added by the host
  checkpoint(run,offset) {
    const board=run.board && {title:run.board.title,format:run.board.format,points:run.board.points,paragraph:run.board.paragraph}
    void this.api('board',{recording:run.id,project:run.project,offset,board}).catch(()=>{
      this.c.feedback.textContent='未保存本次要点快照'
    })
  }
  submit(tasks,recording,parent) {
    if (!tasks?.length) return
    void this.command('dispatch',{tasks,recording,parent})
  }
  ordered() { return [...this.jobs.filter(j=>!finished(j)),...this.jobs.filter(finished)] }
  navigate(action) {
    const c=this.c
    if (c.archive && !c.archive.page.hidden) return
    if (action.target==='expand' || action.target==='collapse') {
      this.collapsed=action.target==='collapse'
      c.drawTasks()
      if (action.ambiguous) c.feedback.textContent='有多个匹配的任务，请说第几个'
      return
    }
    if (c.surface.hasAttribute('data-recording-video')) {
      c.feedback.textContent='请先完成当前录制'
      return
    }
    if (action.target==='task') {
      const job=this.jobs.find(j=>j.id===action.id)
      if (job && this.selected?.id!==job.id) this.open(job)
    } else if (action.target==='home') {
      this.hideOverview()
      c.closeResult()
    } else if (action.target==='overview' && this.jobs.length) void this.aggregate()
  }
  drawResults() {
    this.results.replaceChildren()
    if (!this.reportSession) return
    for (const job of this.jobs.filter(j=>j.session===this.reportSession)) {
      if (job.result) button(this.results,'打开'+job.task.title,()=>this.open(job))
      else button(this.results,job.task.title+' · '+shortState(job),()=>{
        this.hideOverview()
        this.collapsed=false
        this.c.drawTasks()
        Array.from(this.c.todos.querySelectorAll('[data-job]')).find(row=>row.dataset.job===job.id)?.querySelector('button')?.focus()
      })
    }
  }
  draw(parent) {
    this.drawResults()
    if (!this.collapsed) delete this.toggle.dataset.unread
    parent.replaceChildren()
    parent.hidden=!this.jobs.length || this.collapsed
    this.c.surface.classList.toggle('has-tasks',!parent.hidden)
    this.nav.hidden=!this.jobs.length
    this.total.hidden=!!this.collapsed
    this.toggle.title=this.collapsed?'展开任务（'+this.jobs.length+'）':'收起任务'
    this.toggle.setAttribute('aria-label',this.toggle.title)
    this.toggle.setAttribute('aria-expanded',String(!parent.hidden))
    if (parent.hidden) return
    if (this.hasOverview && !this.overview.hidden) {
      parent.append(this.overview)
      return
    }
    const active=this.jobs.filter(j=>!finished(j))
    const head=add(parent,'header','','desk-head')
    add(head,'h2','任务 · '+this.jobs.length)
    head.append(this.menu)
    for (const j of this.ordered().slice(0,active.length+20)) {
      const row=add(parent,'section')
      row.dataset.job=j.id
      row.toggleAttribute('data-selected',this.selected?.id===j.id)
      const link=button(row,j.task.title,()=>this.open(j))
      link.className='desk-job'
      const state=add(link,'small',shortState(j))
      state.dataset.state=j.state
      if (!j.result && this.inspected===j.id) {
        if (j.task.brief) add(row,'p',j.task.brief)
        if (j.state==='blocked') button(row,'重试',()=>this.command('retry',{id:j.id}))
        if (!finished(j)) button(row,'取消任务',()=>this.command('stop',{id:j.id}))
        button(row,'任务历史',()=>this.history('tasks',j.id))
      }
    }
    if (this.jobs.length>active.length+20) button(parent,'全部任务',()=>this.history('tasks'))
  }
  open(j) {
    if (!j.result && !this.touring) {
      this.hasOverview=false
      this.overview.hidden=true
      this.collapsed=false
      this.inspected=this.inspected===j.id ? undefined : j.id
      this.c.drawTasks()
      return
    }
    this.opening=j
    try {
      this.c.openResult(j.result ?? {title:j.task.title,accent:'#333',columns:1,blocks:[{type:'paragraph',body:shortState(j)}]})
    } finally { this.opening=undefined }
  }
  enter(result) {
    this.collapsed=true
    this.selected=this.opening ?? this.jobs.find(j=>j.result===result) ?? {task:{title:result.title},state:'done',result}
    this.c.surface.classList.add('task-mode')
    this.c.surface.classList.remove('task-conversation')
    this.overview.hidden=true
    this.left.hidden=false
    this.c.timeline.scrollTop=0
    this.describe(this.selected)
    this.draw(this.c.todos)
  }
  leave(switching) {
    if (this.selected && !switching) {
      this.collapsed=this.returnCollapsed ?? true
      this.returnCollapsed=undefined
    }
    this.selected=undefined
    this.c.surface.classList.remove('task-mode')
    this.left.hidden=true
    this.overview.hidden=!this.hasOverview
    this.draw(this.c.todos)
  }
  describe(j) {
    const box=this.left
    box.replaceChildren()
    const byline=add(box,'div','','brief-byline')
    add(byline,'span','汇报 Agent')
    add(byline,'small',j.result && j.state!=='done'?'草稿':shortState(j))
    add(box,'h1',j.task.title)
    renderBrief(box,j,this.c.delivery)
    showMaterials(box,j.task.materials,'关联素材 · '+(j.task.materials?.length ?? 0),(item,role)=>{
      void this.command('materials',{id:j.id,materials:[],edit:{key:item.path||item.url,role}})
    })
    if (j.id) {
      const actions=add(box,'div','','brief-actions')
      if (j.state==='blocked') button(actions,'重试',()=>this.command('retry',{id:j.id}))
      if (!finished(j)) button(actions,'取消任务',()=>this.command('stop',{id:j.id}))
      button(actions,'任务历史',()=>this.history('tasks',j.id))
      const more=add(actions,'details')
      add(more,'summary','更多')
      if (finished(j) && !j.reporting) button(more,j.brief?'重新汇报':'生成汇报',()=>this.command('summarize',{id:j.id}))
      if (j.daily) button(more,'停止每日更新',()=>this.command('daily-off',{id:j.id}))
      if (j.state==='done' && j.task.kind!=='recorder') {
        if (j.feishu) {
          const link=add(more,'a','打开飞书文档','tide-export')
          Object.assign(link,{href:j.feishu,target:'_blank',rel:'noopener noreferrer'})
        } else {
          const save=button(more,j.task.kind==='topics'?'将原始选题存为飞书文档':'存为飞书文档',async()=>{
            save.disabled=true
            save.textContent='正在保存…'
            try {
              const {url}=await this.api('feishu',{id:j.id,version:j.version})
              j.feishu=url
              if (this.selected?.id===j.id) this.describe(j)
            } catch (err) {
              save.disabled=false
              add(box,'p',err.message==='feishu_missing'?'本机未连接飞书 CLI，成果保留在本地。':'未确认保存结果，请先在飞书检查文档及登录状态。')
              save.textContent='存为飞书文档'
            }
          })
        }
      }
      if (more.childElementCount===1) more.remove()
    }
  }
  hideOverview() {
    this.overviewRequest=undefined
    this.total.disabled=false
    if (this.c.feedback.textContent==='正在汇总各任务进展…') this.c.feedback.textContent=''
    this.hasOverview=false
    this.overview.hidden=true
    this.c.content.hidden=!!this.selected
    this.c.drawTasks()
  }
  async aggregate() {
    const c=this.c, project=this.project
    this.menu.open=false
    this.collapsed=false
    c.drawTasks()
    c.surface.hidden=false
    const token=this.overviewRequest=Symbol()
    this.total.disabled=true
    c.feedback.textContent='正在汇总各任务进展…'
    try {
      const {result,reports}=await this.api('overview')
      if (token!==this.overviewRequest) return
      if (project!==this.project || this.disposed) return
      c.feedback.textContent=''
      const box=this.overview
      box.replaceChildren()
      button(box,'返回任务',()=>this.hideOverview())
      highlights(box,{
        headline:concise(result.headline) || '任务进展',
        highlights:result.highlights?.filter(concise).slice(0,2),
        next:concise(result.next)
      })
      const jobs=reports.map(r=>this.jobs.find(j=>j.id===r.id)).filter(Boolean)
      for (const job of jobs) button(box,job.task.title+' · '+states[job.state],()=>this.open(job))
      if (result.tour?.length>=2) {
        const invite=add(box,'div','','tide-invite')
        const call=button(invite,'接听跨任务讲解',()=>{
          if (c.playing) { c.stopSpeech(); return }
          const refs=result.tour.map(t=>jobs.find(j=>j.id===t.id && j.version===t.version))
          if (refs.some(j=>!j)) { c.feedback.textContent='任务已更新，请重新汇报'; return }
          const slides=result.tour.map(t=>[add(box,'article',t.say),t.say])
          this.touring=true
          c.play({call,invite,slides,navigate:i=>{
            this.navigating=true
            try { this.open(refs[i]); this.left.prepend(slides[i][0]) }
            finally { this.navigating=false }
          }})
          if (!c.playing) this.endTour()
        })
      }
      this.hasOverview=true
      box.hidden=false
      c.drawTasks()
    } catch { if (token===this.overviewRequest) c.feedback.textContent='汇总失败，请稍后重试' }
    finally { if (token===this.overviewRequest) this.total.disabled=false }
  }
  endTour() {
    if (!this.touring) return
    this.touring=false
    this.left.querySelector('article')?.remove()
    this.overview.querySelectorAll('article').forEach(el=>el.remove())
    this.revision=undefined
  }
  history(tab,id) { return this.c.archive.open(tab,id) }
  dispose() {
    this.disposed=true
    this.view.clearInterval(this.timer)
    this.nav.remove()
  }
}
