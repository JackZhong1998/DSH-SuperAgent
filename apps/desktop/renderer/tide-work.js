import { topicLibrary } from './tide-topics.js'
/** Declarative views share their renderer with the isolated visual review. No model-supplied JS or HTML. */
function add(parent, tag, text, className) {
  const el = parent.ownerDocument.createElement(tag)
  if (className) el.className = className
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function action(parent, label, click) {
  const button = add(parent, 'button', label)
  button.type = 'button'
  button.onclick = click
  return button
}
const styles = `
.tide-app{font:16px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#222;overflow-wrap:anywhere;container-type:inline-size}
.tide-app *{box-sizing:border-box}
.tide-app h1{font-size:28px;line-height:1.3;margin:.3em 0}
.tide-app h3{margin:0 0 8px;line-height:1.45}
.tide-app p{margin:0 0 12px;white-space:pre-line}
.tide-app .grid{display:grid;gap:14px;grid-template-columns:repeat(var(--cols),minmax(0,1fr))}
.tide-app article{padding:18px;border-radius:18px;background:#ffffffc9;border:1px solid #eaeaea}
.tide-app article[data-located]{outline:2px solid #626d66;outline-offset:1px}
.tide-app .callout{border-left:4px solid var(--accent)}
.tide-app .metric p{font-size:28px;color:var(--accent)}
.tide-app textarea{display:block;width:100%;font:inherit;color:inherit;border-radius:12px;padding:12px;background:#fafafa;border:1px solid #dedede;margin:10px 0;resize:vertical}
.tide-app label{display:block}
.tide-app button,.tide-app a{font:inherit;font-size:14px;border:0;color:white;border-radius:20px;background:var(--accent);padding:8px 14px;margin:4px 8px 4px 0;cursor:pointer}
.tide-app button:disabled{opacity:.55}
.tide-app .agent output{display:block;white-space:pre-wrap;margin-top:14px}
.tide-app .agent,.tide-app .prompter{grid-column:1/-1}
.tide-app .screen{position:relative;aspect-ratio:16/9;background:#162238;border-radius:16px;overflow:hidden;margin-bottom:12px}
.tide-app video{width:100%;height:100%;object-fit:contain;transform:scaleX(-1)}
.tide-app video[controls]{transform:none}
.tide-app .cue{position:absolute;inset:4% 7% auto;max-height:45%;overflow:auto;background:#07112398;color:white;padding:10px 16px;white-space:pre-wrap;text-align:center;font-size:clamp(18px,4cqw,30px);line-height:1.5;border-radius:12px}
.tide-app input[type=range]{vertical-align:middle;accent-color:var(--accent)}
@container(max-width:480px){.tide-app .grid{grid-template-columns:1fr}}
`

function recorder(parent, script, callbacks) {
  const view = parent.ownerDocument.defaultView
  const screen = add(parent, 'div', '', 'screen')
  const video = add(screen, 'video')
  video.playsInline = true
  video.muted = true
  const cue = add(screen, 'div', '', 'cue')
  const label = add(parent, 'label', '提词速度  ')
  const speed = add(label, 'input')
  Object.assign(speed, { type:'range', min:'0', max:'100', value:'30' })
  const input = add(parent, 'textarea')
  input.setAttribute('aria-label', '口播文案')
  input.rows = 4
  input.value = input.textContent = script || ''
  input.oninput = () => { cue.textContent = input.value || '在下方输入口播文案' }
  input.oninput()
  const status = add(parent, 'p', '仅在本机录制，提词不会出现在成片里。')
  let stream, media, url, disposed = false, timer, position = 0
  const release = () => {
    view.clearInterval(timer)
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
    callbacks.recording?.(false)
  }
  const open = action(parent, '开启摄像头', async () => {
    open.disabled = true
    try {
      await callbacks.prepare?.()
      if (disposed) return
      callbacks.recording?.(true)
      const camera = await view.navigator.mediaDevices.getUserMedia({ video: true })
      if (disposed) { camera.getTracks().forEach(track => track.stop()); return }
      stream = camera
      // Electron authorizes the two devices separately.
      const mic = await view.navigator.mediaDevices.getUserMedia({ audio: true })
      if (disposed) { mic.getTracks().forEach(track => track.stop()); return }
      for (const track of mic.getAudioTracks()) stream.addTrack(track)
      video.controls = false
      video.muted = true
      video.srcObject = stream
      cue.hidden = false
      await video.play()
      start.disabled = false
      status.textContent = '预览中，点击开始录制。'
    } catch (error) {
      release()
      open.disabled = false
      status.textContent = '无法打开摄像头或麦克风，请检查设备与系统权限。'
    }
  })
  const start = action(parent, '开始录制', () => {
    if (media?.state === 'recording') { start.disabled = true; media.stop(); return }
    try {
      const chunks = []
      media = new view.MediaRecorder(stream)
      media.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      media.onerror = () => { status.textContent = '录制遇到错误，请重试。'; release(); open.disabled = false }
      media.onstop = () => {
        release()
        if (disposed) return
        open.disabled = false
        start.disabled = true
        start.textContent = '开始录制'
        if (!chunks.length) { status.textContent = '没有录到内容，请重试。'; return }
        if (url) view.URL.revokeObjectURL(url)
        const type = media.mimeType || chunks[0].type
        url = view.URL.createObjectURL(new view.Blob(chunks, { type }))
        video.srcObject = null
        video.src = url
        video.controls = true
        video.muted = false
        cue.hidden = true
        download.href = url
        download.download = '潮汐口播-' + Date.now() + (type.includes('mp4') ? '.mp4' : '.webm')
        download.hidden = false
        status.textContent = '请在离开前保存视频。'
      }
      media.start(1000)
      start.textContent = '停止录制'
      position = cue.scrollTop = 0
      const began = Date.now()
      timer = view.setInterval(() => {
        position += Number(speed.value) / 20
        cue.scrollTop = position
        status.textContent = '录制中 · ' + Math.floor((Date.now() - began) / 1000) + ' s'
      }, 50)
    } catch (error) { release(); open.disabled = false; start.disabled = true; status.textContent = '录制不可用，请重试。' }
  })
  start.disabled = true
  const download = add(parent, 'a', '保存视频')
  download.hidden = true
  return () => {
    disposed = true
    if (media?.state === 'recording') media.stop()
    release()
    if (url) view.URL.revokeObjectURL(url)
  }
}

function workflow(article,block,index,callbacks) {
  const key=callbacks.storageId && 'tide.workflow.v1.'+callbacks.storageId+'.'+index
  const input=add(article,'textarea')
  input.rows=5
  input.maxLength=16000
  input.setAttribute('aria-label',block.heading)
  const run=action(article,block.label,async()=>{
    if (!input.value.trim() || run.disabled) return
    run.disabled=input.readOnly=true
    status.textContent='正在处理…'
    try {
      const result=await callbacks.run({operation:'workflow',index,input:input.value})
      output.textContent=result.text
      status.textContent=''
      if (key) {
        try {
          article.ownerDocument.defaultView.localStorage.setItem(key,JSON.stringify({input:input.value,text:result.text}))
        } catch { status.textContent='未能保存，请复制结果。' }
      }
    } catch { status.textContent='未完成，请稍后重试。' }
    finally { input.readOnly=false; update() }
  })
  const status=add(article,'span')
  status.setAttribute('role','status')
  const output=add(article,'output')
  if (key) {
    try {
      const saved=JSON.parse(article.ownerDocument.defaultView.localStorage.getItem(key))
      if (saved) {input.value=saved.input;output.textContent=saved.text}
    } catch {status.textContent='上次结果暂时无法读取'}
  }
  function update() { run.disabled=!callbacks.run || !input.value.trim() }
  input.oninput=()=>{update(); if(output.textContent) status.textContent='下方为上次结果'}
  update()
}

export function buildView(document, result, callbacks = {}) {
  if (result.plugin === 'topics' || callbacks.kind === 'topics') return topicLibrary(document,result,callbacks)
  const root = document.createElement('div')
  root.className = 'tide-app'
  root.style.setProperty('--accent', result.accent)
  root.style.setProperty('--cols', String(result.columns))
  add(root, 'h1', result.title)
  add(root, 'p', result.intro)
  const grid = add(root, 'div', '', 'grid')
  let dispose
  for (const [index,block] of result.blocks.entries()) {
    const article = add(grid, 'article', '', block.type)
    if (block.heading) add(article, 'h3', block.heading)
    if (block.body) add(article, 'p', block.body)
    for (const item of block.items ?? []) {
      const label = add(article, 'label')
      add(label, 'input').type = 'checkbox'
      label.append(' ' + item)
    }
    if (block.type === 'agent') workflow(article,block,index,callbacks)
    if (block.type === 'topic') {
      const script = add(article, 'textarea')
      script.rows = 5
      script.setAttribute('aria-label', '口播文案')
      script.value = script.textContent = block.script
      action(article, '用这篇稿子录制', () => callbacks.use?.(script.value))
    }
    if (block.type === 'prompter') dispose = recorder(article, callbacks.script ?? block.script, callbacks)
  }
  return { root, dispose, styles, markup: '<style>body{background:#fff;margin:26px}' + styles + '</style>' + root.outerHTML }
}

export const states = { queued:'等待执行', running:'执行中', preview:'生成审核预览', audit:'审核中', fixing:'修改中', done:'已完成', blocked:'需要处理', stopped:'已取消' }
const terminal = new Set(['done','blocked','stopped'])
function today() {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
const storageKey = 'tide.daily.topics.v1'

/** Independent jobs own their cancellation and correction loop, not the recording lifecycle. */
export class TideJobs {
  constructor({ document, request, notify }) {
    Object.assign(this, { document, request, notify, jobs: [], plans: [] })
    this.view = document?.defaultView ?? globalThis
  }
  startDaily() {
    try { this.plans = JSON.parse(this.view.localStorage.getItem(storageKey) || '[]').filter(p => p.task?.kind === 'topics') }
    catch (error) { this.plans = [] }
    for (const plan of this.plans) {
      if (plan.date === today() && plan.completed === plan.date && plan.result) this.jobs.push({ task:plan.task, state:'done', result:plan.result, date:plan.date, plan })
    }
    this.due()
    this.timer = this.view.setInterval(() => this.due(), 60000)
    if (this.jobs.length) this.notify()
  }
  save() {
    try { this.view.localStorage.setItem(storageKey, JSON.stringify(this.plans)) }
    catch (error) { this.storageError = true }
  }
  due() {
    for (const plan of this.plans) {
      if (!this.jobs.some(j => j.plan === plan && (j.date === today() || !terminal.has(j.state)))) this.enqueue(plan.task, plan)
    }
  }
  submit(tasks, session) {
    for (const task of tasks ?? []) {
      if (this.jobs.some(j => j.task.project === task.project && j.session === session && j.task.kind === task.kind &&
        (j.task.source === task.source || j.task.brief === task.brief || j.task.title === task.title))) continue
      let plan
      if (task.daily && task.kind === 'topics') {
        if (this.plans.some(p => p.task.project === task.project && p.task.source === task.source)) continue
        plan = { task }
        this.plans.push(plan)
      }
      this.enqueue(task, plan, session)
    }
  }
  enqueue(task, plan, session) {
    const job = { task, plan, session, history:[], date: today(), state:'queued', attempt:0, feedback:[], previous:plan?.result?.blocks?.map(b => b.heading) }
    if (plan) { plan.date = job.date; this.save() }
    this.jobs.unshift(job)
    this.notify(job)
    this.pump()
  }
  pump() {
    const slots = 3 - this.jobs.filter(j => j.abort && !terminal.has(j.state)).length
    for (const job of this.jobs.filter(j => j.state === 'queued').reverse().slice(0, Math.max(0,slots))) job.promise = this.run(job)
  }
  summary() {
    return this.jobs.slice(0, 16).map(j => ({ title:j.task.title, kind:j.task.kind, state:states[j.state], status:j.status, fixes:j.feedback }))
  }
  async run(job) {
    const abort = job.abort = new AbortController()
    const { signal } = abort
    const set = state => { signal.throwIfAborted(); job.state = state; this.notify(job) }
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        job.attempt = attempt
        set(attempt === 1 ? 'running' : 'fixing')
        const payload = { task:job.task, date:job.date, previous:job.previous, feedback:job.feedback, result:job.result }
        let result
        try { result = await this.request('execute', payload, signal, job) }
        catch (error) {
          if (signal.aborted || attempt === 3 || !/^(missing_|unsupported_block|invalid_artifact)/u.test(error.message)) throw error
          job.feedback = [error.message]
          continue
        }
        signal.throwIfAborted()
        job.version = (job.version ?? 0) + 1
        job.result = result
        job.status = undefined
        let image
        if (['topics','page','recorder'].includes(job.task.kind)) {
          set('preview')
          image = this.capture ? await this.capture(job, signal) : await this.view.dshTidePreview?.render(buildView(this.document, result).markup)
          if (!image) throw new Error('preview_required')
        }
        set('audit')
        const audit = await this.request('audit', { task:job.task, result, image, date:job.date, feedback:job.feedback }, signal, job)
        signal.throwIfAborted()
        job.status = audit.status
        if (!audit.pass) job.history.push({ status:audit.status, fixes:audit.fixes })
        job.feedback = audit.pass ? [] : audit.fixes.length ? audit.fixes : [audit.status]
        if (audit.pass) {
          if (job.plan) { job.plan.result = result; job.plan.completed = job.date; this.save() }
          set('done')
          return
        }
        this.notify(job)
      }
      set('blocked')
    } catch (error) {
      if (signal.aborted) return
      job.status = job.state === 'preview' ? '无法生成页面截图，尚未完成视觉审核。' :
        job.state === 'audit' ? '审核未完成，保留草稿。' : '本次执行未完成，可重试。'
      set('blocked')
    } finally {
      job.abort = undefined
      this.pump()
    }
  }
  draw(parent, open) {
    parent.replaceChildren()
    parent.hidden = !this.jobs.length
    if (parent.hidden) return
    add(parent, 'h2', '任务 · ' + this.jobs.filter(j => !terminal.has(j.state)).length + ' 进行中')
    if (this.storageError) add(parent, 'p', '每日设置无法保存，当前仅本次打开有效。')
    for (const job of this.jobs) {
      const row = add(parent, 'section')
      add(row, 'strong', job.task.title)
      add(row, 'small', states[job.state] + (job.attempt > 1 ? ' · 第 ' + job.attempt + ' 轮' : ''))
      if (job.status) add(row, 'p', job.status)
      for (const issue of job.feedback ?? []) add(row, 'p', issue)
      if (job.history?.length && job.state === 'done') {
        const history = add(row, 'details')
        add(history, 'summary', '返工记录 · ' + job.history.length)
        for (const round of job.history) add(history, 'p', [round.status, ...round.fixes].join(' · '))
      }
      if (job.result) action(row, job.state === 'done' ? '查看成果' : '查看草稿', () => open(job.result))
      if (!terminal.has(job.state)) action(row, '取消', () => { job.state = 'stopped'; job.abort?.abort(); this.notify(); this.pump() })
      if (job.state === 'blocked') action(row, '重试', () => { job.state = 'queued'; this.notify(); this.pump() })
      if (job.plan && job.date === job.plan.date && this.plans.includes(job.plan)) action(row, '停止每日更新', () => {
        this.plans = this.plans.filter(plan => plan !== job.plan)
        this.save(); this.notify()
      })
    }
  }
  dispose() {
    this.view.clearInterval(this.timer)
    for (const job of this.jobs) { if (!terminal.has(job.state)) job.state = 'stopped'; job.abort?.abort() }
  }
}
