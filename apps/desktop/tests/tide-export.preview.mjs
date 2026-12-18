/** Generate a local AV acceptance test with two colors and a tone. */
import {readFileSync,writeFileSync} from 'node:fs'
const renderer=readFileSync(new URL('../renderer/tide-render.js',import.meta.url),'utf8')
writeFileSync(process.argv[2],`<!doctype html><meta charset="utf-8"><title>潮汐成片回读</title><button>开始验收</button><script type="module">
${renderer}
document.querySelector('button').onclick=async()=>{
const result=document.createElement('h1')
document.body.append(result)
try{
 const ac=new AudioContext()
 const tone=ac.createOscillator(),dest=ac.createMediaStreamDestination()
 tone.connect(dest);tone.start()
 const cv=document.createElement('canvas');cv.width=640;cv.height=360
 const ctx=cv.getContext('2d'), stream=cv.captureStream(30)
 stream.addTrack(dest.stream.getAudioTracks()[0])
 const rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus'})
 const chunks=[]
 rec.ondataavailable=e=>chunks.push(e.data)
 const end=new Promise(r=>rec.onstop=r)
 rec.start()
 for(let i=0;i<60;i++){
   ctx.fillStyle=i<30?'#ae5030':'#2570cb';ctx.fillRect(0,0,640,360)
   ctx.fillStyle='white';ctx.font='24px sans-serif';ctx.fillText('TIDE   /   '+i,242,180)
   await new Promise(r=>setTimeout(r,40))
 }
 rec.stop();await end;await ac.close()
 stream.getTracks().forEach(t=>t.stop())
 const file=new Blob(chunks,{type:rec.mimeType})
 const canvas=document.createElement('canvas')
 document.body.append(canvas)
 const movie=await renderSequence({clips:[{asset:'b',begin:1.65,end:2.35,caption:'第二段在前'},{asset:'a',begin:0.12,end:0.92,caption:'第一段在后'}],media:async()=>file,canvas,signal:new AbortController().signal,progress:()=>{},encode:true})
 const v=document.createElement('video')
 v.controls=true
 document.body.append(v)
 v.src=URL.createObjectURL(movie)
 const signal=new AbortController().signal
 await readyFor(v,'loadeddata',signal)
 const samples=[]
 for(const time of [.3,1.15]){
   v.currentTime=time
   await readyFor(v,'seeked',signal)
   ctx.drawImage(v,0,0)
   samples.push([...ctx.getImageData(10,10,1,1).data])
 }
 const dec=new AudioContext()
 const aud=await dec.decodeAudioData(await movie.arrayBuffer())
 const peak=aud.getChannelData(0).reduce((a,b)=>Math.max(a,Math.abs(b)),0)
 await dec.close()
 const ok=samples[0][2]>145&&samples[1][0]>130&&peak>.05&&Math.abs(v.duration-1.5)<.3
 result.textContent=JSON.stringify({ok,format:movie.type,bytes:movie.size,duration:v.duration,samples,peak})
 const a=document.createElement('a');a.href=v.src;a.download='tide-test.'+movie.type.split('/')[1];a.textContent='下载测试成片';document.body.append(a)
}catch(e){result.textContent=e.stack||e.message}

}
</script>`)
