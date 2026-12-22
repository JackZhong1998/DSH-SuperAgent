// Split only at unquoted delimiters. Never let generated text enter a fact.
function clauses(text) {
  const closers={'“':'”','‘':'’','「':'」','『':'』','《':'》','（':'）','(':')','[':']','"':'"','`':'`'}
  const stack=[], result=[]
  let start=0
  for(let i=0;i<text.length;i++) {
    const c=text[i]
    if(stack.at(-1)===c) stack.pop()
    else if(closers[c]) stack.push(closers[c])
    else if(!stack.length && (c==='，'||c==='、'||(c===',' && !/\d/.test(text[i+1])))) {
      result.push({text:text.slice(start,i).trim(),separator:c})
      start=i+1
    }
  }
  result.push({text:text.slice(start).trim()})
  return result.filter(p=>p.text)
}

const correction=/不对|说错|改主意|改[成为到]|换[成为]|应是|应该是|纠正|更正|去掉|取消|只保留|调整[成为到]|现在默认|改一下|重新定/
const uncertain=/可能|假设|举例|比如|如果|要不要|还没决定|考虑|待定|[?？]|先别改|不要改|不改|暂不改|别改|先不改|不要把|不想改|能否|是否|假如|例如|或许|打算|倾向|暂不确定/
const unchanged=/不动|不变|仍然|照旧|保持原样/
const punctuation=/[。！？；]$/u

export function fragments(text) {
  const chunks=clauses(text)
  const list=text.match(/^(?:我现在有|还有|有|提供|支持)?(?:两个|两种|2个)(.{1,8}?)[，：:]([^，、。]+?)(?:和|与|、)([^，、。]+)[。]?$/u)
  if(list) return list.slice(2).map(value=>({group:list[1],text:value}))
  if(chunks.length===1) return [{text}]
  const parts=[]
  let group=''
  for(let i=0;i<chunks.length;i++) {
    const chunk=chunks[i]
    let value=chunk.text
    if (chunk.separator==='、' && !group) {
      const prefix=value.match(/^(.{1,18}?(?:包括|分别是|只做|需要|支持|不做|要补|是|：|:))(.+)$/u)
      if(prefix) {group=prefix[1];value=prefix[2]}
      else if(/^(?:不要|禁止|不允许|不支持)/.test(value)) {
        group=value.match(/^(?:不要|禁止|不允许|不支持)/)[0]
        value=value.slice(group.length) || value
      }
    }
    if(group && chunk.separator!=='、') value=value.replace(/[一二三四五六七八九十\d]+(?:件事|项功能|个功能|个需求|项要求)[。]?$/u,'') || value
    if(/^(?:不对|刚才说错了|刚刚说错了|说错了|我改主意了|更正一下|嗯|呃)$/.test(value)) {
      if(parts.length && chunks[i+1]) chunks[i+1].corrected=true
      continue
    }
    // Preserve the condition with its consequence and exceptions with their scope.
    if(!group && (/^(?:如果|只要|除非|当.+时|假如)/.test(value)) && chunks[i+1]) {
      value+=chunk.separator+chunks[++i].text
    }
    if(!group && parts.length && /^(?:不是|而不是|但不包括|除外)/.test(value)) {
      parts.at(-1).text+='，'+value
      continue
    }
    if(value) parts.push({text:value,...(group?{group}:{}),...(chunk.corrected?{corrected:true}:{})})
    if(chunk.separator!=='、') group=''
  }
  return parts.length?parts:[{text}]
}

function unit(text) {
  const match=text.match(/\d+(?:\.\d+)?\s*(毫秒|秒钟?|分钟|小时|天|周|个月|元|万块|块钱|%|％|次|人|个|条|ms|MB|GB)/iu)
  if(!match) return ''
  const u=match[1]
  if(/^(?:毫秒|秒钟?|分钟|小时|天|周|个月|ms)$/.test(u)) return 'duration'
  if(/元|块/.test(u)) return 'money'
  return u.replace('％','%')
}

