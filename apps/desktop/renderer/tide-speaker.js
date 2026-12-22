import { narration } from './tide-tts.js'
import { renderReply } from './tide-markdown.js'

// Microphone presence is transient. Old stored replies may still contain the former ack.
const listeningOnly=text=>/^(?:(?:嗯+|你好|好的|好)[，,。 ]*)?我在听(?:着|呢)?[。！!…\s]*$/u.test(text)
const rich=text=>text.length>64 || /\n|^#{1,6} |!\[|^[-*>] |\x60|\[[^\]]+\]\(/u.test(text)

// Only final deliverables can become live documents. Ordinary Markdown and
// partial model output stay inert, including snippets in programming answers.
export function standalonePage(source) {
  if (typeof source!=='string' || source.length>500000) return
  const fenced=/(?:^|\n)[ \t]*```html[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*(?=\r?\n|$)/iu.exec(source)
  const html=(fenced?.[1]??source).trim()
  if(!/^(?:<!doctype html\s*>\s*)?<html(?:\s|>)/iu.test(html) ||
    !/<body(?:\s|>)/iu.test(html) || !/<\/html>$/iu.test(html)) return
  return {html,caption:fenced?source.replace(fenced[0],'\n').trim():''}
}

// Read the delivered source in an inert template. A sandboxed frame's DOM is private.
export function spokenPage(d,page) {
  const template=d.createElement('template')
  template.innerHTML=page.html
  const root=template.content
  for(const node of root.querySelectorAll('title,script,style,noscript,template,svg,canvas,iframe,form,button,select,input,code,pre,nav,[hidden],[aria-hidden="true"]')) node.remove()
  const intro=page.caption?.split('\n')[0]?.replace(/^一句话[：:]\s*/u,'')??''
  const lines=[intro]
  for(const node of root.querySelectorAll('h2,h3,p,li,dd,blockquote,div,section')) {
    if(node.querySelector('h2,h3,p,li,dd,div,section')) continue
    const text=node.textContent.replace(/\s+/gu,' ').trim()
    if(text.length<10 || intro.includes(text) || lines.includes(text)) continue
    lines.push(text)
    if(lines.join('').length>=650) break
  }
  const script=lines.filter(Boolean).join('。').replace(/[。？！]。/gu,m=>m[0])
  return (script||root.textContent.trim()).slice(0,900)
}

function mountPage(el,page,title) {
  const d=el.ownerDocument
  const frame=d.createElement('iframe')
  frame.title=title||'互动讲解'
  frame.setAttribute('sandbox','allow-scripts')
  frame.setAttribute('referrerpolicy','no-referrer')
  frame.setAttribute('allow','camera \'none\'; microphone \'none\'; geolocation \'none\'; clipboard-read \'none\'; clipboard-write \'none\'')
  frame.className='answer-frame'
  // Opaque origin. Disallow remote scripts, resources, connections, forms and embedded frames.
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"
  const markup='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="viewport" content="width=device-width, initial-scale=1">'+page.html.replace(/^<!doctype html\s*>/iu,'')
  const win=d.defaultView
  let url
  if (win.URL.createObjectURL) {
    url=win.URL.createObjectURL(new win.Blob([markup],{type:'text/html'}))
    frame.src=url
  } else frame.srcdoc=markup
  el.replaceChildren(frame)
  if(page.caption) {
    const notes=d.createElement('div')
    notes.className='answer-caption'
    renderReply(notes,page.caption)
    el.append(notes)
  }
  return ()=>{if(url) win.URL.revokeObjectURL(url)}
}

export function progressText(chat,now=Date.now()) {
  const job=chat?.progress
  if(!job || job.message!==chat.say) return ''
  const elapsed=Math.floor((now-job.started)/1000)
  const duration=elapsed>=60?' · 已等待 '+Math.floor(elapsed/60)+' 分钟':elapsed>=30?' · 已等待超过 30 秒':''
  const rows=chat.receipts??[]
  if(job.kind==='answer') {
    if(!job.accepted) return job.readWhenReady?'正在发送，完成后我会讲给你听':'正在发送问题…'
    const row=rows.find(t=>t.requestId===job.id)
    if(row?.phase==='done') return '回答已生成，可在任务中查看'
    if(row?.phase==='failed'||row?.phase==='stopped') return '本次回答未完成，请重试'
    if(row?.syncError) return '问题已提交，正在重新获取进度…'
    if(job.readWhenReady) return '还在生成，完成后我会讲给你听'+duration
    if(row?.phase==='queued') return '问题已提交，正在排队'+duration
    return '已收到，'+job.message.replace(/…$/u,'')+(duration||'…')
  }
  const tasks=rows.filter(t=>job.kind==='dispatch'?t.dispatchId===job.id:job.ids?.includes(t.taskId))
  if(!tasks.length) return job.accepted?'请求已收到，等待派发确认'+duration:'正在提交任务…'
  const done=tasks.filter(t=>t.phase==='done').length
  const label=tasks.length>1?tasks.length+' 项任务':'任务'
  if(done===tasks.length) return label+'已完成，可在任务列表查看结果'
  if(tasks.some(t=>['failed','blocked','stopped'].includes(t.phase))) return '有任务需要关注，请查看任务详情'
  if(tasks.some(t=>t.syncError)) return '已派发，正在重新获取进度…'
  if(tasks.some(t=>t.phase==='reviewing')) return '结果已返回，正在验收'
  if(tasks.some(t=>t.phase==='revising')) return '正在补充未达标的内容'+duration
  if(done) return '已完成 '+done+' / '+tasks.length+' 项，其余正在执行'+duration
  return label+'已派发，'+(tasks.every(t=>t.phase==='queued')?'正在排队':'等待结果')+duration
}

export function speaker(c,on,line,words) {
  const {document:d,view}=c
  function add(parent,tag,cls,text) {
    const el=d.createElement(tag)
    el.className=cls
    if (text) el.textContent=text
    if (tag==='button') el.type='button'
    parent.append(el)
    return el
  }
  function portrait(parent) {
    const el=add(parent,'div','speaker-face')
    el.setAttribute('aria-hidden','true')
    el.innerHTML=companion()
    const wave=add(el,'i','speaker-wave')
    for (let i=0;i<3;i++) add(wave,'i','')
    return el
  }
  const glass=add(line,'div','reply-glass')
  glass.append(...Array.from(line.children).filter(el=>el!==glass))
  if (c.status) glass.prepend(c.status)
  const face=portrait(line)
  line.prepend(face)
  const show=add(glass,'button','speaker-more','查看回复')
  const panel=add(c.home,'aside','speaker-panel')
  panel.id='meeting-presentation'
  panel.setAttribute('aria-label','AI 回复')
  show.setAttribute('aria-controls',panel.id)
  panel.hidden=true
  const head=add(panel,'header','')
  const large=portrait(head)
  const cancel=add(glass,'button','speaker-cancel-read','取消朗读')
  const retry=add(glass,'button','speaker-retry-read','重试朗读')
  cancel.hidden=retry.hidden=true
  cancel.onclick=()=>cancelRead()
  retry.onclick=()=>audio.retry()
  function cancelRead() {
    if(c.chat.inlineRead) {
      if(c.chat.latestContent?.id===c.chat.inlineRead) c.chat.latestContent.readCancelled=true
      delete c.chat.inlineRead
    }
    if(c.chat.progress?.readWhenReady) delete c.chat.progress.readWhenReady
    audio.stop()
    syncStatus()
  }
  let reading='',spoken=''
  function readPage() {
    if(spoken) return spoken
    if(!c.reply.querySelector('pre')) return c.reply.innerText || c.reply.textContent
    const copy=c.reply.cloneNode(true)
    for(const pre of copy.querySelectorAll('pre')) pre.remove()
    return copy.textContent
  }
  const audio=narration(c,on,face,large,readPage,mode=>{
    const next=({loading:'正在准备讲解…',playing:'正在讲解当前内容',error:'朗读失败，文字已保留。'})[mode]||''
    if (reading===next) return
    reading=next
    syncStatus()
  })
  const release=animatePortraits(c,audio,on)
  const play=face.querySelector('.speaker-play')
  const syncNote=add(panel,'p','report-sync','会话暂不可用，以下为本地保存的进度。')
  syncNote.hidden=true
  function syncStatus() {
    const cached=(line.hasAttribute('data-report') || line.hasAttribute('data-delivery')) && c.status?.textContent==='会话暂不可用'
    syncNote.hidden=!cached
    line.toggleAttribute('data-cached',cached)
    show.title=cached?syncNote.textContent:''
    const notice=c.status?.textContent && !c.chat.pending && !cached
    cancel.hidden=!c.chat.progress?.readWhenReady && !c.chat.inlineRead
    retry.hidden=!audio.canRetry()
    const transient=reading || (c.chat.inlineRead?'还在生成，完成后我会讲给你听':owner===c.chat && progressText(owner))
    if (!offset && (transient || words.dataset.transient)) {
      const value=transient || short || ''
      if(words.textContent!==value) words.textContent=value
      if (transient) words.dataset.transient='1'
      else delete words.dataset.transient
    }
    line.hidden=!transient && !short && ((!imageKey && !source) || open) && !notice
    words.hidden=!!notice || (!short && !transient)
    show.hidden=!!notice || (!imageKey && !source) || open
    if (c.status) c.status.hidden=!notice
    if (notice) {
      welcome=null
      audio.stop()
    }
    if (line.hasAttribute('data-listening')) {
      play.title='停止录音'
      play.setAttribute('aria-label',play.title)
    }
  }
  const observer=new view.MutationObserver(syncStatus)
  if (c.status) observer.observe(c.status,{childList:true})
  on(play,'click',e=>{
    if (!line.hasAttribute('data-listening')) return
    e.preventDefault()
    d.dispatchEvent(new view.CustomEvent('tide:finish-recording',{detail:{reason:'manual'}}))
  })
  function endListening() {
    line.removeAttribute('data-listening')
    if (welcome===c.chat) {
      audio.stop()
      welcome=null
      update(c.chat)
    }
    play.title='朗读回复'
    play.setAttribute('aria-label',play.title)
  }
  on(d,'tide:processing-error',()=>{if(!c.run)endListening()})
  on(d,'tide:recording-stop',endListening)
  on(d,'tide:recording-discard',endListening)
  let greeted=false, welcome
  const hello='你好，我在听。'
  on(d.getElementById('tide-return'),'click',()=>{
    greeted=false
    welcome=null
    update(c.chat)
  })
  on(d,'tide:recording-start',()=>{
    if (c.home.hidden) return
    line.setAttribute('data-listening','')
    syncStatus()
    if (greeted) return
    greeted=true
    if (c.chat.pending || c.chat.processing) return
    welcome=c.chat
    update(c.chat)
    audio.announce(hello)
  })
  on(d.getElementById('tide-switch'),'click',()=>{welcome=null;cancelRead()})
  on(d,'visibilitychange',()=>{if(d.hidden) cancelRead()})
  const heading=add(head,'strong','','AI 回复')
  const expand=add(head,'button','speaker-expand','放大')
  expand.hidden=true
  expand.onclick=()=>{
    const large=panel.toggleAttribute('data-wide')
    expand.textContent=large?'还原':'放大'
    expand.setAttribute('aria-pressed',String(large))
  }
  const close=add(head,'button','speaker-close','×')
  close.setAttribute('aria-label','收起 AI 回复')
  c.replyToggle.remove()
  panel.append(c.reply,syncNote)
  let releasePage,owner,source,imageKey,short,open=false
  let offset=0,lastScroll=-Infinity,touchY
  function browse(step) {
    if (!owner || owner.pending || !short || /^正在/u.test(short)) return
    const history=(owner.shortReplies??[]).filter(s=>!listeningOnly(s))
    const greeting=welcome===owner
    const index=Math.max(0,Math.min(history.length-(greeting?0:1),offset+step))
    if (index===offset) return
    offset=index
    audio.stop()
    words.textContent=greeting?(offset?history.at(-offset):hello):history.at(-1-offset)
    words.title=offset?'向下滑动查看更新的回复':''
    glass.toggleAttribute('data-history',offset>0)
  }
  glass.tabIndex=0
  glass.setAttribute('aria-label','AI 回复，上下滚动查看历史')
  glass.addEventListener('wheel',e=>{
    if (!e.deltaY || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    const elapsed=e.timeStamp-lastScroll
    lastScroll=e.timeStamp
    if (elapsed>140) browse(e.deltaY<0?1:-1)
  },{passive:false})
  glass.addEventListener('touchstart',e=>{touchY=e.touches[0].clientY})
  glass.addEventListener('touchend',e=>{
    const delta=e.changedTouches[0].clientY-touchY
    if (Math.abs(delta)>24) browse(Math.sign(delta))
  })
  glass.addEventListener('keydown',e=>{
    if (e.key==='ArrowUp'||e.key==='ArrowDown') {e.preventDefault();browse(e.key==='ArrowUp'?1:-1)}
  })
  function animate(el) {
    el.classList.remove('speaking')
    void el.offsetWidth
    el.classList.add('speaking')
  }
  function toggle(value) {
    const opening=value&&!open
    if (!value) audio.collapse()
    open=value
    panel.hidden=!value
    show.setAttribute('aria-expanded',String(value))
    show.hidden=!imageKey && !source || value
    syncStatus()
    if (opening) animate(large)
  }
  show.onclick=()=>{c.handoff?.close();toggle(true)}
  close.onclick=()=>{cancelRead();toggle(false);show.focus()}
  on(d,'keydown',e=>{if (e.key==='Escape' && open) {cancelRead();toggle(false)}})
  function documentForReply() {
    const id=owner?.replyDocuments?.find(item=>item.source===source)?.id
    return id && owner.overrides?.[id]
  }
  let streaming=false
  function update(chat,announce=false,replace=false,turn,partial) {
    if (chat!==c.chat) return
    if (streaming && partial===undefined) {
      // Force a final render and a single narration even when the last delta
      // is identical to the committed reply.
      short=source=undefined
    }
    streaming=partial!==undefined
    const say=partial??chat.say??'', reply=chat.reply||''
    // Preserve the live iframe (including its local controls) until the revision arrives.
    const revising=say==='正在更新讲解…' && chat.report?.delivery && !chat.pending && !streaming
    const delivered=revising || (chat.report?.delivery && chat.report.text===say && !chat.pending && !streaming)
    const report=!!chat.report && chat.report.text===say && !chat.pending && !delivered
    const deliveryChanged=line.hasAttribute('data-delivery')!==!!delivered
    line.toggleAttribute('data-report',report)
    line.toggleAttribute('data-delivery',!!delivered)
    show.textContent=report?'查看汇报':'查看回复'
    heading.textContent=report?'任务汇报':'AI 回复'
    if (delivered) {
      heading.textContent=chat.report.label
      show.textContent='查看成果'
    }
    const longSay=delivered || (!chat.pending && rich(say))
    const images=longSay?[]:chat.images??[]
    const key=images.map(a=>a.attachmentId).join(',')
    const text=revising?chat.report.text:longSay?say:rich(reply)||images.length?reply:''
    if (replace || announce || chat.pending || /^正在/u.test(say)) welcome=null
    const greeting=welcome===chat && line.hasAttribute('data-listening')
    const response=revising?say:longSay?(chat.report?.text===say?chat.report.headline:''):say||(!text?reply:'')
    const next=greeting?hello:listeningOnly(response)?'':response
    const changed=deliveryChanged || owner!==chat || source!==text || imageKey!==key
    if(changed || replace) reading=''
    const speak=next && (owner!==chat || short!==next)
    if (owner!==chat || short!==next || (changed && open)) audio.stop()
    if (owner!==chat || short!==next) {
      offset=0
      glass.removeAttribute('data-history')
      const clean=next.replace(/\*\*([^*]+)\*\*/gu,'$1')
      const history=chat.shortReplies??=[]
      if (!streaming && !greeting && clean && !/^正在/u.test(clean) && !chat.pending && history.at(-1)!==clean) {
        history.push(clean)
        if (history.length>100) history.shift()
      }
      words.textContent=clean
    }
    owner=chat
    short=next
    words.hidden=!next
    if (changed) {
      source=text
      imageKey=key
      c.reply.sourceText=undefined
      const page=delivered && standalonePage(text)
      spoken=page?spokenPage(d,page):''
      panel.toggleAttribute('data-page',!!page)
      panel.removeAttribute('data-wide')
      expand.textContent='放大'
      expand.setAttribute('aria-pressed','false')
      expand.hidden=!delivered
      releasePage?.()
      releasePage=undefined
      if (page) releasePage=mountPage(c.reply,page,chat.report.label)
      else renderReply(c.reply,text)
      for (const attachment of images) {
        const figure=add(c.reply,'figure','')
        const img=add(figure,'img','')
        img.alt=attachment.name||'回复配图'
        if (attachment.name) add(figure,'figcaption','',attachment.name)
        const detail={sessionId:chat.id,attachment}
        d.dispatchEvent(new view.CustomEvent('meeting:image',{detail}))
        const fail=()=>{figure.textContent=img.alt+'（图片暂不可用）'}
        img.onerror=fail
        Promise.resolve(detail.url).then(url=>{
          if (!img.isConnected) return
          if (url) img.src=url
          else fail()
        },fail)
      }
      c.reply.scrollTop=0
      toggle(!!(text || key) && !documentForReply() && d.getElementById('meeting-panel')?.hidden!==false)
    } else toggle(open)
    if (speak && !streaming) {
      animate(face)
      if (announce && !greeting) audio.announce(words.textContent,turn)
    }
  }
  function present(chat,text,headline,deliveryLabel) {
    if (chat!==c.chat) return
    chat.report=headline?{text,headline,delivery:!!deliveryLabel,label:deliveryLabel}:null
    if (chat.pending) {
      chat.reply=text
      update(chat)
    } else c.meeting.say(chat,text,false)
    if (source===text) toggle(true)
  }
  function narrate(chat,turn) {
    if(chat!==owner || c.home.hidden || !source || streaming) return false
    const script=readPage()?.trim()
    if (!script) return false
    welcome=null
    offset=0
    c.handoff?.close()
    toggle(true)
    void audio.read(script,turn)
    return true
  }
  return {update,audio,present,narrate,cancelRead,syncStatus,endListening,collapse:()=>toggle(false),dispose:()=>{observer.disconnect();releasePage?.();release();audio.stop();panel.remove();line.remove()}}
}

export function companion() {
  return '<img class="meeting-character" src="/tide-character.png" alt="" draggable="false"><canvas class="meeting-character" hidden aria-hidden="true"></canvas>'
}

// Coordinates are measured on the original 512px dock artwork. Sample the
// entire portrait in one pass, with continuous falloff around each landmark.
export function expression(frame,out,blink,jaw,pose) {
  const size=frame.width, scale=512/size, src=frame.data, dst=out.data
  dst.set(src)
  // Each feature has a soft, fixed boundary. Keep the face silhouette,
  // supporting hand and framing still while the fins and hair react.
  function move(cx,cy,rx,ry,dx,dy) {
    if (Math.abs(dx)+Math.abs(dy)<.1) return
    const left=Math.ceil((cx-rx)/scale),right=(cx+rx)/scale
    for (let y=Math.ceil((cy-ry)/scale);y<(cy+ry)/scale;y++) {
      const v=(y*scale-cy)/ry
      for (let x=left;x<right;x++) {
        const u=(x*scale-cx)/rx
        const edge=1-u*u-v*v
        if (edge<=0) continue
        const w=edge*edge*(3-2*edge)/scale
        const sx=x-dx*w,sy=y-dy*w
        const ix=Math.floor(sx),iy=Math.floor(sy),tx=sx-ix,ty=sy-iy
        for (let k=0;k<4;k++) {
          const a=(iy*size+ix)*4+k,b=a+size*4
          dst[(y*size+x)*4+k]=(1-ty)*(src[a]*(1-tx)+src[a+4]*tx)+ty*(src[b]*(1-tx)+src[b+4]*tx)
        }
      }
    }
  }
  if (pose) {
    const {attention,gaze,breath}=pose
    move(93,317,78,63,-2*attention,-21*attention)
    move(429,253,78,63,2*attention,-22*attention)
    move(116,103,91,85,10*breath,-8*attention)
    move(367,415,100,91,2*breath,-5*breath)
    move(199,246,28,16,-attention,-4*attention)
    move(285,217,28,16,-attention,-4*attention)
    move(214,271,18,14,gaze*4,-attention*2)
    move(294,243,18,14,gaze*4,-attention*2)
  }
  function bend(cx,cy,width,height,angle,eye) {
    const cos=Math.cos(angle),sin=Math.sin(angle)
    const radius=Math.ceil(Math.hypot(width,height)/scale)
    const x0=Math.round(cx/scale),y0=Math.round(cy/scale)
    for (let y=y0-radius;y<=y0+radius;y++) {
      for (let x=x0-radius;x<=x0+radius;x++) {
        const dx=x*scale-cx,dy=y*scale-cy
        const u=dx*cos+dy*sin,v=dy*cos-dx*sin
        const edge=1-(u/width)**2-(v/height)**2
        if (edge<=0) continue
        const weight=edge*edge*(3-2*edge)
        const seam=eye?4-.003*u*u:1-.009*u*u
        const distance=v-seam
        const amount=eye?blink:jaw
        const shift=amount*weight*Math.tanh(distance/(eye?3:2))*(eye?16:-6)
        const sx=Math.round(x-shift*sin/scale),sy=Math.round(y+shift*cos/scale)
        const i=(y*size+x)*4,j=(sy*size+sx)*4
        const interior=eye?blink**5*Math.max(0,1-Math.abs(distance)/2.6)
          :Math.max(0,1-Math.abs(distance)/(jaw*6+.01))
        const alpha=Math.min(1,interior*weight*1.6)*Math.min(1,amount*4)
        for (let k=0;k<3;k++) dst[i+k]=src[j+k]*(1-alpha)+(eye?[54,39,64]:[139,56,69])[k]*alpha
      }
    }
  }
  if (blink>.01) {
    bend(207,270,32,24,-.37,true)
    bend(297,241,32,24,-.28,true)
  }
  if (jaw>.01) bend(271,304,22,17,-.31,false)
}

function animatePortraits(c,audio,on) {
  const {view,home}=c
  if (!view.requestAnimationFrame || view.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return ()=>{}
  let timer,base,output,previous='',jaw=0,blinkAt=view.performance.now()+1350
  let listeningSince=0,activity=0,lastFrame=0
  on(c.document,'tide:recording-start',()=>{
    listeningSince=view.performance.now()
    blinkAt=listeningSince+420
    activity=0
  })
  on(c.document,'tide:recording-audio',e=>{
    const pcm=e.detail?.samples
    if (!pcm?.length) return
    let peak=0
    for (let i=0;i<pcm.length;i+=4) peak=Math.max(peak,Math.abs(pcm[i]))
    activity=Math.max(activity,Math.min(1,peak*5))
  })
  const draw=now=>{
    timer=view.requestAnimationFrame(draw)
    if (home.hidden || c.document.hidden || now-lastFrame<32) return
    lastFrame=now
    const elapsed=now-blinkAt
    const blink=elapsed>=0 && elapsed<240?Math.sin(Math.PI*elapsed/240):0
    if (elapsed>=240) blinkAt=now+2400+Math.random()*2700
    const level=audio.level()
    jaw+=(level-jaw)*(level>jaw ? .72 : .38)
    const listening=home.querySelector('#meeting-say[data-listening],.tide-presence[data-active]')
    const t=(now-listeningSince)/1000
    const lift=Math.sin(Math.min(1,t/.85)*Math.PI)
    const motion=listening?{
      attention:.23+.73*lift+.34*activity,
      gaze:Math.tanh(Math.sin(t*1.6)*3)*.8,
      breath:Math.sin(t*2.2)+lift*.6,
    }:null
    activity*=.83
    const pose=Math.round(blink*12)+'/'+Math.round(jaw*14)+'/'+(motion?now:'idle')
    if (pose===previous) return
    previous=pose
    for (const canvas of home.querySelectorAll('canvas.meeting-character')) {
      const img=canvas.previousElementSibling
      if (!canvas.parentElement.getClientRects().length) continue
      if (!img.naturalWidth) continue
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      if (!ctx) continue
      if (canvas.width!==256) canvas.width=canvas.height=256
      if (!base) {
        ctx.drawImage(img,0,0,256,256)
        try {base=ctx.getImageData(0,0,256,256)} catch {view.cancelAnimationFrame(timer);return}
        output=ctx.createImageData(256,256)
      }
      const listeningHere=canvas.closest('.tide-presence[data-active],#meeting-say[data-listening]')
      expression(base,output,blink,canvas.closest('.reading') || listeningHere?jaw:0,listeningHere?motion:null)
      ctx.putImageData(output,0,0)
      if (canvas.hidden) {img.hidden=true;canvas.hidden=false}
    }
  }
  timer=view.requestAnimationFrame(draw)
  return ()=>view.cancelAnimationFrame(timer)
}
