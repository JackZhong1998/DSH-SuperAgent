import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { withTideHome } from '../src/tide-home-document.ts'
import { serveWebDocument } from '../src/web-document.ts'
import { TideOutlineController } from '../renderer/tide-outline.js'
import { SettingsSheet } from '../renderer/gesture/settings.js'

const outlineStyles = await readFile(new URL('../renderer/tide-outline.css', import.meta.url), 'utf8')

const templatePath = new URL('../renderer/tide-home.html', import.meta.url)
const template = await readFile(templatePath, 'utf8')
const entry = '<html><head></head><body><div id="root"><textarea aria-label="Draft">keep this draft</textarea></div><script src="assets/app.js"></script></body></html>'

function runPage(application = true, picker) {
  const html = application ? withTideHome(entry, template, 'zh') : template
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(window) {
      window.HTMLCanvasElement.prototype.getContext = () => null
      if (picker) window.__DSH_TIDE_ITEMS_PICKER__ = { pick: picker }
    },
  })
  return { dom, document: dom.window.document,
    home: dom.window.document.getElementById('tide-home'),
    root: dom.window.document.getElementById('root'),
    enter: dom.window.document.getElementById('tide-switch'),
    back: dom.window.document.getElementById('tide-return') }
}

test('desktop entry retains its application with a plain white landing and frosted view switches', () => {
  const html = withTideHome(entry, template, 'zh')
  const doc = new JSDOM(html).window.document
  assert.equal(doc.body.hasAttribute('data-tide-home-active'), true)
  assert.equal(doc.body.dataset.tideLocale, 'zh')
  assert.match(html, /<div inert id="root">/u)
  assert.match(html, /assets\/app\.js/u)
  assert.match(html, /id="tide-return"/u)
  assert.match(html, /backdrop-filter: blur\(20px\)/u)
  for (const [id, label] of [['tide-switch', '工作台'], ['tide-return', '潮汐']]) {
    const button = doc.getElementById(id)
    assert.equal(button.textContent.trim(), label)
    assert.equal(button.querySelector('.tide-mode-orb').getAttribute('aria-hidden'), 'true')
    assert.equal(button.hasAttribute('title'), false)
  }
  assert.match(html, /--tide-paper: #fff;[\s\S]*?background: var\(--tide-paper\);/u)
  assert.equal(doc.querySelector('.sky-cirrus, .sky-filter'), null)
  assert.notEqual(doc.defaultView.getComputedStyle(doc.querySelector('.tide-atmosphere')).display, 'none')
  assert.equal(doc.querySelector('#tide-draft').placeholder, '补充文字、粘贴链接，或拖入文件')
  doc.defaultView.close()
})

test('the Tide switch occupies the top strip and settings belong only to Tide', () => {
  const page = runPage()
  const settings = new SettingsSheet(page.document, 'zh')
  try {
    assert.equal(settings.host.parentElement, page.home)
    settings.trigger.click()
    page.enter.click()
    assert.equal(settings.panel.open, false)
    assert.equal(settings.trigger.closest('[hidden]'), page.home)
    assert.equal(page.back.hidden, false)
    assert.equal(page.dom.window.getComputedStyle(page.back).top, '10px')
    page.back.click()
    assert.equal(settings.trigger.closest('[hidden]'), null)
    settings.trigger.click()
    assert.equal(settings.panel.open, true)
  } finally { settings.dispose(); page.dom.window.close() }
})

test('the macOS title strip stays draggable without task tabs and yields to settings', () => {
  const page = runPage()
  try {
    const strip = page.home.querySelector('.tide-window-drag')
    assert.equal(page.home.querySelector('#tide-task-dial, #tide-task-stage, [role=tablist]'), null)
    const { window } = page.dom
    assert.equal(strip.getAttribute('aria-hidden'), 'true')
    assert.match(template, /\.tide-window-drag\s*\{[^}]*-webkit-app-region:\s*drag/u)
    assert.doesNotMatch(template, /\.tide-header[^{}]*\{[^}]*-webkit-app-region:\s*drag/u)
    const historyStyle=outlineStyles.match(/#tide-home \.tide-archive-trigger\s*\{([^}]+)\}/u)[1]
    assert.match(historyStyle,/margin-left:auto/u)
    assert.match(historyStyle,/-webkit-app-region:\s*no-drag/u)
    assert.doesNotMatch(historyStyle,/position:\s*(fixed|absolute)/u)
    assert.equal(window.getComputedStyle(strip).display, 'none')
    page.document.documentElement.dataset.platform = 'win32'
    assert.equal(window.getComputedStyle(strip).display, 'none')
    page.document.documentElement.dataset.platform = 'darwin'
    assert.equal(window.getComputedStyle(strip).display, 'block')
    const settings = new SettingsSheet(page.document, 'zh')
    try {
      settings.trigger.click()
      assert.equal(settings.panel.open, true)
      assert.equal(window.getComputedStyle(strip).display, 'none')
      settings.dismiss.click()
      assert.equal(settings.panel.open, false)
      assert.equal(window.getComputedStyle(strip).display, 'block')
      page.enter.click()
      assert.equal(window.getComputedStyle(strip).display, 'none')
      page.back.click()
      assert.equal(window.getComputedStyle(strip).display, 'block')
    } finally { settings.dispose() }
  } finally { page.dom.window.close() }
})

test('both directions remain localized for English and unsupported locales', () => {
  for (const locale of ['en', 'fr']) {
    const html = withTideHome(entry, template, locale)
    assert.match(html, /Switch to workspace/u)
    assert.match(html, /aria-label="Tide home"/u)
    assert.match(html, /aria-label="Switch to tide home"/u)
    assert.match(html, />Tide<\/span>/u)
    assert.match(html, />Workspace<\/span>/u)
    assert.doesNotMatch(html, /切换到|>工作台<\/span>|>潮汐<\/span>/u)
  }
})

test('a malformed packaged template is rejected', () => {
  assert.throws(() => withTideHome(entry, '', 'zh'), /incomplete/u)
})

test('repeated bidirectional switching preserves the same root, draft, controls and active focus', () => {
  const page = runPage()
  try {
    const root = page.root
    const textarea = root.querySelector('textarea')
    assert.equal(page.back.hidden, true)
    for (let i = 0; i < 5; i++) {
      page.enter.click()
      assert.equal(page.home.hidden, true)
      assert.equal(page.back.hidden, false)
      assert.equal(page.home.hasAttribute('data-paused'), true)
      textarea.value = 'unsent task'
      textarea.focus()
      page.back.dispatchEvent(new page.dom.window.Event('pointerdown'))
      page.back.click()
      assert.equal(page.home.hidden, false)
      assert.equal(page.back.hidden, true)
      assert.equal(page.home.hasAttribute('data-paused'), false)
      assert.equal(page.document.activeElement, page.home)
      page.enter.click()
      assert.equal(page.document.activeElement, textarea)
      assert.equal(page.root, root)
      assert.equal(textarea.value, 'unsent task')
    }
  } finally { page.dom.window.close() }
})

test('workspace onboarding retains its inert lock and is revealed on exit from home', () => {
  const page = runPage()
  try {
    assert.match(template, /body\[data-tide-home-active\] > \[data-document-portal\]\s*\{\s*display: none !important/u)
    const portal = page.document.createElement('div')
    portal.setAttribute('data-document-portal', '')
    portal.innerHTML = '<section data-desktop-onboarding><h1 tabindex="-1">Welcome</h1></section>'
    page.document.body.append(portal)
    const previous = page.root.inert
    page.root.inert = true
    page.enter.click()
    assert.equal(page.root.inert, true)
    assert.equal(page.document.activeElement, portal.querySelector('h1'))
    assert.equal(page.document.body.hasAttribute('data-tide-home-active'), false)
    page.root.inert = previous
    assert.equal(page.root.inert, false)
  } finally { page.dom.window.close() }
})

test('an unmounted workspace leaves the tide and its draft intact until the workspace is ready', () => {
  const page = runPage()
  try {
    const textarea = page.root.firstElementChild
    page.root.replaceChildren()
    const field = page.document.getElementById('tide-draft')
    const notice = page.document.getElementById('tide-notice')
    const retry = page.document.getElementById('tide-workspace-retry')
    let switches = 0
    page.enter.addEventListener('click', () => { switches++ })
    page.enter.click()
    assert.equal(page.home.hidden, false)
    assert.equal(page.back.hidden, true)
    assert.equal(retry.hidden, false)
    assert.match(notice.textContent, /工作台暂未就绪/u)
    field.value = '保留草稿'
    retry.click()
    assert.equal(retry.hidden, true)
    assert.equal(field.value, '保留草稿')
    assert.equal(switches, 0)
    page.root.append(textarea)
    page.enter.click()
    assert.equal(notice.hidden, true)
    assert.equal(page.home.hidden, true)
    assert.equal(page.back.hidden, false)
    assert.equal(switches, 1)
    page.back.click()
    assert.equal(field.value, '保留草稿')
  } finally { page.dom.window.close() }
})

test('standalone page explains the unavailable workspace without showing a fake application', () => {
  const page = runPage(false)
  try {
    page.enter.click()
    assert.equal(page.home.hidden, false)
    assert.equal(page.back.hidden, true)
    assert.equal(page.document.getElementById('tide-notice').hidden, false)
  } finally { page.dom.window.close() }
})

test('desktop fluid animates with the voice outline stylesheet present, pauses in the workspace, and honors reduced motion', async () => {
  const frames = new Map()
  const times = []
  const uniforms = new Map()
  let nowMs = 0
  let id = 0
  let motionChanged
  const motion = { matches: false, addEventListener: (_, cb) => { motionChanged = cb }, removeEventListener() {} }
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    getUniformLocation: (_, key) => key,
    uniform1f: (key, value) => { uniforms.set(key, value); if (key === 'time') times.push(value) },
  }, { get: (target, key) => target[key] ?? (() => ({})) })
  const dom = new JSDOM(withTideHome(entry, template, 'zh'), {
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => gl
      w.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 1280, height: 300 })
      w.matchMedia = () => motion
      w.performance.now = () => nowMs
      w.requestAnimationFrame = cb => { frames.set(++id, cb); return id }
      w.cancelAnimationFrame = key => frames.delete(key)
    },
  })
  const tick = now => {
    assert.equal(frames.size, 1)
    nowMs = now
    const [key, cb] = [...frames][0]; frames.delete(key); cb(now)
  }
  try {
    const d = dom.window.document
    const emit = (name, samples) => d.dispatchEvent(new dom.window.CustomEvent(`tide:recording-${name}`, { detail: { samples } }))
    const advance = steps => { for (let i = 0; i < steps; i++) tick(nowMs + 40) }
    const audio = value => emit('audio', new Float32Array(128).fill(value))
    assert.equal(frames.size, 1)
    assert.ok(times.length > 0)
    audio(.2); advance(3)
    assert.ok(times.at(-1) > times[0])
    assert.equal(uniforms.get('recording'), 0)
    assert.equal(uniforms.get('voice'), 0)
    emit('start'); advance(3)
    assert.ok(uniforms.get('recording') > .15 && uniforms.get('recording') < .6, 'the white front should climb, not flash on')
    advance(15)
    assert.ok(uniforms.get('recording') > .9)
    assert.equal(uniforms.get('voice'), 0)
    for (let i = 0; i < 8; i++) { audio(.025); advance(1) }
    const softVoice = uniforms.get('voice')
    for (let i = 0; i < 8; i++) { audio(.20); advance(1) }
    assert.ok(softVoice > 0 && uniforms.get('voice') > softVoice + .4)
    advance(30)
    assert.ok(uniforms.get('voice') < .01 && uniforms.get('recording') > .99)
    emit('stop'); advance(1)
    assert.ok(uniforms.get('recording') > 0 && uniforms.get('recording') < 1)
    advance(40); assert.ok(uniforms.get('recording') < .01)
    d.getElementById('tide-switch').click(); await Promise.resolve()
    assert.equal(frames.size, 0)
    d.getElementById('tide-return').click(); await Promise.resolve()
    assert.equal(frames.size, 1)
    motion.matches = true
    motionChanged()
    assert.equal(frames.size, 0)
    emit('start'); audio(.45)
    assert.equal(uniforms.get('recording'), 1)
    assert.equal(uniforms.get('voice'), 0)
    emit('discard')
    assert.equal(uniforms.get('recording'), 0)
    assert.equal(frames.size, 0)
  } finally { dom.window.close() }
})

