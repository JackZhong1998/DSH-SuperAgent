/** Local movie rendering. Decode only one source at a time, pause encoding at cuts. */
function readyFor(video, name, signal) {
  return new Promise((resolve,reject)=>{
    const timeout = setTimeout(()=>finish(new Error('视频加载超时')), 20000)
    const fail = ()=>finish(new Error('片段无法解码，请重新导入'))
    const abort = ()=>finish(new Error('已停止'))
    function finish(error){
      clearTimeout(timeout)
      video.removeEventListener(name,done)
      video.removeEventListener('error',fail)
      signal.removeEventListener('abort',abort)
      if(error)reject(error)
      else resolve()
    }
    const done=()=>finish()
    video.addEventListener(name,done)
    video.addEventListener('error',fail)
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted)abort()
  })
}

/** @param {object} options Timeline, media reader, progress sink and cancellation.
 * @returns Recorded file with audio, or undefined for preview.
 */
export async function renderSequence({clips,media,canvas,signal,progress,encode}){
  const ctx=canvas.getContext('2d',{alpha:false})
  const video=document.createElement('video')
  video.playsInline=true
  const audio=new AudioContext()
  const mixer=audio.createMediaStreamDestination()
  const source=audio.createMediaElementSource(video)
  source.connect(encode?mixer:audio.destination)
  const chunks=[]
  let recorder,stream,done,url,elapsed=0,failure
  try{
    await audio.resume()
    for(const [i,clip] of clips.entries()){
      signal.throwIfAborted()
      const file=await media(clip.asset)
      if(!file)throw Error('片段 '+(i+1)+' 的原片不存在')
      if(url)URL.revokeObjectURL(url)
      url=URL.createObjectURL(file)
      video.src=url
      await readyFor(video,'loadeddata',signal)
      if(clip.begin>0){
        video.currentTime=clip.begin
        await readyFor(video,'seeked',signal)
      }
      if(i===0){
        const ratio=Math.min(1,1920/Math.max(video.videoWidth,video.videoHeight))
        canvas.width=Math.max(2,Math.round(video.videoWidth*ratio/2)*2)
        canvas.height=Math.max(2,Math.round(video.videoHeight*ratio/2)*2)
      }
      const w=canvas.width,h=canvas.height
      const scale=Math.min(w/video.videoWidth,h/video.videoHeight)
      const width=video.videoWidth*scale,height=video.videoHeight*scale
      const paint=()=>{
        ctx.fillStyle='#101110'
        ctx.fillRect(0,0,w,h)
        ctx.drawImage(video,(w-width)/2,(h-height)/2,width,height)
        if(clip.caption){
          ctx.font='600 '+Math.round(Math.min(w,h)/17)+'px sans-serif'
          ctx.textAlign='center'
          ctx.lineWidth=Math.max(2,h/200)
          ctx.strokeStyle='#000b'
          ctx.strokeText(clip.caption,w/2,h*.89,w*.9)
          ctx.fillStyle='white'
          ctx.fillText(clip.caption,w/2,h*.89,w*.9)
        }
      }
      paint()
      if(encode&&!recorder){
        stream=canvas.captureStream(30)
        stream.addTrack(mixer.stream.getAudioTracks()[0])
        const mimeType=['video/mp4;codecs=avc1.42E028,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t))
        if(!mimeType)throw Error('当前设备没有可用的视频编码器')
        recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000})
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
        recorder.onerror=()=>{failure=new Error('编码失败，请检查设备资源')}
        done=new Promise(resolve=>recorder.onstop=resolve)
        recorder.start(1000)
      }else recorder?.resume()
      await video.play()
      let last=-1,changed=performance.now()
      while(!video.ended && video.currentTime<clip.end){
        signal.throwIfAborted()
        if(failure)throw failure
        if(video.error || performance.now()-changed>12000)throw Error('视频播放中断')
        if(last!==video.currentTime){
          last=video.currentTime
          changed=performance.now()
          paint()
          progress(elapsed+Math.max(0,last-clip.begin),i)
        }
        await new Promise(resolve=>setTimeout(resolve,16))
      }
      video.pause()
      if(video.currentTime+0.15<clip.end)throw Error('原片比剪辑区间短，请检查片段 '+(i+1))
      elapsed+=clip.end-clip.begin
      progress(elapsed,i)
      if(i<clips.length-1)recorder?.pause()
    }
    if(recorder){
      recorder.stop()
      await done
      if(failure || !chunks.length)throw failure||new Error('未能写入成片')
      return new Blob(chunks,{type:recorder.mimeType.split(';')[0]})
    }
  }finally{
    if(recorder && recorder.state!=='inactive')recorder.stop()
    video.pause()
    video.removeAttribute('src')
    video.load()
    if(url)URL.revokeObjectURL(url)
    stream?.getTracks().forEach(t=>t.stop())
    mixer.stream.getTracks().forEach(t=>t.stop())
    source.disconnect()
    await audio.close()
  }
}
