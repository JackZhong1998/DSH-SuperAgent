/** One desktop settings dialog; device owners keep their own controls and state. */
const labels = {
  zh: { title:'信息', memory:'长期记忆', brand:'', voice:'语音唤醒', gesture:'手势控制', guide:'使用指南', back:'返回信息', voiceBack:'返回语音唤醒', close:'关闭信息', unavailable:'暂不可用', off:'已关闭', on:'已开启', error:'需要检查', enable:'使用摄像头识别手势', local:'开启期间摄像头持续采集；无手时低频检查，举手后进入控制。画面仅本机处理，不录制、不上传。', motions:'支持的手势', scroll:'上下滚动', scrollHint:'单手上下移动；停住或移出画面即停止。', shortcuts:'录音快捷键', start:'开始录音', startKey:'双击空格，或长按空格 0.6 秒', stop:'结束并整理', stopKey:'录音时双击空格', automatic:'自动结束', autoHint:'说完后稍停，开个会会自动整理要点。', typing:'输入文字或打开设置时，不会触发录音快捷键。' },
  en: { title:'Information', memory:'Memory', brand:'', voice:'Voice wake', gesture:'Hand gestures', guide:'Quick guide', back:'Back to settings', voiceBack:'Back to voice wake', close:'Close settings', unavailable:'Unavailable', off:'Off', on:'On', error:'Check camera', enable:'Use the camera for gestures', local:'While enabled, the camera keeps capturing. Checks slow down without a hand and speed up when a hand appears. Frames stay local; no recording or upload.', motions:'Supported gestures', scroll:'Scroll content', scrollHint:'Move one hand up or down. Hold still or move out of view to stop.', shortcuts:'Recording shortcuts', start:'Start recording', startKey:'Press Space twice or hold it for 0.6 seconds', stop:'Stop and summarize', stopKey:'Press Space twice during recording', automatic:'Automatic finish', autoHint:'Pause after speaking and Tide will summarize your notes.', typing:'Recording shortcuts are inactive in text fields and settings.' },
}

