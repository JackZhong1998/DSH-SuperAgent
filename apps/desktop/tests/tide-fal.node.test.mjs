import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createFalHandler} from '../src/tide-fal.ts'

test('FAL only submits to known models, keeps credentials private and supports queue recovery', async()=>{
  const calls=[]
  const route=createFalHandler(async(url,options)=>{
    calls.push([url,options])
    return Response.json({request_id:'sample',status:'COMPLETED',video:{url:'https://v3.fal.media/files/movie.mp4'}})
  },'')
  const request=async(payload,origin='dsh-app://app')=>route(new Request('dsh-app://app/tide-fal',{
    method:'POST',headers:{origin,'x-tide-studio':'1'},body:JSON.stringify(payload),
  }))
  assert.equal((await request({action:'configure',key:'fake'},'https://example.org')).status,403)
  assert.equal((await request({action:'submit',kind:'image',prompt:'你好'})).status,400)
  assert.deepEqual(await (await request({action:'configure',key:'test-key'})).json(),{configured:true})
  for(const [kind,image,model] of [['image',undefined,'flux/schnell'],['video',undefined,'wan/v2.2-a14b/text-to-video'],['video','data:image/png;base64,YQ==','wan/v2.2-a14b/image-to-video']]){
    const result=await request({action:'submit',prompt:'风吹过草地',kind,image})
    assert.equal((await result.json()).id,'sample')
    const [url,options]=calls.at(-1)
    assert.equal(url,'https://queue.fal.run/fal-ai/'+model)
    assert.equal(options.headers.Authorization,'Key test-key')
    assert.equal(JSON.parse(options.body).image_url,image)
  }
  const job={kind:'video',id:'sample'}
  assert.equal((await request({...job,action:'status',id:'../x'})).status,400)
  assert.equal((await (await request({...job,action:'status'})).json()).status,'COMPLETED')
  assert.equal(calls.at(-1)[0],'https://queue.fal.run/fal-ai/wan/requests/sample/status')
  assert.equal((await (await request({...job,action:'result'})).json()).url,'https://v3.fal.media/files/movie.mp4')
  await request({...job,action:'cancel'})
  assert.equal(calls.at(-1)[1].method,'PUT')
})