test('voice outline coexists with the desktop tide and composer before and during recording', async () => {
  const page = runPage()
  const style = page.document.createElement('style')
  style.textContent = outlineStyles
  page.document.head.append(style)
  const outline = new TideOutlineController({ document: page.document,
    request: async operation => operation === 'start' ? { id: 'test-outline' } : {},
  })
  try {
    const assertVisible = () => {
      for (const id of ['tide-composer', 'tide-fluid']) {
        const element = page.document.getElementById(id)
        assert.equal(element.hidden, false)
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          assert.notEqual(page.dom.window.getComputedStyle(ancestor).display, 'none')
        }
      }
    }
    assert.equal(outline.surface.hidden, true)
    assertVisible()
    page.document.dispatchEvent(new page.dom.window.CustomEvent('tide:recording-start', { detail: {} }))
    assert.equal(outline.surface.hidden, false)
    assertVisible()
  } finally { await outline.dispose(); page.dom.window.close() }
})

const tick=()=>new Promise(resolve=>setImmediate(resolve))
function paste(page,text,target=page.home) {
  const event=new page.dom.window.Event('paste',{bubbles:true,cancelable:true})
  Object.defineProperty(event,'clipboardData',{value:{files:[],getData:()=>text}})
  target.dispatchEvent(event)
  return event.defaultPrevented
}