export class SettingsSheet {
  constructor(document, language) {
    this.d = document; this.w = document.defaultView; this.t = labels[language.startsWith('zh') ? 'zh' : 'en']; this.page = 'index'
    const t = this.t
    this.host = document.createElement('div'); this.host.id = 'tide-gesture-settings'
    this.host.innerHTML = `<button type="button" class="gesture-icon" aria-haspopup="dialog" aria-expanded="false" aria-controls="tide-gesture-panel"><span class="info-label" aria-hidden="true">info</span><span class="gesture-dot" hidden></span></button>
      <dialog id="tide-gesture-panel" aria-labelledby="tide-pref-title" hidden><div class="pref-layout">
      <header class="pref-head"><div class="pref-nav"><span></span><button type="button" class="pref-back" hidden></button><button type="button" class="pref-close" aria-label="${t.close}" title="${t.close}">×</button></div><h2 id="tide-pref-title" tabindex="-1"></h2></header>
      <div class="pref-scroll"><div data-page="index"><div class="pref-rows"></div><button class="pref-help" type="button" data-go="guide">${t.guide}<span aria-hidden="true">›</span></button></div>
      <div data-page="memory" hidden></div><div data-page="voice" hidden></div><div data-page="gesture" hidden><details class="pref-details"><summary>${t.motions}</summary><dl><dt>${t.scroll}</dt><dd>${t.scrollHint}</dd></dl></details><p class="pref-note">${t.local}</p></div>
      <div data-page="guide" hidden><h3>${t.shortcuts}</h3><dl><dt>${t.start}</dt><dd>${t.startKey}</dd><dt>${t.stop}</dt><dd>${t.stopKey}</dd><dt>${t.automatic}</dt><dd>${t.autoHint}</dd></dl><p class="pref-note">${t.typing}</p></div></div></div></dialog>`
    this.trigger = this.host.firstElementChild; this.trigger.title = t.title; this.trigger.setAttribute('aria-label', t.title)
    this.panel = this.host.querySelector('dialog'); this.body = this.panel.querySelector('.pref-scroll'); this.title = this.panel.querySelector('h2')
    const rows = this.panel.querySelector('.pref-rows')
    for (const [key, mark] of [['voice','<i></i><i></i><i></i><i></i><i></i>'],['gesture','⇄'],['memory','◷']]) {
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
    const speech=document.createElement('label')
    speech.className='pref-gesture-row pref-speech'
    const auto=document.createElement('input')
    auto.type='checkbox'
    auto.setAttribute('role','switch')
    auto.checked=true
    try {auto.checked=this.w.localStorage.getItem('dsh.meeting.autoSpeech')!=='off'} catch {}
    auto.onchange=()=>{
      try {this.w.localStorage.setItem('dsh.meeting.autoSpeech',auto.checked?'on':'off')} catch {}
      document.dispatchEvent(new this.w.CustomEvent('tide:auto-speech',{detail:auto.checked}))
    }
    speech.append(language.startsWith('zh')?'自动朗读 AI 短回复':'Read short AI replies aloud',auto)
    rows.append(speech)
    const diagnostics=document.getElementById('meeting-diagnostics')
    if (diagnostics) {
      rows.after(diagnostics)
      diagnostics.hidden=false
      for(const button of diagnostics.querySelectorAll('button')) {
        button.addEventListener('click',()=>this.hide(),true)
      }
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
    this.setRow('voice', t.unavailable, true)
    document.getElementById('tide-home').append(this.host)
  }
  renderMemory() {
    const root=this.panel.querySelector('[data-page="memory"]')
    root.replaceChildren()
    const detail={meetings:[],conversations:[],relatedIds:[],includeMemory:true}
    this.d.dispatchEvent(new this.w.CustomEvent('meeting:catalog',{detail}))
    const groups=new Map()
    const sources=[...detail.meetings.map(row=>({...row,meeting:true})),...detail.conversations]
    for (const row of sources.sort((a,b)=>b.updatedAt-a.updatedAt)) {
      let notes
      try { if(row.meeting) notes=JSON.parse(this.w.localStorage.getItem('dsh.minutes.1.'+row.id)) } catch {}
      const title=notes?.notes?.title||row.title||'未命名'
      const fallback=[
        [/语音|声纹|字幕|ASR|VAD/i,'产品研发','语音交互'],
        [/剪辑|视频|拍摄/,'内容创作','视频制作'],
        [/设计|界面|布局/,'产品研发','界面设计'],
        [/代码|开发|修复|bug/i,'产品研发','软件开发'],
        [/调研|分析|竞品/,'研究','市场调研']
      ].find(([pattern])=>pattern.test(title))
      const [domain,topic]=notes?.category??fallback?.slice(1)??['其他',row.context||title]
      if (!groups.has(domain)) groups.set(domain,new Map())
      const topics=groups.get(domain)
      if (!topics.has(topic)) topics.set(topic,[])
      topics.get(topic).push({...row,title,summary:notes?.clean?.at(-1)})
    }
    const add=(parent,tag,text)=>{
      const node=this.d.createElement(tag)
      node.textContent=text
      parent.append(node)
      return node
    }
    add(root,'p','共 '+sources.length+' 条历史记录 · 会议 '+detail.meetings.length+' 条 · 对话 '+detail.conversations.length+' 条')
    if (!sources.length) add(root,'p','暂无可回溯的会话')
    for(const [domain,topics] of groups) {
      add(root,'h3',domain+' · '+Array.from(topics.values()).reduce((sum,items)=>sum+items.length,0))
      for(const [topic,entries] of topics) {
        const group=add(root,'details','')
        add(group,'summary',topic+' · '+entries.length)
        for(const row of entries) {
          const button=add(group,'button',row.title)
          button.type='button'
          add(button,'small',new Date(row.updatedAt).toLocaleDateString()+(row.meeting?' · 会议':' · 对话')+(row.summary?' · '+row.summary.slice(0,80):''))
          button.onclick=()=>{
            this.hide()
            if (!row.meeting) this.d.getElementById('tide-switch').click()
            this.d.dispatchEvent(new this.w.CustomEvent(row.meeting?'meeting:open':'meeting:target',{detail:{mode:'resume',sessionId:row.id}}))
          }
        }
      }
    }
  }
  setRow(key, value, disabled = false) {
    const row = this.panel.querySelector(`[data-go="${key}"]`); row.disabled = disabled
    const el = row.querySelector('.pref-value'); if (el.textContent !== value) el.textContent = value
  }
  show(page = 'index', focus) {
    if (page === 'memory') this.renderMemory()
    const previous = this.page; this.page = page; this.panel.dataset.page = page
    this.panel.querySelectorAll('[data-page]').forEach(el => { el.hidden = el.dataset.page !== page })
    this.title.textContent = page === 'index' ? this.t.title : this.t[page]; this.back.hidden = page === 'index'; this.back.textContent = this.t.back
    this.back.disabled = false; this.dismiss.disabled = false
    this.body.scrollTop = 0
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
