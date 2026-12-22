/** Compose the desktop-only landing surface without replacing the Web application document. */

const messages = {
  zh: {
    home: '开个会',
    switch: '切换到对话',
    returnLabel: '切换到开个会',
    workspace: '对话',
    tide: '开个会',
    preview: '这里是动效预览。在 PC 客户端中点击此按钮，即可返回原来的应用页。',
    composer: { PROMPT: '补充文字、粘贴链接，或拖入文件', FILES: '本地路径引用', ATTACH: '添加本地文件或文件夹', SEND: '发送' },
  },
  en: {
    home: 'Meeting',
    switch: 'Switch to chat',
    returnLabel: 'Start a meeting',
    workspace: 'Chat',
    tide: 'Meeting',
    preview: 'This is a visual preview. Open the PC client to switch to your existing workspace.',
    composer: { PROMPT: 'Add text, paste a link or drop files', FILES: 'Local path references', ATTACH: 'Add local files or folders', SEND: 'Send' },
  },
} as const

/**
 * Insert the packaged landing surface into an existing Web entry. Both views share one document.
 * @param application - Existing Web entry, including its root and boot scripts.
 * @param template - Self-contained packaged landing preview.
 * @param locale - Accepted desktop UI locale; unsupported landing translations use English.
 * @returns Application entry with a white landing surface above the retained application root.
 */
export function withTideHome(application: string, template: string, locale: string): string {
  const styles = template.match(/<!-- tide-home:styles:start -->([\s\S]*?)<!-- tide-home:styles:end -->/u)?.[1]
  let body = template.match(/<!-- tide-home:body:start -->([\s\S]*?)<!-- tide-home:body:end -->/u)?.[1]
  if (styles === undefined || body === undefined) throw new Error('Desktop tide home template is incomplete')
  const copy = locale.startsWith('zh') ? messages.zh : messages.en
  body = body.replaceAll(messages.zh.returnLabel, copy.returnLabel)
    .replaceAll(messages.zh.home, copy.home)
    .replaceAll(messages.zh.switch, copy.switch)
    .replace('>对话</span>', `>${copy.workspace}</span>`)
    .replaceAll('>开个会</span>', `>${copy.tide}</span>`)
    .replaceAll(messages.zh.preview, copy.preview)
  if (copy === messages.en) body = body.replace('会议列表','Meetings').replace('会议记录','Meeting history')
    .replace('新会议','New meeting').replace('还没有会议记录','No meetings yet')
  for (const [key, value] of Object.entries(copy.composer)) body = body.replaceAll(`__TIDE_${key}__`, value)
  return application.replace('</head>', `${styles}<link rel="stylesheet" href="/gesture/settings.css"><link rel="stylesheet" href="/tide-outline.css"></head>`)
    .replace(/<body\b([^>]*)>/u, `<body$1 data-tide-locale="${locale.startsWith('zh') ? 'zh' : 'en'}">`)
    .replace('</body>', `${body}<script type="module" src="/tide-outline.js"></script><script type="module" src="/gesture/controller.js"></script></body>`)
}
