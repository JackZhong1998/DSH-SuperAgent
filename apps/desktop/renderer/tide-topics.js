// The same page renders in the user's shadow root and in the scriptless review window.
const styles = `
.library{container-type:inline-size;max-width:1180px;margin:auto;color:#20231f;font:14px/1.55 -apple-system,"PingFang SC",sans-serif;overflow-wrap:anywhere}
.library *{box-sizing:border-box}
.library :is(button,select,input,textarea){font:inherit;color:inherit;background:white;border:1px solid #dedfdb;border-radius:9px;padding:8px 13px;min-width:0}
.library :is(button,select){cursor:pointer;font-weight:500}
.library button:hover,.library select:hover{background:#f4f5f2}
.library :focus-visible{outline:2px solid #367560;outline-offset:2px}
.library button.primary{background:#20241f;border-color:#20241f;color:white}
.library button.primary:hover{background:#38463d}
.library .bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.library h1{font-size:24px;line-height:32px;letter-spacing:-.03em;margin:0}
.library .push{margin-left:auto}
.library .sub{color:#676d64;margin-top:5px}
.library .tools{margin:24px 0 18px;border-bottom:1px solid #e5e7e2;gap:20px}
.library .tools button{padding:0 0 12px;border:0;border-radius:0;color:#666b64;background:none;border-bottom:2px solid transparent}
.library .tools button[aria-pressed=true]{color:#181c17;border-color:currentColor;font-weight:600}
.library .count{font-size:12px;font-variant-numeric:tabular-nums;background:#f1f2ef;border-radius:5px;margin-left:6px;padding:2px 6px}
.library .tools select{margin:0 0 10px auto;border:0;padding:3px 0;color:#545952}
.library .cards{display:grid;gap:18px;grid-template-columns:repeat(3,minmax(0,1fr))}
.library article{display:flex;flex-direction:column;position:relative;border-radius:16px;border:1px solid #e5e5df;box-shadow:0 2px 5px #212c1f05;overflow:hidden;background:white}
.library article:hover,.library article[data-located]{border-color:#9aafa2;box-shadow:0 4px 15px #192e220d}
.library .art{height:clamp(86px,10cqw,118px);position:relative}
.library .art svg{display:block;width:100%;height:100%}
.library .tag{position:absolute;left:14px;top:14px;border-radius:6px;padding:4px 9px;font-size:12px;font-weight:600;background:#ffffffdc}
.library .save{position:absolute;right:12px;top:12px;background:#fffffff0;border:0;border-radius:50%;width:32px;height:32px;display:grid;place-content:center;padding:0}
.library .save[aria-pressed=true]{color:#155740}
.library .body{padding:16px 17px;flex:1}
.library .title{font-size:17px;line-height:1.45;font-weight:600;padding:0;text-align:left;border:none;border-radius:0;background:transparent}
.library .title:after{content:"";position:absolute;inset:0}
.library .save,.library footer{z-index:1}
.library .body p{margin:7px 0 0;color:#626860;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.library footer{margin:0 17px;border-top:1px solid #efefeb;padding:12px 0;font-size:12px;color:#656b63}
.library footer select{border:none;padding:3px 0;background:transparent;color:#455449}
.library footer button{border:none;padding:3px 0;font-size:13px;color:#222}
.library .editor{max-width:760px;margin:auto}
.library summary{cursor:pointer;font-weight:550;margin:14px 0}.library details button{margin:10px 10px 12px 0}.library [hidden]{display:none!important}
.library label{display:block;margin:16px 0 5px;font-weight:500}
.library .editor :is(input,textarea){display:block;width:100%;margin-top:6px;font-weight:400}
.library textarea{resize:vertical;line-height:1.75;font-size:16px}
.library .empty{padding:54px 0;text-align:center;grid-column:1/-1}
.library .warning{color:#923c1a}
@container(max-width:890px){.library .cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}}
@container(max-width:590px){.library .cards{grid-template-columns:1fr}.library .tools{gap:12px}.library .search{width:100%;order:3}.library .primary{margin-left:auto}.library .art{height:104px}}
`

