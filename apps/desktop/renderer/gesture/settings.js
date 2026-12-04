/** One desktop settings dialog; device owners keep their own controls and state. */
const labels = {
  zh: { title:'设置', brand:'潮汐', voice:'语音唤醒', gesture:'手势控制', orb:'悬浮球外观', guide:'使用指南', back:'返回设置', voiceBack:'返回语音唤醒', close:'关闭设置', unavailable:'暂不可用', off:'已关闭', on:'已开启', error:'需要检查', enable:'使用摄像头识别手势', local:'开启期间摄像头持续采集；无手时低频检查，举手后进入控制。画面仅本机处理，不录制、不上传。', motions:'支持的手势', swipe:'切换首页任务', swipeHint:'向左挥看下一个，向右挥看上一个。', scroll:'上下滚动', scrollHint:'单手上下移动；停住或移出画面即停止。', shortcuts:'录音快捷键', start:'开始录音', startKey:'双击空格，或长按空格 0.6 秒', stop:'结束并整理', stopKey:'录音时双击空格', automatic:'自动结束', autoHint:'说完后稍停，潮汐会自动整理要点。', typing:'输入文字或打开设置时，不会触发录音快捷键。' },
  en: { title:'Settings', brand:'Tide', voice:'Voice wake', gesture:'Hand gestures', orb:'Floating orb', guide:'Quick guide', back:'Back to settings', voiceBack:'Back to voice wake', close:'Close settings', unavailable:'Unavailable', off:'Off', on:'On', error:'Check camera', enable:'Use the camera for gestures', local:'While enabled, the camera keeps capturing. Checks slow down without a hand and speed up when a hand appears. Frames stay local; no recording or upload.', motions:'Supported gestures', swipe:'Switch home tasks', swipeHint:'Wave left for the next task or right for the previous one.', scroll:'Scroll content', scrollHint:'Move one hand up or down. Hold still or move out of view to stop.', shortcuts:'Recording shortcuts', start:'Start recording', startKey:'Press Space twice or hold it for 0.6 seconds', stop:'Stop and summarize', stopKey:'Press Space twice during recording', automatic:'Automatic finish', autoHint:'Pause after speaking and Tide will summarize your notes.', typing:'Recording shortcuts are inactive in text fields and settings.' },
}

