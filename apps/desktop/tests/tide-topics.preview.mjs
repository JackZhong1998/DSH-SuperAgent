// Offline visual fixture. Build an isolated page with the production renderer, no service calls.
import { readFileSync, writeFileSync } from 'node:fs'
const renderer = readFileSync(new URL('../renderer/tide-topics.js',import.meta.url),'utf8')
const examples = [
  ['沟通方法','开会没人接话，试试换掉最后一句','把“大家还有意见吗”改成一个有具体选项的问题。','下次开会，先别问大家还有意见吗。把方案里最难拍板的地方挑出来，直接问，如果这周只能做一件事，你会先选哪一个？给同事十秒钟想一想，再让大家说出理由。'],
  ['职场观察','为什么越靠谱的人，手里的杂活越多？','从一次临时救场，拆解责任边界是怎样消失的。','有次同事请我帮忙整理会议纪要。第二次，大家就默认我会记。后来我学会在接手时多说一句，今天我来，下周谁接？'],
  ['工作复盘','周报只写三行，老板还会追问吗？','拿一段流水账做对照，展示结果、障碍和下一步。','第一行写本周解决了什么，第二行写还卡在哪，第三行写需要谁在什么时候做什么决定。把背景资料附在最后，想看的人自己点开。'],
  ['沟通方法','遇到一句“尽快”，怎么问清截止时间','用交付范围换取明确的时间约定，避免来回猜。','下午三点可以给你框架，明天十点可以交完整稿。你更需要哪一版？这句话同时说明了时间和范围。'],
  ['工作复盘','下班前的十分钟，留给明天的自己','在关掉电脑前，写下明早可以直接开始的第一个动作。','别写明天继续改方案。写下打开第三页，把上周的转化率补进表格。第一步越清楚，第二天越容易开始。'],
  ['职场观察','第一次带新人，别急着把答案说出来','从一个被反复追问的问题，讲清如何交接判断标准。','先问新人打算怎么选，再让他说说最担心哪个风险。你补充的应该是他没看到的判断依据。'],
]
const result = {title:'职场成长 · 口播策划',blocks:examples.map(([category,heading,body,script])=>({type:'topic',category,heading,body,script}))}
writeFileSync(process.argv[2], `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>选题库 · 交互评测</title><body style="margin:clamp(12px,3vw,40px)"><script type="module">
${renderer}
const view=topicLibrary(document,${JSON.stringify(result)},{storageId:'fixture',use(text){document.querySelector('dialog p').textContent=text;document.querySelector('dialog').showModal()}})
const css=document.createElement('style');css.textContent=view.styles;document.head.append(css);document.body.append(view.root)
</script><dialog style="max-width:420px;border:1px solid #ddd;border-radius:14px"><strong>录制台传稿测试</strong><p></p><form method="dialog"><button>返回</button></form></dialog></body></html>`)