// Decorative prints only. No model-generated markup, URLs or event attributes.
const prints = [
  ['#e4eee3','#96b39c','#2d6356','<circle cx="260" cy="36" r="25" fill="#fff6d5"/><path d="M0 99Q56 34 126 72T262 77L360 33V120H0Z"/><path fill="currentColor" d="M0 82Q89 134 201 80T360 74V120H0Z"/>'],
  ['#f8e7d7','#e89670','#aa4b36','<circle cx="258" cy="100" r="94"/><circle cx="258" cy="100" r="68" fill="#ffdfbb"/><circle cx="258" cy="100" r="42" fill="currentColor"/><path fill="#cd6d4e" d="M0 120L172 55V120Z"/>'],
  ['#eeebf7','#b1a6d8','#61578c','<path d="M0 94L211 38V120H0ZM250 120V0L360 30V120Z"/><path fill="currentColor" d="M96 120L250 50V120Z"/><path fill="#faf6ff" d="M176 120V81H197V69H218V57H239V45H260V120Z"/>'],
  ['#f6efcf','#e5b845','#936528','<circle cx="239" cy="54" r="47"/><path fill="currentColor" d="M0 120Q65 33 160 91T360 48V120Z"/><path d="M45 120Q159 52 360 111V120Z"/>'],
  ['#e0eeef','#87b3bd','#375966','<path d="M0 120V61Q63 128 171 60T360 50V120Z"/><path fill="currentColor" d="M0 120Q93 33 194 85T360 55V120Z"/><path fill="#faf9ef" d="M210 56L260 13L238 64Z"/>'],
  ['#f6e5e6','#da969d','#873f59','<g transform="translate(248 85)"><ellipse rx="124" ry="23" transform="rotate(-35)"/><ellipse rx="112" ry="23" transform="rotate(35)"/><ellipse rx="23" ry="98"/><circle r="30" fill="currentColor"/></g>'],
]
function create(parent, tag, text, cls) {
  const el = parent.ownerDocument.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function button(parent, text, click, cls) {
  const el = create(parent,'button',text,cls)
  el.type = 'button'
  el.onclick = click
  return el
}
const stages = ['待筛选','已入选','已发布']
function dropdown(parent, label, values, value, change) {
  const el = create(parent,'select')
  el.setAttribute('aria-label',label)
  for (const option of values) create(el,'option',option).value = option
  el.value = value
  el.onchange = () => change(el.value)
  return el
}
const duration = text => Math.ceil(Array.from(text.replace(/\s/gu,'')).length / 4)
export function topicLibrary(document, result, callbacks) {
  const root = document.createElement('section')
  root.className = 'library'
  const key = callbacks.storageId && 'tide.topics.v1.' + callbacks.storageId
  const initial = result.blocks.filter(b => b.type === 'topic').map(b => ({
    heading:b.heading, body:b.body || '', category:b.category || '未分类', script:b.script, stage:stages[0], saved:false,
  }))
  let rows = initial, tab = '全部', category = '全部分类', query = ''
  const warning = create(root,'div','','warning')
  warning.setAttribute('role','status')
  const page = create(root,'div')
  if (key) {
    try {
      const data = JSON.parse(document.defaultView.localStorage.getItem(key))
      if (Array.isArray(data) && data.length && data.every(r => stages.includes(r?.stage) &&
        ['heading','body','category','script'].every(k => typeof r[k] === 'string'))) rows = data
    } catch { warning.textContent = '本地草稿暂时无法读取' }
  }
  function persist() {
    if (!key) return
    try {
      document.defaultView.localStorage.setItem(key,JSON.stringify(rows))
      warning.textContent = ''
    } catch { warning.textContent = '未能保存到本机，请先复制稿件再离开。' }
  }
  function editor(row) {
    page.replaceChildren()
    const form = create(page,'form','','editor')
    const top = create(form,'div','','bar')
    button(top,rows.includes(row)?'← 选题库':'取消新建',() => library(row))
    const info = create(top,'span','','push sub')
    const fresh = !rows.includes(row)
    function field(label, name, lines, limit) {
      const el = create(create(form,'label',label),lines ? 'textarea' : 'input')
      if (lines) el.rows = lines
      el.maxLength = limit
      el.value = row[name]
      el.oninput = () => {
        row[name] = el.value
        if (!fresh) persist()
        update()
      }
      return el
    }
    const heading = field('选题标题','heading',0,180)
    field('分类','category',0,12)
    field('切入角度','body',2,4000)
    const script = field('口播稿','script',8,8000)
    if (callbacks.run) {
      const panel=create(form,'details')
      create(panel,'summary','AI 改稿')
      const feedback=create(panel,'textarea')
      feedback.setAttribute('aria-label','改稿意见')
      feedback.placeholder='例如，把开头改成一个问题，保留原来的例子'
      feedback.rows=2
      feedback.maxLength=800
      const request=button(panel,'生成新稿',async()=>{
        const original=script.value
        if (!original.trim() || !heading.value.trim() || !feedback.value.trim()) {
          status.textContent='请填写标题、口播稿和改稿意见'
          return
        }
        request.disabled=feedback.readOnly=true
        preview.hidden=true
        status.textContent='正在改稿…'
        try {
          const result=await callbacks.run({operation:'rewrite',title:heading.value,script:original,feedback:feedback.value})
          if (!page.contains(form)) return
          status.textContent=''
          proposal.value=result.text
          preview.hidden=false
          adopt.onclick=()=>{
            if (script.value!==original) {
              status.textContent='原稿已有修改，请重新生成。'
              return
            }
            script.value=proposal.value
            script.oninput()
            preview.hidden=true
            panel.open=false
          }
        } catch {status.textContent='改稿未完成，原稿已保留。'}
        finally {request.disabled=feedback.readOnly=false}
      },'primary')
      const status=create(panel,'span','','sub')
      status.setAttribute('role','status')
      const preview=create(panel,'div')
      preview.hidden=true
      const proposal=create(create(preview,'label','新稿预览'),'textarea')
      proposal.rows=6
      proposal.readOnly=true
      const adopt=button(preview,'采用新稿',()=>{},'primary')
      button(preview,'保留原稿',()=>{preview.hidden=true})
    }
    const bar = create(form,'div','','bar')
    dropdown(bar,'创作进度',stages,row.stage,value => { row.stage=value; if (!fresh) persist() })
    const save = button(bar,fresh?'添加到选题库':'完成编辑',() => {
      if (fresh) rows.push(row)
      persist()
      tab='全部'; query=''; category='全部分类'
      library(row)
    },'push')
    const record = button(bar,'用这篇稿子录制',() => {
      if (fresh) rows.push(row)
      row.script=script.value
      persist()
      callbacks.use?.(script.value)
    },'primary')
    function update() {
      info.textContent = '预计口播 ' + duration(script.value) + ' 秒'
      save.disabled = !heading.value.trim()
      record.disabled = save.disabled || !script.value.trim()
    }
    form.onsubmit = e => { e.preventDefault(); save.click() }
    update()
    if (key && !fresh) create(form,'div','编辑保存在本机，不改变原始交付版本。','sub')
    top.scrollIntoView?.({block:'nearest'})
    heading.focus({preventScroll:true})
  }
  function library(focus) {
    page.replaceChildren()
    const header=create(page,'div','','bar')
    create(header,'h1','选题库')
    const search=create(header,'input','','push search')
    search.type='search'
    search.placeholder='搜索选题、角度或稿件'
    search.setAttribute('aria-label','搜索选题')
    search.value=query
    button(header,'＋ 新建选题',()=>editor({heading:'',body:'',category:'',script:'',stage:stages[0],saved:false}),'primary')
    if (result.title !== '选题库') create(page,'div',result.title,'sub')
    const tools=create(page,'div','','bar tools')
    const tabs=['全部','收藏',...stages]
    const matches=(r,t)=> t==='全部' || (t==='收藏' ? r.saved : r.stage===t)
    const buttons=tabs.map(t=>{
      const el=button(tools,t,()=>{tab=t; draw()})
      return {t,el,count:create(el,'span','','count')}
    })
    const categories=[...new Set(rows.map(r=>r.category || '未分类'))]
    if (!categories.includes(category)) category='全部分类'
    if (categories.length>1) dropdown(tools,'筛选分类',['全部分类',...categories],category,v=>{category=v;draw()})
    const cards=create(page,'div','','cards')
    search.oninput=()=>{query=search.value;draw()}
    function draw() {
      const filtered=rows.filter(r=>(category==='全部分类'||(r.category||'未分类')===category) &&
        [r.heading,r.category,r.body,r.script].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
      for (const {t,el,count} of buttons) {
        el.setAttribute('aria-pressed',String(tab===t))
        count.textContent=filtered.filter(r=>matches(r,t)).length
      }
      cards.replaceChildren()
      for (const row of filtered.filter(r=>matches(r,tab))) {
        const index=rows.indexOf(row)
        const card=create(cards,'article')
        card.dataset.index=index
        const art=create(card,'div','','art')
        const [bg,fill,ink,paths]=prints[index%prints.length]
        art.style.background=bg
        art.innerHTML='<svg aria-hidden="true" viewBox="0 0 360 120" preserveAspectRatio="xMidYMid slice" color="'+ink+'" fill="'+fill+'">'+paths+'</svg>'
        create(art,'span',row.category || '未分类','tag')
        const save=button(art,'',()=>{row.saved=!row.saved;persist();draw();cards.querySelector('[data-index="'+index+'"] .save')?.focus({preventScroll:true})},'save')
        save.setAttribute('aria-label','收藏第 '+(index+1)+' 条选题')
        save.setAttribute('aria-pressed',String(row.saved))
        save.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="'+(row.saved?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 4Q6 3 7 3H17Q18 3 18 4V21L12 17L6 21Z"/></svg>'
        const body=create(card,'div','','body')
        button(body,row.heading || '未命名选题',()=>editor(row),'title')
        create(body,'p',(row.body || row.script).slice(0,180))
        const foot=create(card,'footer','','bar')
        dropdown(foot,'第 '+(index+1)+' 条选题进度',stages,row.stage,v=>{row.stage=v;persist();draw()})
        create(foot,'span',row.script?'约 '+duration(row.script)+' 秒':'待写稿')
        button(foot,'看稿 →',()=>editor(row),'push')
      }
      if (!cards.childElementCount) {
        const empty=create(cards,'div','','empty')
        create(empty,'p','没有符合条件的选题')
        button(empty,'查看全部',()=>{tab='全部';category='全部分类';query='';library()})
      }
    }
    draw()
    if (focus) cards.querySelector('[data-index="'+rows.indexOf(focus)+'"] .title')?.focus()
  }
  library()
  return { root, styles, markup:'<style>body{background:white;margin:26px}'+styles+'</style>'+root.outerHTML }
}