function terms(text) {
  const words=text.replace(/(?:刚才的?|现在|默认|之前|只把|改[成为到]|调整为|说错了|重新|应该是|只保留|改主意|不对|开启|打开|关闭|禁用|启用|去掉|仍然|不变|首版|第一版|先做|不要|支持|设置为|小时|分钟|毫秒|这个|那个)/gu,' ')
  const keys=new Set(words.match(/[a-zA-Z][\w-]*/g)??[])
  for(const span of words.match(/[\p{Script=Han}]{2,}/gu)??[]) {
    for(let i=1;i<span.length;i++) keys.add(span.slice(i-1,i+1))
  }
  return keys
}

function candidate(nodes,next) {
  const keys=next.keys
  const domain=unit(next.text)
  const possible=[]
  for(const old of nodes) {
    if(old.row===next.row && !next.corrected && !correction.test(next.text)) continue
    if(old.label==='待确认'||uncertain.test(old.text)||old.label==='指令') continue
    const other=unit(old.text)
    if(domain && other && domain!==other) continue
    const scope=/[一二三四五六七八九十0-9]+月|第[一二三四五六七八九十0-9]+(?:轮|版|期|个场景)|(?:Mac|iOS|Android|Windows|网页|移动|桌面)端?/iu
    const a=old.text.match(scope)?.[0], b=next.text.match(scope)?.[0]
    if(a && b && a!==b) continue
    const common=[...keys].filter(key=>old.keys.has(key))
    // A shared generic field alone cannot identify a different named object.
    if(common.length && common.every(key=>/^(预算|时间|阈值|价格|上限|成本|目标|时长|金额|延迟|数量|转化|化率)$/.test(key))
      && old.keys.size>common.length && keys.size>common.length) continue
    if(common.length) possible.push({old,score:common.length})
  }
  possible.sort((a,b)=>b.score-a.score)
  if(possible.length) {
    const best=possible.filter(p=>p.score===possible[0].score)
    if(best.length===1 && (!next.target || next.target===best[0].old.key)) return best[0].old
    return undefined
  }
  // An omitted subject can inherit a unique compatible quantity, never an arbitrary last number.
  if(domain && /^(?:只保留|改[成为]|调整为|换成)\s*\d/.test(next.text)) {
    const matches=nodes.filter(n=>unit(n.text)===domain && n.row!==next.row && !uncertain.test(n.text))
    if(matches.length===1 && (!next.target || next.target===matches[0].key)) return matches[0]
  }
}

