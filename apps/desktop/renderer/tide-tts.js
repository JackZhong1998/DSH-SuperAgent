// Stream signed PCM to the Web Audio clock. Network chunks can split a sample.
export function passages(text) {
  const parts=[]
  let part=''
  for (const s of text.match(/[^。！？!?\n]+[。！？!?\n]*|[。！？!?\n]+/gu)??[]) {
    for (const char of s) {
      if (part.length+char.length>400) {parts.push(part);part=''}
      part+=char
    }
    if (part.length>=120) {parts.push(part);part=''}
  }
  if (part.trim()) parts.push(part)
  return parts.filter(s=>s.trim())
}

export async function playback(view,context,text,signal,started,turn) {
  let received=false
  let next=0,last,playing=false
  for (const part of passages(text)) {
    signal.throwIfAborted()
    const response=await view.fetch('/tide-voice/tts',{method:'POST',signal,
      headers:{'content-type':'application/json'},body:JSON.stringify({text:part})})
    const rate=Number(response.headers.get('x-sample-rate'))
    if (!response.ok || !(rate>=8000 && rate<=96000)) throw Error('speech_unavailable')
    const reader=response.body.getReader()
    let pending=new Uint8Array()
    try {
      while (true) {
        const {value,done}=await reader.read()
        signal.throwIfAborted()
        if (value?.length && !received) {received=true;turn?.mark('TTS 首包')}
        if (value) {
          const data=new Uint8Array(pending.length+value.length)
          data.set(pending);data.set(value,pending.length)
          pending=data
        }
        // Buffer 200 ms at startup to absorb jitter, then schedule in 60 ms batches.
        if (!done && pending.length<rate*2*(playing ? .06 : .2)) continue
        const samples=Math.floor(pending.length/2)
        if (samples) {
          const buffer=context.createBuffer(1,samples,rate)
          const channel=buffer.getChannelData(0), bytes=new DataView(pending.buffer,pending.byteOffset)
          for (let i=0;i<samples;i++) channel[i]=bytes.getInt16(i*2,true)/32768
          pending=pending.slice(samples*2)
          const source=context.createBufferSource()
          source.buffer=buffer
          source.connect(context.meter??context.destination)
          last=new Promise(resolve=>{source.onended=resolve})
          if (next<=context.currentTime) next=context.currentTime+.045
          source.start(next)
          if (!playing) turn?.mark('预计起播',Date.now()+Math.round((next-context.currentTime)*1000))
          next+=samples/rate
          if (!playing) {playing=true;started()}
          // Bound queued audio even on a fast network.
          while (next-context.currentTime>4) {
            signal.throwIfAborted()
            await new Promise(resolve=>view.setTimeout(resolve,150))
          }
        }
        if (done) break
      }
    } finally {void reader.cancel().catch(()=>{})}
  }
  if (!last) throw Error('empty_speech')
  await new Promise(resolve=>{
    if (signal.aborted) return resolve()
    signal.addEventListener('abort',resolve,{once:true})
    last.then(()=>{signal.removeEventListener('abort',resolve);resolve()})
  })
}

export function narration(c,on,face,large,readPage,onRead) {
  const {document:d,view}=c
  let active,failed,auto=true,speaking=false
  try {auto=view.localStorage.getItem('dsh.meeting.autoSpeech')!=='off'} catch {}
  const controls=new Map()
  function state(el,mode) {
    const button=controls.get(el)
    button.dataset.state=mode
    const label=mode==='error'?'朗读失败，点击重试':mode==='idle'?'朗读回复':mode==='loading'?'取消朗读':'停止朗读'
    if (el.closest('[data-listening]')) {
      button.title='停止录音'
      button.setAttribute('aria-label',button.title)
    } else {
      button.title=label
      button.setAttribute('aria-label',label)
    }
    el.classList.toggle('reading',mode==='playing')
    if (el===large) onRead?.(mode)
  }
  function stop() {
    if (failed) {
      failed=null
      state(large,'idle')
    }
    const job=active
    if (!job) return
    active=null
    job.abort.abort()
    void job.context?.close().catch(()=>{})
    state(job.el,'idle')
  }
  async function play(el,text,turn) {
    stop()
    if (!text?.trim() || c.home.hidden || speaking) return
    const fail=()=>{
      if(el===large) failed={text,turn}
      turn?.mark('朗读失败')
      state(el,'error')
    }
    if (!view.AudioContext) {fail();return}
    const job=active={el,abort:new view.AbortController()}
    state(el,'loading')
    try {
      const ctx=job.context=new view.AudioContext()
      if (ctx.createAnalyser) {
        const meter=ctx.meter=ctx.createAnalyser()
        meter.fftSize=1024
        meter.connect(ctx.destination)
        const samples=new Float32Array(meter.fftSize)
        job.level=()=>{
          meter.getFloatTimeDomainData(samples)
          let sum=0
          for (const sample of samples) sum+=sample*sample
          return Math.min(1,Math.max(0,(Math.sqrt(sum/samples.length)-.008)*9))
        }
      }
      await ctx.resume()
      if(active!==job) return
      turn?.mark('TTS 请求')
      await playback(view,ctx,text,job.abort.signal,()=>{if (active===job) state(el,'playing')},turn)
      if (active===job) stop()
    } catch {
      if (active===job) {stop();fail()}
    }
  }
  function bind(el,read) {
    el.removeAttribute('aria-hidden')
    const wave=el.querySelector('.speaker-wave')
    const button=d.createElement('button')
    button.type='button'
    button.className='speaker-play'
    wave.replaceWith(button)
    button.append(wave)
    controls.set(el,button)
    state(el,'idle')
    button.onclick=()=>{if (!el.closest('[data-listening]')) active?.el===el?stop():void play(el,read())}
  }
  bind(face,()=>d.querySelector('#meeting-say span')?.textContent)
  bind(large,readPage??(()=>c.reply.innerText??c.reply.textContent))
  on(d,'tide:auto-speech',e=>{auto=e.detail;if(!auto) stop()})
  on(d,'tide:recording-start',stop)
  on(d,'tide:recording-stop',()=>{speaking=false})
  on(d,'tide:recording-discard',()=>{speaking=false})
  on(d.getElementById('tide-switch'),'click',stop)
  on(d.getElementById('tide-draft'),'input',stop)
  on(d,'visibilitychange',()=>{if (d.hidden) stop()})
  on(view,'pagehide',stop)
  return {stop,canRetry:()=>!!failed,retry:()=>{if(failed) void play(large,failed.text,failed.turn)},read:(text,turn)=>play(large,text,turn),level:()=>active?.level?.()??0,voice(value){speaking=value;if (value) stop()},
    collapse(){if(active?.el===large) stop()},
    announce(text,turn){if (auto && !speaking && !d.hidden && text && !/^(正在|已记录[。！!]?\s*$)/u.test(text)) void play(face,text,turn)}}
}
