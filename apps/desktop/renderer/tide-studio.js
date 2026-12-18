/** Built-in Tide workspaces. Each view owns its live media and timers. */
import {renderSequence} from './tide-render.js'
import {openStudio, targetTool, tools} from './tide-studio-core.js'

async function media(key, blob) {
  const db = await new Promise((resolve,reject)=>{
    const req=indexedDB.open('tide-studio-media',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('clips')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('clips',blob?'readwrite':'readonly')
      const store=tx.objectStore('clips')
      const req=blob?store.put(blob,key):store.get(key)
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error)
    })
  } finally { db.close() }
}

async function fal(payload){
  if(location.protocol!=='dsh-app:')throw Error('请在潮汐桌面端使用 FAL')
  const response=await fetch('/tide-fal',{method:'POST',headers:{'content-type':'application/json','x-tide-studio':'1'},body:JSON.stringify(payload)})
  if(response.status===403)throw Error('桌面端拒绝了配置请求')
  const data=await response.json()
  if(!response.ok)throw Error(data.error||'FAL 服务不可用')
  return data
}

async function imageData(key){
  const blob=await media(key)
  if(!blob || blob.size>8500000)throw Error('参考图不可用或大于 8.5 MB')
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result)
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
function add(p,tag,text='',cls=''){
  const e=document.createElement(tag)
  e.textContent=text
  e.className=cls
  p.append(e)
  return e
}
const row=p=>add(p,'div','','row')
const stack=p=>add(p,'div','','stack')
const empty=(p,t)=>add(p,'div',t,'empty')
function field(p,placeholder,value='',tag='input'){
  const e=add(p,tag)
  e.placeholder=placeholder
  e.setAttribute('aria-label',placeholder)
  e.value=value
  return e
}
function link(p,title,url){
  const a=add(p,'a',title)
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
}
function download(blob,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}

