import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { JSDOM, VirtualConsole } from 'jsdom'
import { withTideHome } from '../src/tide-home-document.ts'
import { GestureController } from '../renderer/gesture/controller.js'
import { HandTaskSwipe } from '../renderer/gesture/swipe.js'

const template = await readFile(new URL('../renderer/tide-home.html', import.meta.url), 'utf8')
const entry = '<html><head></head><body><div id="root"><button>workspace</button></div></body></html>'
const hand = (x, y = .5) => Array.from({ length: 21 }, () => ({ x, y }))
function fixture() {
  const errors = [], console = new VirtualConsole().on('jsdomError', error => errors.push(error.message))
  const dom = new JSDOM(withTideHome(entry, template, 'zh'), { url: 'http://localhost', pretendToBeVisual: true, runScripts: 'dangerously', virtualConsole: console, beforeParse(w) {
    w.HTMLCanvasElement.prototype.getContext = () => null
    w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  } })
  const w = dom.window, doc = w.document, dial = doc.querySelector('#tide-task-dial'), home = doc.querySelector('#tide-home')
  function evt(node, type, values) { const event = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, values); node.dispatchEvent(event) }
  function active(id) {
    assert.equal(home.dataset.dialTask, id)
    const activeTab = dial.querySelector('[aria-selected="true"]')
    assert.equal(activeTab.id, 'dial-tab-' + id)
    assert.equal(activeTab.querySelector('.dial-mist')?.getAttribute('aria-hidden'), 'true')
    assert.equal(w.getComputedStyle(activeTab).backgroundColor, 'rgba(0, 0, 0, 0)')
    assert.equal(home.querySelector('.dial-panel:not([hidden])').id, 'dial-panel-' + id)
    assert.equal(home.querySelectorAll('.dial-panel:not([hidden])').length, 1)
  }
  return { dom, doc, w, home, dial, active, evt, close() { dom.window.close(); assert.deepEqual(errors, []) } }
}

test('task labels keep their order and bring the active label into view in a narrow strip', () => {
  const f = fixture(); try {
    const strip = f.dial.querySelector('[role="tablist"]'), labels = [...strip.children];
    Object.defineProperty(strip, 'clientWidth', { value: 300 });
    labels.forEach((tab, i) => Object.defineProperties(tab, { offsetWidth: { value: 96 }, offsetLeft: { value: 3 + 99 * i } }));
    assert.equal(f.dial.querySelector('.dial-arc')?.getAttribute('aria-hidden'), 'true');
    assert.equal(f.dial.querySelector('.dial-disc, .dial-number, circle'), null);
    const order = ['对话整理', '竞品调研', '短片剪辑', '数据复盘', '灵感收集', '方案草稿', '汇报提纲'];
    assert.deepEqual(labels.map(tab => tab.querySelector('.dial-name').textContent), order);
    f.evt(f.doc, 'tide:task-swipe', { detail: -1 }); f.active('slides');
    assert.equal(strip.scrollLeft, 396);
    f.evt(f.doc, 'tide:task-swipe', { detail: 1 }); f.active('notes');
    assert.equal(strip.scrollLeft, 0);
    assert.deepEqual([...strip.children].map(tab => tab.querySelector('.dial-name').textContent), order);
  } finally { f.close() }
})

test('task selection wraps, preserves drafts, follows arrow focus and returns to the speech outline on recording', () => {
  const f = fixture(); try {
    f.active('notes'); const draft = f.doc.querySelector('#tide-draft'); draft.value = 'unfinished'
    f.evt(f.dial, 'keydown', { key: 'ArrowLeft' }); f.active('slides'); assert.equal(f.doc.activeElement.id, 'dial-tab-slides')
    f.evt(f.dial, 'keydown', { key: 'ArrowRight' }); f.active('notes')
    f.doc.querySelector('#dial-tab-edit').click(); f.active('edit')
    f.doc.querySelector('#tide-switch').click(); f.evt(f.doc, 'tide:task-swipe', { detail: 1 }); f.active('edit')
    f.doc.querySelector('#tide-return').click(); f.active('edit')
    f.evt(f.doc, 'tide:recording-start', { detail: {} }); f.active('notes'); assert.equal(draft.value, 'unfinished')
  } finally { f.close() }
})

