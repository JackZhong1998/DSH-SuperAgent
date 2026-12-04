/** Compose the desktop-only landing surface without replacing the Web application document. */

const messages = {
  zh: {
    home: '潮汐首页',
    switch: '切换到工作台',
    returnLabel: '切换到潮汐首页',
    workspace: '工作台',
    tide: '潮汐',
    preview: '这里是动效预览。在 PC 客户端中点击此按钮，即可返回原来的应用页。',
    composer: { PROMPT: '输入文字，或拖入文件', FILES: '本地路径引用', ATTACH: '添加本地文件或文件夹', SEND: '发送' },
  },
  en: {
    home: 'Tide home',
    switch: 'Switch to workspace',
    returnLabel: 'Switch to tide home',
    workspace: 'Workspace',
    tide: 'Tide',
    preview: 'This is a visual preview. Open the PC client to switch to your existing workspace.',
    composer: { PROMPT: 'Type or drop a file', FILES: 'Local path references', ATTACH: 'Add local files or folders', SEND: 'Send' },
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
    .replace('>工作台</span>', `>${copy.workspace}</span>`)
    .replace('>潮汐</span>', `>${copy.tide}</span>`)
    .replaceAll(messages.zh.preview, copy.preview)
  for (const [key, value] of Object.entries(copy.composer)) body = body.replaceAll(`__TIDE_${key}__`, value)
  return application.replace('</head>', `${styles}<link rel="stylesheet" href="/gesture/settings.css"><link rel="stylesheet" href="/tide-outline.css"><link rel="stylesheet" href="/tide-orb.css"></head>`)
    .replace(/<body\b([^>]*)>/u, `<body$1 data-tide-home-active data-tide-locale="${locale.startsWith('zh') ? 'zh' : 'en'}">`)
    .replace(/<div id="root"/u, '<div inert id="root"')
    .replace('</body>', `${body}<script type="module" src="/tide-orb.js"></script><script type="module" src="/tide-outline.js"></script><script type="module" src="/gesture/controller.js"></script></body>`)
}
