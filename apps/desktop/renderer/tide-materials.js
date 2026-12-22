// References and unsent drafts belong to the conversation that received them.
export function composer(c,on) {
  const d=c.document, picker=c.view.__DSH_TIDE_ITEMS_PICKER__
  const get=id=>d.getElementById('tide-'+id)
  const form=get('composer'), field=get('draft'), list=get('files'), send=get('send'), pick=get('pick-file')
  form.hidden=false
  pick.hidden=!picker
  const sync=()=>{
    c.chat.draft=field.value
    field.rows=1
    form.toggleAttribute('data-filled',!!field.value || !list.hidden)
    send.disabled=(!c.meeting && !!c.chat.sending) || (!field.value.trim() && !c.chat.files?.length)
  }
  function restore() {
    field.value=c.chat.draft ?? ''
    list.replaceChildren()
    for (const path of c.chat.files ?? []) {
      const row=d.createElement('li'), name=d.createElement('span'), remove=d.createElement('button')
      name.textContent=path.split('/').pop() || path
      name.title=path
      remove.type='button'
      remove.textContent='×'
      remove.onclick=()=>{c.chat.files=c.chat.files.filter(item=>item!==path); restore()}
      row.append(name,remove)
      list.append(row)
    }
    list.hidden=!list.children.length
    sync()
  }
  async function add(values) {
    const chat=c.chat, topic=chat.topicIndex??0
    try {
      for (const file of await values) {
        let path=file.path ?? c.view.__DSH_HOST_PATHS__?.pathFor(file)
        if (!path && file.type?.startsWith('image/') && file.size<=24*1024*1024)
          path=(await picker.resolve(new Uint8Array(await file.arrayBuffer()))).path
        const owner=topic===(chat.topicIndex??0)?chat:chat.topicDrafts[topic]
        if (path) owner.files=[...new Set([...(owner.files??[]),path])]
      }
      if (chat===c.chat) restore()
    } catch { c.status.textContent='无法添加文件' }
  }
  on(pick,'click',()=>add(picker.pick()))
  on(c.home,'dragover',e=>{if(e.dataTransfer?.files || e.dataTransfer?.types.includes('Files')) e.preventDefault()})
  on(c.home,'drop',e=>{if(e.dataTransfer?.files.length){e.preventDefault();void add([...e.dataTransfer.files])}})
  on(c.home,'paste',e=>{if(e.clipboardData?.files.length){e.preventDefault();void add([...e.clipboardData.files])}})
  on(field,'input',sync)
  on(field,'keydown',e=>{
    if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if(!e.repeat && !send.disabled) form.requestSubmit()
    }
  })
  function withFiles(text,chat) {
    const files=chat.files ?? []
    chat.files=[]
    if (chat===c.chat) restore()
    return [text,...files].join('\n')
  }
  function recover(text,chat) {
    chat.draft=[text,chat.draft].filter(Boolean).join('\n')
    if (chat===c.chat) restore()
  }
  on(form,'submit',async e=>{
    e.preventDefault()
    if (send.disabled) return
    const chat=c.chat
    chat.sending=true
    const text=field.value
    chat.draft=''
    const input=withFiles(text,chat)
    try {await c.submitText(input,chat)}
    catch {recover(input,chat)}
    finally {chat.sending=false; if (chat===c.chat) sync()}
  })
  restore()
  return {restore,recover,withFiles}
}
