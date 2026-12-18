import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { TideWakeController } from '../renderer/tide-wake.js'
import { CaptureRing } from '../renderer/tide-audio.js'
import { GestureController } from '../renderer/gesture/controller.js'

function fixture(registered=false, withSheet=false, workerError) {
  const dom=new JSDOM('<html lang="zh"><body><div id="tide-home"></div><button id="tide-switch"></button></body></html>',{pretendToBeVisual:true})
  const saved={ready:true,registered,phrase:registered?'你好小杰':'',samples:0,revision:0}
  const calls=[]
  const bridge={
    async control(method,payload){
      calls.push({method,payload})
      if(workerError)throw workerError
      if(method==='sampleAudio')return {complete:payload.samples.every(v=>v===0),speech:true}
      saved.revision++
      if(method==='begin'){saved.samples=0;saved.phrase=payload.phrase}
      if(method==='enroll')saved.samples++
      if(method==='commit'){saved.registered=true;saved.samples=0}
      if(method==='delete')saved.registered=false
      return {...saved}
    },
    async audio(){return {kind:'none'}},
  }
  const gesture=withSheet?new GestureController(dom.window.document,'zh'):undefined
  const controller=new TideWakeController({document:dom.window.document,bridge,language:'zh'})
  controller.microphone=async()=>{controller.ring=new CaptureRing();controller.frame=[];controller.queue=[]}
  return {dom,controller,bridge,calls,gesture}
}

test('voice diagnostics backs out one level and closing the sheet restores the gear and the home draft',async()=>{
  const {dom,controller:c,gesture:g}=fixture(true,true)
  const doc=dom.window.document, home=doc.getElementById('tide-home')
  home.insertAdjacentHTML('afterbegin','<input value="my draft">')
  const tick=()=>new Promise(r=>setImmediate(r))
  try{
    await c.ready;g.button.click()
    assert.equal(g.panel.querySelector('[data-page="orb"]'),null)
    g.voiceButton.click();await tick()
    assert.equal(g.sheet.page,'voice');assert.equal(g.panel.contains(c.panel),true);assert.equal(home.hidden,false)
    await c.openTest();assert.equal(g.sheet.title.textContent,'测试唤醒')
    await c.startTest()
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape'}));await tick()
    assert.equal(c.testing,false);assert.equal(c.mode,'idle');assert.equal(g.sheet.page,'voice');assert.equal(doc.activeElement,c.testEntry)
    g.sheet.back.click();await tick()
    assert.equal(g.sheet.page,'index');assert.equal(doc.activeElement,g.voiceButton);assert.equal(c.mode,'listening')
    g.voiceButton.click();await tick();g.sheet.dismiss.click();await tick()
    assert.equal(g.panel.hidden,true);assert.equal(g.button.getAttribute('aria-expanded'),'false');assert.equal(doc.activeElement,g.button)
    assert.equal(home.querySelector('input').value,'my draft')
  }finally{await c.shutdown();g.dispose();dom.window.close()}
})
const original={MutationObserver:globalThis.MutationObserver,CustomEvent:globalThis.CustomEvent}
// DOM constructors belong to the document in real Chromium; fixtures provide equivalent classes.
globalThis.MutationObserver=class {observe(){}disconnect(){}}

test('background voice wake rearms listening after processing',async()=>{
  const {dom,controller:c,calls}=fixture(true)
  globalThis.CustomEvent=dom.window.CustomEvent
  try{
    await c.ready;c.onBackground(true);await new Promise(resolve=>setImmediate(resolve))
    c.beginRecording(new Float32Array(100),'verified-wake');assert.equal(c.mode,'recording');assert.equal(dom.window.document.body.hasAttribute('data-tide-background'),true)
    c.finishRecording('keyboard');assert.equal(c.mode,'idle');assert.equal(c.processing,true)
    dom.window.document.getElementById('tide-home').hidden=true
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('tide:processing-complete'));await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.mode,'listening');assert.ok(calls.some(v=>v.method==='enable'))
  }finally{await c.shutdown();dom.window.close()}
})