export class SettingsSheet {
  constructor(document, language) {
    this.d = document; this.w = document.defaultView; this.t = labels[language.startsWith('zh') ? 'zh' : 'en']; this.page = 'index'
    const t = this.t
    this.host = document.createElement('div'); this.host.id = 'tide-gesture-settings'
    this.host.innerHTML = `<button type="button" class="gesture-icon" aria-haspopup="dialog" aria-expanded="false" aria-controls="tide-gesture-panel"><svg width="20" height="20" viewBox=".5 .5 15 15" aria-hidden="true"><use href="/gesture/settings.svg#settings-outline"></use></svg><span class="gesture-dot" hidden></span></button>
      <dialog id="tide-gesture-panel" aria-labelledby="tide-pref-title" hidden><div class="pref-layout">
      <header class="pref-head"><div class="pref-nav"><span class="pref-brand"><i></i>${t.brand}</span><button type="button" class="pref-back" hidden></button><button type="button" class="pref-close" aria-label="${t.close}" title="${t.close}">×</button></div><h2 id="tide-pref-title" tabindex="-1"></h2></header>
      <div class="pref-scroll"><div data-page="index"><div class="pref-rows"></div><button class="pref-help" type="button" data-go="guide">${t.guide}<span aria-hidden="true">›</span></button></div>
      <div data-page="voice" hidden></div><div data-page="gesture" hidden><details class="pref-details"><summary>${t.motions}</summary><dl><dt>${t.swipe}</dt><dd>${t.swipeHint}</dd><dt>${t.scroll}</dt><dd>${t.scrollHint}</dd></dl></details><p class="pref-note">${t.local}</p></div>
      <div data-page="orb" hidden></div><div data-page="guide" hidden><h3>${t.shortcuts}</h3><dl><dt>${t.start}</dt><dd>${t.startKey}</dd><dt>${t.stop}</dt><dd>${t.stopKey}</dd><dt>${t.automatic}</dt><dd>${t.autoHint}</dd></dl><p class="pref-note">${t.typing}</p></div></div></div></dialog>`
    this.trigger = this.host.firstElementChild; this.trigger.title = t.title; this.trigger.setAttribute('aria-label', t.title)
    this.panel = this.host.querySelector('dialog'); this.body = this.panel.querySelector('.pref-scroll'); this.title = this.panel.querySelector('h2')
    const rows = this.panel.querySelector('.pref-rows')
    for (const [key, mark] of [['voice','<i></i><i></i><i></i><i></i><i></i>'],['gesture','⇄'],['orb','<i></i>']]) {
      const row = document.createElement('button'); row.type = 'button'; row.className = 'pref-row'; row.dataset.go = key
      row.innerHTML = `<span class="pref-mark mark-${key}" aria-hidden="true">${mark}</span><span class="pref-label">${t[key]}</span><span class="pref-value"></span><span class="pref-chevron" aria-hidden="true">›</span>`
      if (key === 'gesture') {
        const group = document.createElement('div'); group.className = 'pref-gesture-group'
        const line = document.createElement('div'); line.className = 'pref-gesture-row'
        const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-label', t.gesture)
        const status = document.createElement('p'); status.className = 'gesture-status'; status.setAttribute('role', 'status')
        line.append(row, toggle); group.append(line, status); rows.append(group)
      } else rows.append(row)
    }
    this.back = this.panel.querySelector('.pref-back'); this.dismiss = this.panel.querySelector('.pref-close')
    this.back.onclick = () => this.navigateOut(false); this.dismiss.onclick = () => this.navigateOut(true)
    this.trigger.onclick = () => this.panel.hidden ? this.show() : this.navigateOut(true)
    this.panel.querySelectorAll('[data-go]').forEach(row => {row.onclick = () => {
      const key = row.dataset.go
      if (key === 'voice') { if (row.getAttribute('aria-disabled') !== 'true') document.dispatchEvent(new this.w.CustomEvent('tide:open-voice-settings')); return }
      this.show(key)
    }})
    this.panel.addEventListener('cancel', e => { e.preventDefault(); this.navigateOut(false) })
    this.onKey = e => { if (!this.panel.hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) this.navigateOut(false) } }
    this.onOutside = e => {
      if (this.panel.hidden || this.trigger.contains(e.target)) return
      const r = this.panel.getBoundingClientRect()
      if (!this.panel.contains(e.target) || (e.target === this.panel && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom))) this.navigateOut(true)
    }
    document.addEventListener('keydown', this.onKey, true); document.addEventListener('click', this.onOutside)
    this.showPage = e => { this.show(e.detail.page, e.detail.focus) }
    this.onHide = () => { this.hide() }
    document.addEventListener('tide:settings-page', this.showPage); document.addEventListener('tide:settings-hide', this.onHide)
    this.setRow('voice', t.unavailable, true); this.setRow('orb', t.unavailable, true)
    document.body.append(this.host)
  }
  setRow(key, value, disabled = false) {
    const row = this.panel.querySelector(`[data-go="${key}"]`); row.disabled = disabled
    const el = row.querySelector('.pref-value'); if (el.textContent !== value) el.textContent = value
  }
  show(page = 'index', focus) {
    const previous = this.page; this.page = page; this.panel.dataset.page = page
    this.panel.querySelectorAll('[data-page]').forEach(el => { el.hidden = el.dataset.page !== page })
    this.title.textContent = page === 'index' ? this.t.title : this.t[page]; this.back.hidden = page === 'index'; this.back.textContent = this.t.back
    this.back.disabled = false; this.dismiss.disabled = false
    this.panel.querySelector('.pref-brand').hidden = !this.back.hidden; this.body.scrollTop = 0
    if (this.panel.hidden) {
      this.panel.hidden = false
      if (this.panel.showModal) this.panel.showModal(); else this.panel.setAttribute('open', '')
      this.d.body.setAttribute('data-tide-settings-open', '')
      this.trigger.setAttribute('aria-expanded', 'true')
    }
    if (focus !== false) (page === 'index' ? this.panel.querySelector(`[data-go="${previous}"]:enabled`) || this.panel.querySelector('[data-go]:enabled') : this.title)?.focus({preventScroll:true})
  }
  navigateOut(all) {
    if (this.page === 'voice') {if (!this.dismiss.disabled) this.d.dispatchEvent(new this.w.CustomEvent('tide:leave-voice-settings', {detail:{all}})); return}
    if (all || this.page === 'index') this.hide(); else this.show('index')
  }
  hide() {
    if (this.panel.hidden) return
    if (this.panel.close) this.panel.close(); else this.panel.removeAttribute('open')
    this.d.body.removeAttribute('data-tide-settings-open')
    this.panel.hidden = true; this.trigger.setAttribute('aria-expanded', 'false'); this.page = 'index'; this.trigger.focus({preventScroll:true})
  }
  dispose() {
    this.hide(); this.d.removeEventListener('keydown',this.onKey,true); this.d.removeEventListener('click',this.onOutside)
    this.d.removeEventListener('tide:settings-page',this.showPage); this.d.removeEventListener('tide:settings-hide',this.onHide); this.host.remove()
  }
}
