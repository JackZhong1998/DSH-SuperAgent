/** Shared by the desktop and host. Only reversible presentation changes run locally. */
export const compact = text => text.replace(/[，。！？、；：,.!?;:\s]/gu,'').toLowerCase()
// Confirm the current input's references only. A path is not evidence of read access.
export function folderConfirmation(text, materials=[]) {
  const question=compact(text)
  if (!/^(?:嗯|那个|请问|我想问一下|你好)*(?:你|你们)?(?:现在|目前)?(?:能不能|可不可以|有没有|能否|可以|能|是否能|已经)?(?:看到|看见|收到|看得到|看得见|关联到|识别到)(?:了)?(?:我|这|那|个|份|刚刚|刚才|刚|上传|添加|发给你|拖进来|传给你|发|传|选中|现在|当前|本地|的|一个)*(?:文件夹|目录|素材|附件|材料|文件|资料)(?:了没|了吗|了|吗|么|嘛|没有|吧)?$/u.test(question)) return
  const directory=/文件夹|目录/u.test(question)
  const folders=materials.filter(x=>x.name && x.kind!=='文字' && (directory?x.kind==='文件夹' && x.path:x.path || x.url))
  if (!directory && !folders.length) return '这次输入还没有关联素材。可以拖进来，或点下方的「＋」选择。'
  if (!folders.length) return '这次输入还没有关联文件夹。把文件夹拖进潮汐，或点下方的「＋」选择。'
  const names=folders.slice(0,3).map(x=>'「'+x.name+'」').join('、')
  if (folders.some(x=>x.kind!=='文件夹')) return '已关联'+names+(folders.length>3?'等 '+folders.length+' 份素材':'')+'。目前只看到了素材引用，还没有读取内容。'
  return '已关联'+names+(folders.length>3?'等 '+folders.length+' 个文件夹':'')+'。我能看到文件夹名称，还没有读取里面的文件。'
}

const formatName = name => /导图|脑图|map/u.test(name)?'map':/流程|flow/u.test(name)?'flow':/文本|段|句话|text/u.test(name)?'text':'points'

export function layoutIntent(text) {
  let format
  const input=text.replace(/(?:嗯|呃|啊|那个)[，。,\s]*/gu,'')
  const re=/(?:我要(?:一个|看)?|我想(?:要|看|用)|请(?:用|给我)?|帮我(?:用|画|做|生成)?|换成|切换到|切换成|改成|变成|展[示现]成|整理成|归纳成|合成|写成|总结成|用|给我|生成|画)(?:一下|一张|一个|个|张|一份)?[，。\s]*(思维导图|脑图|流程图|要点列表|纯文本|要点|一段(?:话|文字|文本)?|一句话)|(?:show me|switch to|use) (?:a )?(mind map|flowchart|bullet points|plain text)/giu
  for (const hit of input.matchAll(re)) {
    const prefix=input.slice(0,hit.index)
    if (/(?:不|别|不要|不用|无需|不需要|比如|例如|假如|如果|说|“|「)[，。\s]*$/u.test(prefix)) continue
    if (/(?:比如|例如|假如|如果|举例)[^。！？!?.]*$/u.test(prefix)) continue
    const name=(hit[1]??hit[2]).toLowerCase()
    if (/^一段/u.test(name) && /^(?:视频|录音|音频|代码|口播|文案|脚本|广告)/u.test(input.slice(hit.index+hit[0].length))) continue
    format=formatName(name)
  }
  return format
}