test('settings requires three samples, saves then enables and releases capture on workspace switch',async()=>{
  const {dom,controller:c,calls}=fixture()
  globalThis.CustomEvent=dom.window.CustomEvent
  try{
    await c.ready
    assert.equal(c.buttons.primary.textContent,'开始录入')
    await c.openSettings();c.input.value='你好小杰';await c.primaryAction()
    assert.equal(c.stage,'listening');assert.equal(c.mode,'enroll')
    assert.equal(c.buttons.primary.disabled,true);assert.equal(c.buttons.primary.hidden,true)
    assert.equal(c.panel.querySelector('[data-action="save"]'),null)
    for(let i=0;i<3;i++){
      if(i)await c.primaryAction()
      for(let frame=0;frame<13;frame++){c.onSamples(new Float32Array(1280).fill(.1));await c.samplePump}
      c.onSamples(new Float32Array(1280));await c.samplePump
      if(i<2){assert.equal(c.stage,'next');assert.equal(c.buttons.primary.textContent,`录第 ${i+2} 次`)}
    }
    assert.equal(c.stage,'complete');assert.equal(c.status.registered,true)
    assert.equal(calls.filter(v=>v.method==='commit').length,1)
    assert.equal(c.mode,'listening');assert.equal(c.panel.hidden,true)
    dom.window.document.getElementById('tide-switch').click()
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.mode,'idle');assert.ok(calls.some(v=>v.method==='disable'))
  }finally{await c.shutdown();dom.window.close()}
})
test('dual match starts PCM capture, end releases mic without playback or download controls',async()=>{
  const {dom,controller:c,bridge}=fixture()
  globalThis.CustomEvent=dom.window.CustomEvent
  try{
    await c.ready;c.status.registered=true;await c.listen()
    bridge.audio=async()=>({kind:'rejected'})
    c.onSamples(new Float32Array(1280).fill(.1));await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.mode,'listening');assert.equal(c.recordPanel.hidden,true)
    assert.equal(c.standby.hidden,false)
    assert.equal(c.presence.textContent,'')
    bridge.audio=async()=>({kind:'accepted',recordingStartSample:1800,verificationMs:23})
    let started=false,completed
    dom.window.document.addEventListener('tide:recording-start',()=>started=true)
    dom.window.document.addEventListener('tide:recording-stop',event=>completed=event.detail)
    c.onSamples(new Float32Array(1280).fill(.2));await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.mode,'recording');assert.equal(started,true);assert.equal(c.recordedSize,760)
    for(let i=0;i<125;i++)c.onSamples(new Float32Array(16000))
    assert.equal(c.mode,'recording');assert.equal(completed,undefined)
    assert.equal(c.standby.hidden,true)
    assert.match(c.presence.textContent,/^录音中 02:05$/u)
    c.onSamples(new Float32Array(1600).fill(.3));assert.equal(c.stopButton.hidden,false)
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape'}))
    assert.match(c.presence.textContent,/整理中/u)
    assert.equal(c.mode,'idle');assert.equal(c.recordPanel.hidden,true)
    assert.equal(completed.source,'verified-wake');assert.equal(completed.audioSeconds,125+(760+1600)/16000)
    assert.equal(c.recordPanel.querySelector('audio,button'),null)
  }finally{await c.shutdown();dom.window.close()}
})
test('late accepted result after pause cannot start recording',async()=>{
  const {dom,controller:c,bridge}=fixture()
  try{
    await c.ready;c.status.registered=true;await c.listen()
    let resolve;bridge.audio=()=>new Promise(r=>resolve=r)
    c.onSamples(new Float32Array(1280).fill(.1));await c.pause()
    resolve({kind:'accepted',recordingStartSample:100,verificationMs:20})
    await new Promise(r=>setImmediate(r))
    assert.equal(c.mode,'idle');assert.equal(c.recordPanel.hidden,true)
  }finally{await c.shutdown();dom.window.close()}
})
test('pause while enable is pending cannot reopen microphone capture',async()=>{
  const {dom,controller:c,bridge}=fixture()
  try{
    await c.ready;c.status.registered=true
    const originalControl=bridge.control;let resolve
    bridge.control=(method,payload)=>method==='enable'?new Promise(r=>resolve=r):originalControl(method,payload)
    let opened=0;c.microphone=async()=>{opened++}
    const starting=c.listen();await new Promise(r=>setImmediate(r))
    await c.pause();resolve({ready:true,registered:true,revision:3})
    await starting
    assert.equal(opened,0);assert.equal(c.mode,'idle')
  }finally{await c.shutdown();dom.window.close()}
})

