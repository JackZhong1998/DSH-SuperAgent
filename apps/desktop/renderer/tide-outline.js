import { mountStudio } from './tide-studio.js'
import { folderConfirmation, layoutCommand, isControlPoint, viewCommand } from './tide-intent.js'
import { TideArchive } from './tide-archive.js'
import { TideDesk } from './tide-desk.js'
import { TideMaterials, showMaterials } from './tide-materials.js'
import { TideJobs, buildView } from './tide-work.js'
/** Consume wake-owned PCM without opening another microphone; organize the transcript without interrupting capture. */
const messages = {
  zh: { listening: '正在听你说…', processing: '正在转写并整理要点…', empty: '没有识别到内容，请再说一次', error: '转写未完成，请检查登录和网络后重新唤醒', transcript: '语音原文',
    errors: { pipeline_not_enabled: '语音转写服务未启用，请重启应用', 'service-unavailable': 'DeepSeek 转写服务不可用，请检查网络后重新唤醒', 'rate-limited': '转写请求过于频繁，请稍后重新唤醒', timeout: '转写请求超时，请检查网络', transcription_backlog: '转写积压，部分语音未转写，录音仍在继续', audio_backlog: '音频处理跟不上，已结束录音，请重试', semantic_python_unavailable: '语义断句服务未就绪，请重启应用', semantic_model_timeout: '语义模型加载超时，请重启应用', recording_expired: '本次录音已过期，请重新唤醒', summary_format_invalid: '要点生成失败，已保留转写文字', summary_incomplete: '要点生成未完成，已保留转写文字', 'sign-in-required': '请先在工作台登录 DeepSeek', 'api-key-invalid': 'DeepSeek 凭证不可用，请在工作台检查', voice_processing_failed: '转写服务未完成，请检查 DeepSeek 登录与网络' } },
  en: { listening: 'Listening…', processing: 'Transcribing and organizing…', empty: 'No speech recognized. Please try again.', error: 'Transcription failed. Check sign-in and network, then wake again.', transcript: 'Transcript', errors: {} },
}
function base64(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
  let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

const labels = {
  zh: { result:'任务成果', back:'返回汇报', studio:'口播录制台', live:'实时转写', done:'语音原文', report:'要点', advice:'我的建议', ask:'想和你确认', input:'也可以直接填写', send:'补充到汇报', working:'正在补充要点…', review:'正在梳理整体思路…', error:'汇报未完成，原文已保留', retry:'重试', call:'接听讲解', finish:'结束录音并接听', stop:'结束讲解', unavailable:'系统朗读不可用，请查看文字汇报', more:'回到最新', waiting:'正在收尾…' },
  en: { result:'Task output', back:'Back to report', studio:'Recording studio', live:'Live transcript', done:'Transcript', report:'Key points', advice:'My suggestion', ask:'Questions for you', input:'Or type your answer', send:'Update report', working:'Updating points…', review:'Reviewing your ideas…', error:'Report unavailable. Transcript retained.', retry:'Retry', call:'Listen to briefing', finish:'End recording and listen', stop:'End briefing', unavailable:'Speech unavailable. Read the report below.', more:'Jump to latest', waiting:'Finishing…' },
}


function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag)
  el.className = className
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function button(parent, label, click) {
  const el = node(parent, 'button', '', label)
  el.type = 'button'
  el.addEventListener('click', click)
  return el
}

// Historical reports are read-only. Never replay jobs, speech or clarification forms.
function historyRow(parent, record, copy, locale) {
  const row = node(parent, 'details', 'tide-history')
  const summary = node(row, 'summary', '')
  if (record.time) node(summary, 'time', '', new Date(record.time).toLocaleString(locale, { dateStyle:'medium', timeStyle:'short' }))
  const { board, answers = [] } = record
  node(summary, 'span', '', board?.title || record.text.slice(0, 56) || record.materials?.[0]?.name || '')
  node(row, 'p', '', record.displayText || record.text)
  showMaterials(row,record.materials)
  for (const { lead, text } of board?.points ?? []) {
    const point = node(row, 'p', '')
    node(point, 'strong', '', lead)
    node(point, 'span', '', text)
  }
  if (board?.dialogue?.advice) {
    node(row, 'strong', '', copy.advice)
    node(row, 'p', '', board.dialogue.advice)
  }
  for (const { ask, answer } of answers) {
    node(row, 'strong', '', ask)
    node(row, 'p', '', answer)
  }
  for (const { heading, body } of board?.answer?.sections ?? []) {
    node(row, 'strong', '', heading)
    node(row, 'p', '', body)
  }
  return row
}

