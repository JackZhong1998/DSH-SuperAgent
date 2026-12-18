/** Project-local editing commands and built-in tool routing. */
export const tools = ['自媒体工作台','资讯订阅','文档编辑器','录制与提词','分镜工作台','创作画布','剪辑时间线','数据看板','任务日历','旅行地图']

/** @param {string} text User command. @returns Target index or -1 for general requests. */
export function targetTool(text) {
  if (!/^(?:请|帮我|给我|麻烦|现在|直接|先|你|能不能|我想|一下|，|\s)*(?:打开|进入|切到|切换到|调出|搭建|创建|新建|做|建|设计|启动)/u.test(text)) return -1
  const name=text.replace(/[。！!，,\s]+$/u,'').replace(/(?:一下|吧|页面|插件)$/u,'')
  if(!/(?:自媒体工作台|选题工作台|资讯订阅|资讯中心|新闻早报|AI资讯|信息订阅|文档编辑器|写作工作台|提词器?|录制台|录制窗口|分镜工作台|分镜表|创作画布|生图画布|生视频画布|图像画布|视频画布|时间线|剪辑台|数据看板|数据仪表盘|任务日历|任务与日历|排期日历|旅行地图|行程地图|旅游地图)$/u.test(name) || /不要|别打开|然后|并且|[，,。；：]|导入|导出|生成|分析|自动更新/u.test(name)) return -1
  return [/自媒体工作台|选题工作台/,/资讯订阅|资讯中心|新闻早报|AI资讯|信息订阅/,/文档编辑器|写作工作台/,/提词|录制台|录制窗口/,/分镜/,/创作画布|生图画布|生视频画布|图像画布|视频画布/,/时间线|剪辑台/,/数据看板|数据仪表盘/,/任务日历|任务与日历|排期日历/,/旅行地图|行程地图|旅游地图/].findIndex(re=>re.test(text))
}
/** Edit a single track in seconds without mutating prior undo frames. */
export function timelineEdit(state, action, value) {
  const clips = state.clips.map(c => ({ ...c }))
  let { selected, time } = state
  const i = clips.findIndex(c => c.id === selected)
  if (action === 'split') {
    let offset = time
    const index = clips.findIndex(c => {
      if (offset < c.end - c.begin) return true
      offset -= c.end - c.begin
      return false
    })
    const c = clips[index]
    if (!c || offset < .05 || c.end - c.begin - offset < .05) throw Error('请将播放头移到片段内部')
    selected = crypto.randomUUID()
    clips.splice(index, 1, {...c, end:c.begin+offset}, {...c, id:selected, begin:c.begin+offset})
  } else {
    if (i < 0) throw Error('请先选择片段')
    if (action === 'remove') clips.splice(i, 1)
    else if (action === 'move') {
      if (!Number.isInteger(value) || value < 0 || value >= clips.length) throw Error('超出轨道范围')
      clips.splice(value, 0, ...clips.splice(i, 1))
    } else if (action === 'trim') {
      if (!(Number.isFinite(value) && value > 0 && value <= clips[i].duration - clips[i].begin)) throw Error('时长超出素材范围')
      clips[i].end = clips[i].begin + value
    } else throw Error('未知剪辑操作')
    selected = action === 'remove' ? (clips[i] || clips[i-1])?.id : selected
    time = clips.slice(0, clips.findIndex(c=>c.id===selected)).reduce((sum,c)=>sum+c.end-c.begin,0)
  }
  return {clips, selected, time}
}