test('microphone startup failure remains visible and never enters listening',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready;c.status.registered=true
    c.microphone=async()=>{throw new Error('NotAllowedError')}
    await c.listen()
    assert.equal(c.mode,'idle');assert.match(c.summary.textContent,/麦克风权限/)
  }finally{await c.shutdown();dom.window.close()}
})

test('wrapped Electron failure codes show localized copy instead of raw IPC diagnostics',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready
    c.error(new Error("Error invoking remote method 'dsh-desktop:wake-control': Error: unsupported_pronunciation"))
    assert.equal(c.feedback.textContent,'这个名字的发音暂不支持，请换一个唤醒词')
    assert.doesNotMatch(c.feedback.textContent,/remote method|dsh-desktop|unsupported_pronunciation/)
    c.error(new Error('unmapped_native_failure'))
    assert.match(c.feedback.textContent,/本地唤醒暂不可用/)
  }finally{await c.shutdown();dom.window.close()}
})

test('standalone browser has disabled enrollment and actionable local-client notice',async()=>{
  const dom=new JSDOM('<body><div id="tide-home"></div></body>')
  const c=new TideWakeController({document:dom.window.document,language:'zh'})
  try{await c.ready;assert.equal(c.buttons.primary.disabled,true);assert.match(c.feedback.textContent,/桌面客户端/)}finally{await c.shutdown();dom.window.close()}
})
test('failed sample keeps previous success and retries only the current recording',async()=>{
  const {dom,controller:c,bridge}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学';await c.primaryAction()
    c.onSamples(new Float32Array(1280).fill(.1));await c.samplePump;await c.finishSample()
    assert.equal(c.status.samples,1);await c.primaryAction()
    const original=bridge.control
    bridge.control=async(method,payload)=>{if(method==='enroll')throw new Error('keyword_not_heard');return original(method,payload)}
    c.onSamples(new Float32Array(1280).fill(.1));await c.samplePump;await c.finishSample()
    assert.equal(c.status.samples,1);assert.equal(c.stage,'retry');assert.equal(c.buttons.primary.textContent,'重新录这一遍')
    assert.match(c.feedback.textContent,/没有检测到/)
    bridge.control=original;await c.primaryAction();assert.equal(c.stage,'listening');assert.match(c.count.textContent,/第 2 次/)
  }finally{await c.shutdown();dom.window.close()}
})
test('third sample autosave failure retains three samples and exposes only retry saving',async()=>{
  const {dom,controller:c,bridge}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学';await c.primaryAction()
    const original=bridge.control
    bridge.control=async(method,payload)=>{if(method==='commit')throw new Error('disk_failure');return original(method,payload)}
    for(let i=0;i<3;i++){if(i)await c.primaryAction();c.onSamples(new Float32Array(1280).fill(.1));await c.samplePump;await c.finishSample()}
    assert.equal(c.stage,'save-error');assert.equal(c.status.samples,3);assert.equal(c.buttons.primary.textContent,'重试保存')
    bridge.control=original;await c.primaryAction();assert.equal(c.stage,'complete');assert.equal(c.status.registered,true)
  }finally{await c.shutdown();dom.window.close()}
})
test('cancel during pending sample validation prevents advancing or saving',async()=>{
  const {dom,controller:c,bridge,calls}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学';await c.primaryAction()
    const original=bridge.control;let resolve
    bridge.control=(method,payload)=>method==='enroll'?new Promise(r=>resolve=r):original(method,payload)
    c.onSamples(new Float32Array(1280).fill(.1));await c.samplePump
    const checking=c.finishSample();await new Promise(r=>setImmediate(r));const closing=c.closeSettings()
    resolve({ready:true,registered:false,samples:1,revision:10});await checking;await closing
    assert.equal(c.panel.hidden,true);assert.equal(c.stage,'phrase');assert.equal(c.enrolling,false)
    assert.ok(calls.some(v=>v.method==='cancel'));assert.equal(calls.some(v=>v.method==='commit'),false)
  }finally{await c.shutdown();dom.window.close()}
})
test('returning from settings resumes automatic wake listening',async()=>{
  const {dom,controller:c}=fixture(true)
  try{
    await c.ready;assert.equal(c.mode,'listening');await c.openSettings()
    assert.equal(c.stage,'manage');assert.equal(c.mode,'idle');assert.equal(c.management.hidden,false)
    await c.closeSettings();assert.equal(c.mode,'listening')
  }finally{await c.shutdown();dom.window.close()}
})
test('microphone failure during first sample offers retry and does not lose configured phrase',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学'
    c.microphone=async()=>{throw new Error('NotAllowedError')};await c.primaryAction()
    assert.equal(c.stage,'retry');assert.equal(c.mode,'idle');assert.equal(c.enrollPhrase,'小爱同学')
    assert.equal(c.buttons.primary.textContent,'重新录这一遍');assert.match(c.feedback.textContent,/麦克风权限/)
  }finally{await c.shutdown();dom.window.close()}
})