test('Tide keeps materials on the current recording, including delayed transcript updates',async()=>{
  const page=runPage(true,async()=>[{path:'/clips',directory:true}])
  const {document,dom,home}=page
  const requests=[]
  const c=new TideOutlineController({document,request:async(op,value)=>{
    requests.push([op,value])
    if(op==='start')return {id:'voice'}
    if(op==='finish')return {text:'剪视频',saved:true}
    return {noop:true}
  }})
  try {
    const field=document.getElementById('tide-draft')
    assert.equal(paste(page,'https://example.org',field),false)
    assert.equal(paste(page,'https://example.org'),true)
    await tick()
    c.start({})
    await tick()
    const run=c.run
    document.getElementById('tide-pick-file').click()
    await tick()
    c.update(run,'剪视频',false,{semanticEnd:3})
    field.value='控制在30秒';field.dispatchEvent(new dom.window.Event('input'))
    field.form.requestSubmit()
    await tick()
    assert.equal(c.run,run)
    assert.equal(home.hidden,false)
    assert.deepEqual(run.materials.map(x=>x.kind),['链接','文件夹','文字'])
    assert.match(c.references.textContent,/clips/u)
    assert.match(requests.filter(([op])=>op==='report').at(-1)[1].text,/控制在30秒/u)
    await c.finish(run)
    assert.equal(requests.find(([op])=>op==='finish')[1].materials.length,3)
    assert.equal(document.getElementById('tide-files').hidden,true)
    assert.match(c.references.textContent,/example.org/u)
    c.start({})
    assert.equal(c.run.materials.length,0)
  } finally {await c.dispose();dom.window.close()}
})

