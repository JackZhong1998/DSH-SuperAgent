import { companion } from './tide-speaker.js'
/** Local wake enrollment UI and microphone owner. No browser speech APIs or cloud calls. */
import { Resampler, CaptureRing } from './tide-audio.js'
import { WakeTestView } from './tide-wake-test.js'
const copy = {
  zh: {
    settings:'语音唤醒', title:'设置本人语音唤醒', intro:'输入唤醒词，再录入三次本人声音。唤醒词和声纹都通过，才会开始录音；注册与唤醒音频仅在本机处理。',
    phrase:'唤醒词', placeholder:'例如：你好小杰 / Hey Nova', set:'开始录入声纹', record:'录一遍唤醒词', stopSample:'结束这次录入',
    save:'保存声纹', close:'返回会议', enable:'启用监听', disable:'暂停监听', remove:'删除声纹', confirmDelete:'删除本机保存的全部声纹？',
    privacy:'仅保存本机声纹特征，不保存注册录音。退出应用停止监听；可随时暂停或删除。声纹不是支付、解锁等操作的安全凭证。',
    ready:'本地模型已就绪', loading:'正在加载本地模型…', idle:'尚未设置声纹', registered:'已保存本人声纹', listening:'正在监听唤醒词', paused:'监听已暂停',
    samples:n=>`已录入 ${n} / 3 次`, speak:p=>`请清晰说一遍“${p}”，说完点击结束`, processing:'正在检查唤醒词和声纹…',
    recording:'正在录音并转写', stop:'结束录音', discard:'丢弃', download:'保存录音', resume:'继续监听',
    saved:'声纹已保存，可以返回会议启用监听', noBridge:'需要在 Mac 桌面客户端中使用本地唤醒',
    rejected:'唤醒词命中，但声纹未通过，继续监听', timeout:'声纹验证超时，本次未唤醒', completed:'录音已结束，仅保留在当前页面',
    errors:{ microphone_ended:'麦克风连接中断，请检查设备后重录', invalid_audio:'没有收到有效声音，请检查麦克风后重录', keyword_not_heard:'没有检测到设置的唤醒词，请重录', enrollment_mismatch:'本次声音与前几次不一致，请本人重新录入', voice_too_short:'声音太短，请使用完整唤醒词', voice_too_quiet:'声音太小，请靠近麦克风重录', invalid_phrase:'请使用 4～40 个字符的完整中英文唤醒词', english_word_missing:'这个英文词不在本地词典中，请换一个词', unsupported_pronunciation:'这个名字的发音暂不支持，请换一个唤醒词', NotAllowedError:'麦克风权限未开启，请在系统设置中允许此应用使用麦克风', NotFoundError:'没有找到麦克风', audio_backlog:'音频处理跟不上，监听已暂停，请关闭高负载任务后重试', worker_timeout:'本地模型响应超时，监听已停止，请重启应用', profile_invalid:'本机声纹文件无效，请检查或删除后重新注册', enrollment_incomplete:'请先完成三次声音录入', profile_required:'请先注册本人声纹', operation_busy:'上一个操作尚未完成，请稍后再试' },
  },
  en: {
    settings:'Voice wake',title:'Set up personal voice wake',intro:'Choose a wake phrase and record it three times. Recording starts only after the phrase and speaker both match. Wake detection stays on this Mac.',
    phrase:'Wake phrase',placeholder:'For example: Hey Nova',set:'Enroll my voice',record:'Record wake phrase',stopSample:'Finish this sample',save:'Save voiceprint',close:'Back to tide',enable:'Enable listening',disable:'Pause listening',remove:'Delete voiceprint',confirmDelete:'Delete the voiceprint stored on this Mac?',privacy:'Only voice features are stored locally, not enrollment recordings. Quit to stop listening; pause or delete at any time. Voiceprints are not secure credentials for payments or unlocking.',
    ready:'Local models ready',loading:'Loading local models…',idle:'No voiceprint yet',registered:'Voiceprint saved',listening:'Listening for your wake phrase',paused:'Listening paused',samples:n=>`${n} / 3 samples`,speak:p=>`Say “${p}” clearly, then finish this sample`,processing:'Checking wake phrase and voice…',recording:'Recording and transcribing',stop:'Stop recording',discard:'Discard',download:'Save recording',resume:'Resume listening',saved:'Voiceprint saved. Return to tide and enable listening.',noBridge:'Open the Mac desktop client to use local wake detection',rejected:'Phrase detected, but speaker did not match. Still listening.',timeout:'Speaker check timed out. Not activated.',completed:'Recording ended. It stays in this page until saved.',errors:{keyword_not_heard:'Wake phrase not detected. Record again.',enrollment_mismatch:'Voice did not match the previous samples. Record again.',voice_too_short:'Use a longer, complete wake phrase.',voice_too_quiet:'Speak closer to the microphone.',invalid_phrase:'Use a 4–40 character Chinese or English wake phrase.',english_word_missing:'This English word is not in the local dictionary.',NotAllowedError:'Allow microphone access in system settings.',audio_backlog:'Audio processing fell behind. Listening paused.',worker_timeout:'Local model timed out. Restart the app.'},
  },
}

const wizardCopy = {
  zh: {
    title:'设置语音唤醒', intro:'跟着提示说三遍，让应用记住你的声音', start:'开始录入',
    step:n=>`第 ${n} 次，共 3 次`, prompt:p=>`请说：“${p}”`, hearing:'正在聆听，说完会自动检查',
    next:n=>`录第 ${n} 次`, success:n=>n===1?'第 1 次已完成，再说两次就好了':'第 2 次已完成，最后一次',
    retry:'重新录这一遍', cancel:'取消设置', saving:'三次录入已完成，正在保存…', savedTitle:'设置完成',
    saved:p=>`以后在会议页说“${p}”，确认是你的声音后就会开始录音`, activate:'开启唤醒', activating:'正在开启唤醒…',
    saveRetry:'重试保存', manage:'语音唤醒设置', manageIntro:'本机唤醒词', reset:'重新设置',
    back:'返回设置', enabled:p=>`唤醒已开启 · ${p}`, disabled:'唤醒已暂停', loading:'正在准备本地模型…',
    processing:'正在检查这次录入…', privacy:'注册与唤醒检测仅在本机运行。只保存声纹特征，不保存注册录音。',
  },
  en: {
    title:'Set up voice wake', intro:'Say your wake phrase three times to register your voice', start:'Start enrollment',
    step:n=>`Sample ${n} of 3`, prompt:p=>`Say “${p}”`, hearing:'Listening. Your sample will be checked automatically.',
    next:n=>`Record sample ${n}`, success:n=>n===1?'First sample complete. Two more to go.':'Second sample complete. One more to go.',
    retry:'Record this sample again', cancel:'Cancel setup', saving:'All three samples complete. Saving…', savedTitle:'Setup complete',
    saved:p=>`Say “${p}” on the meeting page. Recording starts after your voice is verified.`, activate:'Enable voice wake', activating:'Enabling voice wake…',
    saveRetry:'Retry saving', manage:'Voice wake settings', manageIntro:'Your wake phrase', reset:'Set up again',
    back:'Back to settings', enabled:p=>`Voice wake on · ${p}`, disabled:'Voice wake paused', loading:'Preparing local models…',
    processing:'Checking this sample…', privacy:'Enrollment and wake detection stay on this Mac. Only voice features are stored, not enrollment recordings.',
  },
}