/** Open one controller per project. Persist media references only. */
export function openStudio(project, storage, host) {
  if (!project) throw Error('缺少项目 ID')
  const key = 'tide.studio.v1.' + project
  const clone = x => JSON.parse(JSON.stringify(x))
  const empty = { clips:[], time:0, cards:[], news:[], topics:[], shots:[],tasks:[],places:[],rows:[],doc:'',direction:'',query:'AI' }
  let { state, history } = JSON.parse(storage.getItem(key) || 'null') || { state:empty, history:[] }
  function identifyShots(snapshot){
    for(const shot of snapshot.shots)shot.id??=crypto.randomUUID()
  }
  identifyShots(state)
  history.forEach(identifyShots)
  const read = () => clone(state)
  const id = () => crypto.randomUUID()
  function commit(next, stack = [...history.slice(-19), state]) {
    // Prefer retaining the current edit over old undo snapshots under quota pressure.
    for (;;) {
      try {
        storage.setItem(key, JSON.stringify({state:next, history:stack}))
        break
      } catch (error) {
        if (error.name!=='QuotaExceededError') throw error
        if (!stack.length) throw Error('本机项目存储已满，此次修改尚未保存')
        stack=stack.slice(1)
      }
    }
    state = next
    history = stack
    return read()
  }
  function check(condition, message = '无效参数') {
    if (!condition) throw Error(message)
  }
  function title(x) {
    check(typeof x === 'string' && x.trim())
    return x.trim()
  }
  async function run(command, input = {}) {
    const before = state
    const s = read()
    const topic = s.topics.find(t => t.id === (input.topicId ?? s.topicId))
    const card = s.cards.find(c => c.id === (input.cardId ?? s.cardId))
    switch (command) {
      case 'update':
        for (const [key,value] of Object.entries(input)) {
          check(['shots','tasks','places','rows','doc','direction','query'].includes(key))
          check(Array.isArray(empty[key]) ? Array.isArray(value) : typeof value==='string')
          s[key] = clone(value)
          if(key==='shots')identifyShots(s)
        }
        break
      case 'undo':
        check(history.length, '没有可撤销的修改')
        return commit(history.at(-1), history.slice(0,-1))
      case 'select':
        check(['clips','cards','topics'].includes(input.list))
        check(s[input.list].some(item => item.id === input.id), '条目已不存在')
        s[{clips:'selected', cards:'cardId', topics:'topicId'}[input.list]] = input.id
        return commit(s,history)
      case 'seek':
        check(Number.isFinite(input.time) && input.time >= 0 &&
          input.time <= s.clips.reduce((a,c)=>a+c.end-c.begin,0))
        s.time = input.time
        return commit(s, history)
      case 'clip.add': {
        const { duration } = input
        check(Number.isFinite(duration) && duration > 0)
        s.selected = id()
        s.time=s.clips.reduce((n,a)=>n+a.end-a.begin,0)
        s.clips.push({id:s.selected, asset:title(input.asset), begin:0, end:duration, duration})
        break
      }
      case 'caption': {
        const clip=s.clips.find(a=>a.id===s.selected)
        check(clip && typeof input.text==='string' && input.text.length<=120,'请选择片段并输入不超过 120 字的字幕')
        clip.caption=input.text.trim()
        break
      }
      case 'trim': case 'move': case 'split': case 'remove':
        Object.assign(s, timelineEdit(s,command,input.value))
        break
      case 'shots.toCanvas': {
        check(s.shots.length,'请先创建分镜')
        let added=0
        const shots=input.ids?s.shots.filter(a=>input.ids.includes(a.id)):s.shots
        check(shots.length && (!input.ids || shots.length===input.ids.length),'分镜已变化，请重新选择')
        for(const shot of shots){
          shot.id??=id()
          const prompt=[shot.label,shot.text].filter(Boolean).join(' · ')
          if(s.cards.some(c=>c.shotId===shot.id && c.prompt===prompt))continue
          const n=s.cards.length
          s.cardId=id()
          s.cards.push({id:s.cardId,kind:'image',prompt:title(prompt),shotId:shot.id,
            x:n%3*320,y:Math.floor(n/3)*340})
          added++
        }
        check(added,'这些分镜已在画布中')
        break
      }
      case 'canvas.add':
        check(['image','video'].includes(input.kind))
        if (input.parent) check(s.cards.some(c=>c.id===input.parent && c.asset))
        s.cardId = id()
        s.cards.push({id:s.cardId, kind:input.kind, prompt:title(input.prompt),
          parent:input.parent, x:s.cards.length%3*320, y:Math.floor(s.cards.length/3)*340})
        break
      case 'canvas.import':
        check(card && !card.asset)
        card.asset=title(input.asset)
        break
      case 'canvas.move':
        s.cardId=card?.id
        check(card && Number.isFinite(input.x) && Number.isFinite(input.y))
        Object.assign(card,{x:input.x,y:input.y})
        break
      case 'canvas.generate': {
        check(card && !card.asset, '请新建或选择待生成的卡片')
        const ref = s.cards.find(c=>c.id===card.parent)
        card.asset = title(await host.generate({kind:card.kind,prompt:card.prompt,
          reference:ref?.asset, requestId:project+'-'+card.id}))
        break
      }
      case 'news.refresh':
        for (const item of await host.news()) {
          const url = title(item.url)
          check(/^https?:\/\//i.test(url))
          if (!s.news.some(n=>n.url===url))
            s.news.push({url,title:title(item.title),date:title(item.date)})
        }
        break
      case 'topics.suggest': case 'topic.add': {
        const source = s.news.find(n=>n.url===input.url)
        const auto = command === 'topics.suggest'
        if (auto && input.url) check(source,'请选择资讯来源')
        if (auto && !input.url) s.direction=title(input.direction)
        const ideas = auto ? await host.suggest(source??{title:''},title(input.direction)) : [input.title]
        check(Array.isArray(ideas) && ideas.length)
        for (const idea of ideas) {
          const name = title(typeof idea==='string'?idea:idea.heading)
          if (s.topics.some(t=>t.title===name)) continue
          s.topicId = id()
          s.topics.push({id:s.topicId,title:name,url:source?.url,angle:idea.body,category:idea.category,
            draft:typeof idea.script==='string'?idea.script.trim():'',takes:[]})
        }
        break
      }
      case 'draft.write': case 'draft.save':
        check(topic,'请先选题')
        topic.draft = title(command === 'draft.save' ? input.text : await host.write(clone(topic)))
        break
      case 'storyboard': {
        const source=title(input.text)
        const frames=await host.storyboard(source)
        check(Array.isArray(frames)&&frames.length&&frames.length<=24,'没有可用的分镜')
        const sequence=id()
        const shots=frames.map(frame=>({
          sequence,
          id:id(),text:title(frame.body),label:frame.heading,voice:frame.script||'',
          seconds:Math.min(30,Math.max(2,Math.round((frame.script?.length||20)/4))),
          topicId:input.topicId
        }))
        if(input.topicId){
          check(topic,'请先选题')
          topic.draft=source
        }else s.doc=source
        s.shots.push(...shots)
        break
      }
      case 'record.attach': {
        check(typeof input.script==='string','提词稿无效')
        const take={asset:title(input.asset),script:input.script,created:Date.now()}
        if(input.topicId && !topic)throw Error('选题已移除')
        if(topic)topic.takes.push(take)
        else (s.recordings??=[]).push(take)
        break
      }
      default: throw Error('不支持该操作')
    }
    check(state === before,'操作期间项目已变化，请重新读取状态')
    return commit(s)
  }
  return {read,run}
}
