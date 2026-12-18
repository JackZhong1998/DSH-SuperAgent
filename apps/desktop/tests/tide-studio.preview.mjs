import {readFileSync,writeFileSync} from 'node:fs'
const read=name=>readFileSync('renderer/'+(name==='-render.js'?'tide-render.js':'tide-studio'+name),'utf8')
writeFileSync(process.argv[2],`<!DOCTYPE html><meta charset="utf-8"><title>潮汐 · 插件验收</title><header><button>历史</button></header><script type="module">
${read('-core.js')}
${read('-render.js')}
${read('.js').replace(/^import .*$/gm,'').replace("const style=add(root,'link')","const style=add(root,'style')").replace("style.href='/tide-studio.css'",'style.textContent='+JSON.stringify(read('.css')))}
if(location.hash==='#gallery'){
document.querySelector('header').remove()
document.body.style.cssText='margin:0;display:grid;grid-template-columns:repeat(5,20vw);background:#eceeea'
for(let i=0;i<tools.length;i++){
 const tile=add(document.body,'div')
 tile.style.cssText='height:13.7vw;overflow:hidden'
 const frame=add(tile,'iframe')
 frame.style.cssText='width:1200px;height:820px;border:none;transform-origin:top left;transform:scale('+innerWidth/6000+')'
 frame.src=location.pathname+'#'+i
}
}else{
const project='review'
const m=openStudio(project,localStorage,{})
if(!m.read().topics.length){
for(const title of ['AI 产品经理的一天','做周报，先把三句话写清楚','为什么开会总是没有结论？']) await m.run('topic.add',{title})
await m.run('draft.save',{text:'上周，我参加了三次讨论同一个问题的会议。直到第三次，有人问，我们今天要拍板的到底是哪一件事？\\n\\n这句话改变了会议的走向。'})
await m.run('update',{rows:[['短视频',12800],['直播',8200],['搜索',6200],['主页',4100]],tasks:[{title:'确认周末拍摄脚本',date:'2026-12-15',done:false},{title:'剪辑会议片段',date:'2026-12-16',done:true}],places:[{name:'广州塔',lat:23.106,lon:113.324},{name:'沙面',lat:23.109,lon:113.24},{name:'白云山',lat:23.18,lon:113.29}],doc:m.read().topics.at(-1).draft,shots:['清晨，会议室里空无一人','镜头推向桌上的会议纪要','人物抬头，画面切入采访'].map(text=>({text,seconds:5}))})
await m.run('canvas.add',{kind:'image',prompt:'日出时的广州，窗边投下柔和的影子'})
await m.run('canvas.add',{kind:'video',prompt:'缓慢推镜，进入会议室'})
}
if(!location.hash && !m.read().clips.length){
const cv=document.createElement('canvas')
cv.width=640;cv.height=360
const ctx=cv.getContext('2d'),stream=cv.captureStream(24),rec=new MediaRecorder(stream)
const chunks=[]
rec.ondataavailable=e=>chunks.push(e.data)
const end=new Promise(resolve=>rec.onstop=resolve)
rec.start()
for(let i=0;i<60;i++){
ctx.fillStyle='#234135';ctx.fillRect(0,0,640,360);ctx.fillStyle='#f9fcf0';ctx.font='32px sans-serif';ctx.fillText('TIDE   /   0'+(i/24).toFixed(2),190,190)
await new Promise(r=>setTimeout(r,42))
}
rec.stop();await end;stream.getTracks().forEach(t=>t.stop())
await media('sample',new Blob(chunks,{type:rec.mimeType}))
await m.run('clip.add',{asset:'sample',duration:2.4})
await m.run('seek',{time:1})
}
mountStudio({request:async()=>{throw Error('请在桌面端使用 AI 服务')},desk:{project},archive:{trigger:document.querySelector('button')}},document.querySelector('header')).route('打开'+tools[Number(location.hash.slice(1)||6)])
}
</script>`)
