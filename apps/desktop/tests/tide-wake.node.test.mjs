import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { AudioRing, WakeEngine, keywordTokens, similarity } from '../voice/engine.mjs'
import { WakeService, validatePcm } from '../voice/service.mjs'
import { Resampler, pcmWav, CaptureRing } from '../renderer/tide-audio.js'
const require = createRequire(import.meta.url)
const sherpa = require('sherpa-onnx-node')
const models = new URL('../resources/voice-models/', import.meta.url).pathname
const kws = join(models, 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20')
const english = sherpa.readWave(join(kws, 'test_wavs/en_0.wav'), false)

test('keyword conversion supports Chinese names, English and rejects unsupported input', () => {
  assert.match(keywordTokens('你好小杰', kws).line, /^n ǐ h ǎo x iǎo j ié/)
  assert.equal(keywordTokens('小爱同学', kws).line, 'x iǎo ài t óng x ué :1.5 #0.35 @WAKE')
  for (const phrase of ['你好小鱼', '你好小雨', '你好小月', '你好小绿', '你好小女', '你好小云', '你好小圆', '你好小雪', '你好小军']) {
    assert.ok(keywordTokens(phrase, kws).line.includes('@WAKE'), phrase)
  }
  assert.match(keywordTokens('Hey Nova', kws).line, /HH EY1/)
  assert.throws(() => keywordTokens('你好', kws), /invalid_phrase/)
  assert.throws(() => keywordTokens('<script>', kws), /invalid_phrase/)
  assert.throws(() => keywordTokens('Hey zzzzzznotaword', kws), /english_word_missing/)
})
test('PCM validation and bounded ring never accept malformed or expired audio', () => {
  assert.throws(() => validatePcm([1], 10), /invalid_audio/)
  assert.throws(() => validatePcm(new Float32Array([NaN]), 10), /invalid_audio/)
  const ring = new AudioRing(4); ring.append([1,2,3]); ring.append([4,5,6])
  assert.deepEqual([...ring.slice(2,6)], [3,4,5,6]); assert.throws(() => ring.slice(0,2), /audio_expired/)
})
test('resampling preserves duration across chunk boundaries and WAV is canonical PCM16', () => {
  const resampler = new Resampler(48000); const output=[]
  for(let i=0;i<48000;i+=128)output.push(...resampler.push(new Float32Array(Math.min(128,48000-i)).fill(.2)))
  assert.equal(output.length,16000)
  const bytes=pcmWav(new Float32Array([0,1,-1]));const view=new DataView(bytes)
  assert.equal(view.getUint32(24,true),16000);assert.equal(view.getInt16(46,true),32767);assert.equal(view.getInt16(48,true),-32768)
  const ring=new CaptureRing();ring.append([1,2,3]);assert.deepEqual([...ring.slice(1)],[2,3])
})
test('real native models enroll matching phrase and accept the same speaker, not an inverted embedding', async () => {
  const directory=await mkdtemp(join(tmpdir(),'tide-engine-'))
  try {
    const engine=new WakeEngine(models,directory);engine.configure('LIGHT UP')
    const entry=engine.enroll(english.samples,[])
    assert.equal(entry.embedding.length,512)
    assert.ok(entry.speechSeconds>=.65)
    assert.throws(()=>engine.enroll(new Float32Array(16000),[]),/voice_too_quiet/)
    const decisions=[]
    for(let i=0;i<english.samples.length;i+=1280){const d=engine.feed(english.samples.slice(i,i+1280),entry.embedding);if(d.kind!=='none')decisions.push(d)}
    assert.equal(decisions[0].kind,'accepted');assert.ok(decisions[0].verificationMs<500)
    engine.reset();const inverted=entry.embedding.map(v=>-v);const rejected=[]
    for(let i=0;i<english.samples.length;i+=1280){const d=engine.feed(english.samples.slice(i,i+1280),inverted);if(d.kind!=='none')rejected.push(d)}
    assert.equal(rejected[0].kind,'rejected');assert.ok(similarity(entry.embedding,inverted)<0)
    engine.beginTest()
    for(let i=0;i<english.samples.length;i+=1280)engine.testAudio(english.samples.slice(i,i+1280),inverted)
    let report=engine.testReport();assert.equal(report.outcome,'speaker');assert.equal(report.keyword,'pass');assert.equal(report.speaker,'fail')
    const locate=engine.locate.bind(engine);engine.locate=()=>{throw new Error('voice_too_short')}
    engine.beginTest();for(let i=0;i<english.samples.length;i+=1280)engine.testAudio(english.samples.slice(i,i+1280),entry.embedding)
    report=engine.testReport();assert.equal(report.outcome,'segment');assert.equal(report.speaker,'skipped');assert.equal(report.reason,'voice_too_short')
    engine.locate=locate;engine.configure('Hey Nova');engine.beginTest()
    for(let i=0;i<english.samples.length;i+=1280)engine.testAudio(english.samples.slice(i,i+1280),entry.embedding)
    report=engine.testReport();assert.equal(report.outcome,'keyword');assert.equal(report.keyword,'miss');assert.equal(report.speaker,'skipped')
  } finally {await rm(directory,{recursive:true,force:true})}
})
test('Chinese wake localizes the same recent phrase after idle and refuses an unrelated real speaker', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tide-idle-'))
  try {
    const engine = new WakeEngine(models, directory); engine.configure('文森特卡索')
    const wav = sherpa.readWave(join(kws, 'test_wavs/zh_3.wav'), false)
    const entry = engine.enroll(wav.samples, [])
    for (const idle of [0, 1, 5, 7, 10, 30, 60]) {
      engine.reset()
      for (let i = 0; i < idle * 16000; i += 1280) engine.feed(new Float32Array(Math.min(1280, idle * 16000 - i)), entry.embedding)
      const decisions = []
      for (let i = 0; i < wav.samples.length; i += 1280) {
        const decision = engine.feed(wav.samples.slice(i, i + 1280), entry.embedding)
        if (decision.kind !== 'none') decisions.push(decision)
      }
      assert.equal(decisions.length, 1, `idle=${idle}`)
      assert.equal(decisions[0].kind, 'accepted', `idle=${idle}`)
      assert.ok(decisions[0].verificationMs < 500)
      assert.ok(decisions[0].keywordStartSample >= idle * 16000)
    }
    const shifted=new Float32Array(wav.samples.length+1280+16000);shifted.set(wav.samples,1280)
    engine.beginTest()
    for(let i=0;i<shifted.length;i+=1280)engine.testAudio(shifted.slice(i,i+1280),entry.embedding)
    const comparison=engine.testReport()
    assert.equal(comparison.outcome,'pass');assert.equal(comparison.comparison.keyword,'pass')
    assert.equal(comparison.comparison.speaker,'pass');assert.equal(engine.testRing,undefined)
    engine.beginTest();engine.testAudio(wav.samples.slice(0,1280),entry.embedding);engine.reset()
    assert.equal(engine.testRing,undefined);assert.equal(engine.testProfile,undefined)
    engine.reset()
    const other = engine.embed(english.samples)
    const decisions = []
    for (let i = 0; i < wav.samples.length; i += 1280) {
      const d = engine.feed(wav.samples.slice(i, i + 1280), other)
      if (d.kind !== 'none') decisions.push(d)
    }
    assert.equal(decisions[0].kind, 'rejected')
    assert.ok(decisions[0].score < engine.threshold)
    const stale = new Float32Array(wav.samples.length + 16000 * 2); stale.set(wav.samples)
    assert.throws(() => engine.locate(stale, true), /keyword_not_heard/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('wake accepts 0.50 while enrollment still requires 0.65', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tide-threshold-'))
  try {
    const engine = new WakeEngine(models, directory)
    engine.configure('LIGHT UP')
    engine.locate = samples => ({ samples, recordingStart: 0, begin: 0, end: samples.length })
    engine.embed = () => [1, 0]
    engine.ring.append(english.samples)
    const profile = score => [score, Math.sqrt(1 - score * score)]
    for (const [score, expected] of [[0.49, 'rejected'], [0.50, 'accepted'], [0.64, 'accepted']]) {
      engine.pendingCandidate = { detectedAt: 0, attempts: 0 }
      assert.equal(engine.verifyCandidate(profile(score)).kind, expected)
    }
    assert.throws(() => engine.enroll(english.samples, [profile(0.64)]), /enrollment_mismatch/)
    assert.doesNotThrow(() => engine.enroll(english.samples, [profile(0.65)]))
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('candidate localization retries missing tail once but never retries a speaker rejection',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'tide-tail-'))
  try{
    const engine=new WakeEngine(models,directory);engine.configure('LIGHT UP')
    const embedding=engine.enroll(english.samples,[]).embedding,original=engine.locate.bind(engine)
    let attempts=0
    engine.locate=(...args)=>{attempts++;if(attempts===1)throw new Error('keyword_not_heard');return original(...args)}
    engine.reset();let accepted
    const audio=new Float32Array(english.samples.length+8000);audio.set(english.samples)
    for(let i=0;i<audio.length;i+=1280){const r=engine.feed(audio.slice(i,i+1280),embedding);if(r.kind==='accepted'){accepted=r;break}}
    assert.ok(accepted);assert.equal(accepted.attempts,2);assert.equal(accepted.candidateWaitMs,160)
    engine.locate=original;engine.reset();let rejected
    for(let i=0;i<audio.length;i+=1280){const r=engine.feed(audio.slice(i,i+1280),embedding.map(v=>-v));if(r.kind==='rejected'){rejected=r;break}}
    assert.equal(rejected.attempts,1);assert.equal(rejected.candidateWaitMs,0)
    engine.locate=()=>{throw new Error('keyword_not_heard')};engine.reset();let failed
    for(let i=0;i<audio.length;i+=1280){const r=engine.feed(audio.slice(i,i+1280),embedding);if(r.kind==='rejected'){failed=r;break}}
    assert.equal(failed.attempts,3);assert.equal(failed.candidateWaitMs,320);assert.equal(engine.pendingCandidate,undefined)
  }finally{await rm(directory,{recursive:true,force:true})}
})

test('profile survives restart, enrollment changes cannot enable the old speaker under a new phrase', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tide-restore-'))
  const options = { models, privateDirectory: directory, config: { speakerThreshold: .65, verificationDeadlineMs: 500 }, onWake() {} }
  let service = new WakeService(options)
  try {
    await service.initialize(); await service.control('begin', { phrase: 'LIGHT UP' })
    for (let i = 0; i < 3; i++) await service.control('enroll', { samples: english.samples })
    await service.control('commit'); await service.dispose()
    service = new WakeService(options); await service.initialize()
    assert.equal(service.status().phrase, 'LIGHT UP')
    assert.equal(service.status().voices,1)
    await assert.rejects(service.control('begin',{phrase:'Hey Nova',append:true}),/invalid_phrase/)
    await service.control('begin',{phrase:'LIGHT UP',append:true})
    for (let i=0;i<3;i++) await service.control('enroll',{samples:english.samples})
    await service.control('commit')
    await service.dispose()
    service=new WakeService(options)
    await service.initialize()
    assert.equal(service.status().voices,2)
    assert.equal(similarity([0,1],[[1,0],[0,1]]),1)
    await service.control('begin', { phrase: 'Hey Nova' })
    await assert.rejects(service.control('enable'), /enrollment_active/)
    await service.control('cancel'); await service.control('enable')
    assert.equal(service.status().phrase, 'LIGHT UP')
    await service.dispose()
    await writeFile(join(directory, 'profile.json'), '{broken')
    service = new WakeService(options)
    await assert.rejects(service.initialize())
    assert.equal(service.status().enabled, false)
  } finally { await service.dispose(); await rm(directory, { recursive: true, force: true }) }
})

test('worker service persists only embeddings, requires 3 enrollments, rejects stale audio, deletes and joins worker',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'tide-service-'));let awakened=0
  const service=new WakeService({models,privateDirectory:directory,config:{speakerThreshold:.65,verificationDeadlineMs:500},onWake:()=>awakened++})
  try{
    await service.initialize();await assert.rejects(service.control('enable'),/profile_required/)
    await service.control('begin',{phrase:'LIGHT UP'})
    const sampleStatus=await service.control('sampleStart')
    await assert.rejects(service.control('sampleAudio',{samples:[1],revision:sampleStatus.revision}),/invalid_audio/)
    assert.equal((await service.control('sampleAudio',{samples:new Float32Array(1280),revision:sampleStatus.revision-1})).inactive,true)
    let ended=false
    for(let i=0;i<english.samples.length;i+=1280){
      const result=await service.control('sampleAudio',{samples:english.samples.slice(i,i+1280),revision:sampleStatus.revision})
      if(result.complete){assert.equal(result.speech,true);ended=true;break}
    }
    for(let i=0;i<30&&!ended;i++)ended=(await service.control('sampleAudio',{samples:new Float32Array(1280),revision:sampleStatus.revision})).complete
    assert.equal(ended,true)
    await service.control('sampleStart');const quietRevision=service.status().revision
    let quiet
    for(let i=0;i<101;i++){quiet=await service.control('sampleAudio',{samples:new Float32Array(1280),revision:quietRevision});if(quiet.complete)break}
    assert.equal(quiet.complete,true);assert.equal(quiet.speech,false)
    await service.control('enroll',{samples:english.samples});await assert.rejects(service.control('commit'),/enrollment_incomplete/)
    await service.control('enroll',{samples:english.samples});await service.control('enroll',{samples:english.samples});await service.control('commit')
    const stored=JSON.parse(await readFile(join(directory,'profile.json'),'utf8'))
    assert.equal(stored.embedding.length,512);assert.equal(stored.phrase,'LIGHT UP');assert.equal(stored.audio,undefined)
    assert.equal((await stat(join(directory,'profile.json'))).mode&0o777,0o600)
    const storedBeforeTest=await readFile(join(directory,'profile.json'),'utf8')
    let trial=await service.control('testStart'),report
    for(let i=0;i<english.samples.length;i+=1280){
      const result=await service.control('testAudio',{samples:english.samples.slice(i,i+1280),revision:trial.revision})
      if(result.complete){report=result.report;break}
    }
    for(let i=0;i<100&&!report;i++){
      const result=await service.control('testAudio',{samples:new Float32Array(1280),revision:trial.revision})
      if(result.complete)report=result.report
    }
    assert.equal(report.outcome,'pass');assert.equal(report.keyword,'pass');assert.equal(report.speaker,'pass')
    assert.equal(Object.hasOwn(report,'alternative'),false)
    assert.equal(report.embedding,undefined);assert.equal(awakened,0);assert.equal(service.status().enabled,false)
    assert.equal(await readFile(join(directory,'profile.json'),'utf8'),storedBeforeTest)
    trial=await service.control('testStart')
    let silence
    for(let i=0;i<101;i++){const r=await service.control('testAudio',{samples:new Float32Array(1280),revision:trial.revision});if(r.complete){silence=r.report;break}}
    assert.equal(silence.outcome,'quiet');assert.equal(silence.speaker,'skipped');assert.equal(silence.score,undefined)
    trial=await service.control('testStart');await service.control('disable')
    assert.equal((await service.control('testAudio',{samples:new Float32Array(1280),revision:trial.revision})).inactive,true)
    const status=await service.control('enable');assert.equal((await service.feed({samples:new Float32Array(1280),revision:status.revision-1})).kind,'inactive')
    let accepted
    for(let i=0;i<english.samples.length;i+=1280){const d=await service.feed({samples:english.samples.slice(i,i+1280),revision:status.revision});if(d.kind==='accepted'){accepted=d;break}}
    assert.ok(accepted);assert.equal(awakened,1)
    assert.equal((await service.feed({samples:new Float32Array(1280),revision:status.revision})).kind,'inactive')
    await service.control('delete');assert.equal(service.status().registered,false)
    await assert.rejects(readFile(join(directory,'profile.json')),/ENOENT/)
  }finally{await service.dispose();await rm(directory,{recursive:true,force:true})}
})