test('drop, deduplicate, remove and submit without handing off to the workspace',async()=>{
  const page=runPage()
  const {document,home,dom}=page
  const calls=[]
  dom.window.__DSH_HOST_PATHS__={pathFor:file=>'/local/'+file.name}
  const c=new TideOutlineController({document,request:async(op,data)=>{
    calls.push([op,data])
    if(op==='input')return {id:'typed'}
    return {noop:true}
  }})
  try {
    const files=[new dom.window.File(['x'],'a.mp4')]
    for(const type of ['dragover','drop','drop']){
      const event=new dom.window.Event(type,{bubbles:true,cancelable:true})
      Object.defineProperty(event,'dataTransfer',{value:{files,types:['Files'],getData:()=>''}})
      home.dispatchEvent(event)
      assert.equal(event.defaultPrevented,true)
      await tick()
    }
    assert.equal(document.querySelectorAll('#tide-files li').length,1)
    document.querySelector('#tide-files button').click()
    assert.equal(document.getElementById('tide-files').hidden,true)
    paste(page,'/clips/film.mp4')
    await tick()
    paste(page,'整理素材')
    document.getElementById('tide-composer').requestSubmit()
    await tick()
    assert.equal(home.hidden,false)
    assert.equal(c.run.id,'typed')
    assert.equal(calls[0][1].materials[0].path,'/clips/film.mp4')
    assert.equal(calls[1][1].text,'整理素材')
  } finally {await c.dispose();dom.window.close()}
})