test('cancel while configuring phrase clears worker enrollment and never opens capture',async()=>{
  const {dom,controller:c,bridge,calls}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学'
    const original=bridge.control;let resolve,opened=0
    bridge.control=(method,payload)=>method==='begin'?new Promise(r=>resolve=r):original(method,payload)
    c.microphone=async()=>{opened++}
    const starting=c.primaryAction();await new Promise(r=>setImmediate(r));const closing=c.closeSettings()
    resolve({ready:true,registered:false,samples:0,revision:10});await starting;await closing
    assert.equal(opened,0);assert.equal(c.stage,'phrase');assert.equal(c.enrolling,false)
    assert.ok(calls.some(v=>v.method==='cancel'))
  }finally{await c.shutdown();dom.window.close()}
})
test('cancel while microphone permission is pending cannot start a late recording',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready;await c.openSettings();c.input.value='小爱同学';let resolve
    c.microphone=()=>new Promise(r=>resolve=r)
    const starting=c.primaryAction();await new Promise(r=>setImmediate(r))
    assert.equal(c.stage,'preparing');assert.equal(c.progress.hidden,true)
    assert.doesNotMatch(c.count.textContent,/第 0 次/)
    await c.closeSettings();resolve();await starting
    assert.equal(c.mode,'idle');assert.equal(c.stage,'phrase');assert.equal(c.enrolling,false);assert.equal(c.panel.hidden,true)
  }finally{await c.shutdown();dom.window.close()}
})

test('visible top return cancels enrollment, keeps the existing profile and restores focus',async()=>{
  const {dom,controller:c,calls}=fixture()
  try{
    await c.ready;await c.openSettings()
    assert.equal(c.backButton.textContent,'返回设置')
    assert.equal(c.backButton.disabled,false)
    c.input.value='小爱同学';await c.primaryAction()
    c.backButton.click();await new Promise(r=>setImmediate(r))
    assert.equal(c.panel.hidden,true);assert.equal(c.mode,'idle');assert.equal(c.enrolling,false)
    assert.equal(dom.window.document.activeElement,c.openButton)
    assert.ok(calls.some(v=>v.method==='cancel'));assert.equal(calls.some(v=>v.method==='delete'),false)
  }finally{await c.shutdown();dom.window.close()}
})

