function add(parent, tag, text) {
  const node=parent.ownerDocument.createElement(tag)
  if (text) node.textContent=text
  parent.append(node)
  return node
}

export function renderInline(parent, text) {
  if (parent.sourceText===text && parent.textContent) return
  parent.sourceText=text
  parent.replaceChildren()
  if (!text) return
  text.split(/\*\*([^*\n]+)\*\*/g).forEach((part,i)=>{
    if (part) add(parent,i%2?'strong':'span',part)
  })
}

function tree(parent, rows) {
  const root=new Map()
  for (const line of rows) {
    let branch=root
    for (const name of (Array.isArray(line)?line:line.split('>').map(s=>s.trim()).filter(Boolean).slice(0,12))) {
      if (!branch.has(name)) branch.set(name,new Map())
      branch=branch.get(name)
    }
  }
  // Some responses give the root edges first, then paths starting at each child.
  // Only join an unambiguous, complete set of edges. Recorder paths are literal.
  if (!Array.isArray(rows[0]) && root.size>1) {
    const [head, ...branches]=root.keys()
    const children=root.get(head)
    if (children.size===branches.length && branches.every(name=>children.get(name)?.size===0)) {
      for (const name of branches) {
        children.set(name,root.get(name))
        root.delete(name)
      }
    }
  }
  // Elide a repeated recorder label without rewriting the transcript or any leaf.
  if (Array.isArray(rows[0])) {
    for (const [label,items] of root) {
      const group=items.keys().next().value
      if (items.size===1 && items.get(group).size && group.replace(/是$|[：:]$/,'')===label) {
        root.set(label,items.get(group))
      }
    }
  }
  const section=parent.parentElement
  const heading=section.querySelector('h2')
  parent.className='mind'
  const svg=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('aria-hidden','true')
  parent.append(svg)
  // A single shared path prefix already names the topic. Forests use the block title.
  const single=root.size===1 && root.values().next().value.size>0
  const topic=single?root.keys().next().value:heading.textContent
  if (!single) parent.append(heading)
  else heading.hidden=heading.textContent===topic
  const edges=[]
  const colors=['#549889','#977dc0','#c18b51','#7389b0','#bd7986']
  function draw(el,items,from,color) {
    const list=add(el,'ul')
    list.setAttribute('role','list')
    let i=0
    for (const [name,children] of items) {
      const li=add(list,'li')
      const node=add(li,'span',name)
      const tint=color || colors[i++%colors.length]
      if (from) {
        li.style.setProperty('--branch',tint)
        const path=parent.ownerDocument.createElementNS(svg.namespaceURI,'path')
        path.setAttribute('stroke',tint)
        svg.append(path)
        edges.push({from,node,path})
      }
      if (children.size) draw(li,children,node,from?tint:null)
    }
    return list
  }
  const list=draw(parent,root,single?null:heading,null)
  const center=single?list.firstChild.firstChild:heading
  const branches=single?center.nextElementSibling:list
  if (single) list.className='trunk'
  center.className='topic'
  branches.className='branches'
  parent.style.setProperty('--rows',String(Math.ceil(branches.childElementCount/2)))
  parent.classList.toggle('split',branches.childElementCount>1)

  const Resize=parent.ownerDocument.defaultView?.ResizeObserver
  if (!Resize) return
  const observer=new Resize(()=>{
    const available=section.clientWidth-36
    if (available<=0) return
    const scale=Math.max(.62,Math.min(1,available/parent.offsetWidth))
    parent.style.zoom=String(scale)
    const box=parent.getBoundingClientRect()
    if (!box.width) return
    // Measure after wrapping and container queries, in local coordinates even when scrolled.
    const anchors=new Map()
    for (const {from,node} of edges) {
      if (!anchors.has(from)) anchors.set(from,from.getBoundingClientRect())
      anchors.set(node,node.getBoundingClientRect())
    }
    for (const {from,node,path} of edges) {
      const a=anchors.get(from), b=anchors.get(node)
      const right=b.left>=a.right
      const x=(right?a.right:a.left)-box.left
      const y=(a.top+a.height/2)-box.top
      const u=(right?b.left:b.right)-box.left
      const v=(b.top+b.height/2)-box.top
      const mid=(x+u)/2
      const curve=[mid,y,mid,v]
      path.setAttribute('d','M'+x/scale+','+y/scale+' C'+curve.map(n=>n/scale).join(' ')+ ' '+u/scale+' '+v/scale)
    }
  })
  observer.observe(parent)
  observer.observe(section)
  for (const {node} of edges) observer.observe(node)
  section.mapObserver=observer
}

