/** User-facing hand gesture checks without acquiring a real camera. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { HandScrollMotion, scrollPage } from '../renderer/gesture/scroll.js'
import { GestureController } from '../renderer/gesture/controller.js'
import { HandActivity, GesturePreference } from '../renderer/gesture/activity.js'

test('standby runs at low frequency, hand acquisition arms before accepting actions and loss returns to standby', () => {
  const a = new HandActivity()
  assert.equal(a.shouldInfer(0), true); assert.equal(a.shouldInfer(100), false); assert.equal(a.shouldInfer(334), true)
  assert.equal(a.observe(true, 334), false); assert.equal(a.mode, 'arming')
  for (let t = 384; t < 634; t += 50) assert.equal(a.observe(true, t), false)
  assert.equal(a.observe(true, 634), true); assert.equal(a.mode, 'active')
  assert.equal(a.shouldInfer(650), true); assert.equal(a.shouldInfer(675), false); assert.equal(a.shouldInfer(700), true)
  assert.equal(a.observe(false, 750), false); a.observe(false, 1350); assert.equal(a.mode, 'standby')
  assert.equal(a.shouldInfer(1400), true); assert.equal(a.shouldInfer(1500), false)
  assert.equal(a.observe(true, 1740), false)
})

test('an active hand tolerates a brief missed detection without acting while absent or rearming on return', () => {
  const a = new HandActivity()
  for (let t = 0; t <= 350; t += 50) a.observe(true, t)
  assert.equal(a.mode, 'active')
  assert.equal(a.observe(false, 400), false)
  assert.equal(a.observe(true, 450), true)
  assert.equal(a.observe(false, 500), false)
  assert.equal(a.observe(true, 750), false)
  assert.equal(a.mode, 'arming')
  a.observe(false, 800); a.observe(false, 1400)
  assert.equal(a.mode, 'standby')
  assert.equal(a.observe(true, 1450), false)
})

test('local preference defaults off and remembers both explicit choices', () => {
  const dom = new JSDOM('', { url: 'http://localhost' }), p = new GesturePreference(dom.window)
  try {
    assert.equal(p.read(), false); assert.equal(p.write(true), true); assert.equal(new GesturePreference(dom.window).read(), true)
    assert.equal(p.write(false), true); assert.equal(p.read(), false)
  } finally { dom.window.close() }
})

test('saved enabled state resumes on remount and disabling persists without reactivating', async () => {
  const f = fixture()
  try {
    await f.controller.start(); assert.equal(new GesturePreference(f.dom.window).read(), true)
    f.controller.dispose()
    const next = new GestureController(f.document, 'zh', async () => ({ close() {}, detectForVideo() { return { landmarks: [], handedness: [] } } }))
    await next.ready; assert.equal(f.requests(), 2); assert.equal(next.toggle.checked, true)
    next.disable(); assert.equal(new GesturePreference(f.dom.window).read(), false); next.dispose()
  } finally { f.dom.window.close() }
})

function hand(y, x = .5) { return Array.from({ length: 21 }, (_, i) => ({ x: x + (i === 17 ? .08 : 0), y, z: 0 })) }
function stable(motion, y = .5) { for (let i = 0; i < 6; i++) motion.update(hand(y), 100 + i * 50, 'Right') }

test('vertical motion scrolls in both directions; holding still and horizontal motion do not', () => {
  const motion = new HandScrollMotion(); stable(motion)
  assert.ok(motion.update(hand(.55), 400, 'Right') > 0)
  stable(motion)
  assert.ok(motion.update(hand(.45), 450, 'Right') < 0)
  motion.reset(); stable(motion)
  assert.equal(motion.update(hand(.5, .56), 400, 'Right'), 0)
  assert.equal(motion.update(hand(.5, .56), 450, 'Right'), 0)
})

test('loss, hand switch, camera stalls and large jumps re-anchor without scrolling', () => {
  for (const [landmarks, time, side] of [[undefined, 400, 'Right'], [hand(.55), 400, 'Left'], [hand(.55), 900, 'Right'], [hand(.8), 400, 'Right']]) {
    const motion = new HandScrollMotion(); stable(motion)
    assert.equal(motion.update(landmarks, time, side), 0)
  }
})

function page() {
  const dom = new JSDOM('<html><body><div id="tide-home" hidden></div><div id="root"><aside style="overflow-y:auto"></aside><main style="overflow-y:auto"></main></div></body></html>', { pretendToBeVisual: true, url: 'http://localhost' })
  dom.window.document.hasFocus = () => true
  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, value: false })
  const main = dom.window.document.querySelector('main')
  Object.defineProperties(main, { scrollHeight: { value: 2200 }, clientHeight: { value: 600 } })
  main.getBoundingClientRect = () => ({ x: 200, y: 0, left: 200, right: 1000, top: 0, bottom: 600, width: 800, height: 600 })
  return { dom, document: dom.window.document, main }
}

test('page scroll uses real primary content, clamps at edges and never scrolls a dialog', () => {
  const p = page()
  try {
    assert.equal(scrollPage(p.document, 70), true); assert.equal(p.main.scrollTop, 70)
    scrollPage(p.document, 9999); assert.equal(p.main.scrollTop, 1600)
    scrollPage(p.document, -9999); assert.equal(p.main.scrollTop, 0)
    const modal = p.document.createElement('div'); modal.setAttribute('role', 'dialog'); p.document.body.append(modal)
    assert.equal(scrollPage(p.document, 70), false); assert.equal(p.main.scrollTop, 0)
  } finally { p.dom.window.close() }
})

function fixture(loadDetector = async () => ({ close() {}, detectForVideo() { return { landmarks: [], handedness: [] } } })) {
  const p = page(); let requests = 0, stops = 0
  Object.defineProperty(p.dom.window.navigator, 'mediaDevices', { value: { async getUserMedia(constraints) { requests++; assert.equal(constraints.audio, false); const track = { stop() { stops++ }, addEventListener() {} }; return { getTracks: () => [track], getVideoTracks: () => [track] } } }, configurable: true })
  p.dom.window.HTMLMediaElement.prototype.play = async function () {}
  p.dom.window.HTMLMediaElement.prototype.pause = function () {}
  const controller = new GestureController(p.document, 'zh', loadDetector)
  return { ...p, controller, requests: () => requests, stops: () => stops }
}

test('only scrolling is explained; camera is off until opted in; popup supports Escape and outside click', async () => {
  const f = fixture()
  try {
    assert.equal(f.requests(), 0); assert.equal(f.controller.toggle.checked, false)
    f.controller.button.click(); assert.equal(f.controller.panel.hidden, false)
    assert.equal(f.controller.button.getAttribute('aria-label'),'信息')
    assert.equal(f.controller.button.querySelector('.info-label').hidden,false)
    assert.equal(f.controller.dot,f.controller.button.querySelector('.gesture-dot'))
    const { panel, sheet } = f.controller
    assert.equal(panel.querySelector('[data-page="guide"]').hidden, true)
    panel.querySelector('[data-go="guide"]').click()
    assert.match(panel.querySelector('[data-page="guide"]').textContent,/长按空格 0.6 秒/)
    f.document.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
    assert.equal(panel.hidden, false); assert.equal(sheet.page, 'index')
    assert.equal(f.controller.toggle.closest('[data-page]').dataset.page, 'index')
    panel.querySelector('[data-go="gesture"]').click()
    assert.equal(panel.querySelector('.pref-details').open, false)
    assert.doesNotMatch(panel.querySelector('.pref-details').textContent, /切换首页任务|向左挥/u)
    assert.match(panel.querySelector('.pref-details').textContent, /单手上下移动/u)
    sheet.back.click(); assert.equal(f.document.activeElement, panel.querySelector('[data-go="gesture"]'))
    f.document.body.dispatchEvent(new f.dom.window.MouseEvent('click', { bubbles: true }))
    assert.equal(f.controller.panel.hidden, true)
    await f.controller.start(); assert.equal(f.requests(), 1); assert.equal(f.controller.toggle.checked, true)
    f.controller.disable(); assert.equal(f.stops(), 1); assert.equal(f.controller.toggle.checked, false)
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('disabling during model load releases the camera and closes the late detector', async () => {
  let resolve, closed = 0
  const model = new Promise(done => { resolve = done })
  const f = fixture(() => model)
  try {
    const pending = f.controller.start(); await new Promise(done => setImmediate(done))
    f.controller.disable(); assert.equal(f.stops(), 1)
    resolve({ close() { closed++ } }); await pending
    assert.equal(closed, 1); assert.equal(f.controller.toggle.checked, false)
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('permission rejection shows a recoverable message without an active camera', async () => {
  const f = fixture()
  try {
    f.dom.window.navigator.mediaDevices.getUserMedia = async () => { throw new f.dom.window.DOMException('denied', 'NotAllowedError') }
    f.controller.sheet.show('gesture'); await f.controller.start()
    assert.equal(f.controller.state, 'error'); assert.equal(f.controller.panel.hidden, false)
    assert.match(f.controller.status.textContent, /允许此应用使用摄像头/u)
    assert.equal(f.controller.toggle.checked, true)
    f.dom.window.dispatchEvent(new f.dom.window.Event('focus')); assert.equal(f.requests(), 0)
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('live inference frames feed the scroll mapping and stopping cancels subsequent frames', async () => {
  let inferCount = 0, closed = 0, frame, videoTime = 0
  const f = fixture(async () => ({ close() { closed++ }, detectForVideo() { inferCount++; return { landmarks: [hand(inferCount < 7 ? .5 : .5 + (inferCount - 6) * .02)], handedness: [[{ categoryName: 'Right' }]] } } }))
  try {
    f.dom.window.requestAnimationFrame = callback => { frame = callback; return 1 }
    f.dom.window.cancelAnimationFrame = () => { frame = null }
    Object.defineProperty(f.controller.video, 'readyState', { value: 2 })
    Object.defineProperty(f.controller.video, 'currentTime', { get: () => videoTime })
    await f.controller.start(); f.controller.close()
    for (let i = 1; i <= 22; i++) { videoTime = i / 20; frame(i * 50) }
    assert.ok(f.main.scrollTop > 0); assert.ok(inferCount >= 14)
    f.controller.stop(); assert.equal(frame, null); assert.equal(closed, 1)
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('inactive windows keep an already-disabled camera in the off state', () => {
  const f = fixture()
  try {
    f.dom.window.dispatchEvent(new f.dom.window.Event('blur'))
    assert.equal(f.controller.state, 'off'); assert.equal(f.controller.status.textContent, '检测已关闭')
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('background suspension retains the switch and focus resumes automatically', async () => {
  const f = fixture(); let focused = true
  f.document.hasFocus = () => focused
  try {
    await f.controller.start(); focused = false; f.dom.window.dispatchEvent(new f.dom.window.Event('blur'))
    assert.equal(f.stops(), 1); assert.equal(f.controller.toggle.checked, true)
    focused = true; f.dom.window.dispatchEvent(new f.dom.window.Event('focus'))
    await new Promise(done => setImmediate(done)); assert.equal(f.requests(), 2)
    assert.equal(f.controller.state, 'waiting')
  } finally { f.controller.dispose(); f.dom.window.close() }
})

test('information groups meeting sources by topic and reopens the selected session',()=>{
  const f=fixture()
  try {
    const d=f.document
    d.addEventListener('meeting:catalog',e=>{e.detail.meetings=['a','b'].map(id=>({id,title:'字幕识别',updatedAt:Date.now()}))})
    let target
    d.addEventListener('meeting:open',e=>{target=e.detail.sessionId})
    f.controller.button.click()
    f.controller.panel.querySelector('[data-go=memory]').click()
    const page=f.controller.panel.querySelector('[data-page=memory]')
    assert.match(page.textContent,/共 2 条历史记录 · 会议 2 条 · 对话 0 条/)
    assert.match(page.textContent,/产品研发 · 2/)
    assert.match(page.textContent,/语音交互 · 2/)
    page.querySelector('button').click()
    assert.equal(target,'a')
  } finally { f.dom.window.close() }
})