/** Mount a single launcher next to history and resolve the active project on open. */
export function mountStudio(c,header){
  const trigger=add(header,'button','⊞','tide-archive-trigger')
  trigger.style.margin='0 0 0 auto'
  trigger.style.fontSize='21px'
  trigger.title='常用插件'
  trigger.setAttribute('aria-label',trigger.title)
  header.insertBefore(trigger,c.archive.trigger)
  c.archive.trigger.style.marginLeft='0'
  const root=add(document.body,'div').attachShadow({mode:'open'})
  const style=add(root,'link')
  style.rel='stylesheet'
  style.href='/tide-studio.css'
  const dialog=add(root,'dialog')
  dialog.setAttribute('aria-label','常用插件')
  let index=0,project,studio,cleanup=[],status,epoch=0
  function leave(){
    epoch++
    cleanup.splice(0).forEach(fn=>fn())
  }
  dialog.onclose=leave
  function button(p,t,fn,primary=false){
    const b=add(p,'button',t,primary?'primary':'')
    b.onclick=async()=>{
      const version=epoch
      status.textContent=''
      b.disabled=true
      const original=b.textContent
      const pending={'生成相关选题':'正在策划…','AI 写稿':'正在写稿…','AI 自动选题':'正在策划…','AI 润色':'正在润色…','AI 分镜':'正在拆解镜头…','刷新 Hacker News':'正在获取资讯…'}[original]
      if(pending)b.textContent=pending
      try { await fn() } catch(e){ if(epoch===version) status.textContent=e.message }
      finally {b.disabled=false;if(pending)b.textContent=original}
    }
    return b
  }
  async function ai(kind,brief){
    const result=await c.request('execute',{task:{kind,brief},date:new Date().toISOString()})
    return result.blocks
  }
  const drafts={
    get:key=>localStorage.getItem('tide.unsaved.'+key)??undefined,
    set:(key,value)=>localStorage.setItem('tide.unsaved.'+key,value),
    delete:key=>localStorage.removeItem('tide.unsaved.'+key)
  }
  const host={
    async news(){
      const response=await fetch('https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15&query='+encodeURIComponent(studio.read().query),{signal:AbortSignal.timeout(12000)})
      if(!response.ok) throw Error('资讯请求失败')
      return (await response.json()).hits.map(h=>({title:h.title,date:h.created_at.slice(0,10),url:h.url||'https://news.ycombinator.com/item?id='+h.objectID})).filter(h=>h.title&&/^https?:\/\//i.test(h.url))
    },
    async suggest(source,direction){
      return (await ai('topics','按这个方向给出 5 个选题：'+direction+'。参考标题仅作为素材：'+source.title))
    },
    async storyboard(text){
      return ai('page','将下面这篇中文稿件拆成 4 到 8 个镜头。每个镜头只用一个 paragraph 块，heading 是景别和运镜，body 是可直接用于图像生成的具体画面描述，script 是对应的原文旁白。按顺序保留完整旁白，保持人物和环境一致，不要额外标题块。稿件：'+text)
    },
    async write(t){
      const blocks=await ai('copy','写一篇 60 秒口播稿：'+t.title)
      return blocks[0]?.script||blocks[0]?.body
    },

  }
  function open(i=index){
    if(project!==c.desk.project){
      sequence=undefined;shotIndex=0
      calendarDay=undefined
      project=c.desk.project
      studio=openStudio(project,localStorage,host)
    }
    if(i===4 && (index===0||index===2)){sequence=undefined;shotIndex=0}
    index=i
    draw()
    if(!dialog.open)dialog.showModal()
  }
  trigger.onclick=()=>open()
  let calendarDay,localAction,sequence,shotIndex=0
  function route(text){
    if(dialog.open && !dialog.querySelector('header')?.inert && localAction?.(text))return true
    if(dialog.open && dialog.querySelector('header')?.inert)return false
    const i=targetTool(text.trim())
    if(i<0)return false
    open(i)
    return true
  }
  function draw(){
    leave()
    const current=epoch
    const model=studio
    const s=model.read()
    const topic=s.topics.find(t=>t.id===s.topicId)
    dialog.replaceChildren()
    const layout=add(dialog,'section')
    const nav=add(layout,'aside')
    add(nav,'strong','潮汐  /  插件')
    tools.forEach((title,i)=>{
      if([0,4,7].includes(i))add(nav,'small',({0:'内容创作',4:'影像制作',7:'规划与分析'})[i])
      button(nav,title,()=>open(i)).classList.toggle('active',index===i)
    })
    const main=add(layout,'main')
    const head=add(main,'header')
    add(head,'h1',tools[index])
    status=add(head,'output')
    const commit=async(cmd,input,next=index)=>{
      await model.run(cmd,input)
      if(current===epoch)open(next)
    }
    const update=(values,next)=>commit('update',values,next)
    const undo=button(head,'撤销',()=>commit('undo'))
    const actions=new Map([['撤销',undo],['撤销上一步',undo]])
    localAction=text=>{
      const phrase=text.trim().replace(/^(?:请|帮我|麻烦你)/u,'').replace(/[。！!]+$/u,'')
      const action=actions.get(phrase)
      if(!action || action.disabled)return false
      action.click()
      return true
    }
    button(head,'关闭',()=>dialog.close())
    async function showMedia(el,key,start=0){
      const file=await media(key)
      if(current!==epoch)return
      if(!file){status.textContent='找不到本地媒体';return}
      const url=URL.createObjectURL(file)
      cleanup.push(()=>URL.revokeObjectURL(url))
      el.src=url
      if(start)el.currentTime=start
    }
    async function insert(file,key=crypto.randomUUID()){
      const probe=document.createElement('video')
      if(!file)throw Error('原片无法读取，请重新导入')
      probe.src=URL.createObjectURL(file)
      try {
        await new Promise((resolve,reject)=>{
          probe.onloadedmetadata=resolve
          probe.onerror=()=>reject(Error('不能读取视频'))
        })
        if(!Number.isFinite(probe.duration)){
          await new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('无法读取视频时长')),10000)
            probe.onseeked=()=>{clearTimeout(timeout);resolve()}
            probe.onerror=()=>{clearTimeout(timeout);reject(Error('原片无法定位'))}
            probe.currentTime=1e8
          })
        }
        if(current!==epoch)return
        await media(key,file)
        await commit('clip.add',{asset:key,duration:probe.duration},6)
      } finally {URL.revokeObjectURL(probe.src)}
    }
    function picker(p,accept,fn){
      const input=field(p,'选择文件')
      input.type='file'
      input.accept=accept
      input.onchange=()=>{if(input.files[0])fn(input.files[0]).catch(e=>status.textContent=e.message)}
    }
    if(index===0){
      const f=row(main)
      const idea=field(f,'输入选题或创作方向',s.direction)
      button(f,'加入选题',()=>commit('topic.add',{title:idea.value}))
      button(f,'AI 自动选题',async()=>{
        const direction=idea.value.trim()
        if(!direction)throw Error('请填写创作方向')
        await commit('topics.suggest',{direction})
      },true)
      const split=add(main,'div','','split')
      const list=stack(split)
      add(list,'h2','选题库 · '+s.topics.length)
      if(!s.topics.length)button(list,'从 AI 资讯找灵感 →',()=>open(1))
      list.classList.add('topics')
      s.topics.forEach((t,i)=>{
        const item=button(list,'',()=>commit('select',{list:'topics',id:t.id}))
        const number=['一','二','三','四','五','六','七','八','九','十'][i]
        for(const n of [number,String(i+1)].filter(Boolean)){
          for(const verb of ['打开','选中','选择'])for(const unit of ['条','个']) {
            actions.set(verb+'第'+n+unit,item)
            actions.set(verb+'第'+n+unit+'选题',item)
          }
        }
        add(item,'small',String(i+1).padStart(2,'0')+'   /   '+(t.takes.length?'已录制':t.draft?'已写稿':'待写稿'))
        add(item,'div',t.title)
        item.classList.toggle('active',t===topic)
      })
      const page=add(split,'article')
      if(!topic)return empty(page,'选择一个题目，开始写口播稿')
      add(page,'h2',topic.title)
      if(topic.category)add(page,'small',topic.category)
      if(topic.angle)add(page,'p',topic.angle,'angle')
      if(topic.url)link(page,'查看原文 ↗',topic.url)
      const draft=field(page,'写下开场白…',topic.draft,'textarea')
      const draftKey=project+':'+topic.id
      draft.value=drafts.get(draftKey)??topic.draft
      draft.oninput=()=>drafts.set(draftKey,draft.value)
      draft.style.minHeight='32vh'
      const topicBar=row(page)
      button(topicBar,'AI 写稿',async()=>{
        const original=draft.value
        const result=await host.write(topic)
        if(current===epoch && draft.value===original && result){draft.value=result;draft.oninput()}
      })
      const saveDraft=async(next,cmd='draft.save')=>{
        const text=draft.value
        await model.run(cmd,{text,topicId:topic.id})
        if(draft.value===text)drafts.delete(draftKey)
        if(current===epoch)open(next)
      }
      button(topicBar,'保存',()=>saveDraft(0))
      button(topicBar,'AI 分镜',()=>saveDraft(4,'storyboard'))
      button(topicBar,'去录制 →',()=>saveDraft(3),true)
      topic.takes.forEach((take,i)=>button(page,'原片 '+(i+1)+' · 去剪辑',async()=>insert(await media(take.asset),take.asset)))
    }
    if(index===1){
      const f=row(main)
      const q=field(f,'订阅关键词',s.query)
      button(f,'刷新 Hacker News',async()=>{
        await model.run('update',{query:q.value})
        await commit('news.refresh')
      },true)
      const filter=field(f,'筛选已收录标题')
      const list=stack(main)
      function render(){
        list.replaceChildren()
        const items=s.news.filter(n=>n.title.toLowerCase().includes(filter.value.toLowerCase())).sort((a,b)=>b.date.localeCompare(a.date))
        if(!items.length)empty(list,'暂无匹配资讯，更新关键词后刷新')
        for(const n of items){
          const card=add(list,'article')
          add(card,'small',n.date+'  /  '+new URL(n.url).hostname)
          link(add(card,'h2'),n.title+' ↗',n.url)
          button(card,'生成相关选题',()=>commit('topics.suggest',{url:n.url,direction:s.direction||s.query},0))
        }
      }
      filter.oninput=render
      render()
    }
    if(index===2){
      const f=row(main)
      const doc=field(main,'开始写作，或从选题导入口播稿…',s.doc,'textarea')
      doc.className='paper'
      const docKey='doc:'+project
      doc.value=drafts.get(docKey)??s.doc
      const count=add(main,'small')
      doc.oninput=()=>{count.textContent=doc.value.length+' 字';drafts.set(docKey,doc.value)}
      count.textContent=doc.value.length+' 字'
      if(topic?.draft)button(f,'追加当前稿件',()=>{doc.value+=topic.draft;doc.oninput()})
      button(f,'AI 润色',async()=>{
        if(!doc.value.trim())throw Error('请先输入正文')
        const original=doc.value
        const blocks=await ai('copy','保留事实，润色以下文字：'+original)
        if(original===doc.value)doc.value=blocks[0]?.script||blocks[0]?.body||original
        doc.oninput()
      })
      button(f,'导出 Markdown',()=>download(new Blob([doc.value]),'潮汐文稿.md'))
      button(f,'保存',async()=>{
        const text=doc.value
        await model.run('update',{doc:text})
        if(doc.value===text)drafts.delete(docKey)
        if(current===epoch)draw()
      },true)
      button(f,'AI 分镜',async()=>{
        const text=doc.value
        await model.run('storyboard',{text})
        if(doc.value===text)drafts.delete(docKey)
        if(current===epoch)open(4)
      })
      button(f,'按段拆分',()=>update({doc:doc.value,shots:[...s.shots,...doc.value.split(/\n+/).filter(t=>t.trim()).map(text=>({text,seconds:5}))]},4))
    }

