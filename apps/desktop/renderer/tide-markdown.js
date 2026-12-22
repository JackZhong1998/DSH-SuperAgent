import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'

const tags=new Map(Object.entries({
  paragraph:'p', strong:'strong', emphasis:'em', delete:'del', inlineCode:'code',
  blockquote:'blockquote', listItem:'li', thematicBreak:'hr', break:'br',
  table:'table', tableRow:'tr', tableCell:'td',
}))

// Model HTML stays literal. Never contact a third-party host without a click.
function picture(parent,node) {
  const doc=parent.ownerDocument
  const label=node.alt||'配图'
  const img=doc.createElement('img')
  img.alt=label
  img.referrerPolicy='no-referrer'
  img.loading='lazy'
  img.onerror=()=>img.replaceWith(label+'（图片不可用）')
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(node.url) && node.url.length<4000000) {
    img.src=node.url
    parent.append(img)
    return
  }
  let url
  try {url=new URL(node.url)} catch {parent.append(label);return}
  if (url.protocol!=='https:' || url.username || url.password) {parent.append(label);return}
  const load=doc.createElement('button')
  load.type='button'
  load.className='load-picture'
  load.textContent='加载图片 · '+label+'（'+url.host+'）'
  load.onclick=()=>{load.replaceWith(img);img.src=url.href}
  parent.append(load)
}


function append(parent,node,header=false) {
  const doc=parent.ownerDocument
  let tag=tags.get(node.type)
  if (node.type==='heading') tag='h'+Math.max(2,node.depth)
  if (node.type==='list') tag=node.ordered?'ol':'ul'
  if (node.type==='tableCell' && header) tag='th'
  if (node.type==='code' && node.lang==='bars' && node.value.length<1500) {
    const rows=node.value.trim().split('\n').map(row=>row.match(/^([^|]{1,48})\|\s*(\d{1,10}(?:\.\d+)?)\s*$/u))
    if (rows.length<=12 && rows.every(Boolean)) {
      const figure=doc.createElement('figure')
      figure.className='bars'
      const largest=Math.max(...rows.map(row=>Number(row[2])))||1
      for (const [,label,value] of rows) {
        const item=doc.createElement('div')
        const number=doc.createElement('strong'), bar=doc.createElement('i')
        number.textContent=value
        bar.style.width=(100*Number(value)/largest)+'%'
        item.append(label,number,bar)
        figure.append(item)
      }
      parent.append(figure)
      return
    }
  }
  if (node.type==='code') {
    const pre=doc.createElement('pre')
    parent.append(pre)
    parent=pre
    tag='code'
  }
  const el=tag?doc.createElement(tag):parent
  if (tag) parent.append(el)
  if (tag==='ol' && node.start!=null) el.start=node.start
  if (node.type==='image') picture(el,node)
  if (node.value!=null) el.append(node.value)
  if (node.checked!=null) el.prepend(node.checked?'☑ ':'☐ ')
  node.children?.forEach((child,i)=>append(el,child,node.type==='table'?i===0:header))
  if (node.type==='link' && node.children[0]?.value!==node.url && /^https?:\/\//i.test(node.url))
    el.append(' ('+node.url+')')
}

export function renderReply(el,text) {
  if (el.sourceText===text) return
  const fragment=el.ownerDocument.createDocumentFragment()
  if (text) {
    try {
      append(fragment,fromMarkdown(text,{extensions:[gfm()],mdastExtensions:[gfmFromMarkdown()]}))
    } catch {
      fragment.replaceChildren(text)
    }
  }
  el.replaceChildren(fragment)
  el.sourceText=text
}