// Match entire presentation instructions, never a sentence describing a product feature.
export function layoutCommand(text) {
  const s=compact(text).replace(/嗯|呃|那个/gu,'')
  if (/比如|例如|假如|如果|用户可以|支持|产品|功能|插件|脚本|文案|视频|音频|代码|“|「/u.test(s)) return
  const format=layoutIntent(text)
  const remainder=s.replace(/我需要你|我希望你|我要你|我想要|我要|我想|帮我|麻烦你|一下|请|把|给我|给你|前面|刚刚|刚才|上面|之前|这些|所有|全部|这个|现在|说过|说的|内容|想法|整理|概括|归纳|总结|展示|展现|显示|输出|表达|写|出来|用|改成|换成|切换到|切换成|生成|画|做|一个|个|一张|一份|成|思维导图|脑图|流程图|纯文本|要点列表|要点|一段话|一段文字|一句话|不要|不需要|不用|别|不是|不|我|也|就|直接|只|而是|咱|吧|的|形式|方式|视图|模式|看|了/gu,'')
  // In noisy dictation two complementary instructions still pin the layout.
  if (format==='text' && /一段话/u.test(s) && /(?:思维导图|脑图|流程图)也?(?:不要|不用|不需要)/u.test(s) && remainder.length<=8) return format
  if (remainder.length) return
  if (format) return format
  if (/^(?:思维导图|脑图|流程图|纯文本|要点)(?:视图|模式)?$/u.test(s)) return formatName(s)
  if (/^(?:我)?(?:(?:别用|不要|不用|不需要)(思维导图|脑图|流程图)|(思维导图|脑图|流程图)也?(?:不要|不用|不需要))(?:了)?$/u.test(s)) return 'points'
}
export function isControlPoint(p) {
  const lead=p.lead.trim()
  if (/^(?:确认委托|确认委派|确认执行|展示形式要求|切换展示方式|展示格式要求)$/u.test(lead)) return true
  return /^(?:不要|不用|改成|切换|整理成|用一段|展示为|转换成|换成)/u.test(lead) && !!layoutCommand(lead)
}
const numeral=s=>Number(s)||'零一二三四五六七八九十'.indexOf(s)
const normalize=s=>compact(s).replace(/(?:的|任务|视图|页面|看板|工作台|界面|插件|每日|每天|本地)/gu,'')
export function viewCommand(text,jobs,current) {
  const s=compact(text).replace(/^(?:嗯|呃|现在|那|麻烦|请你|请|你|帮我|给我|我想|我要|能不能|能否|把)+/u,'').replace(/(?:一下|吧|呢|了|好吗|可以吗)$/u,'')
  if (/^(?:返回|回到|切回|切换到|打开|回去)(?:到)?(?:主界面|首页|主页|潮汐|总览页面|主视图|想法|汇报页|汇报|原来的视图)$/u.test(s) || /^(?:返回|回去|切回去|关闭当前视图)$/u.test(s)) return {target:'home'}
  if (/^(?:汇总进展|汇总所有任务|打开任务总览|汇报一下进展|查看任务总览)$/u.test(s)) return {target:'overview'}
  const panel=/^(打开|展开|收起|隐藏|显示)(?:右侧|右边)?(?:的)?(?:任务列表|任务栏|待办列表|待办|todolist|任务清单)$/u.exec(s)
  if (panel) return {target:/收起|隐藏/u.test(panel[1])?'collapse':'expand'}
  if (!jobs.length) return
  const match=/^(?:切换到|切换至|切换成|切到|跳到|进入|打开|展开|切换|查看|看看|看一下|看|展示|显示|换到|转到|回到|切回)(?:一下|那个|这个|我的|到)?(.{1,80})$/u.exec(s)
  const label=match?.[1]??s
  if (/^(?:上|下)一?个?(?:视图|任务|页面|看板)$/u.test(label) || /^(?:切换|切换一下|换个|换一个|切换到另一个|切换下)(?:视图|页面)$/u.test(s)) {
    const index=jobs.findIndex(j=>j.id===current)
    const step=label.startsWith('上')?-1:1
    const j=jobs[index<0?(step<0?jobs.length-1:0):(index+step+jobs.length)%jobs.length]
    return {target:'task',id:j.id}
  }
  const ordinal=/^第([一二三四五六七八九十]|\d+)个?(?:任务|视图|页面|看板|todo)$/u.exec(label) ?? (match && /^第([一二三四五六七八九十]|\d+)个$/u.exec(label))
  if (ordinal) {
    const job=jobs[numeral(ordinal[1])-1]
    return job?{target:'task',id:job.id}:{target:'expand'}
  }
  if (!match || /比如|不要|如果|功能|“|「|然后|并且|需要|帮我/u.test(label)) return
  const key=normalize(label)
  if (key.length<2) return
  const exact=jobs.filter(j=>[j.task.title,j.result?.title].some(t=>t && normalize(t)===key))
  const aliases={选题:'topics',选题库:'topics',录制:'recorder',录制台:'recorder',口播录制:'recorder',摄像头录制:'recorder',录口播:'recorder',口播:'recorder',文案:'copy',文档:'document'}
  const found=exact.length?exact:jobs.filter(j=>j.task.kind===aliases[key] || [j.task.title,j.result?.title].some(t=>t && normalize(t).includes(key)))
  if (found.length===1) return {target:'task',id:found[0].id}
  if (found.length>1) return {target:'expand',ambiguous:true}
}