test('launch automatically listens and completed processing rearms the next wake',async()=>{
  const {dom,controller:c,calls}=fixture(true)
  try{
    await c.ready;assert.equal(c.mode,'listening');assert.equal(c.bar.querySelector('button'),null)
    c.beginRecording(new Float32Array(100),'verified-wake');c.finishRecording('keyboard')
    assert.equal(c.processing,true);assert.equal(c.mode,'idle')
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('tide:processing-complete'))
    await new Promise(r=>setImmediate(r));assert.equal(c.processing,false);assert.equal(c.mode,'listening')
    assert.equal(calls.filter(v=>v.method==='enable').length,2)
  }finally{await c.shutdown();dom.window.close()}
})
test('double Space records when the local wake worker failed to initialize',async()=>{
  const {dom,controller:c,calls}=fixture(false,false,new Error('models_missing'))
  try{
    await c.ready
    assert.ok(c.failure)
    const {document,KeyboardEvent}=dom.window
    for(const type of ['keydown','keyup','keydown','keyup']){
      document.body.dispatchEvent(new KeyboardEvent(type,{code:'Space',key:' ',bubbles:true}))
    }
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(c.mode,'recording')
    assert.equal(c.recordingSource,'keyboard')
    assert.equal(calls.some(call=>call.method==='disable'),false)
  }finally{await c.shutdown();dom.window.close()}
})