function projection(rows) {
  const active=[]
  const unique=new Set()
  for(const row of rows) {
    for(const [i,part] of row.parts.entries()) {
      const label=part.label ?? row.label
      if(label==='指令') continue
      const next={...part,label,id:row.id,key:row.key+':'+i,row,keys:terms(part.text)}
      const ordinal=part.text.match(/(?:去掉|删除|移除)第([一二三四五六七八九])个([^，。！？]+)?/)
      if(ordinal && !uncertain.test(row.text) && !/[“「]/.test(row.text)) {
        const matches=active.filter(n=>n.group && n.group===ordinal[2])
        const victim=matches['一二三四五六七八九'.indexOf(ordinal[1])]
        if(victim) {
          active.splice(active.indexOf(victim),1)
          unique.delete(victim.identity)
          continue
        }
      }
      const update=!ordinal && label!=='待确认' && (part.corrected || correction.test(part.text)||
        i===0 && /^(?:不对|刚才说错了|刚刚说错了|说错了|我改主意了|更正一下)[，,]/.test(row.text) || part.target)
        && !uncertain.test(row.text) && !unchanged.test(part.text) && !/[“「]/.test(row.text)
      if(unchanged.test(part.text) && i>0 && correction.test(row.text) && candidate(active,next)) continue
      const previous=update?candidate(active,next):undefined
      next.identity=(next.group??'')+'\n'+part.text.replace(punctuation,'')
      if(previous) {
        const index=active.indexOf(previous)
        next.label=previous.label==='原话'?label:previous.label
        next.group=part.group??previous.group
        for(const key of previous.keys) next.keys.add(key)
        // Keep the original subject when the user only states a new value.
        if(!terms(next.text).size && unit(next.text)) {
          const subject=previous.text.split(/\d/)[0].replace(/(?:先|只)?(?:保留|改成|改为|为|是|设置为)\s*$/u,'').trim()
          if(subject) next.group=next.group??subject
        }
        unique.delete(previous.identity)
        active[index]=next
        unique.add(next.identity)
      } else if(!unique.has(next.identity)) {
        if(update && active.length && label==='修正' && /^(?:改成|改为|调整为|换成)\s*\d/.test(next.text)) next.label='待确认'
        unique.add(next.identity)
        active.push(next)
      }
    }
  }
  return active
}
// Each row owns the original transcription. Model output never replaces its text.
export class IdeaRecorder {
  constructor(request,changed,signal,storage) {
    this.request=request
    this.changed=changed
    this.signal=signal
    this.storage=storage
    this.rows=[]
    this.ids=new Set()
    this.pending=[]
  }
  append(id,text,notify=true) {
    if (this.ids.has(id)) return
    this.ids.add(id)
    const lines=text.split(/(?<=[。！？；])|\n+/u).map(s=>s.trim()).filter(Boolean)
    for (const [index,line] of lines.entries()) {
      const key='tide:label:1:'+id+':'+index
      let label
      try {label=this.storage?.getItem(key)} catch { /* Storage can be unavailable. */ }
      const row={id,key,text:line,label:label || '原话',parts:fragments(line)}
      if(label) {
        try {
          const edits=JSON.parse(this.storage.getItem(key+':parts')??'[]')
          for(const [i,category,target] of edits) if(row.parts[i]) Object.assign(row.parts[i],{label:category,target})
        } catch { /* Old entries can be reconstructed from their source alone. */ }
      }
      this.rows.push(row)
      // Reopening a session must never resubmit the transcript for classification.
      if (notify && !label && line.length<=2000) this.pending.push(row)
    }
    if (notify) this.changed()
    void this.drain()
  }
  remove(id) {
    if (!this.ids.delete(id)) return
    this.rows=this.rows.filter(row=>row.id!==id)
    this.pending=this.pending.filter(row=>row.id!==id)
    this.changed()
  }
  async drain() {
    if (this.busy || this.signal.aborted) return
    this.busy=true
    try {
      while (this.pending.length && !this.signal.aborted) {
        const batch=this.pending.splice(0,32)
        try {
          const history=projection(this.rows.slice(0,this.rows.indexOf(batch[0]))).slice(-12)
          const {labels,edits=[]}=await this.request('classify',{
            lines:batch.map(r=>r.text),
            parts:batch.map(r=>r.parts.map(p=>p.text)),
            prior:history.map(n=>n.text.slice(0,120)),
          },this.signal)
          if (this.signal.aborted || labels?.length!==batch.length) continue
          batch.forEach((r,i)=>{
            if (!this.ids.has(r.id)) return
            r.label=labels[i]
            const saved=[]
            for(const edit of edits) {
              if(edit.line!==i || !r.parts[edit.part]) continue
              const target=history[edit.previous]?.key
              Object.assign(r.parts[edit.part],{label:edit.label,target})
              saved.push([edit.part,edit.label,target??null])
            }
            try {
              this.storage?.setItem(r.key,r.label)
              if(saved.length) this.storage?.setItem(r.key+':parts',JSON.stringify(saved))
            } catch { /* Text lives in native history. */ }
          })
          this.changed()
        } catch { /* Leave the exact source under 原话 on timeout or invalid output. */ }
      }
    } finally { this.busy=false }
  }
  block(through) {
    const start=through ? this.rows.findLastIndex(r=>r.id===through)+1 : 0
    const paths=projection(this.rows.slice(start)).map(n=>n.group?[n.label,n.group,n.text]:[n.label,n.text])
    if (!paths.length) return
    return {type:'map',id:'@recording',title:'我的想法',paths}
  }
}