test('desktop response adds the landing only to the application entry and retains its boot injection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tide-home-'))
  try {
    await writeFile(join(root, 'index.html'), entry)
    await writeFile(join(root, 'asset.js'), 'asset')
    const landing = { template: templatePath, locale: 'zh' }
    const response = await serveWebDocument(new Request('dsh-app://app/'), root, landing)
    const html = await response.text()
    assert.equal(response.status, 200)
    assert.match(html, /Promise\.withResolvers\(\)/u)
    assert.match(html, /id="tide-home"/u)
    assert.match(html, /id="tide-return"/u)
    assert.equal(await (await serveWebDocument(new Request('dsh-app://app/asset.js'), root, landing)).text(), 'asset')
    assert.doesNotMatch(await (await serveWebDocument(new Request('dsh-app://shell/index.html'), root)).text(), /id="tide-home"/u)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a picker finishing after a recording cannot attach to the next input',async()=>{
  let resolve
  const page=runPage(true,()=>new Promise(done=>{resolve=done}))
  const c=new TideOutlineController({document:page.document,request:async op=>op==='start'?{id:'record'}:{text:''}})
  try {
    c.start({})
    page.document.getElementById('tide-pick-file').click()
    await c.finish(c.run)
    c.start({})
    resolve([{path:'/private/old.mov'}])
    await tick()
    assert.deepEqual(c.run.materials,[])
    assert.match(page.document.getElementById('tide-compose-status').textContent,/输入已切换/u)
  } finally {await c.dispose();page.dom.window.close()}
})

test('clipboard image bytes stay out of reports and dropping a folder on a task targets only that job',async()=>{
  const page=runPage()
  const {document,home,dom}=page
  const calls=[]
  const job={id:'video',task:{title:'旅行剪辑'},state:'done',updated:1}
  dom.window.__DSH_TIDE_ITEMS_PICKER__={resolve:async input=>typeof input==='string'?
    {path:input,directory:true}:{path:'/local/paste.png',thumbnail:'data:image/png;base64,AAAA'}}
  dom.window.__DSH_HOST_PATHS__={pathFor:file=>file.type?'':'/local/materials'}
  const c=new TideOutlineController({document,managed:true,request:async(op,data)=>{
    calls.push([op,data])
    if(op==='desk') return {jobs:[job],revision:1,previews:[]}
    if(op==='start') return {id:'record'}
    return {noop:true}
  }})
  try {
    await tick()
    c.start({})
    await tick()
    const pasteEvent=new dom.window.Event('paste',{bubbles:true,cancelable:true})
    Object.defineProperty(pasteEvent,'clipboardData',{value:{files:[{type:'image/png',size:4,arrayBuffer:async()=>new ArrayBuffer(4)}],getData:()=>''}})
    home.dispatchEvent(pasteEvent)
    await tick()
    assert.equal(c.run.materials[0].kind,'图片')
    assert.equal(document.querySelectorAll('#tide-files img').length,1)
    c.update(c.run,'帮我整理',false,{semanticEnd:4})
    await tick()
    const report=calls.find(([op])=>op==='report')
    assert.doesNotMatch(JSON.stringify(report),/base64|thumbnail/u)
    const drop=new dom.window.Event('drop',{bubbles:true,cancelable:true})
    Object.defineProperty(drop,'dataTransfer',{value:{files:[{type:''}],types:['Files'],getData:()=>''}})
    c.desk.toggle.click()
    document.querySelector('.desk-job').dispatchEvent(drop)
    await tick()
    const request=calls.find(([,value])=>value.action==='materials')[1]
    assert.equal(request.id,'video')
    assert.equal(request.materials[0].kind,'文件夹')
    assert.equal(c.run.materials.length,1)
    assert.equal(home.hidden,false)
  } finally {await c.dispose();dom.window.close()}
})