test('Space double press starts one recording without requiring a wake profile',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready;let starts=0
    dom.window.document.addEventListener('tide:recording-start',event=>{starts++;assert.equal(event.detail.source,'keyboard')})
    const key=(type,time,repeat=false)=>({key:' ',code:'Space',timeStamp:time,repeat,target:dom.window.document.body,preventDefault(){}})
    c.spaceDown(key('down',100));c.spaceUp(key('up',140));c.spaceDown(key('down',260));await new Promise(r=>setImmediate(r))
    assert.equal(c.mode,'recording');assert.equal(starts,1);assert.equal(c.bar.querySelector('button'),null)
    c.spaceDown(key('down',280,true));assert.equal(starts,1)
    c.finishRecording();assert.equal(c.processing,true)
  }finally{await c.shutdown();dom.window.close()}
})
test('double Space stops either wake or keyboard recording once and blocks restart during summary',async()=>{
  for(const source of ['verified-wake','keyboard']){
    const {dom,controller:c}=fixture()
    try{
      await c.ready;let stops=0,reason
      dom.window.document.addEventListener('tide:recording-stop',event=>{stops++;reason=event.detail.reason})
      c.beginRecording(new Float32Array(100),source)
      const key=time=>({key:' ',code:'Space',timeStamp:time,target:dom.window.document.body,preventDefault(){}})
      c.spaceDown(key(100));c.spaceUp(key(140));assert.equal(c.mode,'recording')
      c.spaceDown(key(260));assert.equal(c.mode,'idle');assert.equal(c.processing,true)
      assert.equal(stops,1);assert.equal(reason,'keyboard-double-space')
      c.spaceUp(key(300));c.spaceDown(key(350));c.spaceUp(key(390));c.spaceDown(key(450))
      assert.equal(stops,1);assert.equal(c.mode,'idle')
    }finally{await c.shutdown();dom.window.close()}
  }
})
test('holding Space or typing Space in an editor cannot stop recording',async()=>{
  const {dom,controller:c}=fixture()
  try{
    await c.ready;c.beginRecording(new Float32Array(100),'keyboard')
    const key=time=>({key:' ',code:'Space',timeStamp:time,target:dom.window.document.body,preventDefault(){}})
    c.spaceDown(key(100));assert.equal(c.spaceTimer,undefined);c.spaceUp(key(900))
    c.input.focus();c.spaceDown({...key(1000),target:c.input});c.spaceUp(key(1040));c.spaceDown({...key(1100),target:c.input})
    assert.equal(c.mode,'recording')
  }finally{await c.shutdown();dom.window.close()}
})
test('Space long press starts once; editable fields, settings, focus loss and repeat cannot trigger',async()=>{
  const {dom,controller:c}=fixture()
  const originalTimer=globalThis.setTimeout, originalClear=globalThis.clearTimeout
  let timer
  try{
    await c.ready
    globalThis.setTimeout=(callback,ms)=>{assert.equal(ms,600);timer=callback;return 1};globalThis.clearTimeout=()=>{timer=undefined}
    const event={key:' ',code:'Space',timeStamp:100,target:dom.window.document.body,preventDefault(){}}
    c.spaceDown(event);const long=timer;long();await new Promise(r=>setImmediate(r));assert.equal(c.mode,'recording')
    c.finishRecording();c.processing=false
    event.target=c.input;c.spaceDown(event);assert.equal(timer,undefined)
    event.target=dom.window.document.body;c.panel.hidden=false;c.spaceDown(event);assert.equal(timer,undefined)
    c.panel.hidden=true;c.spaceDown(event);c.onBlur();assert.equal(timer,undefined)
    assert.equal(c.spaceHeld,false)
  }finally{globalThis.setTimeout=originalTimer;globalThis.clearTimeout=originalClear;await c.shutdown();dom.window.close()}
})
test('wake diagnostic entry displays staged metrics without recording or changing registration',async()=>{
  const {dom,controller:c,bridge,calls}=fixture(true)
  try{
    await c.ready;await c.openSettings();assert.equal(c.testEntry.hidden,false)
    await c.openTest();assert.equal(c.testing,true);assert.equal(c.mode,'idle')
    let started=0;dom.window.document.addEventListener('tide:recording-start',()=>started++)
    const original=bridge.control
    bridge.control=async(method,payload)=>method==='testAudio'?{complete:true,report:{capture:'received',speech:true,keyword:'pass',segment:'pass',speaker:'fail',outcome:'speaker',score:.58,threshold:.65,verificationMs:90}}:original(method,payload)
    await c.startTest();c.onSamples(new Float32Array(1280).fill(.1));await c.testPump
    assert.equal(c.mode,'idle');assert.equal(c.testView.results.length,1);assert.match(c.testView.feedback.textContent,/声纹未匹配/)
    assert.match(c.testView.details.textContent,/0.580/);assert.equal(started,0)
    assert.equal(calls.some(v=>['begin','enroll','commit','delete'].includes(v.method)),false)
    await c.leaveTest();assert.equal(c.stage,'manage');await c.closeSettings();assert.equal(c.mode,'listening')
  }finally{await c.shutdown();dom.window.close()}
})
test('cancel diagnostic with pending result ignores it and restores normal listening',async()=>{
  const {dom,controller:c,bridge}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest();await c.startTest()
    const original=bridge.control;let resolve
    bridge.control=(method,payload)=>method==='testAudio'?new Promise(r=>resolve=r):original(method,payload)
    c.onSamples(new Float32Array(1280).fill(.1));const closing=c.closeSettings()
    resolve({complete:true,report:{outcome:'pass'}});await closing
    assert.equal(c.testView.results.length,0);assert.equal(c.panel.hidden,true);assert.equal(c.mode,'listening')
  }finally{await c.shutdown();dom.window.close()}
})
test('diagnostic microphone failure is actionable and does not mutate profile',async()=>{
  const {dom,controller:c,calls}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest();c.microphone=async()=>{throw new Error('NotAllowedError')}
    await c.startTest();assert.equal(c.mode,'idle');assert.match(c.testView.feedback.textContent,/麦克风权限/)
    assert.equal(c.status.registered,true);assert.equal(calls.some(v=>v.method==='commit'),false)
  }finally{await c.shutdown();dom.window.close()}
})
test('diagnostic summary uses separate denominators and bounds the group to ten metrics-only results',async()=>{
  const {dom,controller:c}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest()
    for(let i=0;i<12;i++)c.testView.add({capture:'received',keyword:'pass',speaker:i%2?'pass':'fail',outcome:i%2?'pass':'speaker'})
    assert.equal(c.testView.results.length,10);assert.match(c.testView.summary.textContent,/10 次测试/)
    assert.match(c.testView.summary.textContent,/声纹通过 5 次/);assert.equal(c.testView.root.querySelectorAll('ol li').length,10)
  }finally{await c.shutdown();dom.window.close()}
})
test('cancel diagnostic while mic permission is pending cannot reopen capture or add result',async()=>{
  const {dom,controller:c}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest();let resolve
    c.microphone=()=>new Promise(r=>resolve=r)
    const starting=c.startTest();await new Promise(r=>setImmediate(r));await c.leaveTest();resolve();await starting
    assert.equal(c.mode,'idle');assert.equal(c.testing,false);assert.equal(c.testView.results.length,0)
  }finally{await c.shutdown();dom.window.close()}
})
test('diagnostic explains recovered streaming misses and specific segmentation failures',async()=>{
  const {dom,controller:c}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest()
    c.testView.add({capture:'received',keyword:'miss',speaker:'skipped',outcome:'keyword',comparison:{keyword:'pass',speaker:'pass',score:.9}})
    assert.match(c.testView.feedback.textContent,/实时漏识别/);assert.match(c.testView.summary.textContent,/完整复查补识别 1 次/)
    c.testView.add({capture:'received',keyword:'pass',speaker:'skipped',outcome:'segment',reason:'voice_too_short',comparison:{keyword:'pass'}})
    assert.match(c.testView.feedback.textContent,/不足 0.65 秒/);assert.match(c.testView.feedback.textContent,/截取时机/)
    assert.equal(c.testView.root.querySelectorAll('.test-checks li').length,5)
  }finally{await c.shutdown();dom.window.close()}
})
test('wake test uses only the keyword detector and never starts speech transcription',async()=>{
  const {dom,controller:c,bridge,calls}=fixture(true)
  try{
    await c.ready;await c.openSettings();await c.openTest();const original=bridge.control;let starts=0
    dom.window.document.addEventListener('tide:recording-start',()=>starts++)
    bridge.control=async(method,payload)=>method==='testAudio'?{complete:true,report:{capture:'received',keyword:'pass',segment:'pass',speaker:'pass',outcome:'pass',score:.8}}:original(method,payload)
    await c.startTest();assert.deepEqual(calls.find(v=>v.method==='testStart').payload,{})
    c.onSamples(new Float32Array(1280).fill(.1));await c.testPump
    assert.match(c.testView.feedback.textContent,/检测通过/)
    assert.doesNotMatch(c.testView.root.textContent,/新方案|旧方案|听到的文字/)
    assert.equal(starts,0);assert.equal(calls.some(v=>['enroll','commit','delete'].includes(v.method)),false)
  }finally{await c.shutdown();dom.window.close()}
})
test.after(()=>{globalThis.MutationObserver=original.MutationObserver;globalThis.CustomEvent=original.CustomEvent})