function lineChart(parent,rows) {
  const values=rows.map(row=>Number(row.split('|')[1]))
  const lo=Math.min(...values), range=Math.max(...values)-lo || 1
  const svg=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 400 210')
  const points=values.map((v,i)=>[32+i*336/(rows.length-1),164-(v-lo)*134/range])
  const shape=(tag,attrs,text)=>{
    const node=svg.ownerDocument.createElementNS(svg.namespaceURI,tag)
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
    if (text) node.textContent=text
    svg.append(node)
  }
  shape('polyline',{points:points.join(' '),stroke:'#327968','stroke-width':2,fill:'none'})
  points.forEach(([x,y],i)=>{
    if (i%Math.ceil(rows.length/6)!==0 && i!==rows.length-1) return
    shape('circle',{cx:x,cy:y,r:4,fill:'#327968'})
    shape('text',{x,y:y-10},String(values[i]))
    shape('text',{x,y:190},rows[i].split('|')[0].slice(0,5))
  })
  parent.append(svg)
}

// Use the displayed tree as the source of paths: the renderer can join split edges,
// hide repeated labels and give a forest a synthetic title.
function mapPaths(section) {
  const paths=[]
  function visit(list,prefix) {
    for (const li of list.children) {
      const path=[...prefix,li.firstElementChild.textContent.trim()]
      const children=li.querySelector(':scope > ul')
      if (children?.childElementCount) visit(children,path)
      else paths.push(path)
    }
  }
  visit(section.querySelector('.mind > ul'),[])
  return paths
}

function inlineMarkdown(el) {
  return Array.from(el.childNodes,node=>{
    if (node.nodeType===3) return node.data
    if (node.nodeName==='BR') return el.childNodes.length===1?'':'\n'
    const value=inlineMarkdown(node)
    return node.nodeName==='STRONG' && value?'**'+value+'**':value
  }).join('')
}

