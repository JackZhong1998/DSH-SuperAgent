import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { TideOutlineController } from '../renderer/tide-outline.js'
import { tools } from '../renderer/tide-studio-core.js'

test('typed Tide tasks open all ten built-ins without duplicate agent jobs',async()=>{
  const dom=new JSDOM(readFileSync(new URL('../renderer/tide-home.html',import.meta.url),'utf8'),{url:'https://tide.test',pretendToBeVisual:true})
  const {document,localStorage}=dom.window
  dom.window.HTMLMediaElement.prototype.pause=()=>{}
  const old=Object.getOwnPropertyDescriptors(globalThis)
  Object.defineProperties(globalThis,{document:{value:document,configurable:true},localStorage:{value:localStorage,configurable:true}})
  const calls=[]
  let controller
  try{
    controller=new TideOutlineController({document,managed:true,request:async op=>{
      calls.push(op)
      return op==='desk'?{jobs:[],revision:1,previews:[]}:{}
    }})
    const root=Array.from(document.body.children).find(e=>e.shadowRoot?.querySelector('dialog'))?.shadowRoot
    assert.ok(root)
    // jsdom does not implement modal top-layer presentation.
    root.querySelector('dialog').showModal=function(){this.setAttribute('open','')}
    for(const [i,name] of tools.entries()){
      controller.start({typed:{id:'test-'+i,text:'帮我打开'+name}})
      await new Promise(resolve=>setImmediate(resolve))
      assert.equal(root.querySelector('dialog[open] h1')?.textContent,name)
    }
    const settle=()=>new Promise(resolve=>setImmediate(resolve))
    controller.studio.open(0)
    for(const text of ['第一期','第二期']){
      root.querySelector('main input').value=text
      Array.from(root.querySelectorAll('main button')).find(b=>b.textContent==='加入选题').click()
      await settle()
    }
    assert.equal(root.querySelector('article h2').textContent,'第二期')
    controller.start({typed:{id:'pick',text:'选择第一条选题。'}})
    await settle()
    assert.equal(root.querySelector('article h2').textContent,'第一期')
    assert.equal(controller.studio.route('选择第九条选题'),false)
    controller.studio.open(8)
    assert.equal(root.querySelectorAll('.month button').length,42)
    const selected=root.querySelector('.picked').getAttribute('aria-label')
    root.querySelector('[aria-label="下个月"]').click()
    await settle()
    assert.notEqual(root.querySelector('.picked').getAttribute('aria-label'),selected)
    assert.ok(!calls.includes('report')&&!calls.includes('execute'))
  }finally{
    controller?.dispose()
    dom.window.close()
    for(const key of ['document','localStorage']){
      if(old[key])Object.defineProperty(globalThis,key,old[key])
      else delete globalThis[key]
    }
  }
})
