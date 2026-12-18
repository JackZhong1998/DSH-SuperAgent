import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { accessSync, constants } from 'node:fs'

const run=promisify(execFile)
const require=createRequire(new URL('../../../node_modules/.pnpm/node_modules/tide.js',import.meta.url))
function executable() {
  try {
    const binary=join(dirname(require.resolve('@larksuite/cli/package.json')),'bin',process.platform==='win32'?'lark-cli.exe':'lark-cli')
    accessSync(binary,constants.X_OK)
    return binary
  } catch { return 'lark-cli' }
}

export function documentContent(result) {
  const title=result.title.replace(/[<>&\r\n]/gu,' ')
  const sections=result.answer?.sections ?? result.blocks
  return ['<title>'+title+'</title>',result.intro,...sections.flatMap(b=>[
    b.heading && '## '+b.heading,b.body,...(b.items ?? []).map(line=>'- '+line),b.script,
  ])].filter(Boolean).join('\n\n')
}

// One explicit user gesture, one approved version. Never grant the model CLI access.
export async function saveDocument(result,signal,invoke=run) {
  let stdout
  try {
    const output=await invoke(executable(),['docs','+create','--doc-format','markdown','--content',documentContent(result)],
      {signal,timeout:45000,maxBuffer:1024*1024})
    stdout=output.stdout
  } catch (error) {
    throw new Error(error.code==='ENOENT'?'feishu_missing':'feishu_failed')
  }
  const url=stdout.match(/https:\/\/[a-z0-9.-]+\.(?:feishu\.cn|larksuite\.com)\/(?:docx|docs|wiki)\/[a-z0-9]+/iu)?.[0]
  if (!url) throw new Error('feishu_unconfirmed')
  return url
}