function enableEditing(section,board,block) {
  const doc=board.ownerDocument
  const map=block.type==='map'
  const heading=section.querySelector('h2')
  const topic=section.querySelector('.topic')
  const rows=block.body?.split('\n')??[]
  if (block.type==='matrix') rows.splice(0,rows.length,...rows.filter(r=>r.trim()))
  const sequenceRow=['flow','todo'].includes(block.type)
  let current=block
  function rowValue(li) {
    const box=li.querySelector('input')
    const text=Array.from(li.querySelectorAll(':scope > span'),inlineMarkdown).join(' | ')
    if (!box) return text
    box.setAttribute('aria-label',text||'新待办')
    return (box.checked?'[x] ':'[ ] ')+text
  }
  function editable(el,label,index) {
    el.setAttribute('contenteditable','plaintext-only')
    el.setAttribute('role','textbox')
    el.setAttribute('aria-label',label)
    el.spellcheck=false
    const node=map && el!==heading
    if (node) el.title='Enter 新增同级节点 · Tab 新增子节点 · Esc 撤销'
    el.onpaste=e=>{
      if (!(node || el===heading || el.matches('td,th') || block.type==='matrix')) return
      const text=e.clipboardData?.getData('text/plain')
      if (!text || !/[\r\n]/u.test(text)) return
      e.preventDefault()
      doc.execCommand('insertText',false,text.replace(/[\r\n]+/gu,' '))
    }
    let before,dirty=false
    el.onfocus=()=>{
      before=el.cloneNode(true)
      board.activeField=el
      dirty=false
    }
    el.oninput=()=>{dirty=true}
    function reset() {
      if (before) el.replaceChildren(...before.childNodes)
      dirty=false
    }
    function commit() {
      if (!dirty) return true
      let next={...current}
      const value=el.textContent.trim()
      if (el===heading || node) {
        if (!value || (node && Array.from(el.parentElement.parentElement.children)
          .some(item=>item!==el.parentElement && item.firstElementChild?.textContent.trim()===value))) {
          reset()
          return false
        }
        el.textContent=value
        if (el===heading || (el===topic && heading.hidden)) {
          next.title=value
          heading.textContent=value
        }
        if (map) next.paths=mapPaths(section)
      } else if (sequenceRow) {
        rows[index]=rowValue(el.parentElement)
      } else if (el.matches('td,th')) {
        if (value.includes('|')) {reset();return false}
        const cells=rows[index].split('|')
        cells[el.cellIndex+Number(rows[index].trim().startsWith('|'))]=value
        rows[index]=cells.join('|')
      } else {
        const prefix=rows[index].match(/^(?:[-*]|\d+\.)\s+/u)?.[0]??''
        rows[index]=prefix+inlineMarkdown(el)
      }
      if (map) next.body=next.paths.map(p=>p.join(' > ')).join('\n')
      else next.body=rows.join('\n')
      current=next
      section.contentBlock=current
      section.renderKey=JSON.stringify(current)
      dirty=false
      board.saveBlock(current)
      return true
    }
    el.onblur=()=>{
      if(board.activeField===el) board.activeField=null
      commit()
      board.resumePaint?.()
    }
    function redraw(next,focusIndex) {
      dirty=false
      board.activeField=null
      board.saveBlock(next)
      board.refresh()
      if (focusIndex===undefined) return
      const fields=section.querySelectorAll(map?'.mind li > span':'.writing [contenteditable]')
      const target=fields[focusIndex]
      if (!target) return
      target.focus()
      const selection=doc.getSelection()
      selection.selectAllChildren(target)
      if (!map) selection.collapseToStart()
    }
    el.onkeydown=e=>{
      if (e.isComposing || e.keyCode===229) return
      if (e.key==='Escape' || ((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s')) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key==='Escape') reset()
        el.blur()
        return
      }
      const empty=!el.textContent.trim()
      const remove=empty && e.key==='Backspace'
      if (!remove && e.key!=='Enter' && !(map && e.key==='Tab' && !e.shiftKey && (node||el===topic))) return
      e.preventDefault()
      if ((el===heading && el!==topic) || el.matches('td,th') || block.type==='matrix') {
        el.blur()
        return
      }
      if (map) {
        const li=el.closest('li')
        if (remove) {
          if (!li || el===topic || li.querySelector('ul') || section.querySelectorAll('.mind li').length<=1) return
          li.remove()
        } else {
          if (!commit()) return
          const child=e.key==='Tab'||el===topic
          const list=el===heading?section.querySelector('.branches'):child?(li.querySelector(':scope > ul')||add(li,'ul')):li.parentElement
          const names=Array.from(list.children,item=>item.firstElementChild.textContent)
          let name='新节点'
          for(let i=2;names.includes(name);i++) name='新节点 '+i
          const item=add(list,'li')
          const field=add(item,'span',name)
          if (!child) li.after(item)
          const at=Array.from(section.querySelectorAll('.mind li > span')).indexOf(field)
          const paths=mapPaths(section)
          redraw({...current,paths,body:paths.map(p=>p.join(' > ')).join('\n')},at)
          return
        }
        const paths=mapPaths(section)
        redraw({...current,paths,body:paths.map(p=>p.join(' > ')).join('\n')})
        return
      }
      if (sequenceRow) {
        const li=el.parentElement
        const fields=Array.from(section.querySelectorAll('.writing [contenteditable]'))
        const at=fields.indexOf(el)
        if (remove) {
          if (li.querySelectorAll(':scope > span').length>1) {
            el.remove()
            rows[index]=rowValue(li)
          } else if(rows.length>1) rows.splice(index,1)
          else return
        } else {
          rows[index]=rowValue(li)
          if (block.type==='flow' && e.shiftKey) rows[index]+=' | '
          else rows.splice(index+1,0,block.type==='todo'?'[ ] ':'')
        }
        redraw({...current,body:rows.join('\n')},remove?Math.max(0,at-1):fields.indexOf(li.lastElementChild)+1)
        return
      }
      const at=Array.from(el.parentElement.children).indexOf(el)
      if (remove) {
        if (el.parentElement.children.length<=1) return
        rows.splice(index,1)
      } else {
        const selection=doc.getSelection()
        let rest=''
        if (selection.rangeCount && el.contains(selection.anchorNode) && el.contains(selection.focusNode)) {
          const range=selection.getRangeAt(0)
          range.deleteContents()
          range.setEnd(el,el.childNodes.length)
          const tail=doc.createElement('div')
          tail.append(range.extractContents())
          rest=inlineMarkdown(tail)
        }
        const prefix=rows[index].match(/^(?:#+|[-*]|>|\d+\.)\s+/u)?.[0]??''
        rows.splice(index,1,prefix+inlineMarkdown(el),prefix.startsWith('#')?rest:prefix+rest)
      }
      redraw({...current,body:rows.join('\n')},remove?Math.max(0,at-1):at+1)
    }
  }
  editable(heading,'标题')
  if (map) {
    for (const el of section.querySelectorAll('.mind li > span')) editable(el,'脑图节点')
  } else if (block.type==='table') {
    const indices=rows.map((row,i)=>row.trim()&&!/^[-|: ]+$/.test(row)?i:null).filter(i=>i!==null)
    for(const el of section.querySelectorAll('td,th')) editable(el,'单元格',indices[el.parentElement.rowIndex])
  } else {
    const writing=section.querySelector('ol')??section.querySelector('div')
    writing.classList.add('writing')
    Array.from(writing.children).forEach((el,i)=>{
      if (!sequenceRow) return editable(el,'要点',i)
      for (const field of el.querySelectorAll(':scope > span')) {
        editable(field,block.type==='flow'?'流程节点':'待办事项',i)
        field.title=block.type==='flow'?'Enter 添加下一步 · Shift + Enter 添加分支':'Enter 添加待办'
      }
      const box=el.querySelector('input')
      if (box) box.onchange=()=>{
        rows[i]=rowValue(el)
        current={...current,body:rows.join('\n')}
        section.contentBlock=current
        section.renderKey=JSON.stringify(current)
        board.saveBlock(current)
      }
    })
  }
}

// One editing host owns selection, composition and browser undo across the whole document.
// Serialize the live DOM without replacing it when the meeting refreshes or autosaves.
function documentText(editor) {
  const first=editor.firstChild
  const title=first?.matches?.('h2[data-title]')?first:null
  function inline(node) {
    if (node.nodeType===3) return node.data.replace(/\u00a0/g,' ')
    if (node.nodeName==='BR') return node.nextSibling?'\n':''
    if (node.nodeName==='TABLE') {
      const rows=Array.from(node.rows,row=>'|'+Array.from(row.cells,cell=>inline(cell).replaceAll('|','\\|').replaceAll('\n',' ')).join('|')+'|')
      if (rows.length) rows.splice(1,0,'|'+'---|'.repeat(node.rows[0].cells.length))
      return rows.join('\n')
    }
    let value='',prevBlock=false
    for (const child of node.childNodes) {
      if (child===title) continue
      const block=/^(P|DIV|H[1-6]|BLOCKQUOTE|LI|UL|OL|PRE|TABLE)$/.test(child.nodeName)
      if ((block||prevBlock) && child.previousSibling && child.previousSibling!==title) value+='\n'
      value+=inline(child)
      prevBlock=block
    }
    if (node===editor) return value
    if (node.nodeName==='LI') {
      const list=node.parentElement
      return (list.nodeName==='OL'?(list.start+Array.from(list.children).indexOf(node))+'. ':'- ')+value
    }
    if (node.nodeName==='BLOCKQUOTE') return '> '+value
    if (/^H[1-6]$/.test(node.nodeName)) return '#'.repeat(Number(node.nodeName[1]))+' '+value
    if (!value) return ''
    if (node.matches?.('strong,b')) return '**'+value+'**'
    if (node.matches?.('em,i')) return '*'+value+'*'
    return value
  }
  return {title:title?.textContent.trim()||'',body:inline(editor)}
}

function writeDocument(editor,body) {
  const lines=body.split('\n')
  let list
  for (let i=0;i<lines.length;i++) {
    const row=lines[i]
    const bullet=row.match(/^([-*]|\d+\.)\s+(.*)$/u)
    if (bullet) {
      const ordered=/^\d/.test(bullet[1])
      const tag=ordered?'ol':'ul'
      if (list?.localName!==tag) {
        list=add(editor,tag)
        if (ordered) list.start=parseInt(bullet[1],10)
      }
    } else list=null
    if (/^\s*\|.*\|\s*$/u.test(row) && /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/u.test(lines[i+1]||'')) {
      const table=add(editor,'table'),start=i
      while (i<lines.length && /^\s*\|.*\|\s*$/u.test(lines[i])) {
        if (i!==start+1) {
          const tr=add(table,'tr')
          for (const cell of lines[i].trim().slice(1,-1).split(/(?<!\\)\|/u))
            add(tr,i===start?'th':'td',cell.trim().replaceAll('\\|','|'))
        }
        i++
      }
      i--
      continue
    }
    const heading=row.match(/^(#{1,6}) /u)
    const el=list?add(list,'li'):add(editor,heading?'h'+heading[1].length:row.startsWith('> ')?'blockquote':'p')
    const text=bullet?bullet[2]:row.replace(/^(#{1,6}|>) /u,'')
    if (!text) add(el,'br')
    else for (const part of text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/u)) {
      if (part.startsWith('**')) add(el,'strong',part.slice(2,-2))
      else if (part.startsWith('*') && part.endsWith('*') && part.length>2) add(el,'em',part.slice(1,-1))
      else if (part) el.append(part)
    }
  }
}

function documentEditor(section,board,block) {
  const doc=section.ownerDocument,view=doc.defaultView
  const tools=add(section,'div')
  tools.className='document-tools'
  const editor=add(section,'article','')
  editor.className='writing'
  if (block.title) add(editor,'h2',block.title).dataset.title=''
  writeDocument(editor,block.body)
  const download=add(tools,'button','↓ Markdown')
  download.type='button'
  download.onclick=()=>{
    const {title,body}=documentText(editor)
    const link=doc.createElement('a')
    link.href='data:text/markdown;charset=utf-8,'+encodeURIComponent((title?'# '+title+'\n\n':'')+body)
    link.download=(title||'会议文档')+'.md'
    link.click()
  }
  if (!board.saveBlock) return
  section.tabIndex=-1
  editor.setAttribute('contenteditable','true')
  editor.setAttribute('role','textbox')
  editor.setAttribute('aria-multiline','true')
  editor.setAttribute('aria-label','会议文档')
  editor.spellcheck=false
  const status=add(tools,'small','')
  status.setAttribute('role','status')
  let timer,dirty=false,composing=false
  function save(force=false) {
    view.clearTimeout(timer)
    if ((!dirty&&!force)||composing||!section.contains(editor)) return
    const next={...block,...documentText(editor)}
    section.contentBlock=next
    section.renderKey=JSON.stringify(next)
    const saved=board.saveBlock(next)
    dirty=!saved
    status.textContent=saved?'已保存':'未保存，请重试'
  }
  function schedule() {
    dirty=true
    view.clearTimeout(timer)
    if (!composing) timer=view.setTimeout(()=>save(),450)
  }
  editor.onfocus=()=>{board.activeField=editor}
  editor.oninput=()=>{status.textContent='';schedule()}
  editor.addEventListener('compositionstart',()=>{composing=true})
  editor.addEventListener('compositionend',()=>{composing=false;if (dirty) schedule()})
  editor.onblur=()=>{
    composing=false
    save()
    if (board.activeField===editor) board.activeField=null
    board.resumePaint?.()
  }
  editor.onkeydown=e=>{
    if (e.isComposing || e.keyCode===229) return
    if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='s') {
      e.preventDefault()
      e.stopPropagation()
      save(true)
    }
  }
  editor.onpaste=e=>{
    e.preventDefault()
    const text=e.clipboardData?.getData('text/plain')
    // Native insertText keeps a multi-paragraph paste in one undo transaction.
    if (text) doc.execCommand('insertText',false,text.replace(/\r\n?/gu,'\n'))
  }
  editor.ondrop=e=>e.preventDefault()
  for (const [label,cmd,name] of [['B','bold','加粗'],['I','italic','斜体'],['• ≡','insertUnorderedList','项目符号'],['1. ≡','insertOrderedList','编号列表']]) {
    const action=add(tools,'button',label)
    action.type='button'
    action.setAttribute('aria-label',name)
    action.title=name
    action.onmousedown=e=>e.preventDefault()
    action.onclick=()=>{editor.focus();doc.execCommand(cmd,false)}
  }
  const saveButton=add(tools,'button','保存')
  saveButton.type='button'
  saveButton.onmousedown=e=>e.preventDefault()
  saveButton.onclick=()=>save(true)
  tools.append(status,saveButton,download)
}

function sequence(content,rows,type) {
  const list=add(content,'ol')
  for (const row of rows) {
    const item=add(list,'li')
    const text=row.replace(/^([-*]|\d+\.)\s+/,'')
    if (type==='todo') {
      const box=add(item,'input')
      box.type='checkbox'
      box.checked=/^\[x\]/iu.test(text)
      const label=text.replace(/^\[[ xX]?\]\s*/u,'')
      box.setAttribute('aria-label',label||'新待办')
      renderInline(add(item,'span'),label)
    } else if (type==='flow') {
      for (const branch of text.split('|')) renderInline(add(item,'span'),branch.trim())
    } else renderInline(item,text)
  }
}

function render(section,block,board) {
  section.mapObserver?.disconnect()
  section.mapObserver=null
  section.dataset.type=block.type
  section.dataset.id=block.id
  section.tabIndex=0
  section.replaceChildren()
  section.contentBlock=block
  if (block.type==='document') return documentEditor(section,board,block)
  add(section,'h2',block.title)
  const content=add(section,'div')
  const rows=block.paths ?? (['points','flow','todo'].includes(block.type)?block.body.split('\n'):block.body.trim().split('\n').filter(r=>r.trim()))
  switch (block.type) {
    case 'map': tree(content,rows); break
    case 'line': lineChart(content,rows); break
    case 'matrix': for (const row of rows) add(content,'p',row); break
    case 'table': {
      const table=add(content,'table')
      rows.filter(r=>!/^[-|: ]+$/.test(r)).forEach((row,i)=>{
        const tr=add(table,'tr')
        for (const value of row.replace(/^\||\|$/g,'').split('|')) add(tr,i?'td':'th',value.trim())
      })
      break
    }
    case 'points': case 'flow': case 'todo': sequence(content,rows,block.type); break
  }
}

export function paint(board,blocks) {
  const old=new Map(Array.from(board.children,node=>[node.dataset.id,node]))
  blocks.forEach((block,i)=>{
    const el=old.get(block.id) ?? board.ownerDocument.createElement('section')
    old.delete(block.id)
    const key=JSON.stringify(block)
    if (el.renderKey!==key) {
      render(el,block,board)
      el.renderKey=key
      if(board.saveBlock && block.type!=='line' && block.type!=='document') enableEditing(el,board,block)
    }
    if (board.children[i]!==el) board.insertBefore(el,board.children[i]??null)
    el.classList.toggle('below',block.position==='below')
  })
  for (const el of old.values()) {el.mapObserver?.disconnect(); el.remove()}
  board.hidden=!blocks.length
}
