/** Opt-in desktop camera owner. Frames and hand landmarks stay in this document. */
import { HandScrollMotion, scrollPage } from './scroll.js'
import { HandTaskSwipe } from './swipe.js'
import { SettingsSheet } from './settings.js'
import { HandActivity, GesturePreference } from './activity.js'

const messages = {
  zh: { off: '检测已关闭', loading: '正在启动摄像头和本地模型…', waiting: '已开启 · 低频待机，举手即可控制', arming: '发现手部 · 稍停一下后开始控制', tracked: '手势控制中 · 上下移动可滚动', paused: '已开启 · 后台暂停，回到前台自动恢复', error: '检测失败，请关闭后重新开启', camera: '请在系统设置中允许此应用使用摄像头，再重新开启', missing: '未找到可用摄像头', busy: '摄像头暂不可用，请检查是否被其他应用占用', resume: '摄像头已中断，请关闭后重新开启', unsaved: '；本次状态无法保存，重启后需重新开启' },
  en: { off: 'Detection off', loading: 'Starting camera and local model…', waiting: 'Enabled · low-frequency standby; raise your hand to control', arming: 'Hand found · hold briefly to begin', tracked: 'Gesture control · move up or down to scroll', paused: 'Enabled · paused in background; resumes in foreground', error: 'Detection failed. Turn it off and try again.', camera: 'Allow camera access in system settings, then enable again.', missing: 'No camera found', busy: 'Camera unavailable. Check other apps.', resume: 'Camera interrupted. Turn it off and try again.', unsaved: '; preference could not be saved; enable again after restarting' },
}
const swipeText = {
  zh: { tracked: '手势控制中 · 左右切任务，上下滚动' },
  en: { tracked: 'Gesture control · wave sideways for tasks, vertically to scroll' },
}

