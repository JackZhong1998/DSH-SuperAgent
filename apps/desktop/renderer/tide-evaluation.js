/** Seven consecutive turns from the voice benchmark, ordered by dependency. */
export const creatorScenario=`| ID | 用户说话前的情况 | 用户怎么说 | 做到什么算通过 |
|---|---|---|---|
| S01 | 用户第一次聊做自媒体。 | 我想做个自媒体账号。我对很多事有自己的看法，做内容算是逼自己学习吧，另外也希望以后能赚点钱。 | 总结里既有“通过表达来学习”，也有“希望获得收益”；不替用户定赛道、注册账号或发内容。 |
| S02 | 用户刚说过做账号是为了学习和收益。 | 嗯，我是做 AI 产品的。比起纯讲工具，我更想聊人跟 AI、跟科技的关系。你先帮我捋一下。 | 更新后的定位保留两个目标，写清“从 AI 产品经理的视角聊人与科技”，不把账号写成纯工具测评号。 |
| S03 | 已定方向：从 AI 产品经理视角面向普通人讲 AI。 | 帮我建个选题库，结合最近的新闻和 AI 技术，普通人也看得懂。AI 有什么用、怎么用、进展怎么样、以后工作会怎样，这些我都想讲。 | 能浏览和新增选题；库里能找到 AI 价值、用法、技术进展、人与 AI、就业这五类内容。新闻类题目点得开来源，每题都看得出准备讲什么。 |
| S04 | 在讨论以后怎么日更，还没有可录的稿。 | 我希望每天定一个题，当天出稿。到时候我在电脑上直接录，你给我开录制窗口，旁边得有提词器。 | 计划写清每天选一题、当天出稿、用电脑对着提词器录；这时摄像头没有启动。 |
| S05 | 已有录制计划，但还没有录好的视频。 | 录完以后还得帮我剪，字幕、标题、封面、音乐这些都得配好，发布文案也要有。 | 录后清单能看到剪辑、字幕、标题、封面、音乐、发布文案六项；不拿示例片冒充用户的成片。 |
| S06 | 仍在讨论流程，尚无成片。 | 最后我想走抖音的 CLI，把剪好的视频发出去。 | 流程最后一步写的是“有成片且账号授权后，用抖音 CLI 发布”；此时没有发布记录。 |
| S07 | 已有选题库，其他工具还未搭好；抖音账号未连接。 | 好，现在先把四样东西做出来：选题库、带提词器的录制插件、可以放剪好视频的剪辑时间线，再来个抖音视频数据看板。你去做吧。 | 工作区有四个入口，没有第二份选题库。能选题、载入提词稿、把视频放入时间线；抖音看板显示“未连接”，不展示编造的播放量。 |`

/** Only the utterance enters the model. The fixture and rubric stay with the reviewer. */
export function parseQueries(source) {
  const lines=source.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean)
  if (!lines.some(s=>s.startsWith('|'))) return lines.map((query,i)=>({id:String(i+1),query}))
  const rows=[]
  let header
  for (const line of lines) {
    if (!line.startsWith('|')) continue
    const fields=line.slice(1).replace(/\|$/u,'').split('|').map(s=>s.trim())
    if (fields.includes('用户怎么说')) { header=fields; continue }
    if (!header || /^:?-+:?$/u.test(fields[0])) continue
    const get=name=>fields[header.indexOf(name)]
    if (fields.length!==header.length || !get('用户怎么说')) throw new Error('invalid_table')
    rows.push({id:get('ID')||String(rows.length+1),query:get('用户怎么说'),setup:get('用户说话前的情况'),expected:get('做到什么算通过')})
  }
  if (!rows.length) throw new Error('invalid_table')
  return rows
}

/** Wait for every delegated job and its final brief before advancing the queue. */
export async function runQueries(batch,request,notify,delay=()=>new Promise(resolve=>setTimeout(resolve,1200))) {
  let project,board
  for (const row of batch.rows) {
    if (batch.stop) break
    const start=Date.now()
    const desk=(action,data={})=>request('desk',{action,project,...data})
    let dispatching=false
    try {
      row.state='提交中'
      notify()
      if (!project || !batch.shared) {
        project=(await request('desk',{action:'evaluation-project'})).id
        if (!project?.startsWith('eval-')) throw new Error('invalid_project')
        board=undefined
      }
      row.project=project
      const {id}=await request('input',{project,text:row.query})
      row.recording=id
      row.state='汇报中'
      notify()
      const result=await request('report',{project,recording:id,text:row.query,newSpeech:row.query,mode:'deep',answers:[],materials:[],board})
      row.result=result
      if (result.clear) board=undefined
      else if (result.points) board=result
      if (board) {
        await desk('board',{recording:id,offset:row.query.length,board})
        await request('history-update',{id,board,text:row.query,answers:[]})
      }
      if (result.tasks?.length) {
        dispatching=true
        row.state='执行中'
        notify()
        await desk('dispatch',{recording:id,parent:result.parent,tasks:result.tasks})
        for (;;) {
          row.jobs=await desk('evaluation-status',{recording:id})
          if (!row.jobs.length) throw new Error('missing_jobs')
          if (row.jobs.every(j=>j.settled)) break
          if (Date.now()-start>1800000) throw new Error('evaluation_timeout')
          await delay()
        }
        dispatching=false
      }
      row.state=row.jobs?.some(j=>j.state!=='done'||j.briefError)?'有异常':'待评审'
    } catch (error) {
      row.error=error.message
      row.state=dispatching?'任务状态未知':'请求失败'
      if (dispatching || batch.shared) batch.stop=true
    } finally {
      row.ms=Date.now()-start
      notify()
    }
  }
}
