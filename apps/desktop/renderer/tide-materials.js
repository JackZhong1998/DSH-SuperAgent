/** Keep local references in the project, with speech offsets independent of delayed ASR. */
function reference(text) {
  const value = text.trim()
  if (/^[^\r\n]+$/u.test(value) && /^(?:\/|[a-z]:[\\/])/iu.test(value)) return {path:value}
  try {
    const url = new URL(value)
    if (/\s/u.test(value)) return
    if (url.protocol === 'file:' && !url.host) return {path:decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:)/iu,'')}
    if (['https:','http:'].includes(url.protocol)) return {url:url.href,name:url.hostname + (url.pathname==='/'?'':url.pathname),kind:'链接'}
  } catch { /* Plain text remains editable. */ }
}

function label(item) {
  return item.kind+' · '+item.name
}

export function showMaterials(parent, items, summary, edit) {
  if (!items?.length) return
  const d=parent.ownerDocument
  const details=d.createElement('details')
  details.className='tide-references'
  const title=d.createElement('summary')
  title.textContent=summary ?? '素材与补充 · '+items.length
  details.append(title)
  for (const item of items) {
    const row=d.createElement('div')
    const seconds=Math.floor(item.ms/1000)
    row.textContent=(Number.isFinite(seconds)?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+'　':'')+
      label(item)+(item.role?' · '+item.role:'')
    row.title=item.path || item.url || item.name
    if(edit) {
      const select=d.createElement('select')
      select.setAttribute('aria-label','更改用途 '+item.name)
      for(const role of new Set([item.role || '未指定用途','原始素材','风格参考','背景音乐','补充资料','移除关联'])) {
        const option=d.createElement('option')
        option.textContent=role
        select.append(option)
      }
      select.onchange=()=>edit(item,select.value)
      row.append(select)
    }
    details.append(row)
  }
  parent.append(details)
}