/** Render only known block types. The agent never supplies markup or event handlers. */
export function renderOutline(document, target, outline, copy = labels.zh, submit, edit) {
  const heading = target.querySelector('h1') ?? node(target, 'h1', '')
  if (heading.textContent !== outline.title) heading.textContent = outline.title
  const list = target.querySelector('.tide-blocks') ?? node(target, 'div', 'tide-blocks')
  list.dataset.format = outline.format ?? 'points'
  const paragraph=outline.format==='text'
  if (paragraph) {
    const prose=outline.paragraph || outline.points.filter(p=>!isControlPoint(p))
      .map(p=>(p.text||p.lead).trim().replace(/[。！!？?；;.]?$/u,ending=>ending || '。')).join('')
    list.replaceChildren()
    node(list,'p','tide-paragraph',prose)
  } else list.querySelector('.tide-paragraph')?.remove()
  const previous = new Set(list.querySelectorAll('.tide-point'))
  const atBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 40
  for (const [i, point] of (paragraph?[]:outline.points).entries()) {
    const row = [...previous].find(el => el.querySelector('strong').textContent === point.lead
      && el.querySelector('span').textContent === point.text) ?? node(list, 'div', 'tide-point')
    if (!previous.delete(row)) {
      node(row, 'strong', '', point.lead)
      node(row, 'span', '', point.text)
    }
    const number = row.querySelector('small')
    if (outline.format === 'flow') {
      const label = number ?? document.createElement('small')
      if (!number) row.prepend(label)
      const value = String(i + 1).padStart(2, '0')
      if (label.textContent !== value) label.textContent = value
    } else number?.remove()
    if (list.children[i] !== row) list.insertBefore(row, list.children[i])
  }
  for (const stale of previous) stale.remove()
  target.querySelector('.tide-dialogue')?.remove()
  target.querySelector('.tide-answer')?.remove()
  if (atBottom && target.clientHeight) target.scrollTop = target.scrollHeight
  const { advice, questions = [] } = outline.dialogue ?? {}
  if (advice || questions.length) {
    const section = node(target, 'section', 'tide-dialogue')
    if (advice) {
      node(section, 'h2', '', copy.advice)
      node(section, 'p', '', advice)
    }
    if (questions.length) {
      node(section, 'h2', '', copy.ask)
      const form = node(section, 'form', '')
      const fields = questions.map(({ ask, options }) => {
        const group = node(form, 'fieldset', '')
        node(group, 'legend', '', ask)
        const choices = node(group, 'div', 'tide-choices')
        const input = node(group, 'input', '')
        input.maxLength = 500
        input.placeholder = copy.input
        input.setAttribute('aria-label', ask)
        const select = () => {
          edit?.(fields.some(field => field.input.value.trim()))
          for (const child of choices.children) child.setAttribute('aria-pressed', String(child.textContent === input.value))
        }
        for (const option of options) button(choices, option, () => { input.value = option; select() })
        input.addEventListener('input', select)
        return { ask, input }
      })
      const send = node(form, 'button', 'tide-send', copy.send)
      send.type = 'submit'
      form.addEventListener('submit', event => {
        event.preventDefault()
        const answers = fields.map(({ ask, input }) => ({ ask, answer: input.value.trim() })).filter(a => a.answer)
        if (answers.length) submit(answers)
        else fields[0].input.focus()
      })
    }
  }
}