test('Space belongs to speech on focused controls, including shadow buttons, but not in script editors',async()=>{
  const {dom,controller:c}=fixture()
  const {document,KeyboardEvent}=dom.window
  const home=document.getElementById('tide-home')
  const shadow=home.appendChild(document.createElement('div')).attachShadow({mode:'open'})
  const button=shadow.appendChild(document.createElement('button'))
  const editor=shadow.appendChild(document.createElement('textarea'))
  const press=el=>['keydown','keyup'].map(type=>el.dispatchEvent(new KeyboardEvent(type,{code:'Space',key:' ',composed:true,cancelable:true,bubbles:true})))
  try {
    await c.ready
    let starts=0,keys=0
    document.addEventListener('tide:recording-start',()=>starts++)
    button.onkeydown=button.onkeyup=()=>keys++
    editor.focus()
    assert.deepEqual(press(editor),[true,true])
    assert.equal(c.lastSpace,undefined)
    button.focus()
    assert.deepEqual(press(button),[false,false])
    assert.deepEqual(press(button),[false,false])
    await new Promise(r=>setImmediate(r))
    assert.equal(starts,1)
    assert.equal(keys,0)
    assert.equal(c.mode,'recording')
    home.hidden=true
    assert.deepEqual(press(button),[true,true])
  }finally{await c.shutdown();dom.window.close()}
})