if(index===3){
      const toolbar=row(main)
      const split=add(main,'div','','split capture')
      const left=stack(split)
      const video=add(left,'video')
      video.playsInline=true
      const timer=add(toolbar,'strong','00:00')
      const script=field(split,'输入提词稿',topic?.draft||s.doc,'textarea')
      const scriptKey='prompter:'+project+':'+(topic?.id||'document')
      const base=script.value
      const previous=drafts.get(scriptKey)
      if(previous && JSON.parse(previous).base===base)script.value=JSON.parse(previous).text
      script.oninput=()=>drafts.set(scriptKey,JSON.stringify({base,text:script.value}))
      const speed=field(toolbar,'滚动速度',3)
      speed.type='range';speed.min=1;speed.max=10
      let scroll,stream,rec,clock,started,previewURL,active=false
      function halt(){
        clearInterval(scroll)
        scroll=undefined
        toggle.textContent='开始滚动'
      }
      const toggle=button(toolbar,'开始滚动',()=>{
        if(scroll)return halt()
        if(script.scrollTop+script.clientHeight>=script.scrollHeight-1)script.scrollTop=0
        let y=script.scrollTop
        toggle.textContent='暂停滚动'
        scroll=setInterval(()=>{
          y+=Number(speed.value)*.15
          script.scrollTop=y
          if(script.scrollTop+script.clientHeight>=script.scrollHeight-1)halt()
        },30)
      })
      const takeList=stack(left)
      const takes=topic?.takes??s.recordings??[]
      const release=()=>{
        stream?.getTracks().forEach(t=>t.stop())
        clearInterval(clock)
        halt()
      }
      cleanup.push(()=>{
        if(rec?.state==='recording')rec.stop()
        release()
        video.pause()
        if(previewURL)URL.revokeObjectURL(previewURL)
      })
      const getFile=async key=>{
        const file=await media(key)
        if(!file)throw Error('未找到这条原片')
        return file
      }
      const review=async key=>{
        const file=await getFile(key)
        if(current!==epoch||active)return
        if(previewURL)URL.revokeObjectURL(previewURL)
        video.srcObject=null
        video.controls=true
        video.autoplay=video.muted=false
        video.src=previewURL=URL.createObjectURL(file)
      }
      function listTakes(){
        takeList.replaceChildren()
        takes.slice().reverse().forEach(({asset,script:text},j)=>{
          const line=row(takeList)
          const n=takes.length-j
          add(line,'strong','原片 '+n)
          button(line,'回看',()=>review(asset))
          button(line,'去剪辑',async()=>insert(await getFile(asset),asset),j===0)
          button(line,'下载',async()=>{
            const file=await getFile(asset)
            download(file,'口播-'+n+(file.type.includes('mp4')?'.mp4':'.webm'))
          })
          if(text){
            const details=add(takeList,'details')
            add(details,'summary','录制时的提词稿')
            add(details,'p',text)
          }
        })
      }
      listTakes()
      if(takes.length)void review(takes.at(-1).asset).catch(e=>{if(current===epoch)status.textContent=e.message})
      function lock(value){
        active=script.readOnly=takeList.inert=nav.inert=head.inert=value
        timer.classList.toggle('recording',value)
      }
      const record=button(toolbar,'开始录制',async()=>{
        if(rec?.state==='recording'){
          record.textContent='保存中…'
          rec.stop()
          release()
          return
        }
        if(active)return
        lock(true)
        const takeScript=script.value
        const chunks=[]
        try{
          video.pause()
          stream=await navigator.mediaDevices.getUserMedia({video:true})
          if(current!==epoch){release();return}
          const mic=await navigator.mediaDevices.getUserMedia({audio:true})
          mic.getAudioTracks().forEach(track=>stream.addTrack(track))
          if(current!==epoch){release();return}
          video.muted=video.autoplay=true
          video.controls=false
          video.srcObject=stream
          rec=new MediaRecorder(stream)
          rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
          rec.onstop=async()=>{
            release()
            const blob=new Blob(chunks,{type:rec.mimeType})
            const key=crypto.randomUUID()
            try{
              if(!blob.size)throw Error('没有录到画面，请检查设备')
              await media(key,blob)
              const saved=await model.run('record.attach',{asset:key,script:takeScript,topicId:topic?.id})
              if(current!==epoch)return
              const rows=topic?saved.topics.find(t=>t.id===topic.id).takes:saved.recordings
              takes.splice(0,takes.length,...rows)
              lock(false)
              listTakes()
              await review(key)
            }catch(error){
              if(current===epoch)status.textContent=error.message
              if(blob.size)download(blob,'口播备份.'+(blob.type.includes('mp4')?'mp4':'webm'))
            }finally{
              lock(false)
              record.textContent='再次录制'
            }
          }
          rec.start(1000)
          started=Date.now()
          timer.textContent='00:00'
          clock=setInterval(()=>{
            const t=Math.floor((Date.now()-started)/1000)
            timer.textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
          },250)
          record.textContent='停止录制'
        }catch(error){
          release()
          lock(false)
          if(error.name==='NotAllowedError')throw Error('请在系统隐私设置中允许相机和麦克风')
          throw error
        }
      },true)
    }
    if(index===4){
      const groups=new Map()
      for(const shot of s.shots){
        const key=shot.sequence||shot.topicId||'manual'
        if(!groups.has(key))groups.set(key,[])
        groups.get(key).push(shot)
      }
      const ids=[...groups.keys()]
      const currentGroup=groups.has(sequence)?sequence:ids.at(-1)||'manual'
      const list=groups.get(currentGroup)||[]
      const nameFor=key=>s.topics.find(t=>t.id===groups.get(key)?.[0]?.topicId)?.title||'文档与手动分镜'
      const toolbar=row(main)
      toolbar.classList.add('shot-tools')
      if(ids.length){
        const picker=add(toolbar,'select')
        picker.setAttribute('aria-label','选择分镜脚本')
        ids.forEach((key,i)=>{add(picker,'option',(i+1)+'  /  '+nameFor(key)).value=key})
        picker.value=currentGroup
        picker.onchange=()=>{sequence=picker.value;shotIndex=0;draw()}
      }
      const newShot=()=>{
        const shot={id:crypto.randomUUID(),text:'',seconds:5,sequence:currentGroup,topicId:list[0]?.topicId}
        shotIndex=list.length
        sequence=currentGroup
        return update({shots:[...s.shots,shot]})
      }
      button(toolbar,'＋ 添加镜头',newShot)
      if(!list.length){
        empty(main,'从口播稿或文档生成分镜，也可以手动添加镜头')
        button(toolbar,'从文档开始',()=>open(2),true)
        return
      }
      shotIndex=Math.min(shotIndex,list.length-1)
      const number=n=>String(n).padStart(2,'0')
      const stamp=sec=>number(Math.floor(sec/60))+':'+number(sec%60)
      const draftKey=shot=>'shot:'+project+':'+shot.id
      const edits=list.map(shot=>JSON.parse(drafts.get(draftKey(shot))||'null')||{...shot})
      const total=()=>edits.reduce((n,a)=>n+Number(a.seconds),0)
      const validate=items=>{
        if(items.some(a=>!a.text.trim()||!Number.isInteger(a.seconds)||a.seconds<1||a.seconds>3600))throw Error('请填好画面描述，时长为 1 至 3600 整秒')
      }
      async function save(items=edits,send=false){
        validate(items)
        const changed=items.filter(a=>drafts.get(draftKey(a)))
        if(changed.length){
          await model.run('update',{shots:s.shots.map(a=>changed.find(b=>b.id===a.id)||a)})
          changed.forEach(a=>drafts.delete(draftKey(a)))
        }
        if(send){
          const ids=items.map(a=>a.id)
          const cards=model.read().cards
          const made=items.map(a=>cards.find(b=>b.shotId===a.id && b.prompt===[a.label,a.text].filter(Boolean).join(' · ')))
          if(made.every(Boolean))await commit('select',{list:'cards',id:made[0].id},5)
          else await commit('shots.toCanvas',{ids},5)
        }else if(current===epoch)draw()
      }
      button(toolbar,'导出分镜稿',()=>{
        validate(edits)
        let time=0
        const lines=edits.map((a,i)=>{
          const from=stamp(time)
          time+=a.seconds
          return ['## '+number(i+1)+'  '+(a.label||'镜头')+'  ·  '+from+' – '+stamp(time),a.text,a.voice?'旁白\n\n'+a.voice:''].filter(Boolean).join('\n\n')
        })
        download(new Blob([['# '+nameFor(currentGroup),...lines].join('\n\n')],{type:'text/markdown;charset=utf-8'}),'分镜稿.md')
      })
      button(toolbar,'全部送到画布',()=>save(edits,true),true)
      const layout=add(main,'div','','shot-layout')
      const rail=add(layout,'div','','shot-rail')
      const summary=add(rail,'strong')
      const detail=add(layout,'article','','shot-detail')
      const edit=edits[shotIndex]
      const meta=add(detail,'div','','row')
      const title=add(meta,'strong','镜头 '+number(shotIndex+1))
      title.style.marginRight='auto'
      const duration=field(meta,'镜头时长',edit.seconds)
      duration.type='number';duration.min=1;duration.max=3600
      add(meta,'small','秒')
      const label=field(detail,'景别与运镜',edit.label||'')
      add(detail,'small','旁白')
      const voice=field(detail,'旁白',edit.voice||'','textarea')
      add(detail,'small','画面描述')
      const text=field(detail,'画面',edit.text,'textarea')
      const bar=row(detail)
      const hint=add(bar,'small','')
      hint.style.marginRight='auto'
      button(bar,'删除',()=>{
        drafts.delete(draftKey(edit))
        return update({shots:s.shots.filter(a=>a.id!==edit.id)})
      })
      button(bar,'保存',()=>save([edit]))
      button(bar,'送到画布 →',()=>save([edit],true),true)
      const rows=edits.map((shot,i)=>{
        const item=button(rail,'',()=>{shotIndex=i;sequence=currentGroup;draw()})
        item.classList.toggle('active',i===shotIndex)
        actions.set('选中第'+(i+1)+'个镜头',item)
        return [add(item,'small'),add(item,'strong'),add(item,'span')]
      })
      const refresh=()=>{
        let time=0
        summary.textContent=edits.length+' 个镜头  ·  '+stamp(total())
        rows.forEach(([meta,title,sub],i)=>{
          const a=edits[i]
          meta.textContent=number(i+1)+'    '+stamp(time)+'  –  '+stamp(time+a.seconds)
          title.textContent=a.label||'镜头 '+number(i+1)
          sub.textContent=a.voice||a.text||'待填写'
          time+=a.seconds
        })
        hint.textContent=drafts.get(draftKey(edit))?'草稿已保留':''
      }
      for(const el of [duration,label,voice,text])el.oninput=()=>{
        Object.assign(edit,{seconds:Number(duration.value),label:label.value,voice:voice.value,text:text.value})
        drafts.set(draftKey(edit),JSON.stringify(edit))
        refresh()
      }
      refresh()
      rail.querySelector('.active')?.scrollIntoView?.({block:'nearest'})
    }
    if(index===5){
      const f=row(main)
      const prompt=field(f,'描述要生成的画面')
      for(const [kind,label] of [['image','图片'],['video','视频']])button(f,'新建'+label,()=>commit('canvas.add',{kind,prompt:prompt.value}),true)
      const settings=add(main,'details')
      const summary=add(settings,'summary','FAL  ·  FLUX Schnell  /  Wan 2.2')
      const config=row(settings)
      const key=field(config,'FAL Key · 仅本次应用运行期间使用')
      key.type='password'
      key.autocomplete='off'
      const indicate=result=>{
        summary.textContent='FAL  ·  FLUX Schnell  /  Wan 2.2   ·   '+(result.configured?'已配置':'设置密钥')
      }
      void fal({action:'ready'}).then(indicate).catch(e=>{summary.textContent='FAL · '+e.message})
      button(config,'使用密钥',async()=>{
        if(!key.value.trim())throw Error('请输入 FAL Key')
        const result=await fal({action:'configure',key:key.value.trim()})
        key.value=''
        indicate(result)
        settings.open=false
      })
      button(config,'清除会话密钥',async()=>{key.value='';indicate(await fal({action:'configure',key:''}))})
      const board=add(main,'div','','board')
      if(!s.cards.length){
        const start=add(board,'div','','stage')
        add(start,'h2','从一个镜头开始')
        button(start,'从分镜选择',()=>open(4))
      }
      s.cards.forEach((card,i)=>{
        const box=add(board,'article','',''+(card.id===s.cardId?'active':''))
        if(card.id===s.cardId)queueMicrotask(()=>{
          if(box.isConnected)box.scrollIntoView({block:'nearest',inline:'nearest'})
        })
        box.style.left=card.x+10+'px';box.style.top=card.y+10+'px'
        const shotNumber=s.shots.findIndex(shot=>shot.id && shot.id===card.shotId)
        if(shotNumber>=0)add(box,'small','镜头 '+(shotNumber+1)+'  ·  ')
        add(box,'small',(card.kind==='image'?'图片':'视频')+'  /  '+(i+1)+(card.parent?'  ←  '+(s.cards.findIndex(a=>a.id===card.parent)+1):''))
        add(box,'p',card.prompt).title=card.prompt
        if(card.asset){
          const el=add(box,card.kind==='image'?'img':'video')
          el.controls=true
          void showMedia(el,card.asset)
          button(box,'下载',async()=>{
            const file=await media(card.asset)
            if(!file)throw Error('未找到生成文件')
            download(file,'潮汐-'+(i+1)+'.'+file.type.split('/')[1].split(';')[0])
          })
          if(card.kind==='image')button(box,'图生视频',()=>commit('canvas.add',{kind:'video',prompt:prompt.value||card.prompt,parent:card.id}))
          else button(box,'去剪辑',async()=>insert(await media(card.asset),card.asset))
        }else{
          const jobKey='tide.fal.'+card.id
          const requestId=()=>localStorage.getItem(jobKey)
          const badge=add(box,'small','','job')
          const kind=card.kind
          let busy=false
          const run=async()=>{
            if(busy)return
            busy=true
            let id=requestId()
            try{
              if(!id){
                const ref=s.cards.find(a=>a.id===card.parent)
                const image=ref?await imageData(ref.asset):undefined
                badge.textContent='正在提交'
                const result=await fal({action:'submit',kind,prompt:card.prompt,image})
                if(!result.id)throw Error('没有收到任务编号，请核对 FAL 队列')
                id=result.id
                localStorage.setItem(jobKey,id)
                cancelJob.hidden=false
              }
              while(current===epoch && id===requestId()){
                const check=await fal({action:'status',kind,id})
                if(check.status==='COMPLETED')break
                if(!['IN_QUEUE','IN_PROGRESS'].includes(check.status))throw Error('任务异常，请核对 FAL 队列')
                badge.textContent=check.status==='IN_QUEUE'?'排队中':'生成中'
                await new Promise(resolve=>setTimeout(resolve,3000))
              }
              if(current!==epoch||id!==requestId())return
              badge.textContent='正在保存到本机'
              const result=await fal({action:'result',kind,id})
              const response=await fetch(result.url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(120000)})
              if(!response.ok||!response.headers.get('content-type')?.startsWith(kind+'/'))throw Error('下载失败，可继续获取结果')
              const key='fal-'+card.id
              await media(key,await response.blob())
              if(current!==epoch||id!==requestId())return
              await model.run('canvas.import',{cardId:card.id,asset:key})
              localStorage.removeItem(jobKey)
              draw()
            }catch(error){
              badge.textContent=error.message
            }finally{
              busy=false
              generate.textContent=requestId()?'继续获取':'生成'
            }
          }
          const generate=button(box,requestId()?'继续获取':'生成',async()=>{
            if(!requestId() && !window.confirm('将向 FAL 提交提示词'+(card.parent?'和参考图':'')+'，按账户价格计费。确认生成？'))return
            await run()
          },true)
          const cancelJob=button(box,'取消任务',async()=>{
            const id=requestId()
            if(!id)throw Error('没有已提交的任务')
            await fal({action:'cancel',kind,id})
            localStorage.removeItem(jobKey)
            draw()
          })
          cancelJob.hidden=!requestId()
          if(requestId())void run()
          if(!requestId()) {
            button(box,'复制提示词',()=>navigator.clipboard.writeText(card.prompt))
            picker(box,card.kind+'/*',async file=>{
              if(busy)throw Error('请先等待任务结束')
              if(!file.type.startsWith(kind+'/'))throw Error('媒体类型不匹配')
              const key=crypto.randomUUID()
              await media(key,file)
              await commit('canvas.import',{cardId:card.id,asset:key})
            })
          }
        }
        box.onpointerdown=e=>{
          if(e.target.closest('button,input,video'))return
          box.setPointerCapture(e.pointerId)
          box.style.zIndex='2'
          box.onpointermove=m=>{
            box.style.left=Math.max(10,card.x+10+m.clientX-e.clientX)+'px'
            box.style.top=Math.max(10,card.y+10+m.clientY-e.clientY)+'px'
          }
          box.onpointerup=()=>{
            box.onpointermove=null
            void commit('canvas.move',{cardId:card.id,x:box.offsetLeft-10,y:box.offsetTop-10})
          }
        }
      })
    }
    if(index===6){
      const f=row(main)
      picker(f,'video/*',insert)
      const duration=s.clips.reduce((n,a)=>n+a.end-a.begin,0)
      add(f,'small',s.clips.length+' 段 · '+duration.toFixed(2)+' 秒')
      if(!s.clips.length){
        const stage=add(main,'div','','stage')
        add(stage,'h2','从第一段视频开始')
        button(stage,'选择本地视频',()=>f.querySelector('input').click(),true)
        button(stage,'打开录制台',()=>open(3))
        f.hidden=true
        return
      }
      const start=n=>s.clips.slice(0,n).reduce((a,b)=>a+b.end-b.begin,0)
      const i=Math.max(0,s.clips.findIndex(a=>a.id===s.selected))
      const clip=s.clips[i]
      const offset=s.time>=start(i)&&s.time<start(i+1)?s.time-start(i):0
      const screen=add(main,'div','','monitor')
      const v=add(screen,'video')
      v.controls=true
      const cap=add(screen,'span',clip.caption||'')
      const canvas=add(screen,'canvas')
      canvas.hidden=true
      const timeLabel=add(f,'strong')
      const format=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0')
      const transport=row(main)
      const toolsPanel=add(main,'div','','edit-panel')
      const slider=field(toolsPanel,'播放位置',0)
      slider.type='range';slider.max=duration;slider.step=.01
      const track=add(toolsPanel,'div','','track')
      const cursor=add(track,'div','','cursor')
      const bar=row(toolsPanel)
      const seek=time=>{
        slider.value=Math.min(duration,Math.max(time,0))
        timeLabel.textContent=format(+slider.value)+' / '+format(duration)
        cursor.style.left=100*Number(slider.value)/duration+'%'
      }
      seek(start(i)+offset)
      void showMedia(v,clip.asset,clip.begin+offset)
      cleanup.push(()=>v.pause())
      v.ontimeupdate=()=>{
        if(v.hidden)return
        if(v.currentTime<clip.begin){v.currentTime=clip.begin;return}
        seek(start(i)+v.currentTime-clip.begin)
        if(v.currentTime>=clip.end){v.pause();seek(start(i+1))}
      }
      slider.oninput=()=>{v.pause();seek(+slider.value)}
      const jump=async time=>{
        const at=s.clips.findIndex((_,j)=>start(j+1)>time)
        await model.run('select',{list:'clips',id:(s.clips[at]||s.clips.at(-1)).id})
        await commit('seek',{time})
      }
      slider.onchange=()=>jump(+slider.value)
      for(const [j,a] of s.clips.entries()){
        const b=button(track,'',()=>jump(start(j)))
        for(const n of [String(j+1),['一','二','三','四','五','六','七','八','九','十'][j]].filter(Boolean)){
          actions.set('选中第'+n+'段',b)
          actions.set('选择第'+n+'个片段',b)
        }
        b.title='片段 '+(j+1)+' · '+(a.end-a.begin).toFixed(2)+' 秒'
        b.classList.toggle('active',i===j)
        b.style.width=(a.end-a.begin)/duration*100+'%'
        const img=add(b,'video')
        img.muted=true
        img.preload='metadata'
        void showMedia(img,a.asset,a.begin+.01)
        add(b,'span',String(j+1).padStart(2,'0')+'   '+(a.end-a.begin).toFixed(2)+'s')
        if(a.caption)add(b,'small',a.caption)
        b.draggable=true
        b.ondragstart=e=>e.dataTransfer.setData('application/x-tide-clip',a.id)
        b.ondragover=e=>e.preventDefault()
        b.ondrop=async e=>{
          e.preventDefault()
          const id=e.dataTransfer.getData('application/x-tide-clip')
          if(!s.clips.some(c=>c.id===id)||id===a.id)return
          await model.run('select',{list:'clips',id})
          await commit('move',{value:j})
        }
      }
      const divide=button(bar,'分割',async()=>{
        v.pause()
        await model.run('seek',{time:Number(slider.value)})
        await commit('split')
      })
      actions.set('在这里分割',divide)
      actions.set('在播放头处分割',divide)
      const remove=button(bar,'删除片段',()=>commit('remove'))
      actions.set('删除当前片段',remove)
      actions.set('删掉选中片段',remove)
      if(i)button(bar,'前移',()=>commit('move',{value:i-1}))
      if(i<s.clips.length-1)button(bar,'后移',()=>commit('move',{value:i+1}))
      const seconds=field(bar,'片段秒数',+(clip.end-clip.begin).toFixed(3))
      seconds.type='number';seconds.step='.1';seconds.min='.05'
      button(bar,'裁至指定秒数',()=>commit('trim',{value:Number(seconds.value)}))
      const caption=field(bar,'当前片段字幕',clip.caption||'')
      caption.style.flex='2'
      caption.oninput=()=>cap.textContent=caption.value
      button(bar,'保存字幕',()=>commit('caption',{text:caption.value}))
      let controller
      cleanup.push(()=>controller?.abort())
      const play=async encode=>{
        if(controller)return
        if(caption.value!==(clip.caption||''))throw Error('请先保存字幕')
        controller=new AbortController()
        const signal=controller.signal
        v.pause()
        v.hidden=cap.hidden=true
        canvas.hidden=false
        toolsPanel.inert=f.inert=head.inert=nav.inert=true
        preview.hidden=exportButton.hidden=false
        preview.disabled=exportButton.disabled=true
        stop.hidden=false
        output.querySelector('video')?.pause()
        output.replaceChildren()
        try{
          const movie=await renderSequence({clips:s.clips,media,canvas,signal,encode,progress:t=>{
            seek(t)
            stop.textContent=(encode?'取消导出 ':'停止预览 ')+Math.round(t/duration*100)+'%'
          }})
          if(movie && current===epoch){
            const name='潮汐成片-'+Date.now()+(movie.type==='video/mp4'?'.mp4':'.webm')
            const url=URL.createObjectURL(movie)
            cleanup.push(()=>URL.revokeObjectURL(url))
            add(output,'span',name+' · '+(movie.size<1048576?Math.ceil(movie.size/1024)+' KB':(movie.size/1048576).toFixed(1)+' MB'))
            const result=add(output,'video')
            result.controls=true
            result.hidden=true
            result.src=url
            cleanup.push(()=>result.pause())
            button(output,'播放成片',()=>{
              v.pause()
              if(!result.paused){result.pause();result.hidden=true;return}
              result.hidden=false
              return result.play()
            })
            button(output,'保存成片',()=>download(movie,name),true)
          }
        }catch(e){if(!signal.aborted)throw e}
        finally{
          v.hidden=cap.hidden=false
          canvas.hidden=stop.hidden=true
          toolsPanel.inert=f.inert=head.inert=nav.inert=false
          preview.disabled=exportButton.disabled=false
          controller=undefined
          seek(start(i)+v.currentTime-clip.begin)
        }
      }
      const preview=button(transport,'连续预览',()=>play(false))
      actions.set('连续预览',preview)
      const exportButton=button(transport,'导出成片',()=>play(true),true)
      actions.set('导出成片',exportButton)
      const stop=button(transport,'停止',()=>controller?.abort())
      stop.hidden=true
      const output=row(transport)
      button(f,'导出剪辑清单',()=>download(new Blob([JSON.stringify(s.clips,null,2)]),'timeline.json'))
    }

    if(index===7){
      const split=add(main,'div','','split')
      const left=stack(split)
      add(left,'h2','导入数据')
      const data=field(left,'每行一个类别和数值，例如 广州,120',s.rows.map(a=>a.join(',')).join('\n'),'textarea')
      picker(left,'.csv,.tsv,text/csv,text/tab-separated-values',async file=>{
        if(file.size>512000)throw Error('请选择小于 500 KB 的两列表格')
        const lines=(await file.text()).trim().split(/\r?\n/u)
        const [first,second]=lines.map(line=>line.split(/[,，\t]/u))
        if(first.length===2 && second?.length===2 && !Number.isFinite(+first[1]) && Number.isFinite(+second[1]))lines.shift()
        data.value=lines.join('\n')
      })
      button(left,'更新看板',()=>{
        const rows=data.value.trim().split(/\n/).map(line=>{
          const [name,val,...rest]=line.trim().split(/[,，\t]/)
          if(!name.trim()||!val?.trim()||!Number.isFinite(+val)||rest.length)throw Error('请使用两列数据：名称，数值')
          return [name,+val]
        })
        if(rows.length>2000)throw Error('请先将数据汇总至 2000 行以内')
        return update({rows})
      },true)
      const right=stack(split)
      if(!s.rows.length)return empty(right,'粘贴表格中的两列数据，查看汇总与排名')
      const search=field(right,'筛选类别')
      const order=add(right,'select')
      order.setAttribute('aria-label','排列方式')
      for(const label of ['从高到低','从低到高','保持原顺序'])add(order,'option',label)
      order.onchange=()=>search.oninput()
      const chart=add(right,'article')
      search.oninput=()=>{
        chart.replaceChildren()
        const rows=s.rows.filter(([label])=>label.includes(search.value)).sort((a,b)=>[b[1]-a[1],a[1]-b[1],0][order.selectedIndex])
        if(!rows.length)return empty(chart,'没有匹配的数据')
        const max=rows.reduce((n,a)=>Math.max(n,Math.abs(a[1])),0)||1
        add(chart,'small','合计  /  '+rows.length+' 项')
        add(chart,'h1',rows.reduce((n,a)=>n+a[1],0).toLocaleString())
        const metrics=row(chart)
        const total=rows.reduce((n,a)=>n+a[1],0)
        add(metrics,'small','均值 '+(total/rows.length).toLocaleString())
        const top=rows.reduce((a,b)=>a[1]>b[1]?a:b)
        add(metrics,'small','最高项 '+top[0]+' · '+top[1].toLocaleString())
        for(const [label,n] of rows){
          const line=row(chart)
          add(line,'span',label).style.marginRight='auto'
          add(line,'strong',n.toLocaleString())
          const bar=add(chart,'div','','bar')
          bar.style.width=Math.abs(n)/max*100+'%'
          if(n<0)bar.style.background='#bf805f'
        }
      }
      search.oninput()
    }