export class TideMaterials {
  constructor(c) {
    const d=c.document, view=d.defaultView
    const form=d.getElementById('tide-composer')
    const field=d.getElementById('tide-draft')
    const list=d.getElementById('tide-files')
    const send=d.getElementById('tide-send')
    const attached=d.getElementById('tide-attached')
    const pick=d.getElementById('tide-pick-file')
    const picker=view.__DSH_TIDE_ITEMS_PICKER__
    const status=d.getElementById('tide-compose-status')
    const events=new view.AbortController()
    const on=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal})
    const previews=new WeakMap()
    let dragging
    const drafts=new Map()
    const project=()=>c.desk?.project ?? 'inbox'
    const draft=()=>{
      if (!drafts.has(project())) drafts.set(project(),{materials:[],text:''})
      return drafts.get(project())
    }
    const current=()=>c.run && !c.run.finishing ? c.run : draft()
    const sent=new WeakSet()
    let errorTimer, pending=0, saving=false, inspect=false
    const tell=text=>{
      view.clearTimeout(errorTimer)
      status.textContent=text
      status.hidden=!text
      if(text) errorTimer=view.setTimeout(()=>tell(''),4000)
    }
    const sync=()=>{
      draft().text=field.value
      const items=current().materials
      const unsent=items.some(item=>!sent.has(item))
      form.toggleAttribute('data-filled',!!field.value || !list.hidden)
      form.toggleAttribute('aria-busy',saving || !!pending)
      send.disabled=saving || !!pending || (!field.value.trim() && !unsent) || !!(c.run?.finishing && !c.run.done)
      field.rows=Math.min(2,field.value.split('\n').length)
    }
    const render=()=>{
      const owner=current()
      const confirmed=owner.materials.filter(x=>sent.has(x))
      attached.hidden=!confirmed.length
      attached.textContent='↳ '+confirmed.length
      attached.title=(owner===c.run?'本次输入':'下次输入')+' · '+confirmed.map(x=>x.name).join('、')
      attached.setAttribute('aria-label',attached.title)
      attached.setAttribute('aria-expanded',String(inspect))
      const shown=owner.materials.filter(x=>inspect || !sent.has(x))
      list.replaceChildren()
      list.hidden=!shown.length
      for (const item of shown) {
        const li=d.createElement('li')
        if (item.kind!=='文字' && c.desk?.jobs.length) {
          li.draggable=true
          li.title='拖到右侧任务可直接关联'
          li.ondragstart=event=>{
            dragging=item
            event.dataTransfer.setData('application/x-tide-reference','reference')
            event.dataTransfer.effectAllowed='copy'
          }
        }
        const text=d.createElement('span')
        text.textContent=label(item)
        text.title=item.path || item.url || item.name
        const remove=d.createElement('button')
        remove.type='button'
        remove.textContent='×'
        remove.setAttribute('aria-label','移除 '+item.name)
        remove.onclick=()=>{
          if(saving) return
          owner.materials=owner.materials.filter(x=>x!==item)
          if(owner===c.run && (owner.text || owner.materials.some(x=>x.kind==='文字'))) void c.refresh(owner,true)
          if(!owner.materials.length) inspect=false
          tell('')
          render()
        }
        if (previews.has(item)) {
          const image=d.createElement('img')
          image.width=image.height=28
          image.alt=''
          image.src=previews.get(item)
          li.append(image)
        }
        li.append(text,remove)
        list.append(li)
      }
      const open=c.references.firstChild?.open
      c.references.replaceChildren()
      showMaterials(c.references,c.run?.materials)
      if(open && c.references.firstChild) c.references.firstChild.open=true
      sync()
    }
    on(attached,'click',()=>{inspect=!inspect;render();attached.blur()})
    this.render=render
    this.switchProject=()=>{ field.value=draft().text; tell(''); render() }
    this.begin=run=>{
      run.materials=draft().materials.splice(0)
      inspect=false
      tell('')
      render()
    }
    this.end=()=>{ inspect=false; tell(''); render() }
    const resolve=async value=>{
      if (value.url || value.kind==='文字') return value
      const file=value.file
      const path=value.path || (file && view.__DSH_HOST_PATHS__?.pathFor(file))
      let result
      if (path) result=picker?.resolve?await picker.resolve(path):{path,directory:value.directory}
      else if (file?.type.startsWith('image/') && file.size<=24*1024*1024 && picker?.resolve)
        result=await picker.resolve(new Uint8Array(await file.arrayBuffer()))
      else throw new Error('missing_path')
      const name=path?result.path.split(/[\\/]/u).filter(Boolean).at(-1) || path:'剪贴板图片.png'
      const kind=result.directory?'文件夹':/\.(mp4|m4v|mov|webm|mkv|avi)$/iu.test(name)?'视频':
        /\.(png|gif|jpe?g|webp|heic)$/iu.test(name)?'图片':/\.(wav|mp3|m4a|aac)$/iu.test(name)?'音频':'文件'
      const item={path:result.path,name,kind}
      if(result.thumbnail) previews.set(item,result.thumbnail)
      return item
    }
    const add=async (values,target)=>{
      const owner=current(), id=project(), ms=owner.audioMs ?? 0, offset=owner===c.run?owner.text.length:0
      pending++; sync(); tell('')
      try {
        const input=await values
        if (!input.length) { tell('');return }
        const results=[]
        for(let i=0;i<Math.min(64,input.length);i+=4) {
          if(events.signal.aborted) return
          results.push(...await Promise.allSettled(input.slice(i,i+4).map(resolve)))
        }
        if (events.signal.aborted) return
        const entries=results.filter(r=>r.status==='fulfilled').map(r=>Object.assign(r.value,{ms,offset}))
        const failed=input.length-entries.length
        if (!entries.length) throw new Error('unreadable')
        if (target) {
          await c.desk.api('materials',{project:id,id:target,materials:entries})
          await c.desk.sync()
          if(failed) tell(failed+' 项未添加')
          return
        }
        if (owner!==current() || project()!==id) {
          tell('输入已切换，素材未加入，请重新添加')
          return
        }
        let count=0, skipped=0
        for(const item of entries) {
          if (owner.materials.length>=64) {skipped++;continue}
          if (item.kind!=='文字' && owner.materials.some(x=>(x.path||x.url)===(item.path||item.url))) continue
          if(item.kind==='文字') sent.add(item)
          owner.materials.push(item);count++
        }
        if(owner===c.run) owner.materials.sort((a,b)=>a.ms-b.ms)
        render()
        if (owner===c.run && count && (owner.text || entries.some(x=>x.kind==='文字'))) void c.refresh(owner,true)
        if(failed || skipped) tell((failed+skipped)+' 项未添加')
        return count>0
      } catch { tell('未能添加，请检查路径、读取权限或重新选择文件'); return false }
      finally { pending--;sync() }
    }
    function available() {
      return !saving && !c.home.hidden && !c.home.hasAttribute('data-archive') && !d.querySelector('dialog[open]') && !d.body.hasAttribute('data-tide-settings-open')
    }
    const files=data=>{
      const picked=Array.from(data.files??[],file=>({file}))
      if(picked.length) return picked
      return Array.from(data.items??[]).filter(item=>item.kind==='file').map(item=>({
        file:item.getAsFile(),directory:item.webkitGetAsEntry?.()?.isDirectory
      }))
    }
    on(d,'paste',event=>{
      const data=event.clipboardData
      if (!available() || !data || event.defaultPrevented) return
      const active=event.composedPath()[0]
      if (active!==field && (active.isContentEditable || active.closest?.('input,textarea,select,[contenteditable]'))) return
      const items=files(data), text=data.getData('text/plain') || data.getData('text/uri-list')
      if (!items.length && (active===field || !text)) return
      event.preventDefault()
      const ref=reference(text)
      if (items.length || ref) void add(items.length?items:[ref])
      else { field.focus();field.setRangeText(text,field.selectionStart,field.selectionEnd,'end');sync() }
    })
    function clear() {
      delete c.home.dataset.drop
      c.home.querySelector('.drop-target')?.classList.remove('drop-target')
    }
    for (const type of ['dragenter','dragover','drop']) on(d,type,event=>{
      const data=event.dataTransfer
      if(!available() || !data || !Array.from(data.types).some(t=>['Files','text/uri-list','text/plain','application/x-tide-reference'].includes(t))) return
      if(event.target!==field && event.target.closest?.('textarea,input,[contenteditable]')) return
      event.preventDefault()
      const row=event.target.closest?.('[data-job]')
      clear()
      if(dragging && data.types.includes('application/x-tide-reference')) {
        if(!row) return
        if(type==='drop') {
          void add([{...dragging}],row.dataset.job)
          dragging=undefined
          return
        }
      }
      if(type==='drop') {
        const items=files(data), text=data.getData('text/plain') || data.getData('text/uri-list')
        const ref=reference(text)
        if(items.length || ref) void add(items.length?items:[ref],row?.dataset.job)
        else { field.value+=text;field.focus();sync() }
      } else {
        data.dropEffect='copy'
        row?.classList.add('drop-target')
        c.home.dataset.drop=row?'松开加入「'+row.querySelector('.desk-job').textContent+'」':current()===c.run?'松开加入本次输入':'松开加入草稿'
      }
    })
    on(d,'dragleave',event=>{ if(!event.relatedTarget) clear() })
    on(view,'blur',clear)
    on(d,'dragend',()=>{ dragging=undefined; clear() })
    on(field,'input',sync)
    on(field,'keydown',event=>{
      if(event.key==='Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        if(!event.repeat && !send.disabled) form.requestSubmit()
      }
    })
    on(pick,'click',()=>{pick.blur();void add(picker.pick())})
    pick.disabled=!picker
    on(form,'submit',async event=>{
      event.preventDefault()
      if(send.disabled) return
      const original=field.value, owner=current(), id=project()
      let text=original.trim()
      const ref=reference(text)
      if(ref) {
        if(!await add([ref]) || owner!==current() || field.value!==original) return
        text=''
      }
      if(owner===c.run && text) {
        if(!await add([{kind:'文字',name:text}]) || owner!==current()) return
        owner.materials.forEach(item=>sent.add(item))
        if(field.value===original) field.value=''
        inspect=false
        render()
        field.blur()
        return
      }
      const items=owner.materials.slice()
      if(!text && !items.length) return
      saving=true;field.readOnly=true;pick.disabled=true;sync()
      try {
        if(owner===c.run) {
          await owner.ready
          if(owner!==current() || !owner.id) return
          await c.request('materials',{id:owner.id,materials:items},owner.abort.signal)
        } else {
          const value=await c.request('input',{project:id,text,materials:items})
          if(events.signal.aborted || current()!==owner || project()!==id) return
          if(text) {
            field.value=''
            c.start({typed:{id:value.id,text}})
            return
          }
        }
        if(owner!==current()) return
        items.forEach(item=>sent.add(item))
        inspect=false
        field.value=''
        render()
      } catch {
        if(owner===current()) tell('发送失败，请重试')
      } finally {
        saving=false;field.readOnly=false;pick.disabled=!picker;sync()
        if(!field.value) field.blur()
        send.blur()
      }
    })
    field.maxLength=48000
    const observer=view.ResizeObserver && new view.ResizeObserver(()=>{
      c.home.style.setProperty('--composer-height',form.offsetHeight+'px')
    })
    observer?.observe(form)
    form.hidden=false
    render()
    this.dispose=()=>{observer?.disconnect();events.abort();view.clearTimeout(errorTimer);clear()}
  }
}