test('folder-only send collapses the floating composer and carries the reference into exactly one recording',async()=>{
  const page=runPage(true,async()=>[{path:'/local/旅行素材',directory:true}])
  const {document,dom}=page
  const calls=[]
  const c=new TideOutlineController({document,request:async(op,value)=>{
    calls.push([op,structuredClone(value)])
    if(op==='start' || op==='input') return {id:op}
    if(op==='finish') return {saved:true,text:'剪一条短片'}
    return {noop:true}
  }})
  try {
    const form=document.getElementById('tide-composer')
    const status=document.getElementById('tide-compose-status')
    const send=document.getElementById('tide-send')
    const attached=document.getElementById('tide-attached')
    const field=document.getElementById('tide-draft')
    assert.equal(form.hasAttribute('data-filled'),false)
    assert.equal(send.disabled,true)
    assert.doesNotMatch(outlineStyles,/--tide-input-clearance/u)
    document.getElementById('tide-pick-file').click()
    await tick()
    assert.equal(status.hidden,true)
    assert.equal(field.value,'')
    assert.equal(send.disabled,false)
    send.click()
    await tick()
    assert.deepEqual(calls.map(x=>x[0]),['input'])
    assert.equal(calls[0][1].text,'')
    assert.equal(calls[0][1].materials[0].path,'/local/旅行素材')
    assert.equal(status.textContent,'')
    assert.equal(attached.hidden,false)
    assert.equal(form.hasAttribute('data-filled'),false)
    assert.equal(send.disabled,true)
    c.start({})
    await tick()
    c.update(c.run,'剪一条短片',false,{semanticEnd:5})
    await tick()
    assert.equal(calls.find(([op])=>op==='report')[1].materials[0].path,'/local/旅行素材')
    assert.equal(c.run.materials.length,1)
    assert.equal(page.home.hidden,false)
    await c.finish(c.run)
    c.start({})
    assert.equal(c.run.materials.length,0)
  } finally { await c.dispose();dom.window.close() }
})

test('while recording, send links directly to that recording and removal leaves no banner',async()=>{
  const page=runPage(true,async()=>[{path:'/clips',directory:true}])
  const {document,dom}=page
  const calls=[]
  const c=new TideOutlineController({document,request:async(op,value)=>{
    calls.push([op,structuredClone(value)])
    return {id:'live-id'}
  }})
  try {
    c.start({})
    const run=c.run
    document.getElementById('tide-pick-file').click()
    await tick()
    document.getElementById('tide-send').click()
    await tick()
    assert.deepEqual(calls.map(x=>x[0]),['start','materials'])
    assert.equal(calls[1][1].id,'live-id')
    assert.equal(calls[1][1].materials[0].path,'/clips')
    assert.equal(c.run,run)
    assert.equal(run.finishing,false)
    assert.match(c.references.textContent,/clips/u)
    document.getElementById('tide-attached').click()
    document.querySelector('#tide-files button').click()
    assert.equal(run.materials.length,0)
    assert.equal(document.getElementById('tide-compose-status').textContent,'')
    assert.equal(document.getElementById('tide-composer').hasAttribute('data-filled'),false)
  } finally { await c.dispose();dom.window.close() }
})

test('failed attachment-only submission remains retryable without sending a synthetic message',async()=>{
  const page=runPage()
  const c=new TideOutlineController({document:page.document,request:async()=>{throw new Error('offline')}})
  try {
    paste(page,'https://example.org/clip')
    await tick()
    const send=page.document.getElementById('tide-send')
    send.click()
    await tick()
    assert.equal(send.disabled,false)
    assert.equal(page.document.querySelectorAll('#tide-files li').length,1)
    assert.equal(page.document.getElementById('tide-compose-status').hidden,false)
  } finally {await c.dispose();page.dom.window.close()}
})