const micLabels={
  zh:{off:'麦克风已关闭',wake:'仅在本机等待唤醒',starting:'正在启动麦克风…',recording:'正在录音',paused:'语音唤醒已暂停',error:'语音已暂停 · 请检查语音设置'},
  en:{off:'Microphone off',wake:'Waiting for local wake word',starting:'Starting microphone…',recording:'Recording',paused:'Voice wake paused',error:'Voice paused · Check settings'},
}

export class TideWakeController {
  constructor({ document, bridge, language }) {
    this.document = document; this.bridge = bridge; this.text = language.startsWith('zh') ? copy.zh : copy.en
    this.wizardText = language.startsWith('zh') ? wizardCopy.zh : wizardCopy.en
    this.stage = 'phrase'; this.wizardRevision = 0; this.frame=[]; this.sampleQueue=[]
    this.mode = 'idle'; this.intent = 0; this.revision = 0; this.generation = 0; this.queue = []; this.status = {}; this.recorded = []; this.enrollment = []
    this.captureId=0
    try {this.wakePaused=document.defaultView.localStorage.getItem('dsh.wake.paused')==='1'}
    catch { /* Storage unavailable in opaque windows. */ }
    this.mount()
    this.onBackground = background => { this.background=background;this.document.body.toggleAttribute('data-tide-background',background);this.resetSpace();if(background)void this.enterBackground();this.update() }
    this.removeBackground=this.bridge?.onBackground?.(this.onBackground)
    this.onPageHide = () => { void this.shutdown() }
    this.onVisibility = () => { if(document.hidden)this.resetSpace();if(document.hidden&&this.testing)void this.leaveTest();if (document.hidden && this.mode === 'enroll') void this.cancelEnrollment() }
    this.onSwitch = () => { this.processing=false;this.resetSpace(); if (this.mode === 'recording') this.finishRecording('navigation'); void (async()=>{if(this.testing){await this.cancelTest();this.testing=false;this.testView.root.hidden=true}if(this.enrolling||this.busy)await this.cancelEnrollment();await this.pause();this.panel.hidden=true;this.notifySheet('hide')})() }
    this.onSpace = event => this.spaceDown(event)
    this.onKeyboard = event => {
      if (event.key === 'Escape') { if (!this.panel.hidden) void this.closeSettings(); else if (this.mode === 'recording') this.finishRecording('keyboard'); else if(this.starting)void this.pause(); return }
    }
    this.onKeyUp = event => this.spaceUp(event)
    this.onBlur = () => { this.keyboardPending=false;this.resetSpace() }
    this.onOpenSettings = () => { void this.openSettings() }
    this.onLeaveSettings = event => { if (!this.panel.hidden) void (this.testing && !event.detail.all ? this.leaveTest() : this.closeSettings(event.detail.all)) }
    document.addEventListener('tide:leave-voice-settings', this.onLeaveSettings)
    document.addEventListener('tide:open-voice-settings', this.onOpenSettings)
    this.onFinishRequest = event => {
      if(event.detail?.captureId!=null && event.detail.captureId!==this.captureId)return
      this.finishRecording(event.detail?.reason)
    }
    this.onProcessingComplete = event => {
      if(!this.processing || this.mode!=='idle' || this.starting ||
          (event.detail?.captureId!=null && event.detail.captureId!==this.captureId))return
      this.processing=false
      this.update()
      if(!this.panel.hidden && this.status.registered && !this.wakePaused)this.resumeOnClose=true
      if(this.panel.hidden && (this.background || !document.getElementById('tide-home')?.hidden)) void this.resumeWake()
    }
    this.onProcessingError=this.onProcessingComplete
    document.addEventListener('tide:processing-error',this.onProcessingError)
    document.addEventListener('tide:processing-complete', this.onProcessingComplete)
    document.addEventListener('tide:finish-recording', this.onFinishRequest)
    document.defaultView.addEventListener('pagehide', this.onPageHide, { once:true })
    document.addEventListener('visibilitychange', this.onVisibility)
    document.addEventListener('keydown', this.onKeyboard)
    document.defaultView.addEventListener('keydown', this.onSpace, true)
    document.defaultView.addEventListener('keyup', this.onKeyUp, true)
    document.defaultView.addEventListener('blur', this.onBlur)
    document.getElementById('tide-switch')?.addEventListener('click', this.onSwitch)
    this.ready = this.initialize()
  }
  mount() {
    const d=this.document,t=this.text
    this.bar=d.createElement('div');this.bar.id='tide-voice-bar'
    this.bar.innerHTML='<span class="voice-summary" role="status"></span>'
    this.summary=this.bar.querySelector('.voice-summary')
    this.openButton=d.getElementById('tide-gesture-settings')?.querySelector('.gesture-icon') ?? d.getElementById('tide-switch')
    this.panel=d.createElement('section');this.panel.id='tide-voice-panel';this.panel.hidden=true;this.panel.setAttribute('aria-label',this.wizardText.title)
    this.backButton=d.createElement('button');this.backButton.type='button';this.backButton.className='voice-back'
    this.backButton.textContent=this.wizardText.back;this.backButton.onclick=()=>void this.closeSettings()
    this.panel.innerHTML='<div class="voice-content"><h1></h1><p class="voice-intro"></p><label class="voice-phrase"><span></span><input maxlength="40" autocomplete="off"></label><div class="voice-progress" hidden><h2></h2><div class="voice-dots" aria-hidden="true"><i></i><i></i><i></i></div><p class="voice-prompt"></p><meter min="0" max="1" value="0"></meter></div><div class="voice-status" role="status" aria-live="polite"></div><div class="voice-actions"><button class="voice-primary" data-action="primary"><span></span></button></div><button class="voice-secondary" data-action="close"><span></span></button><details class="voice-manage" hidden><summary></summary><button class="voice-secondary" data-action="reset"></button><button class="voice-danger" data-action="delete"></button></details><p class="voice-privacy"></p></div>'
    this.slot=d.querySelector('#tide-gesture-panel [data-page="voice"]')
    this.panel.prepend(this.backButton);this.backButton.hidden=!!this.slot
    if(this.slot)this.slot.append(this.panel)
    this.heading=this.panel.querySelector('h1');this.intro=this.panel.querySelector('.voice-intro')
    this.phraseField=this.panel.querySelector('label');this.phraseField.querySelector('span').textContent=t.phrase
    this.input=this.panel.querySelector('input');this.input.placeholder=t.placeholder
    this.progress=this.panel.querySelector('.voice-progress');this.prompt=this.panel.querySelector('.voice-prompt')
    this.management=this.panel.querySelector('.voice-manage');this.management.querySelector('summary').textContent=this.text===copy.zh?'管理声纹':'Manage voiceprint'
    const privacy=this.panel.querySelector('.voice-privacy');privacy.textContent=this.wizardText.privacy
    const more=d.createElement('details'), privacyTitle=d.createElement('summary');privacyTitle.textContent=this.text===copy.zh?'声音与隐私':'Voice privacy';privacy.before(more);more.append(privacyTitle,privacy)
    this.feedback=this.panel.querySelector('.voice-status');this.meter=this.panel.querySelector('meter');this.count=this.panel.querySelector('h2')
    this.buttons=Object.fromEntries([...this.panel.querySelectorAll('[data-action]')].map(b=>[b.dataset.action,b]))
    this.buttons.primary.onclick=()=>void this.primaryAction();this.buttons.close.onclick=()=>void this.closeSettings()
    this.buttons.reset.textContent=this.wizardText.reset;this.buttons.reset.onclick=()=>void this.resetWizard()
    this.addVoice=d.createElement('button')
    this.addVoice.type='button'
    this.addVoice.className='voice-secondary'
    this.addVoice.textContent=t===copy.zh?'添加声纹':'Add voiceprint'
    this.addVoice.onclick=async()=>{
      if(this.busy)return
      await this.resetWizard()
      this.appending=true
      this.input.value=this.status.phrase
      await this.beginEnrollment()
    }
    this.buttons.reset.before(this.addVoice)
    this.buttons.delete.textContent=t.remove;this.buttons.delete.onclick=()=>void this.deleteProfile()
    this.testView=new WakeTestView(this,this.text===copy.zh?'zh':'en')
    this.testEntry=d.createElement('button');this.testEntry.type='button';this.testEntry.className='voice-secondary'
    this.testEntry.textContent=this.testView.text.entry;this.testEntry.onclick=()=>void this.openTest()
    this.management.before(this.testEntry)
    this.recordPanel=d.createElement('section');this.recordPanel.id='tide-recording';this.recordPanel.hidden=true;this.recordPanel.setAttribute('aria-label',t.recording)
    this.recordPanel.innerHTML='<span role="status"></span>'
    this.recordLabel=this.recordPanel.querySelector('span')
    this.presence=d.createElement('div')
    this.presence.className='tide-presence'
    this.presence.innerHTML='<span role="status"></span>'
    this.stopButton=d.createElement('button')
    this.stopButton.type='button'
    this.stopButton.setAttribute('aria-label',this.text===copy.zh?'停止录音':'Stop recording')
    this.stopButton.title=this.stopButton.getAttribute('aria-label')
    this.stopButton.onclick=()=>this.finishRecording('manual')
    this.stopButton.hidden=true
    this.standby=d.createElement('span')
    this.standby.className='tide-standby'
    this.standby.setAttribute('role','img')
    this.standby.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/></svg>'
    this.stopButton.innerHTML=companion()
    this.standby.hidden=true
    this.presence.append(this.standby,this.stopButton)
    d.getElementById('tide-home')?.append(this.presence)
    d.body.append(this.bar,this.recordPanel);if(!this.slot)d.body.append(this.panel)
    this.update()
  }
  async openTest() {
    if(this.busy||this.processing||this.testing||this.closingSettings||!this.status.registered)return
    this.testing=true;this.testFailure=undefined;this.testView.show();this.update();this.testView.start.focus()
    await this.settingsPause
  }
  async startTest() {
    if(!this.testing||this.testBusy||this.mode==='test')return
    const epoch=(this.testEpoch??0)+1;this.testEpoch=epoch
    this.testBusy=true;this.testFailure=undefined;this.failure=undefined;this.update()
    try{
      await this.settingsPause
      if(this.testPump)await this.testPump
      if(epoch!==this.testEpoch)return
      await this.control('testStart')
      if(epoch!==this.testEpoch)return
      await this.microphone()
      if(epoch!==this.testEpoch){await this.releaseMicrophone();return}
      this.testMicrophone=this.stream?.getAudioTracks()[0]?.label??this.testView.text.unknown
      this.frame=[];this.testQueue=[];this.mode='test';this.testBusy=false;this.testView.meter.value=0
      this.testTimer=setTimeout(()=>{void this.finishTest()},9000)
    }catch(error){if(epoch===this.testEpoch)await this.failTest(error)}finally{if(epoch===this.testEpoch){this.testBusy=false;this.update()}}
  }
  async pumpTest() {
    if(this.testPump)return
    const epoch=this.testEpoch,revision=this.revision
    const task=(async()=>{
      try{
        while(this.mode==='test'&&this.testQueue.length&&epoch===this.testEpoch){
          const result=await this.bridge.control('testAudio',{samples:this.testQueue.shift(),revision})
          if(epoch!==this.testEpoch||this.mode!=='test')return
          if(result.inactive)throw new Error('test_inactive')
          if(result.complete){await this.completeTest(result.report,epoch);return}
        }
      }catch(error){if(epoch===this.testEpoch&&this.mode==='test')await this.failTest(error)}
    })()
    this.testPump=task
    try{await task}finally{if(this.testPump===task)this.testPump=undefined}
  }
  async finishTest() {
    if(this.mode!=='test')return
    const epoch=this.testEpoch
    // Finish only after delivered PCM is processed; never guess the missing detector result.
    if(this.testPump)await this.testPump
    if(epoch!==this.testEpoch||this.mode!=='test')return
    this.mode='idle';this.testBusy=true;this.update()
    try{const result=await this.control('testFinish');await this.completeTest(result.report,epoch)}
    catch(error){if(epoch===this.testEpoch)await this.failTest(error)}
  }
  async completeTest(report,epoch) {
    clearTimeout(this.testTimer);this.mode='idle';this.testQueue=[];this.frame=[];this.testBusy=true
    await this.releaseMicrophone()
    if(epoch!==this.testEpoch)return
    this.testBusy=false;this.testView.meter.value=0
    this.testView.add({...report,microphone:this.testMicrophone});this.update()
  }
  async failTest(error) {
    const epoch=this.testEpoch
    clearTimeout(this.testTimer);this.mode='idle';this.testQueue=[];this.frame=[]
    await this.releaseMicrophone()
    if(epoch!==this.testEpoch)return
    this.testBusy=false;this.error(error);this.testFailure=this.failure;this.update()
  }
  async cancelTest() {
    this.testEpoch=(this.testEpoch??0)+1;this.intent++;clearTimeout(this.testTimer)
    this.mode='idle';this.testQueue=[];this.frame=[];await this.releaseMicrophone()
    if(this.testPump)await this.testPump
    if(this.controlOperation)try{await this.controlOperation}catch(error){/* Failed test setup is already shown by its owner. */}
    if(this.bridge)await this.control('disable')
    this.testBusy=false;this.testFailure=undefined;this.testView.meter.value=0
  }
  async leaveTest() {
    await this.cancelTest();this.testing=false;this.testView.root.hidden=true;this.stage='manage';this.failure=undefined;this.update();this.testEntry.focus()
  }
  async enterBackground() {
    if(this.testing){await this.cancelTest();this.testing=false;this.testView.root.hidden=true}
    if(this.enrolling)await this.cancelEnrollment()
    this.panel.hidden=true;this.notifySheet('hide')
    if(this.status.registered&&!this.processing&&this.mode!=='recording')await this.resumeWake()
  }
  settingsTarget() { return this.document.getElementById('tide-gesture-settings')?.querySelector('.gesture-icon') ?? this.openButton }
  ownsSpace(event) {
    const home=this.document.getElementById('tide-home')
    if (!home || home.hidden || this.document.hidden ||
        !this.panel.hidden || this.document.getElementById('tide-gesture-panel')?.hidden===false ||
        event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
    let focused=this.document.activeElement
    while (focused?.shadowRoot?.activeElement) focused=focused.shadowRoot.activeElement
    const editable=el=>el?.isContentEditable || el?.closest?.('textarea,input:not([type=button],[type=checkbox],[type=radio],[type=submit],[type=range]),[contenteditable]:not([contenteditable=false]),[role=textbox],dialog[open],[role=dialog]')
    return !editable(event.composedPath?.()[0]??event.target) && !editable(focused)
  }
  canStartFromSpace(event) {
    return this.ownsSpace(event) &&
      (!this.busy || this.rearming || this.starting || this.mode==='recording') && this.mode!=='enroll'
  }
  captureSpace(event) {
    if (event.code!=='Space' && event.key!==' ') return false
    if (!this.ownsSpace(event)) {this.resetSpace();return false}
    // Suppress both native button activation on keyup and application shortcuts on keydown.
    event.preventDefault()
    event.stopImmediatePropagation?.()
    return true
  }
  resetSpace() { clearTimeout(this.spaceTimer); this.spaceTimer=undefined; this.spaceHeld=false; this.lastSpace=undefined }
  spaceDown(event) {
    if(!this.captureSpace(event))return
    if(!this.canStartFromSpace(event)){this.resetSpace();return}
    if(event.repeat||this.spaceHeld)return
    const now=event.timeStamp
    this.spaceHeld=true
    if(this.lastSpace!==undefined && now-this.lastSpace<=350){
      this.resetSpace()
      if(this.mode==='recording')this.finishRecording('keyboard-double-space')
      else if(this.starting)void this.pause()
      else void this.startRecordingFromKeyboard()
      return
    }
    if(this.mode!=='recording')this.spaceTimer=setTimeout(()=>{if(this.spaceHeld&&this.canStartFromSpace(event)&&this.mode!=='recording'){this.resetSpace();void this.startRecordingFromKeyboard()}},600)
  }
  spaceUp(event) {
    if(!this.captureSpace(event)||!this.spaceHeld)return
    clearTimeout(this.spaceTimer);this.spaceTimer=undefined;this.spaceHeld=false;this.lastSpace=event.timeStamp
  }
  async startRecordingFromKeyboard() {
    if(this.disposed||this.mode==='recording'||!this.panel.hidden)return
    if(this.rearming){this.keyboardPending=true;return}
    if(this.busy)return
    const intent=++this.intent
    this.starting=true;this.processing=false;this.failure=undefined;this.busy=true;this.update()
    try{
      if(this.stopping)await this.stopping
      if(intent!==this.intent)return
      // A manual recording only needs to stop an active detector. Idle wake models may be unavailable.
      const wasListening=this.mode==='listening'
      this.mode='idle';this.queue=[];this.frame=[];this.revision++
      if(wasListening)await this.control('disable')
      if(intent!==this.intent)return
      await this.microphone()
      if(intent!==this.intent)return
      this.beginRecording(new Float32Array(),'keyboard')
    }catch(error){
      if(intent===this.intent){await this.pause();this.error(error)}
    }finally{this.starting=false;this.busy=false;this.update()}
  }
  beginRecording(samples,source,verificationMs) {
    if(this.background){const home=this.document.getElementById('tide-home');if(home)home.hidden=false;this.document.body.setAttribute('data-tide-home-active','');this.document.getElementById('tide-return')?.setAttribute('hidden','')}
    this.captureId++;this.starting=false
    this.recorded=[];this.lastVoiceSecond=0;this.failure=undefined;this.processing=false;this.recordingSource=source;this.mode='recording';this.queue=[];this.frame=[];this.recordedSize=samples.length
    this.recordPanel.hidden=true;this.recordLabel.textContent=this.text.recording
    this.showPresence()
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:recording-start',{detail:{source,verificationMs,samples,captureId:this.captureId}}))
    this.update()
  }
  error(error) {
    const message=typeof error?.message==='string'?error.message:''
    const code=message.match(/(?:^|\b)([a-zA-Z][a-zA-Z_]+)$/u)?.[1]
    this.failure=this.text.errors[message]??this.text.errors[code]??this.text.errors[error?.name]??(this.text===copy.zh?'本地唤醒暂不可用，请重试；仍失败请重启应用':'Local wake is unavailable. Retry, or restart the app.')
    this.feedback.textContent=this.failure;this.summary.textContent=this.failure
    this.showPresence()
  }
  // Meeting capture has a separate lifetime from wake detection, ASR and task execution.
  get micState() {
    if(this.mode==='recording')return 'recording'
    if(this.failure)return 'error'
    if(this.mode==='listening')return 'wake'
    if(this.starting || this.rearming)return 'starting'
    if(this.status.registered && (this.wakePaused||this.paused))return 'paused'
    return 'off'
  }
  showPresence() {
    const state=this.micState
    const zh=this.text===copy.zh
    const label=micLabels[zh?'zh':'en'][state]
    this.presence.dataset.state=state
    const home=this.document.getElementById('tide-home')
    if(home)home.dataset.micState=state
    this.presence.toggleAttribute('data-active',state==='recording')
    this.stopButton.hidden=state!=='recording'
    this.presence.firstChild.textContent=state==='error'||state==='starting'?label:''
    this.standby.hidden=!['off','paused','wake'].includes(state)
    this.standby.title=label+(zh?' · 双击空格开始录音':' · Double-tap Space to record')
    this.standby.setAttribute('aria-label',this.standby.title)
    this.presence.toggleAttribute('data-processing',state==='off' && !!this.processing)
  }
  setWakePaused(paused) {
    this.wakePaused=paused
    try {this.document.defaultView.localStorage.setItem('dsh.wake.paused',paused?'1':'0')}
    catch { /* Keep the preference for this window if storage is unavailable. */ }
  }
  resumeWake(){
    if(!this.wakePaused && !this.failure && !this.disposed)return this.listen()
  }
  update() {
    this.showPresence()
    const w=this.wizardText, listening=this.mode==='listening', n=this.status.samples??0
    this.panel.querySelector('.voice-content').hidden=!!this.testing
    if(this.testEntry){this.testEntry.hidden=this.stage!=='manage';this.testEntry.disabled=this.busy}
    if(this.testView)this.testView.render()
    const enrollment=['listening','checking','next','retry'].includes(this.stage)
    this.heading.textContent=this.stage==='complete'?w.savedTitle:this.stage==='manage'?w.manage:w.title
    this.intro.textContent=this.stage==='manage'?w.manageIntro:w.intro
    this.intro.hidden=this.stage!=='phrase'&&this.stage!=='manage';if(this.stage==='manage')this.intro.textContent=`${w.manageIntro} · ${this.status.phrase??''}`
    this.feedback.hidden=(this.stage==='phrase'&&!!this.bridge||this.stage==='manage')&&!this.busy&&!this.failure
    this.buttons.close.hidden=!!this.slot;this.buttons.close.disabled=this.stage==='saving';this.backButton.disabled=this.stage==='saving'
    this.phraseField.hidden=this.stage!=='phrase'&&this.stage!=='preparing';this.input.disabled=this.busy
    this.progress.hidden=!enrollment;this.count.textContent=w.step(this.stage==='next'?n:Math.min(3,n+1));this.prompt.textContent=w.prompt(this.enrollPhrase??this.input.value)
    this.prompt.hidden=this.stage==='next';this.meter.hidden=this.stage!=='listening'
    this.progress.querySelectorAll('i').forEach((dot,i)=>dot.dataset.state=i<n?'done':i===n?'current':'pending')
    this.management.hidden=this.stage!=='manage'
    this.addVoice.disabled=this.busy
    if(this.status.voices){
      this.management.querySelector('summary').textContent=this.text===copy.zh?'管理声纹 · '+this.status.voices+' 组':'Voiceprints · '+this.status.voices
      this.buttons.reset.textContent=this.text===copy.zh?'重新录入（替换全部）':'Replace all voiceprints'
    }
    this.buttons.close.textContent=this.stage==='manage'||this.stage==='complete'?w.back:w.cancel
    const labels={phrase:w.start,preparing:w.loading,listening:w.hearing,checking:w.processing,next:w.next(n+1),retry:w.retry,
      saving:w.saving,'save-error':w.saveRetry,complete:w.activate,manage:(listening||this.resumeOnClose)?this.text.disable:this.text.enable}
    this.buttons.primary.textContent=labels[this.stage]??w.start
    this.buttons.primary.hidden=['listening','checking','saving'].includes(this.stage)
    this.buttons.primary.disabled=!this.bridge||!this.status.ready||this.busy||['listening','checking','saving'].includes(this.stage)
    this.buttons.reset.disabled=this.busy;this.buttons.delete.disabled=this.busy||!this.status.registered
    this.openButton=this.settingsTarget()
    this.bar.hidden=true
    if(this.slot){
      const shell=this.slot.closest('dialog'),entry=shell.querySelector('[data-go=voice]')
      entry.disabled=false
      entry.setAttribute('aria-disabled',String(!!this.busy||this.mode==='recording'||!!this.processing))
      entry.querySelector('.pref-value').textContent=this.failure?(this.text===copy.zh?'需要检查':'Needs attention'):this.busy?(this.text===copy.zh?'准备中':'Preparing'):this.status.registered?(listening?(this.text===copy.zh?'监听中':'Listening'):this.text.registered):(this.text===copy.zh?'未设置':'Not set')
      if(!this.panel.hidden){shell.querySelector('.pref-back').textContent=this.testing?this.testView.text.back:w.back;shell.querySelector('.pref-back').disabled=this.stage==='saving';shell.querySelector('.pref-close').disabled=this.stage==='saving';shell.querySelector('h2').textContent=this.testing?this.testView.text.title:this.heading.textContent}
    }
    if(this.stage==='manage'&&!this.failure&&!this.busy)this.feedback.textContent=listening?w.enabled(this.status.phrase):w.disabled
    if(this.stage==='complete'&&!this.failure&&!this.busy)this.feedback.textContent=w.saved(this.status.phrase)
    this.summary.textContent=this.failure??''
  }
  async primaryAction() {
    if(this.buttons.primary.disabled)return
    if(this.stage==='phrase')await this.beginEnrollment()
    else if(this.stage==='next'||this.stage==='retry')await this.startSample()
    else if(this.stage==='save-error')await this.saveEnrollment()
    else if(this.stage==='complete'||this.stage==='manage'){
      if(this.mode==='listening'||(this.stage==='manage' && this.resumeOnClose)){
        this.resumeOnClose=false
        this.setWakePaused(true)
        await this.pause()
        return
      }
      this.setWakePaused(false)
      this.feedback.textContent=this.wizardText.activating
      await this.listen()
      if(this.mode==='listening')this.finishSettings()
    }
  }
  async initialize() {
    if(!this.bridge){this.feedback.textContent=this.text.noBridge;this.update();return}
    this.busy=true;this.feedback.textContent=this.text.loading;this.update()
    try {this.status=await this.bridge.control('status');this.feedback.textContent=this.status.registered?this.text.registered:this.text.ready;if(this.status.registered)this.input.value=this.status.phrase}
    catch(error){this.error(error)}finally{this.busy=false;this.update()}
    if(this.disposed)return
    this.observer=new this.document.defaultView.MutationObserver(()=>{this.update();if((this.background||this.document.getElementById('tide-home')?.hidden!==true)&&this.panel.hidden&&this.status.registered&&!this.processing)void this.resumeWake()});this.observer.observe(this.document.getElementById('tide-home'),{attributes:true,attributeFilter:['hidden']})
    // Saved voiceprint is explicit permission to resume local listening on a new launch.
    if(this.status.registered&&this.document.getElementById('tide-home')?.hidden!==true)await this.resumeWake()
  }
  async control(method,payload={}) {
    const operation=this.bridge.control(method,payload);this.controlOperation=operation
    try{this.status=await operation;this.revision=this.status.revision;if(method!=='disable')this.failure=undefined;return this.status}
    finally{if(this.controlOperation===operation)this.controlOperation=undefined}
  }
  async openSettings() {
    if(this.busy)return
    if(this.mode==='recording')this.finishRecording()
    this.resumeOnClose=this.mode==='listening'||(this.processing && this.status.registered && !this.wakePaused)
    this.appending=false;this.stage=this.status.registered?'manage':'phrase';this.resetSpace();this.panel.hidden=false
    if(!this.failure)this.feedback.textContent=!this.bridge?this.text.noBridge:this.status.registered?this.wizardText.disabled:this.wizardText.intro
    this.notifySheet('page',{page:'voice'});this.update()
    this.settingsPause=this.mode==='listening'?this.pause():undefined
    try { await this.settingsPause } finally { this.settingsPause=undefined }
  }
  notifySheet(action,detail) { if(this.slot)this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:settings-'+action,{detail})) }
  finishSettings(all=false) {this.panel.hidden=true;this.update();if(this.slot)this.notifySheet(all?'hide':'page',{page:'index'});else this.settingsTarget()?.focus()}
  async closeSettings(all=false) {
    if(this.closingSettings)return
    this.closingSettings=true
    try {
      if(this.stage==='saving')return
      await this.settingsPause
      if(this.testing){await this.cancelTest();this.testing=false;this.testView.root.hidden=true}
      await this.cancelEnrollment();this.finishSettings(all)
      if(this.resumeOnClose&&this.status.registered&&!this.processing)await this.resumeWake()
    } finally {this.closingSettings=false}
  }
  async resetWizard() {
    if(this.busy)return
    await this.pause();await this.cancelEnrollment()
    this.appending=false;this.stage='phrase';this.failure=undefined;this.feedback.textContent=this.wizardText.intro;this.management.open=false
    this.update();this.input.focus()
  }
  async beginEnrollment() {
    if(this.busy)return
    const wizard=++this.wizardRevision
    this.stage='preparing';this.busy=true;this.failure=undefined;this.feedback.textContent=this.wizardText.loading;this.update()
    try {
      await this.pause()
      if(wizard!==this.wizardRevision)return
      await this.control('begin',{phrase:this.input.value,...(this.appending?{append:true}:{})})
      if(wizard!==this.wizardRevision)return
      this.enrolling=true;this.enrollPhrase=this.input.value.trim();this.stage='preparing'
    }catch(error){if(wizard===this.wizardRevision){this.stage='phrase';this.error(error)}}finally{this.busy=false;this.update()}
    if(wizard===this.wizardRevision&&this.enrolling)await this.startSample()
  }
  async microphone() {
    if(this.stream){
      if(this.context?.state!=='running'||this.stream.getAudioTracks().some(track=>track.readyState!=='live'||track.muted))
        throw new Error('microphone_ended')
      return
    }
    const generation=++this.generation
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
    if(generation!==this.generation){stream.getTracks().forEach(t=>t.stop());throw new Error('capture_cancelled')}
    this.stream=stream
    try{
      const context=this.context=new AudioContext({latencyHint:'interactive'})
      await context.audioWorklet.addModule('/tide-pcm-worklet.js')
      if(generation!==this.generation)throw new Error('capture_cancelled')
      this.resampler=new Resampler(context.sampleRate);this.ring=new CaptureRing();this.frame=[];this.queue=[]
      this.node=new AudioWorkletNode(context,'tide-pcm');this.source=context.createMediaStreamSource(stream);this.silent=context.createGain();this.silent.gain.value=0
      this.node.port.onmessage=event=>{
        if(generation===this.generation)this.onSamples(this.resampler.push(event.data))
      }
      this.source.connect(this.node);this.node.connect(this.silent);this.silent.connect(context.destination);await context.resume()
      if(generation!==this.generation)throw new Error('capture_cancelled')
      const tracks=stream.getAudioTracks()
      if(!tracks.length || tracks.some(track=>track.readyState!=='live'||track.muted) || context.state!=='running')
        throw new Error('microphone_ended')
      const interrupted=()=>{
        if(generation!==this.generation)return
        const error=new Error('microphone_ended')
        if(this.testing)void this.failTest(error)
        else if(this.enrolling)void this.failSample(error)
        else {
          // Finalize buffered speech exactly once, and leave recovery to an explicit retry.
          if(this.mode==='recording')this.finishRecording('microphone-ended')
          else void this.pause()
          this.error(error)
        }
      }
      for(const track of tracks)track.onended=track.onmute=interrupted
      context.onstatechange=()=>{if(context.state!=='running')interrupted()}
      this.node.onprocessorerror=interrupted
    }catch(error){
      if(generation===this.generation)await this.releaseMicrophone()
      throw error
    }
  }
  onSamples(values) {
    if(!values.length||this.mode==='idle')return
    const samples=Float32Array.from(values);this.ring.append(samples)
    if(this.mode==='test'){
      this.testView.meter.value=Math.min(1,Math.sqrt(samples.reduce((s,v)=>s+v*v,0)/samples.length)*8)
      this.frame.push(...samples)
      while(this.frame.length>=1280)this.testQueue.push(Float32Array.from(this.frame.splice(0,1280)))
      if(this.testQueue.length>8){void this.failTest(new Error('audio_backlog'));return}
      void this.pumpTest()
    }
    else if(this.mode==='enroll'){
      this.enrollment.push(samples);this.enrollmentSize+=samples.length
      this.meter.value=Math.min(1,Math.sqrt(samples.reduce((s,v)=>s+v*v,0)/samples.length)*8)
      this.frame.push(...samples)
      while(this.frame.length>=1280)this.sampleQueue.push(Float32Array.from(this.frame.splice(0,1280)))
      if(this.sampleQueue.length>8){void this.failSample(new Error('audio_backlog'));return}
      void this.pumpSample()
    }
    else if(this.mode==='recording'){
      const before=Math.floor(this.recordedSize/16000)
      this.recordedSize+=samples.length
      if(samples.some(x=>Math.abs(x)>.035))this.lastVoiceSecond=before
      this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:recording-audio',{detail:{samples}}))

    }
    else if(this.mode==='listening'){
      this.frame.push(...values)
      while(this.frame.length>=1280){this.queue.push(Float32Array.from(this.frame.splice(0,1280)));if(this.queue.length>8){void this.pause();this.error(new Error('audio_backlog'));return}}
      void this.pump()
    }
  }
  async pump(){
    if(this.pumping)return;this.pumping=true;const revision=this.revision
    try{
      while(this.mode==='listening'&&this.queue.length&&revision===this.revision){
        const result=await this.bridge.audio({samples:this.queue.shift(),revision})
        if(this.mode!=='listening'||revision!==this.revision)break
        if(result.kind==='accepted'){
          // Preserve post-keyword speech captured while verification ran, without reopening the mic.
          const lead=this.ring.slice(result.recordingStartSample)
          this.beginRecording(lead,'verified-wake',result.verificationMs);break
        }else if(result.kind==='rejected'||result.kind==='timeout')this.feedback.textContent=result.kind==='timeout'?this.text.timeout:this.text.rejected
        else if(result.kind==='inactive'){await this.pause();break}
      }
    }catch(error){if (revision===this.revision && this.mode==='listening'){await this.pause();this.error(error)}}finally{this.pumping=false}
  }
  async listen(){
    if(this.disposed||this.busy||this.testing||this.processing||this.mode==='recording'||this.mode==='listening'||!this.status.registered)return
    const intent=++this.intent
    this.paused=false;this.failure=undefined;this.busy=true;this.rearming=true;this.update()
    try{
      if(this.stopping)await this.stopping
      if(intent!==this.intent)return
      await this.control('enable')
      if(intent!==this.intent)return
      await this.microphone()
      if(intent!==this.intent)return
      this.mode='listening';this.feedback.textContent=this.text.listening
    }
    catch(error){if(intent===this.intent){await this.pause();this.error(error)}}finally{
      this.busy=false
      this.rearming=false
      const pending=this.keyboardPending
      this.keyboardPending=false
      this.update()
      if(pending && intent===this.intent && this.ownsSpace({})) void this.startRecordingFromKeyboard()
    }
  }
  async pause(){
    const intent=++this.intent
    this.keyboardPending=false
    this.starting=false
    this.rearming=false
    this.processing=false
    this.paused=!!this.status.registered
    if(this.mode==='recording')this.finishRecording('pause')
    this.mode='idle';this.queue=[];this.frame=[];this.revision++
    this.showPresence()
    await this.releaseMicrophone()
    if(this.bridge && intent===this.intent)try{await this.control('disable')}catch(error){this.error(error)}
    this.update()
  }
  async releaseMicrophone(){
    this.generation++
    if(this.node){this.node.port.onmessage=null;this.node.onprocessorerror=null}
    if(this.context)this.context.onstatechange=null
    this.source?.disconnect();this.node?.disconnect();this.silent?.disconnect()
    this.stream?.getTracks().forEach(t=>{t.onended=t.onmute=null;t.stop()});this.stream=undefined
    const context=this.context;this.context=undefined;if(context)await context.close()
  }
  async pumpSample() {
    if(this.samplePump)return
    const revision=this.revision,wizard=this.wizardRevision
    const task=(async()=>{
      try {
        while(this.mode==='enroll'&&this.sampleQueue.length&&revision===this.revision&&wizard===this.wizardRevision){
          const result=await this.bridge.control('sampleAudio',{samples:this.sampleQueue.shift(),revision})
          if(this.mode!=='enroll'||wizard!==this.wizardRevision||revision!==this.revision)return
          if(result.inactive)throw new Error('capture_cancelled')
          if(result.complete){await this.finishSample();return}
        }
      }catch(error){if(this.mode==='enroll'&&wizard===this.wizardRevision)await this.failSample(error)}
    })()
    this.samplePump=task
    try{await task}finally{if(this.samplePump===task)this.samplePump=undefined}
  }
  async startSample(){
    if(this.busy||!this.enrolling||(this.status.samples??0)>=3)return
    const wizard=this.wizardRevision
    this.busy=true;this.stage='preparing';this.failure=undefined;this.feedback.textContent=this.wizardText.loading;this.update()
    try{
      if(this.samplePump)await this.samplePump
      if(wizard!==this.wizardRevision)return
      await this.control('sampleStart')
      if(wizard!==this.wizardRevision)return
      await this.microphone()
      if(wizard!==this.wizardRevision){await this.releaseMicrophone();return}
      this.enrollment=[];this.enrollmentSize=0;this.frame=[];this.sampleQueue=[];this.mode='enroll';this.stage='listening'
      this.feedback.textContent=this.wizardText.hearing
      // A deadline also handles disconnected devices that produce no PCM at all.
      this.sampleTimer=setTimeout(()=>{void this.finishSample()},8500)
    }catch(error){if(wizard===this.wizardRevision){this.stage='retry';this.error(error)}}finally{this.busy=false;this.update()}
  }
  async failSample(error){
    const wizard=this.wizardRevision
    clearTimeout(this.sampleTimer);this.mode='idle';this.sampleQueue=[];this.enrollment=[];this.frame=[]
    await this.releaseMicrophone()
    if(wizard!==this.wizardRevision)return
    this.stage='retry';this.meter.value=0;this.error(error);this.update()
  }
  async finishSample(){
    if(this.mode!=='enroll'||this.busy)return
    const wizard=this.wizardRevision
    clearTimeout(this.sampleTimer);this.mode='idle';this.busy=true;this.stage='checking'
    const pieces=this.enrollment;this.enrollment=[];this.sampleQueue=[];this.frame=[];this.feedback.textContent=this.wizardText.processing;this.update()
    try {
      await this.releaseMicrophone()
      if(wizard!==this.wizardRevision)return
      const samples=new Float32Array(pieces.reduce((s,c)=>s+c.length,0));let i=0;for(const piece of pieces){samples.set(piece,i);i+=piece.length}
      await this.control('enroll',{samples})
      if(wizard!==this.wizardRevision)return
      if(this.status.samples===3){this.stage='saving';this.feedback.textContent=this.wizardText.saving}
      else {this.stage='next';this.feedback.textContent=this.wizardText.success(this.status.samples)}
    }catch(error){if(wizard===this.wizardRevision){this.stage='retry';this.error(error)}}finally{this.busy=false;this.meter.value=0;this.update()}
    if(wizard===this.wizardRevision&&this.stage==='saving')await this.saveEnrollment()
  }
  async saveEnrollment(){
    if(this.busy||!this.enrolling)return
    const wizard=this.wizardRevision
    this.busy=true;this.stage='saving';this.feedback.textContent=this.wizardText.saving;this.update()
    try{
      await this.control('commit')
      if(wizard!==this.wizardRevision)return
      this.enrolling=false;this.stage='complete';this.feedback.textContent=this.wizardText.saved(this.status.phrase)
    }catch(error){if(wizard===this.wizardRevision){this.stage='save-error';this.error(error)}}finally{this.busy=false;this.update()}
    if(wizard===this.wizardRevision&&this.stage==='complete'){
      this.setWakePaused(false)
      await this.listen()
      if(this.mode==='listening')this.finishSettings()
    }
  }
  async cancelEnrollment(){
    const wasEnrolling=this.enrolling||!!this.controlOperation||!['manage','complete','phrase'].includes(this.stage)
    if(!wasEnrolling)return
    this.wizardRevision++;this.intent++;clearTimeout(this.sampleTimer);this.mode='idle';this.enrollment=[];this.sampleQueue=[];this.frame=[]
    await this.releaseMicrophone()
    // Let the in-flight operation settle before canceling its transient worker state.
    if(this.samplePump)await this.samplePump
    if(this.controlOperation)try{await this.controlOperation}catch{}
    if(wasEnrolling){try{await this.control('cancel');this.enrolling=false}catch(error){this.error(error)}}
    this.stage=this.status.registered?'manage':'phrase';this.meter.value=0;this.update()
  }
  async deleteProfile(){
    if(this.busy||!this.document.defaultView.confirm(this.text.confirmDelete))return
    this.busy=true;this.update()
    try{await this.pause();await this.control('delete');this.enrolling=false;this.stage='phrase';this.resumeOnClose=false;this.feedback.textContent=this.wizardText.intro}
    catch(error){this.error(error)}finally{this.busy=false;this.update()}
  }
  finishRecording(reason){
    if(this.mode!=='recording')return
    const audioSeconds=this.recordedSize/16000
    this.mode='idle'
    this.paused=false
    this.processing=!['navigation','pause','microphone-ended'].includes(reason)
    this.stopping=this.releaseMicrophone().catch(error=>this.error(error));this.recorded=[];this.recordedSize=0;this.recordPanel.hidden=true;this.update()
    this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:recording-stop',{detail:{source:this.recordingSource??'verified-wake',reason,audioSeconds,captureId:this.captureId}}))
  }
  clearRecording(){this.document.dispatchEvent(new this.document.defaultView.CustomEvent('tide:recording-discard'));this.recorded=[];this.recordedSize=0;this.recordPanel.hidden=true}
  async shutdown(){this.disposed=true;this.presence.remove();this.document.removeEventListener('tide:leave-voice-settings',this.onLeaveSettings);this.removeBackground?.();if(this.testing)await this.cancelTest();await this.cancelEnrollment();clearTimeout(this.sampleTimer);this.document.removeEventListener('tide:open-voice-settings',this.onOpenSettings);this.document.removeEventListener('tide:finish-recording',this.onFinishRequest);this.document.removeEventListener('tide:processing-complete',this.onProcessingComplete);this.document.removeEventListener('tide:processing-error',this.onProcessingError);this.observer?.disconnect();this.document.removeEventListener('keydown',this.onKeyboard);this.document.defaultView.removeEventListener('keydown',this.onSpace,true);this.document.defaultView.removeEventListener('keyup',this.onKeyUp,true);this.document.defaultView.removeEventListener('blur',this.onBlur);this.resetSpace();this.document.removeEventListener('visibilitychange',this.onVisibility);this.document.getElementById('tide-switch')?.removeEventListener('click',this.onSwitch);await this.pause();this.clearRecording()}
}

if(typeof document!=='undefined'&&document.getElementById('tide-home')){
  new TideWakeController({document,bridge:globalThis.dshWake,language:document.body.dataset.tideLocale||document.documentElement.lang||'zh'})
}
