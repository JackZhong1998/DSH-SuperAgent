import {createRequire} from 'node:module'
import {homedir,tmpdir} from 'node:os'
import {readFileSync,mkdtempSync,cpSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {classify} from '../voice-pipeline/recorder.mjs'
import {conversation} from '../voice-pipeline/canvas.mjs'

export async function boot() {
  const require=createRequire(new URL('../../../node_modules/.pnpm/node_modules/eval.js',import.meta.url))
  const source=(process.env.DSH_HOME ?? homedir()+'/.dsh')+'/profiles/desktop'
  const temp=mkdtempSync(tmpdir()+'/tide-text-eval-')
  process.env.DSH_HOME=temp
  cpSync(source,temp+'/profiles/desktop',{recursive:true,verbatimSymlinks:true})
  process.env.DSH_CLIENT_VERSION ??= JSON.parse(readFileSync(new URL('../../../package.json',import.meta.url))).version
  process.env.DSH_PRIMARY_RUNTIME ??= fileURLToPath(new URL('../.desktop-build/targets/mac-arm64/runtime/primary-runtime',import.meta.url))
  const {runProfile}=await import(require.resolve('@deepseek-ai/dsh/profile-boot'))
  const {loadProfileDirectory,loadLayeredEnv}=await import(require.resolve('@deepseek-ai/dsh-app-boot'))
  const installAnchor=require.resolve('@deepseek-ai/dsh/package.json')
  const profile=loadProfileDirectory('dsh',process.env.DSH_HOME+'/profiles/desktop',installAnchor)
  for(const patch of profile.patches??[]) for(const entry of patch.insert??[]) {
    if(entry.id==='tide-voice-pipeline') entry.name=new URL('../voice-pipeline/plugin.mjs',import.meta.url).href
  }
  const app=await runProfile({environment:loadLayeredEnv('dsh'),profile:'desktop',resolvedProfile:{profile,installAnchor},
    patchFiles:[],args:['--no-open','--host','127.0.0.1','--port','0']})
  const {ctx}=app
  return {
    close:()=>app.shutdown.shutdown(0),
    async request(op,p) {
      if(op==='classify') return classify(ctx,p,AbortSignal.timeout(3500))
      return conversation(ctx,op,p,AbortSignal.timeout(30000))
    },
    async settle(id,rpcId) {
      const start=Date.now()
      while(Date.now()-start<120000) {
        await wait(150)
        const obs=await ctx.sessionQuery.observeSession(id,{projectionMode:'none'})
        try {
          const index=obs.events.findIndex(e=>e.type==='user/message' && e.data.source?.rpcId===rpcId)
          if(index<0) continue
          const events=obs.events.slice(index)
          const children=events.filter(e=>e.type==='subagent/catalog').map(e=>e.data.childId)
          const end=events.findLast(e=>e.type==='turn/end')
          if(!end || ctx.agents.get(id)?.status==='running'||children.some(child=>ctx.agents.get(child)?.status==='running')) continue
          const tools=events.filter(e=>e.type==='tool/call').map(e=>e.data.name)
          return {children,tools,reason:end.data.reason.kind}
        } finally {obs[Symbol.dispose]()}
      }
      throw Error('turn_timeout')
    },
  }
}