export class GestureController {
  constructor(document, language, loadDetector = loadHandDetector) {
    this.document = document; this.window = document.defaultView; this.copy = language.startsWith('zh') ? messages.zh : messages.en
    this.swipe = new HandTaskSwipe(); this.swipeCopy = language.startsWith('zh') ? swipeText.zh : swipeText.en
    this.preference = new GesturePreference(this.window); this.enabled = this.preference.read(); this.unsaved = false
    this.loadDetector = loadDetector; this.motion = new HandScrollMotion(); this.operation = null; this.state = 'off'
    this.sheet = new SettingsSheet(document, language); this.mount()
    this.onVisibility = () => { if (document.hidden) this.suspend(); else this.resume() }
    this.onBlur = () => { if (!document.hasFocus()) this.suspend() }
    this.onFocus = () => { this.resume() }
    this.onStorage = event => {
      if (event.key !== this.preference.key) return
      this.enabled = this.preference.read()
      if (this.enabled) this.resume(); else this.stop()
    }
    this.onPageHide = () => { this.dispose() }
    this.onViewChange = () => { this.motion.reset(); this.swipe.reset() }
    document.addEventListener('visibilitychange', this.onVisibility)
    this.window.addEventListener('blur', this.onBlur); this.window.addEventListener('focus', this.onFocus)
    this.window.addEventListener('storage', this.onStorage); this.window.addEventListener('pagehide', this.onPageHide, { once: true })
    this.observer = new this.window.MutationObserver(this.onViewChange)
    const home = document.getElementById('tide-home')
    if (home) this.observer.observe(home, { attributes: true, attributeFilter: ['hidden'] })
    this.ready = this.enabled ? this.resume() : Promise.resolve()
  }
  mount() {
    const d = this.document
    this.container = this.sheet.host; this.panel = this.sheet.panel; this.button = this.sheet.trigger
    this.voiceButton = this.panel.querySelector('[data-go="voice"]')
    this.toggle = this.panel.querySelector('[role="switch"]'); this.status = this.panel.querySelector('.gesture-status'); this.dot = this.button.querySelector('span')
    this.toggle.onchange = () => { if (this.toggle.checked) void this.start(); else this.disable() }
    this.video = d.createElement('video'); this.video.muted = true; this.video.autoplay = true; this.video.playsInline = true; this.video.className = 'gesture-capture'; this.video.setAttribute('aria-hidden', 'true')
    d.body.append(this.video); this.render(this.enabled ? 'paused' : 'off', this.enabled ? this.copy.paused : this.copy.off)
    d.dispatchEvent(new this.window.CustomEvent('tide:settings-ready'))
  }
  close() { this.sheet.hide() }
  render(state, text) {
    const message = text + (this.unsaved ? this.copy.unsaved : '')
    if (this.state !== state || this.status.textContent !== message) {
      this.status.textContent = message; this.sheet.setRow('gesture', state === 'error' ? this.sheet.t.error : this.enabled ? this.sheet.t.on : this.sheet.t.off)
    }
    this.state = state; this.container.dataset.state = state
    this.toggle.checked = this.enabled; this.dot.hidden = !this.operation
    this.dot.dataset.active = String(state === 'tracked')
  }
  async start() {
    if (this.disposed) return
    if (!this.enabled) { this.enabled = true; this.unsaved = !this.preference.write(true) }
    if (this.state === 'error') this.render('paused', this.copy.paused)
    return this.resume()
  }
  disable() {
    this.enabled = false; this.unsaved = !this.preference.write(false); this.stop()
  }
  suspend() { if (this.enabled && this.state !== 'error') this.stop(this.copy.paused, 'paused') }
  resume() {
    if (this.disposed || !this.enabled || this.operation || this.state === 'error') return Promise.resolve()
    if (this.document.hidden || !this.document.hasFocus()) { this.render('paused', this.copy.paused); return Promise.resolve() }
    return this.capture()
  }
  async capture() {
    const operation = { cancelled: false, stream: null, detector: null, frame: 0, activity: new HandActivity(), videoTime: -1 }
    this.operation = operation; this.render('loading', this.copy.loading)
    try {
      if (!this.window.navigator.mediaDevices?.getUserMedia) throw new Error('NotFoundError')
      const stream = await this.window.navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } }, audio: false })
      if (operation.cancelled) { stream.getTracks().forEach(track => track.stop()); return }
      operation.stream = stream; this.video.srcObject = stream
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => { if (this.operation === operation) this.stop(this.copy.resume, 'error') }, { once: true })
      await this.video.play()
      if (operation.cancelled) return
      const detector = await this.loadDetector()
      if (operation.cancelled) { detector.close(); return }
      operation.detector = detector; this.motion.reset(); this.swipe.reset()
      this.render('waiting', this.copy.waiting)
      const tick = time => {
        if (operation.cancelled) return
        try {
          if (this.video.readyState >= 2 && this.video.currentTime !== operation.videoTime && operation.activity.shouldInfer(time)) {
            operation.videoTime = this.video.currentTime
            const result = detector.detectForVideo(this.video, time)
            const landmarks = result.landmarks[0], handedness = result.handedness[0]?.[0]?.categoryName || ''
            const actionable = operation.activity.observe(!!landmarks, time)
            const homeActive = this.document.getElementById('tide-home')?.hidden === false
            this.render(actionable ? 'tracked' : operation.activity.mode === 'standby' ? 'waiting' : 'arming', actionable ? (homeActive ? this.swipeCopy.tracked : this.copy.tracked) : operation.activity.mode === 'standby' ? this.copy.waiting : this.copy.arming)
            const voicePanel = this.document.getElementById('tide-voice-panel')
            const blocked = !this.panel.hidden || (!!voicePanel && !voicePanel.closest('[hidden]'))
            if (blocked) { this.motion.reset(); this.swipe.reset() }
            else if (!actionable) {
              this.motion.reset()
              // A brief missed frame carries no action; the next valid swipe sample checks continuity.
              if (operation.activity.mode !== 'active') this.swipe.reset()
            }
            else {
              const delta = this.motion.update(landmarks, time, handedness)
              const step = homeActive ? this.swipe.update(landmarks, time, handedness) : 0
              if (!homeActive) this.swipe.reset()
              if (step) this.document.dispatchEvent(new this.window.CustomEvent('tide:task-swipe', { detail: step }))
              if (delta && !this.swipe.locked) scrollPage(this.document, delta)
            }
          }
          operation.frame = this.window.requestAnimationFrame(tick)
        } catch (error) { this.fail(error) }
      }
      operation.frame = this.window.requestAnimationFrame(tick)
    } catch (error) { if (!operation.cancelled) this.fail(error) }
  }
  fail(error) {
    const code = error.name === 'Error' ? error.message : error.name
    const text = code === 'NotAllowedError' ? this.copy.camera : code === 'NotFoundError' ? this.copy.missing : code === 'NotReadableError' ? this.copy.busy : this.copy.error
    this.stop(text, 'error')
  }
  stop(text = this.enabled ? this.copy.paused : this.copy.off, state = this.enabled ? 'paused' : 'off') {
    const operation = this.operation; this.operation = null
    if (operation) {
      operation.cancelled = true; this.window.cancelAnimationFrame(operation.frame)
      operation.stream?.getTracks().forEach(track => track.stop()); operation.detector?.close()
      this.video.pause(); this.video.srcObject = null
    }
    this.motion.reset(); this.swipe.reset(); this.render(state, text)
  }
  dispose() {
    this.disposed = true; this.stop(); this.observer.disconnect(); this.sheet.dispose()
    this.document.removeEventListener('visibilitychange', this.onVisibility)
    this.window.removeEventListener('blur', this.onBlur); this.window.removeEventListener('focus', this.onFocus)
    this.window.removeEventListener('storage', this.onStorage); this.window.removeEventListener('pagehide', this.onPageHide)
    this.container.remove(); this.video.remove()
  }
}

async function loadHandDetector() {
  const { FilesetResolver, HandLandmarker } = await import('./vendor/vision_bundle.mjs')
  const files = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href)
  return HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: new URL('./vendor/hand_landmarker.task', import.meta.url).href, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 1, minHandDetectionConfidence: .65, minHandPresenceConfidence: .65, minTrackingConfidence: .65 })
}
if (typeof document !== 'undefined' && document.getElementById('tide-home')) {
  new GestureController(document, document.body.dataset.tideLocale || document.documentElement.lang || navigator.language)
}