if(index===8){
      const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
      const today=iso(new Date())
      const f=row(main)
      const text=field(f,'安排一件事')
      const date=field(f,'日期')
      date.type='date'
      date.value=calendarDay||today
      button(f,'添加任务',()=>{
        if(!text.value.trim()||!date.value)throw Error('请填入任务与日期')
        calendarDay=date.value
        return update({tasks:[...s.tasks,{title:text.value.trim(),date:date.value,done:false}]})
      },true)
      const split=add(main,'div','','agenda')
      const month=add(split,'div')
      const dayList=add(split,'article')
      const display=()=>{
        month.replaceChildren()
        dayList.replaceChildren()
        const chosen=date.value||today
        const [yr,mo]=chosen.split('-').map(Number)
        const first=new Date(yr,mo-1,1)
        const offset=(first.getDay()+6)%7
        const heading=row(month)
        add(heading,'h2',yr+' 年 '+mo+' 月').style.marginRight='auto'
        const goto=key=>{
          date.value=calendarDay=key
          display()
        }
        button(heading,'‹',()=>goto(iso(new Date(yr,mo-2,1)))).setAttribute('aria-label','上个月')
        button(heading,'今天',()=>goto(today))
        button(heading,'›',()=>goto(iso(new Date(yr,mo,1)))).setAttribute('aria-label','下个月')
        const grid=add(month,'div','','month')
        for(const weekday of '一二三四五六日')add(grid,'small',weekday)
        for(let day=1-offset;day<=42-offset;day++){
          const currentDay=new Date(yr,mo-1,day)
          const key=iso(currentDay)
          const items=s.tasks.filter(task=>task.date===key)
          const cell=button(grid,'',()=>goto(key))
          cell.setAttribute('aria-label',key+'，'+items.length+' 项')
          cell.classList.toggle('outside',currentDay.getMonth()!==mo-1)
          cell.classList.toggle('today',key===today)
          cell.classList.toggle('picked',key===chosen)
          add(cell,'span',String(currentDay.getDate()))
          if(items.length){
            const remaining=items.filter(task=>!task.done).length
            add(cell,'small',remaining?remaining+' 项':'已完成')
          }
        }
        const items=s.tasks.filter(t=>t.date===chosen)
        add(dayList,'small',chosen)
        add(dayList,'h2',items.length?'已完成 '+items.filter(t=>t.done).length+' / '+items.length:'当天没有安排')
        s.tasks.forEach((t,i)=>{
          if(t.date!==chosen)return
          const line=row(dayList)
          button(line,t.done?'✓':'○',()=>{t.done=!t.done;return update({tasks:s.tasks})}).setAttribute('aria-label',t.done?'标为待办':'完成任务')
          add(line,t.done?'s':'span',t.title).style.flex='1'
          const details=add(dayList,'details')
          add(details,'summary','编辑或改期')
          const edit=field(details,'任务名称',t.title)
          const when=field(details,'改期',t.date)
          when.type='date'
          button(details,'保存',()=>{
            if(!edit.value.trim()||!when.value)throw Error('请填写任务和日期')
            calendarDay=when.value
            s.tasks[i]={...t,title:edit.value.trim(),date:when.value}
            return update({tasks:s.tasks})
          })
          button(details,'移除',()=>update({tasks:s.tasks.filter((_,j)=>i!==j)}))
        })
      }
      date.onchange=()=>{calendarDay=date.value;display()}
      display()
    }
    if(index===9){
      const f=row(main)
      const place=field(f,'地点名称')
      const coords=field(f,'纬度,经度')
      button(f,'添加途经点',()=>{
        const parts=coords.value.split(/[,，]/)
        const [lat,lon]=parts.map(Number)
        if(!place.value.trim()||parts.length!==2||parts.some(p=>!p.trim())||!(Math.abs(lat)<=90&&Math.abs(lon)<=180))throw Error('请填写地点及有效的纬度、经度')
        return update({places:[...s.places,{name:place.value,lat,lon}]})
      },true)
      const split=add(main,'div','','split')
      const list=stack(split)
      if(!s.places.length)return empty(main,'添加坐标后按顺序绘制行程')
      const map=add(split,'article')
      add(map,'small','行程示意 · 按地点顺序连线')
      const canvas=add(map,'canvas')
      canvas.width=1000;canvas.height=740
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#f5f7f3';ctx.fillRect(0,0,1000,740)
      const xs=s.places.map(a=>a.lon),ys=s.places.map(a=>a.lat)
      const mid=a=>(Math.min(...a)+Math.max(...a))/2
      const scale=Math.min(840/Math.max(.001,Math.max(...xs)-Math.min(...xs)),600/Math.max(.001,Math.max(...ys)-Math.min(...ys)))
      const points=s.places.map(p=>[500+(p.lon-mid(xs))*scale,370-(p.lat-mid(ys))*scale])
      ctx.strokeStyle='#658572';ctx.lineWidth=5;ctx.beginPath()
      points.forEach(([x,y])=>ctx.lineTo(x,y));ctx.stroke()
      s.places.forEach((p,i)=>{
        const card=add(list,'article')
        link(card,(i+1)+'  '+p.name+' ↗','https://www.openstreetmap.org/?mlat='+p.lat+'&mlon='+p.lon)
        const actions=row(card)
        if(i)button(actions,'上移',()=>{
          s.places.splice(i-1,0,...s.places.splice(i,1))
          return update({places:s.places})
        })
        button(actions,'移除',()=>update({places:s.places.filter((_,j)=>j!==i)}))
        const [x,y]=points[i]
        ctx.beginPath();ctx.arc(x,y,29,0,Math.PI*2);ctx.fillStyle='#335a45';ctx.fill()
        ctx.font='bold 28px sans-serif';ctx.textAlign='center';ctx.fillStyle='white';ctx.fillText(i+1,x,y+10)
      })
      link(map,'在地图中查看路线 ↗','https://www.google.com/maps/dir/'+s.places.map(p=>p.lat+','+p.lon).join('/'))
    }
  }
  return {route,open,dispose(){leave();root.host.remove();trigger.remove()}}
}
