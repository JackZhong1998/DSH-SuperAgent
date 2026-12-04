/** Local wake diagnostic presentation. Receives metrics only, never voiceprint vectors. */
const words = {
  zh: {
    entry:'测试唤醒', title:'测试唤醒',
    start:'开始测试', again:'再测一次', waiting:'正在聆听，说完自动检查…', checking:'正在检查…', cancel:'取消本次测试', back:'返回语音设置',
    phrase:p=>`请说：“${p}”`, count:n=>`已完成 ${n} 次 / 建议 10 次`, details:'查看详情', history:'本组测试结果',
    privacy:'测试音频只在本机内存中处理，不保存、不上传，也不会加入或修改你的声纹。',
    pass:'检测通过（测试模式不会启动正式录音）', quiet:'收到的声音太小，请检查麦克风或靠近一点再试', no_speech:'收到音频，但没有检测到清晰人声', keyword:'收到人声，但没有识别到唤醒词', segment:'唤醒词有命中，但对应声音片段未能用于验证', speaker:'唤醒词通过，但本次声音与已注册声纹未匹配', timeout:'检测计算超时，本次不会唤醒', error:'测试未完成，请检查提示后重试',
    received:'收到声音', keywordLabel:'唤醒词', segmentLabel:'声音片段', speakerLabel:'本人声纹', yes:'通过', no:'未通过', skip:'未执行',
    summary:(n,c,k,s,p)=>`${n} 次测试：有效收音 ${c} 次 · 唤醒词命中 ${k} 次 · 声纹通过 ${s} 次 · 按当前规则可唤醒 ${p} 次`,
    recheck:'完整语音复查', wait:'候选补收等待', recovered:'实时漏识别，但完整语音复查能识别：优先检查实时处理', bothMiss:'实时和完整语音都没识别到：重点检查发音、收音或模型', segmentRecovered:'实时词段验证失败，但完整语音可定位：重点检查截取时机',
    reasons:{voice_too_short:'截取声音不足 0.65 秒',voice_too_quiet:'未找到足够清晰的语音片段',keyword_not_heard:'候选命中后，重新定位未找到唤醒词',audio_expired:'所需声音已不在缓存中',keyword_timestamps_missing:'模型未返回词段时间'},
    comparisonSummary:n=>` · 完整复查补识别 ${n} 次（仅诊断，不用于唤醒）`,
    intro:'自然说一次唤醒词，检查收音、关键词和本人声纹。测试不会开始正式录音。',
    mic:'当前麦克风', unknown:'系统默认麦克风', score:'声纹相似度（不是概率）', threshold:'通过门槛', time:'候选定位与声纹计算', duration:'已采集音频', rms:'最高分块音量', clipped:'削波比例', deadline:'计算时限', reason:'诊断原因', notMeasured:'未计算', clear:'开始新一组',
  },
  en: {
    entry:'Test voice wake', title:'Test voice wake',
    start:'Start test', again:'Test again', waiting:'Listening. Checking automatically after you finish…', checking:'Checking…', cancel:'Cancel this attempt', back:'Back to voice settings',
    phrase:p=>`Say “${p}”`, count:n=>`${n} attempts / 10 recommended`, details:'View details', history:'This test group',
    privacy:'Test audio stays in local memory. It is not saved, uploaded, or added to your voiceprint.',
    pass:'Detection passed (real recording is disabled in test mode)', quiet:'Audio was too quiet. Check your microphone or move closer.', no_speech:'Audio received, but no clear speech detected.', keyword:'Speech received, but wake phrase not detected.', segment:'Keyword candidate found, but its voice segment could not be verified.', speaker:'Wake phrase passed, but the registered voice did not match.', timeout:'Detection exceeded its deadline. No activation.', error:'Test did not finish. Check the message and retry.',
    received:'Audio input', keywordLabel:'Wake phrase', segmentLabel:'Voice segment', speakerLabel:'Your voice', yes:'Passed', no:'Not passed', skip:'Not run',
    summary:(n,c,k,s,p)=>`${n} attempts: ${c} received audio · ${k} keyword hits · ${s} speaker passes · ${p} would activate`,
    recheck:'Full-utterance recheck', wait:'Candidate audio wait', recovered:'Streaming missed the phrase, but full audio detected it: inspect streaming processing.', bothMiss:'Neither streaming nor full audio detected the phrase: inspect pronunciation, capture and model.', segmentRecovered:'Streaming localization failed, but full audio located the phrase: inspect segment timing.',
    reasons:{voice_too_short:'Located voice is shorter than 0.65 seconds',voice_too_quiet:'No sufficiently clear voice segment',keyword_not_heard:'Candidate found, but re-localization missed the phrase',audio_expired:'Required audio left the cache',keyword_timestamps_missing:'Model omitted token timing'},
    comparisonSummary:n=>` · ${n} recovered by full recheck (diagnostic only)`,
    intro:'Say your wake phrase naturally to check audio, keyword detection and speaker verification. Testing never starts a real recording.',
    mic:'Microphone', unknown:'System default microphone', score:'Speaker similarity (not probability)', threshold:'Acceptance threshold', time:'Candidate localization and speaker computation', duration:'Audio captured', rms:'Maximum chunk RMS', clipped:'Clipping ratio', deadline:'Computation deadline', reason:'Diagnostic reason', notMeasured:'Not computed', clear:'Start a new group',
  },
}
export class WakeTestView {
  constructor(owner, language) {
    this.owner=owner;this.text=language.startsWith('zh')?words.zh:words.en;this.results=[]
    const d=owner.document,t=this.text
    this.root=d.createElement('section');this.root.className='voice-test';this.root.hidden=true
    this.root.innerHTML='<h1></h1><p class="test-intro"></p><p class="voice-prompt"></p><meter min="0" max="1" value="0"></meter><p class="test-feedback" role="status" aria-live="polite"></p><ul class="test-checks"></ul><button class="voice-primary" data-test="start"></button><button class="voice-secondary" data-test="back"></button><p class="test-summary"></p><details><summary></summary><dl></dl></details><details class="test-history"><summary></summary><ol></ol><button class="voice-secondary" data-test="clear"></button></details><p class="voice-privacy"></p>'
    this.root.querySelector('h1').textContent=t.title;this.root.querySelector('.test-intro').textContent=t.intro
    this.prompt=this.root.querySelector('.voice-prompt');this.meter=this.root.querySelector('meter');this.feedback=this.root.querySelector('.test-feedback')
    this.checks=this.root.querySelector('.test-checks');this.summary=this.root.querySelector('.test-summary');this.details=this.root.querySelector('dl')
    this.root.querySelector('details summary').textContent=t.details;this.root.querySelector('.test-history summary').textContent=t.history
    this.root.querySelector('.voice-privacy').textContent=t.privacy
    this.start=this.root.querySelector('[data-test="start"]');this.back=this.root.querySelector('[data-test="back"]')
    this.clear=this.root.querySelector('[data-test="clear"]');this.clear.textContent=t.clear
    this.start.onclick=()=>void owner.startTest();this.back.onclick=()=>void owner.leaveTest()
    this.clear.onclick=()=>{this.results=[];this.result=undefined;owner.testFailure=undefined;this.render()}
    owner.panel.append(this.root);this.render()
  }
  show(){this.root.hidden=false;this.prompt.textContent=this.text.phrase(this.owner.status.phrase);this.render()}
  add(report){this.result=report;this.results.push(report);if(this.results.length>10)this.results.shift();this.render()}
  explanation(r){
    const t=this.text
    if(r.outcome==='keyword')return r.comparison?.keyword==='pass'?t.recovered:r.comparison?t.bothMiss:t.keyword
    if(r.outcome==='segment')return `${t.segment}${r.reason?` · ${t.reasons[r.reason]??r.reason}`:''}${r.comparison?.keyword==='pass'?` · ${t.segmentRecovered}`:''}`
    return t[r.outcome]??t.error
  }
  render(){
    const t=this.text,o=this.owner,active=o.mode==='test',busy=o.testBusy,r=active||busy?undefined:this.result
    this.start.textContent=active?t.waiting:busy?t.checking:this.results.length?t.again:t.start
    this.start.hidden=active;this.start.disabled=!!busy||!o.bridge||!o.status.registered
    this.back.textContent=active||busy?t.cancel:t.back;this.back.hidden=!!o.slot&&!active&&!busy;this.clear.disabled=!!busy||active
    this.meter.hidden=!active;this.prompt.hidden=!active&&!busy;this.checks.hidden=!r;this.details.closest('details').hidden=!r
    this.feedback.textContent=o.testFailure??(active?t.waiting:busy?t.checking:r?this.explanation(r):t.count(this.results.length))
    this.checks.replaceChildren();this.details.replaceChildren()
    if(r){
      for(const [label,value] of [[t.received,r.capture==='received'?'pass':'fail'],[t.keywordLabel,r.keyword],[t.segmentLabel,r.segment],[t.speakerLabel,r.speaker]]){
        const li=o.document.createElement('li');li.textContent=`${label} · ${value==='pass'?t.yes:value==='fail'||value==='miss'?t.no:t.skip}`;this.checks.append(li)
      }
      if(r.comparison){const li=o.document.createElement('li');li.textContent=`${t.recheck} · ${r.comparison.keyword==='pass'?t.yes:t.no}`;this.checks.append(li)}
      const number=(v,digits=3)=>Number.isFinite(v)?v.toFixed(digits):t.notMeasured
      for(const [key,value] of [[t.mic,r.microphone??t.unknown],[t.score,number(r.score)],[t.threshold,number(r.threshold)],
        [t.time,Number.isFinite(r.verificationMs)?`${r.verificationMs.toFixed(1)} ms`:t.notMeasured],[t.deadline,Number.isFinite(r.deadlineMs)?`${r.deadlineMs} ms`:t.notMeasured],
        [t.duration,Number.isFinite(r.audioSeconds)?`${r.audioSeconds.toFixed(2)} s`:t.notMeasured],[t.wait,Number.isFinite(r.candidateWaitMs)?`${r.candidateWaitMs} ms`:t.notMeasured],[t.rms,number(r.maxRms,4)],[t.clipped,Number.isFinite(r.clippingRatio)?`${(r.clippingRatio*100).toFixed(2)}%`:t.notMeasured],[t.reason,t.reasons[r.reason]??r.reason??r.outcome],[`${t.recheck} · ${t.reason}`,t.reasons[r.comparison?.reason]??r.comparison?.reason??t.notMeasured],[`${t.recheck} · ${t.score}`,number(r.comparison?.score)]]){
        const dt=o.document.createElement('dt'),dd=o.document.createElement('dd');dt.textContent=key;dd.textContent=value;this.details.append(dt,dd)
      }
    }
    const count=key=>this.results.filter(v=>v[key]==='pass').length
    this.summary.textContent=this.results.length?t.summary(this.results.length,this.results.filter(v=>v.capture==='received').length,count('keyword'),count('speaker'),this.results.filter(v=>v.outcome==='pass').length)+t.comparisonSummary(this.results.filter(v=>v.keyword!=='pass'&&v.comparison?.keyword==='pass').length):''
    const ol=this.root.querySelector('ol');ol.replaceChildren()
    for(const report of this.results){const li=o.document.createElement('li');li.textContent=this.explanation(report);ol.append(li)}
    this.root.querySelector('.test-history').hidden=!this.results.length
  }
}