export class TideOutlineController {
  constructor({ document, request, follow, managed = false }) {
    this.document = document; this.request = request; this.follow = follow; this.generation = 0
    const locale = document.body.dataset.tideLocale ?? document.documentElement.lang
    this.text = locale.startsWith('zh') ? messages.zh : messages.en
    this.home = document.getElementById('tide-home')
    this.surface = document.createElement('section'); this.surface.id = 'tide-outline'; this.surface.hidden = true
    this.content = document.createElement('div'); this.content.className = 'outline-content'
    this.status = document.createElement('p'); this.status.className = 'outline-status'; this.status.setAttribute('role', 'status')
    this.original = document.createElement('p'); this.original.className = 'outline-transcript'; this.original.hidden = true; this.original.setAttribute('aria-label', this.text.transcript)
    this.copy = locale.startsWith('zh') ? labels.zh : labels.en
    this.timeline = node(this.surface, 'div', 'tide-timeline')
    this.turn = node(this.timeline, 'div', 'tide-turn')
    const source = node(this.turn, 'section', 'tide-source')
    this.anchor = button(source, '', () => this.expand(!this.expanded))
    this.anchor.className = 'tide-anchor'
    this.anchor.setAttribute('aria-controls', 'tide-transcript')
    this.original.id = 'tide-transcript'
    this.caption = node(this.anchor, 'span', 'tide-caption', this.copy.live)
    this.preview = node(node(this.anchor, 'span', 'tide-preview'), 'span', '')
    this.references=node(source,'div','tide-material-list')
    source.append(this.original)
    this.more = button(source, this.copy.more, () => { this.original.scrollTop = this.original.scrollHeight; this.more.hidden = true })
    this.more.hidden = true
    this.original.addEventListener('scroll', () => {
      const el = this.original
      this.more.hidden = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    })
    source.append(this.status)
    this.expand(true)
    const footer = node(this.surface, 'div', 'tide-note')
    this.note = node(footer, 'span', '')
    this.feedback = node(footer, 'span', 'tide-feedback')
    footer.setAttribute('role', 'status')
    this.retry = button(footer, this.copy.retry, () => { if (this.run) void this.refresh(this.run, true) })
    this.retry.hidden = true
    this.panel = node(this.turn, 'section', 'tide-report')
    this.panel.hidden = true
    const header = node(this.panel, 'header', '')
    this.heading = node(header, 'h2', '', this.copy.report)
    this.todos = node(this.surface, 'aside', 'tide-todos')
    this.todos.hidden = true

    this.delivery = node(this.panel, 'div', 'outline-content tide-delivery')
    this.delivery.hidden = true
    this.panel.append(this.content)
    this.home.append(this.surface)
    const headerBar = this.home.querySelector('.tide-header')
    const zh = this.copy === labels.zh
    this.locale = zh ? 'zh-CN' : 'en'
    this.saveError = zh ? '历史记录保存失败' : 'Could not save history'
    this.saving = Promise.resolve()
    if (managed && headerBar) this.jobs = this.desk = new TideDesk(this, renderOutline)
    else this.jobs = new TideJobs({ document, request, notify: () => this.drawTasks() })
    if (headerBar) this.archive = new TideArchive(this,headerBar)
    if (managed && headerBar && document.body.attachShadow && document === globalThis.document) this.studio = mountStudio(this,headerBar)
    this.jobs.startDaily()
    if(document.getElementById('tide-composer')) this.materials=new TideMaterials(this)
    this.onStart = event => { this.start(event.detail) }
    this.onAudio = event => { this.enqueue(event.detail.samples) }
    this.onStop = () => { if (this.run && !this.run.finishing) void this.finish(this.run) }
    this.onCancel = () => { this.surface.hidden = this.todos.hidden; void this.cancel() }
    document.addEventListener('tide:recording-start', this.onStart)
    document.addEventListener('tide:recording-audio', this.onAudio)
    document.addEventListener('tide:recording-stop', this.onStop)
    document.addEventListener('tide:recording-discard', this.onCancel)
    this.onSwitch = () => { this.archive?.close(); this.closeResult(); this.surface.hidden = this.todos.hidden; void this.cancel() }
    document.getElementById('tide-switch')?.addEventListener('click', this.onSwitch)
    this.onHide = () => { void this.dispose() }
    document.defaultView.addEventListener('pagehide', this.onHide, { once: true })
  }
  openHistory() { return this.archive.open() }
  saveHistory(run) {
    if (!run.saved || !run.done) return
    const payload = { id: run.id, text: this.sourceText, board: run.board, answers: run.answers.slice() }
    this.saving = this.saving.then(() => this.request('history-update', payload))
      .catch(() => { this.feedback.textContent = this.saveError })
  }
  expand(open) {
    this.expanded = open
    this.anchor.setAttribute('aria-expanded', String(open))
    this.original.hidden = !open || !this.sourceText
    if (open && this.more.hidden) this.original.scrollTop = this.original.scrollHeight
  }
  displayTranscript(run) {
    // Keep offsets in the original ASR string. Semantic checkpoints can arrive after the next batch.
    let start = 0, text = ''
    for (const end of [...run.stops].sort((a, b) => a - b)) {
      text += run.text.slice(start, end)
      if (/[\p{Script=Han}0-9]$/u.test(text) && /\p{Script=Han}/u.test(run.text.slice(start, end))
          && !/^[，。！？、；：,.!?]/u.test(run.text.slice(end).trimStart())) text += '。'
      start = end
    }
    text = (text + run.text.slice(start)).replace(/\s+/gu, ' ').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '')
    if (text === this.sourceText) return
    const el = this.original
    const follow = el.hidden ? this.more.hidden : el.scrollHeight - el.clientHeight - el.scrollTop < 36
    if (this.sourceText && text.startsWith(this.sourceText)) el.append(this.document.createTextNode(text.slice(this.sourceText.length)))
    else el.textContent = text
    this.sourceText = text
    this.preview.textContent = Array.from(text.slice(-200)).slice(-96).join('')
    el.hidden = !this.expanded || !text
    if (follow) el.scrollTop = el.scrollHeight
    if (text && this.status.textContent === this.text.listening) this.status.textContent = ''
    this.more.hidden = follow
  }
  update(run, text, final = false, markers = {}) {
    const changed = run.text !== text
    if (changed && !text.startsWith(run.text)) run.stops.clear()
    run.text = text
    const count = run.stops.size
    for (const end of [markers.semanticEnd, markers.deepEnd, final && text.length]) {
      if (Number.isInteger(end) && end > 0 && end <= text.length) run.stops.add(end)
    }
    if (changed || count !== run.stops.size) this.displayTranscript(run)
    run.speaking = !final && Boolean(markers.speaking)
    if (run.speaking) run.deepEnd = 0
    for (const key of ['semanticEnd', 'deepEnd']) {
      const offset = markers[key]
      if (Number.isInteger(offset) && offset > run[key] && offset <= text.length) run[key] = offset
    }
    if (final) {
      run.done = true
      run.deepEnd = text.length
      this.caption.textContent = this.copy.done
      if (this.call && !this.playing) this.call.textContent = this.copy.call
    }
    // A new thought takes priority over a review of the preceding pause.
    if (run.busy?.mode === 'deep' && (run.speaking || run.busy.end < text.length)) run.busy.abort.abort()
    void this.refresh(run)
  }
  async refresh(run, force = false) {
    const notes=run.materials?.filter(x=>x.kind==='文字') ?? []
    if (this.run !== run || (!run.text.trim() && !notes.length) || run.abort.signal.aborted) return
    if (force) {
      run.failed = undefined
      run.forced = true
      run.busy?.abort.abort()
    }
    if (run.editing || this.playing || (!run.id && this.materials)) return
    const boundary = Math.max(run.semanticEnd, run.deepEnd)
    // The ASR may supply a complete question before the semantic detector signals a pause.
    const confirmedEnd = /[？?]\s*$/u.test(run.text) ? run.text.length : boundary
    const firstQuestion=run.text.match(/^[^？?。！!]+[？?]/u)?.[0]
    const confirmAt=firstQuestion?.length ?? confirmedEnd
    const confirmation = !notes.length && confirmAt && folderConfirmation(run.text.slice(0,confirmAt),run.materials)
    if (confirmation && (confirmAt>run.reviewed || (run.forced && confirmAt===run.text.length))) {
      run.busy?.abort.abort()
      run.forced=false
      run.failed=undefined
      run.processed=run.applied=run.reviewed=run.routed=confirmAt
      run.board={title:run.materials.some(x=>x.kind==='文件夹')?'文件夹':'素材',format:'text',points:[],paragraph:confirmation}
      this.retry.hidden=true
      this.show(run,run.board)
      this.desk?.checkpoint(run,confirmAt)
      this.saveHistory(run)
      if (boundary<=confirmAt) return
    }
    // Navigation must not queue behind a long model call. Remember the consumed span
    // so a later semantic boundary, final review or retry cannot open the view again.
    if (this.desk && boundary>(run.routed??0)) {
      const from=run.routed??0
      run.routed=boundary
      if (!run.materials?.length && this.studio?.route(run.text.slice(from,boundary))) {
        run.processed=run.applied=run.reviewed=boundary
        run.studioEnd=boundary
        this.saveHistory(run)
        return
      }
      const command=viewCommand(run.text.slice(from,boundary),this.desk.ordered(),this.desk.selected?.id)
      if (command) {
        run.navigation={from,end:boundary}
        this.desk.navigate(command)
      }
    }
    if (run.busy || run.studioEnd===boundary) return
    const existing=run.board??this.previousBoard
    if (!run.forced && run.navigation?.end===boundary && run.navigation.from===run.applied) {
      run.processed=run.applied=run.reviewed=boundary
      if (existing && !run.board) { run.board={...existing};this.show(run,run.board,false) }
      this.saveHistory(run)
      return
    }
    if (!run.forced && existing?.points.length && boundary>run.processed) {
      const command=run.text.slice(run.applied,boundary)
      const layout=layoutCommand(command)
      if (layout) {
        this.desk?.navigate({target:'home'})
        run.layout=layout
        const snapshot=run.board={...existing,points:existing.points.filter(p=>!isControlPoint(p)),format:layout}
        run.processed=run.applied=run.reviewed=boundary
        this.show(run,snapshot)
        this.desk?.checkpoint(run,boundary)
        this.saveHistory(run)
        this.content.scrollTop=0
        this.content.querySelector('.tide-blocks').setAttribute('aria-label', {map:'思维导图',flow:'流程图',text:'纯文本',points:'要点'}[layout])
        if (layout==='text') void this.rewriteParagraph(run,snapshot,command,boundary)
        return
      }
    }
    const question=boundary>run.processed && /[？?]\s*$/u.test(run.text.slice(0,boundary))
    const review = run.forced || (question && boundary===run.text.length) || (run.deepEnd === run.text.length && run.deepEnd > run.reviewed)
    const mode = review ? 'deep' : 'quick'
    const end = review ? run.text.length : run.semanticEnd
    if (!review && end <= run.processed) return
    if (run.failed === mode + end) return
    run.forced = false
    const job = { mode, end, abort: new AbortController() }
    run.busy = job
    this.note.textContent = ''
    this.retry.hidden = true
    const signal = AbortSignal.any([run.abort.signal, job.abort.signal])
    try {
      const from=review ? Math.max(0,end-48000) : run.applied
      const additions=review?notes:notes.filter(x=>x.offset>=from && x.offset<end)
      let speech='',cursor=from
      for (const note of additions) {
        const at=Math.max(cursor,Math.min(note.offset,end))
        speech+=run.text.slice(cursor,at)+'\n'+note.name+'\n'
        cursor=at
      }
      speech+=run.text.slice(cursor,end)
      const result = await this.request('report', {
        project:run.project, recording:run.id, focusId:this.desk?this.desk.selected?.id:run.focusId,
        newSpeech:run.text.slice(run.processed,end).trim(),
        materials:run.materials, partial:!!run.error, mode, text:speech.trim(),
        board: run.board, layout: run.layout, jobs: this.jobs.summary(), answers: run.answers.slice(),
      }, signal)
      if (this.run !== run || run.editing || signal.aborted) return
      if (result.view && end>(run.navigation?.end??0)) this.desk?.navigate(result.view)
      if (result.layout) {
        run.layout=result.layout
        if (result.layout!==run.board?.format && !result.view && end>(run.navigation?.end??0)) this.desk?.navigate({target:'home'})
      }
      this.jobs.submit(result.tasks, run.id ?? run.generation, result.parent)
      if (result.transformOnly && run.board) {
        run.board={...run.board,format:result.format,paragraph:result.paragraph}
        this.show(run, run.board)
      } else if (result.clear) {
        this.previousBoard = undefined
        run.board = undefined
        if (this.delivery.hidden) { this.panel.hidden = true; this.surface.classList.remove('has-report') }
        this.content.replaceChildren()
        run.presented = false
        this.expand(true)
      } else if (!result.noop) {
        this.show(run, result)
        run.board = result
      }
      if (!result.noop) this.desk?.checkpoint(run,end)
      this.saveHistory(run)
      // Keep unfinished phrases in the next delta, without polling the same boundary again.
      if (!result.noop || result.view || result.tasks?.length) run.applied = end
      run.processed = end
      if (review) run.reviewed = end
      else if (result.review && !run.speaking && end === run.text.length) run.deepEnd = end
      run.failed = undefined
    } catch (error) {
      if (this.run !== run || signal.aborted) return
      run.failed = mode + end
      this.retry.hidden = false
    } finally {
      run.busy = undefined
      if (this.run === run) {
        this.note.textContent = run.failed ? this.copy.error : ''
        if (!run.editing) void this.refresh(run)
      }
    }
  }
  async rewriteParagraph(run,snapshot,command,boundary) {
    try {
      const result=await this.request('report',{mode:'quick',text:command,layout:'text',board:snapshot,
        recording:run.id,project:run.project},run.abort.signal)
      if (!result.paragraph || this.run!==run || run.board!==snapshot || run.editing || run.abort.signal.aborted) return
      snapshot.paragraph=result.paragraph
      this.content.querySelector('.tide-paragraph').textContent=result.paragraph
      this.desk?.checkpoint(run,boundary)
      this.saveHistory(run)
    } catch { /* The local paragraph remains readable if rewriting is interrupted. */ }
  }
  show(run, result, taskReply=true) {
    if (taskReply && this.desk?.selected && run.focusId===this.desk.selected.id) {
      this.content.hidden=false
      this.surface.classList.add('task-conversation')
    }
    if (this.desk && !this.desk.selected) {
      this.desk.reportSession=run.id
      this.desk.drawResults()
    }
    renderOutline(this.document, this.content, result, this.copy, answers => {
      run.answers.push(...answers)
      this.saveHistory(run)
      run.editing = false
      this.stopSpeech()
      void this.refresh(run, true)
    }, editing => {
      run.editing = editing
      if (editing) run.busy?.abort.abort()
      if (!editing) void this.refresh(run)
    })
    this.call = undefined
    this.renderAnswer(this.content, result.answer)
    if (!run.presented) {
      run.presented = true
      this.expand(false)
      this.content.scrollTop = 0
    }
    this.surface.classList.add('has-report')
    this.panel.hidden = false
    this.note.textContent = ''
  }
  renderAnswer(parent, answer) {
    if (!answer?.sections?.length) return
    const area = node(parent, 'section', 'tide-answer')
    if (answer.question) node(area, 'h2', '', answer.question)
    const invite = node(area, 'div', 'tide-invite')
    const slides = answer.sections.map(section => {
      const page = node(area, 'article', '')
      if (section.heading) node(page, 'h3', '', section.heading)
      node(page, 'p', '', section.body)
      return [page, section.say]
    })
    if (!answer.invite || slides.length < 2 || slides.some(([, say]) => !say)) { invite.remove(); return }
    const call = button(invite, this.run && !this.run.done ? this.copy.finish : this.copy.call, () => {
      if (this.playing) { this.stopSpeech(); return }
      this.play({ slides, call, invite })
    })
    this.call = call
  }
  finishVoice() {
    if (this.run && !this.run.finishing) this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:finish-recording', { detail: { reason: 'briefing' } }))
  }
  play(token) {
    const view = this.document.defaultView
    const speech = view.speechSynthesis
    const fail = () => { this.stopSpeech(); this.note.textContent = this.copy.unavailable }
    if (!speech || !view.SpeechSynthesisUtterance) return fail()
    this.surface.dataset.speaking = ''
    this.playing = token
    this.run?.busy?.abort.abort()
    this.finishVoice()
    const { slides, call } = token
    const step = index => {
      if (this.playing !== token) return
      this.current?.classList.remove('speaking')
      if (index >= slides.length) { this.stopSpeech(); return }
      token.navigate?.(index)
      const [el, text] = slides[index]
      this.current = el
      el.classList.add('speaking')
      el.prepend(call)
      el.scrollIntoView?.({ behavior: view.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' })
      call.textContent = this.copy.stop + ' · ' + (index + 1) + ' / ' + slides.length
      const utterance = new view.SpeechSynthesisUtterance(text)
      utterance.lang = /[\u3400-\u9fff]/u.test(text) ? 'zh-CN' : 'en-US'
      utterance.onend = () => step(index + 1)
      utterance.onerror = () => { if (this.playing === token) fail() }
      try { speech.speak(utterance) } catch (error) { fail() }
    }
    step(0)
  }
  stopSpeech() {
    if (!this.playing) return
    const { call, invite } = this.playing
    this.playing = undefined
    delete this.surface.dataset.speaking
    this.document.defaultView.speechSynthesis.cancel()
    this.current?.classList.remove('speaking')
    call.textContent = this.copy.call
    invite.append(call)
    this.desk?.endTour()
    const run = this.run
    if (run) queueMicrotask(() => { void this.refresh(run) })
  }
  drawTasks() {
    this.jobs.draw(this.todos, result => this.openResult(result))
    const latest = !this.desk && this.jobs.jobs.find(job => job.status && job.status !== job.announced)
    if (latest) {
      latest.announced = latest.status
      this.feedback.textContent = latest.task.title + ' · ' + latest.status
      this.document.defaultView.clearTimeout(this.feedbackTimer)
      this.feedbackTimer = this.document.defaultView.setTimeout(() => { this.feedback.textContent = '' }, 6000)
    }
    this.surface.classList.toggle('has-tasks', !this.todos.hidden)
    if (!this.todos.hidden) this.surface.hidden = false
  }
  closeResult(switching=false) {
    if (!this.desk?.navigating) this.stopSpeech()
    this.desk?.leave(switching)
    if (!switching && this.desk) this.desk.archiveOrigin=undefined
    this.releaseView?.()
    this.releaseView = undefined
    this.delivery.replaceChildren()
    this.delivery.hidden = true
    this.surface.classList.remove('task-conversation','plugin-wide')
    this.content.hidden = false
    if (!switching && this.desk?.returnScroll != null) {
      this.content.scrollTop = this.desk.returnScroll
      this.desk.returnScroll = undefined
    }
    this.panel.hidden = !this.content.childElementCount && !this.content.hidden
    this.surface.classList.toggle('has-report', !this.panel.hidden)
    this.heading.textContent = this.copy.report
  }
  openResult(result, script) {
    if (this.desk && !this.desk.selected) {
      this.desk.returnCollapsed=this.desk.collapsed
      this.desk.returnScroll=this.content.scrollTop
    }
    this.closeResult(true)
    this.surface.hidden = this.panel.hidden = this.delivery.hidden = false
    this.surface.classList.add('has-report')
    this.content.hidden = true
    this.heading.textContent = this.copy.result
    const back = button(this.delivery, this.desk ? '返回' : this.copy.back, () => {
      const origin=this.desk?.archiveOrigin
      this.closeResult()
      if (origin) void this.archive.open(origin.tab,origin.id)
    })
    back.className = 'tide-back'
    if (this.desk) {
      this.surface.classList.add('plugin-wide')
      const toggle = button(this.delivery, '任务详情', () => {
        const wide = this.surface.classList.toggle('plugin-wide')
        toggle.setAttribute('aria-expanded', String(!wide))
        toggle.textContent = wide ? '任务详情' : '收起详情'
      })
      toggle.className = 'plugin-summary'
      toggle.setAttribute('aria-expanded','false')
    }
    if (result.answer) {
      const view = this.document.defaultView
      const markdown = ['# ' + result.title, ...result.answer.sections.map(s => (s.heading ? '## ' + s.heading + '\n\n' : '') + s.body)].join('\n\n')
      if (view.URL.createObjectURL) {
        const url = view.URL.createObjectURL(new view.Blob([markdown], { type:'text/markdown' }))
        const link = node(this.delivery, 'a', 'tide-export', this.copy === labels.zh ? '保存文档' : 'Save document')
        link.href = url
        link.download = result.title.replace(/[^\p{L}\p{N}_-]+/gu, '-') + '.md'
        this.releaseView = () => view.URL.revokeObjectURL(url)
      }
      node(this.delivery, 'h1', '', result.title)
      this.renderAnswer(this.delivery, result.answer)
    } else {
      const job = this.desk?.opening ?? this.jobs.jobs.find(j => j.result === result)
      const host = node(this.delivery, 'div', '')
      const shadow = host.attachShadow({ mode:'open' })
      const output = buildView(this.document, result, {
        kind: result.blocks.some(b => b.type === 'topic') ? job?.task.kind : undefined,
        run: job?.id && this.desk && ['done','blocked'].includes(job.state)
          ? data=>this.desk.api('product',{...data,id:job.id,version:job.version}) : undefined,
        storageId: job?.id ? job.id + '.' + job.version : undefined,
        script, prepare: () => this.finishVoice(),
        recording: enabled => this.surface.toggleAttribute('data-recording-video', enabled),
        use: text => {
          const studio = this.jobs.jobs.find(job => job.task.kind === 'recorder' && job.state === 'done')?.result
          this.openResult(studio ?? { title:this.copy.studio, accent:'#272727', columns:1, blocks:[{ type:'prompter' }] }, text)
        },
      })
      node(shadow, 'style', '', output.styles)
      shadow.append(output.root)
      this.releaseView = output.dispose
    }
    this.delivery.scrollTop = 0
    this.desk?.enter(result)
  }
  start(detail) {
    if (this.run && !this.run.finishing) return
    if (!this.desk && this.run?.done && this.sourceText) {
      const history = historyRow(this.timeline, { text: this.sourceText, board: this.run.board, answers: this.run.answers }, this.copy, this.locale)
      this.timeline.insertBefore(history, this.turn)
    }
    if (!this.desk?.selected) this.closeResult()
    this.desk?.hideOverview()
    void this.cancel()
    const run = { project:this.desk?.project, focusId:this.desk?.selected?.id, stops: new Set(), answers: [], semanticEnd: 0, deepEnd: 0, processed: 0, applied: 0, reviewed: 0, text: '', generation: ++this.generation, abort: new AbortController(), queue: [], pending: [], pumping: false, finishing: false }
    const keepReport = !!this.desk && !this.desk.selected && !!this.content.childElementCount && !this.panel.hidden
    this.run = run; this.surface.hidden = false
    if (!keepReport) {
      this.content.replaceChildren()
      if (this.desk) {
        this.desk.reportSession=undefined
        this.desk.drawResults()
      }
    }
    this.original.hidden = true
    run.audioMs=0
    run.materials=[]
    this.materials?.begin(run)
    this.status.textContent = ''
    this.surface.dataset.recording = ''
    this.caption.textContent = this.copy.done
    this.sourceText = this.preview.textContent = ''
    this.expand(!keepReport)
    this.original.textContent = ''
    this.note.textContent = ''
    this.retry.hidden = this.more.hidden = true
    this.panel.hidden = !keepReport
    if (!keepReport && !this.desk?.selected) this.surface.classList.remove('has-report')
    this.timeline.scrollTop = this.timeline.scrollHeight
    if (detail.typed) {
      delete this.surface.dataset.recording
      run.id=detail.typed.id
      run.finishing=run.saved=true
      this.status.textContent=''
      this.update(run,detail.typed.text,true)
      this.caption.textContent='文字输入'
      this.materials?.end()
      return
    }
    run.ready = this.request('start', { live: true, ...(this.desk ? {project:run.project,focusId:run.focusId} : {}) }, run.abort.signal).then(value => {
      run.id = value.id
      if (this.run !== run) { void this.request('cancel', { id: run.id }).catch(() => {}); return }
      run.revision = -1
      if(run.forced) void this.refresh(run)
      if (this.follow) run.events = this.follow(run.id, value => this.transcript(value, run), run.abort.signal)
        .catch(error => { if (!run.abort.signal.aborted && !run.finishing) this.failure(error, run) })
      void this.pump(run)
    }).catch(error => { if (!run.abort.signal.aborted) this.failure(error, run) })
    if (detail.samples?.length) this.enqueue(detail.samples)
  }
  transcriptionStatus(run) {
    if (run.text && run.error && this.copy===labels.zh && ['service-unavailable','service-error','timeout','invalid-audio'].includes(run.error))
      return '有一段没听清，已保留其余文字。可以继续说或补充文字。'
    return this.text.errors[run.error] ?? this.text.error
  }
  transcript(value, run) {
    if (value.saveError) this.feedback.textContent = this.saveError
    if (this.run !== run || run.abort.signal.aborted) return
    if (run.done || (value.revision !== undefined && value.revision < run.revision)) return
    if (value.error) run.error = value.error
    if (typeof value.text === 'string' && value.revision >= run.revision) {
      run.revision = value.revision; this.update(run, value.text, false, value)
    }
    if (run.error && !run.finishing) this.status.textContent = this.transcriptionStatus(run)
  }
  enqueue(samples) {
    const run = this.run; if (!run || run.finishing || run.abort.signal.aborted) return
    run.audioMs+=samples.length/16
    run.pending.push(...samples)
    while (run.pending.length >= 3200) run.queue.push(Float32Array.from(run.pending.splice(0, 3200)))
    if (run.queue.length > 20) { this.failure(new Error('audio_backlog'), run); return }
    void this.pump(run)
  }
  async pump(run) {
    if (run.pumping || !run.id || run.abort.signal.aborted) return
    run.pumping = true
    let release
    run.drain = new Promise(resolve => { release = resolve })
    try {
      while (run.queue.length && this.run === run && !run.abort.signal.aborted) {
        const value = await this.request('audio', { id: run.id, pcm: base64(run.queue.shift()) }, run.abort.signal)
        if (this.run !== run) return
        this.transcript(value, run)
      }
    } catch (error) { if (!run.abort.signal.aborted) this.failure(error, run) }
    finally { run.pumping = false; release() }
  }
  async finish(run) {
    if (run.finishing || run.abort.signal.aborted) return
    delete this.surface.dataset.recording
    run.finishing = true; this.materials?.end(); this.status.textContent = ''
    if (run.pending.length) { run.queue.push(Float32Array.from(run.pending)); run.pending = [] }
    try {
      await run.ready
      if (!run.id || this.run !== run) return
      if (run.pumping) {
        // Drain the existing pump through an explicit completion promise.
        await run.drain
      }
      await this.pump(run)
      if (this.run !== run || run.abort.signal.aborted) return
      const value = await this.request('finish', { id: run.id, materials:run.materials, board: run.board, answers: run.answers.slice() }, run.abort.signal)
      if (this.run !== run) return
      this.status.textContent = ''
      run.error ||= value.error
      const text = value.text || run.text
      if (value.outline) { run.reviewed = run.processed = run.applied = text.length; this.show(run, value.outline) }
      run.saved = value.saved
      if (value.saved === false) this.feedback.textContent = this.saveError
      this.update(run, text, true)
      this.materials?.render()
      this.saveHistory(run)
      if (run.error || (!text && !run.materials.length)) {
        this.status.textContent = run.error ? this.transcriptionStatus(run) : this.text.empty
        if (!run.error) {
          this.document.defaultView.setTimeout(() => {
            if (this.run === run && this.status.textContent === this.text.empty) this.status.textContent = ''
          }, 3500)
        }
        this.note.textContent = ''
        this.stopSpeech()
      }
      this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:processing-complete'))
    } catch (error) { if (!run.abort.signal.aborted) this.failure(error, run) }
  }
  failure(error, run) {
    if (this.run !== run) return
    delete this.surface.dataset.recording
    this.note.textContent = ''
    this.status.textContent = this.text.errors[error.message] ?? this.text.error
    void this.cancel()
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:finish-recording', { detail: { reason: 'processing-error' } }))
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:processing-error'))
  }
  async cancel() {
    this.stopSpeech()
    const run = this.run; this.run = undefined
    if (run?.board?.points.length) this.previousBoard = { title: run.board.title, points:run.board.points, format:run.board.format, paragraph:run.board.paragraph }
    if (!run) return
    this.materials?.end()
    run.abort.abort(); run.queue = []; run.pending = []
    if (run.id && !run.done) await this.request('cancel', { id: run.id }).catch(() => {})
  }
  async dispose() {
    this.document.defaultView.clearTimeout(this.feedbackTimer)
    this.studio?.dispose()
    this.archive?.dispose()
    this.materials?.dispose()
    this.jobs.dispose()
    this.closeResult()
    await this.cancel()
    for (const [name, listener] of [['tide:recording-start', this.onStart], ['tide:recording-audio', this.onAudio], ['tide:recording-stop', this.onStop], ['tide:recording-discard', this.onCancel]]) this.document.removeEventListener(name, listener)
    this.document.getElementById('tide-switch')?.removeEventListener('click', this.onSwitch)
    this.document.defaultView.removeEventListener('pagehide', this.onHide)
  }
}

/** Read authenticated SSE transcript snapshots independently of PCM uploads. */
export async function followTranscript(id, onValue, signal) {
  const response = await fetch('/tide-voice/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }), signal })
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('pipeline_not_enabled')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let end
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, end); buffer = buffer.slice(end + 2)
        const data = event.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
        if (data) onValue(JSON.parse(data))
      }
      if (buffer.length > 2 ** 23) throw new Error('transcript_stream_invalid')
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

if (typeof document !== 'undefined' && document.getElementById('tide-home')) {
  const request = async (operation, payload, signal) => {
    const response = await fetch(`/tide-voice/${operation}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal })
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error(response.status === 404 ? 'pipeline_not_enabled' : 'voice_processing_failed')
    const result = await response.json()
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  new TideOutlineController({ document, request, follow: followTranscript, managed:true })
}