test('rotating by drag or trackpad selects one task; cancelling and vertical scroll leave it unchanged', () => {
  const f = fixture(); try {
    const pointer = (type, x, y) => f.evt(f.dial, type, { pointerId: 1, button: 0, clientX: x, clientY: y })
    pointer('pointerdown', 180, 20); pointer('pointermove', 110, 23); pointer('pointerup', 110, 23); f.active('research')
    pointer('pointerdown', 80, 20); pointer('pointermove', 150, 20); pointer('pointercancel', 150, 20); f.active('research')
    f.evt(f.dial, 'wheel', { deltaX: 3, deltaY: 68, deltaMode: 0 }); f.active('research')
    for (let i = 0; i < 8; i++) f.evt(f.dial, 'wheel', { deltaX: 20, deltaY: 1, deltaMode: 0 }); f.active('edit')
  } finally { f.close() }
})

test('camera strokes ignore jitter, vertical motion and hand reacquisition; a return stroke needs a pause', () => {
  const s = new HandTaskSwipe(), output = []; let time = 0
  const frame = (x, y, side = 'Right') => { const dir = s.update(hand(x, y), time += 50, side); if (dir) output.push(dir) }
  for (let i = 0; i < 14; i++) frame(.3 + (i % 2) * .008, .2 + i * .025)
  for (const x of [.3, .35, .41, .48, .54, .6, .53, .46, .38]) frame(x, .52)
  assert.deepEqual(output, [1]); for (let i = 0; i < 7; i++) frame(.38, .52)
  for (const x of [.34, .28, .22, .17]) frame(x, .52); assert.deepEqual(output, [1, -1])
  s.update(null, time += 50); frame(.65, .5); frame(.57, .5); frame(.49, .5, 'Left'); assert.deepEqual(output, [1, -1])
})

test('a measured palm stroke with a small return motion still selects one task', () => {
  const samples = [[0,.223,.478],[50,.222,.482],[100,.223,.484],[142,.221,.485],[191,.216,.483],[233,.213,.482],[283,.212,.484],[333,.210,.485],[383,.206,.487],[433,.203,.489],[483,.200,.493],[533,.201,.497],[583,.203,.499],[633,.201,.502],[683,.200,.508],[733,.203,.525],[783,.202,.532],[833,.200,.534],[883,.197,.536],[933,.199,.535],[983,.201,.534],[1033,.217,.526],[1083,.223,.523],[1125,.235,.521],[1175,.240,.521],[1225,.232,.520],[1274,.215,.522],[1316,.192,.530],[1367,.156,.543],[1417,.116,.571]]
  const s = new HandTaskSwipe(), output = []
  for (const [t,x,y] of samples) { const direction = s.update(hand(x,y), t, 'Right'); if (direction) output.push(direction) }
  assert.deepEqual(output, [-1])
})

test('a deliberate slower horizontal stroke switches once, while small shaking and diagonal motion do not', () => {
  for (const [xs, ys, expected] of [
    [Array.from({length:13},(_,i)=>.3+i*.01), Array(13).fill(.5), [1]],
    [Array.from({length:30},(_,i)=>.3+(i%2)*.009), Array(30).fill(.5), []],
    [Array.from({length:13},(_,i)=>.3+i*.015), Array.from({length:13},(_,i)=>.3+i*.015), []],
  ]) {
    const s = new HandTaskSwipe(), output = []
    xs.forEach((x,i)=>{const dir=s.update(hand(x,ys[i]),i*50,'Right');if(dir)output.push(dir)})
    assert.deepEqual(output, expected)
  }
})

test('a horizontal stroke survives one missed frame but does not cross a long loss or hidden settings state', async () => {
  const f = fixture(); let callback, time = 0, x = .3, present = true
  Object.defineProperty(f.w.navigator, 'mediaDevices', { value: { async getUserMedia() { return { getTracks: () => [], getVideoTracks: () => [] } } } })
  f.w.HTMLMediaElement.prototype.play = async () => {}; f.w.HTMLMediaElement.prototype.pause = () => {}
  f.w.requestAnimationFrame = cb => { callback = cb; return 1 }; f.w.cancelAnimationFrame = () => {}
  f.doc.hasFocus = () => true
  const c = new GestureController(f.doc, 'zh', async () => ({ close() {}, detectForVideo: () => ({ landmarks: present ? [hand(x)] : [], handedness: [[{ categoryName: 'Right' }]] }) }))
  Object.defineProperties(c.video, { readyState: { value: 2 }, currentTime: { get: () => time / 1000 } })
  const frame = (next, found = true) => { x = next; present = found; callback(time += 50) }
  try {
    const voice = f.doc.createElement('section'); voice.id = 'tide-voice-panel'
    c.panel.querySelector('[data-page="voice"]').append(voice)
    await c.start(); for (let i = 0; i < 9; i++) frame(.3)
    frame(.34); frame(.38); frame(.42, false); f.active('notes')
    frame(.5); f.active('research')
    for (let i = 0; i < 6; i++) frame(.5)
    frame(.46); frame(.42); frame(.38, false); frame(.3); f.active('notes')
    for (let i = 0; i < 15; i++) frame(.3, false)
    frame(.7); frame(.75); frame(.8); f.active('notes')
    c.sheet.show(); for (let i = 0; i < 9; i++) frame(.5)
    frame(.55); frame(.6); frame(.65); f.active('notes')
  } finally { c.dispose(); f.close() }
})

test('opt-in hand strokes pause in settings and resume after closing, without switching on acquisition', async () => {
  const f = fixture(); let callback, tick = 0, x = .35
  Object.defineProperty(f.w.navigator, 'mediaDevices', { value: { async getUserMedia() { return { getTracks: () => [], getVideoTracks: () => [] } } } })
  f.w.HTMLMediaElement.prototype.play = async () => {}; f.w.HTMLMediaElement.prototype.pause = () => {}
  f.w.requestAnimationFrame = cb => { callback = cb; return 1 }; f.w.cancelAnimationFrame = () => {}
  f.doc.hasFocus = () => true
  const c = new GestureController(f.doc, 'zh', async () => ({ close() {}, detectForVideo: () => ({ landmarks: [hand(x)], handedness: [[{ categoryName: 'Right' }]] }) }))
  Object.defineProperties(c.video, { readyState: { value: 2 }, currentTime: { get: () => tick / 20 } })
  const frames = xs => xs.forEach(val => { x = val; callback(++tick * 50) })
  try {
    c.button.click(); c.panel.querySelector('[data-go="gesture"]').click()
    await c.start(); frames(Array(12).fill(.35)); frames([.39,.44,.5,.55,.6]); f.active('notes')
    assert.equal(c.panel.hidden, false)
    c.close(); frames(Array(8).fill(.35)); frames([.39,.44,.5,.55,.6]); f.active('research')
    frames(Array(8).fill(.6)); frames([.56,.52,.48,.44,.4]); f.active('notes')
    frames(Array(8).fill(.4)); frames([.44,.48,.52,.56,.6]); f.active('research')
    const voice = f.doc.createElement('section'); voice.id = 'tide-voice-panel'; f.doc.body.append(voice)
    frames(Array(8).fill(.6)); frames([.56,.52,.48,.44,.4]); f.active('research')
  } finally { c.dispose(); f.close() }
})
