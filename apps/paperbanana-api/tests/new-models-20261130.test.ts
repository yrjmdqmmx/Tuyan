import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRefineRuntime} from '../../../test-support/refine-runtime.mjs'

const cases = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/new-models-20261130.json',import.meta.url),'utf8'))
const pending = '在线目录已发现；此型号的调用适配尚未核对'

test('November 30 admission rejects pending IDs before I/O and dispatches every approved role unchanged', async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  const runtime = await createRefineRuntime({startServer:false})
  t.after(()=>runtime.close())
  const calls: {url:string; body:any}[] = []
  runtime.legacy.configureRuntimeFetch(async (url:any, options:any) => {
    assert.equal(options.method,'POST')
    const body = JSON.parse(options.body)
    calls.push({url:String(url),body})
    if (String(url).endsWith('/responses')) return Response.json({output:[{type:'message',content:[{type:'output_text',text:'visible'}]}]})
    if (String(url).endsWith('/messages')) return Response.json({content:[{type:'text',text:'visible'}]})
    if (new URL(String(url)).pathname.endsWith(':generateContent')) return Response.json({candidates:[{content:{parts:[{text:'visible'}]}}]})
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
  })
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+runtime.image.toString('base64'),width:120,height:80,size:runtime.image.length}
  for (const row of cases) {
    const {provider,id} = row
    calls.length = 0
    if (!row.selectable) {
      const call = row.output?.includes('image')
        ? runtime.legacy.callImageModel(provider,id,'fixture','figure','1:1','','1K',true)
        : runtime.legacy.callTextModel(provider,id,'fixture','system','user')
      await assert.rejects(call,{message:pending,businessCode:'MODEL_UNAVAILABLE',requestState:'not_sent'})
      if (provider === 'runware' && id === 'ideogram:4.6@precise-edit') {
        await assert.rejects(
          runtime.legacy.callImageModel(provider, id, 'fixture', 'edit', 'auto', image.url),
          {message:pending, businessCode:'MODEL_UNAVAILABLE', requestState:'not_sent'},
        )
      }
      assert.equal(calls.length,0,id)
      continue
    }
    const roles = provider==='tokenhub' ? ['main'] : ['main','vision']
    for (const role of roles) {
      const result = role === 'main'
        ? await runtime.legacy.callTextModel(provider,id,'fixture','system','user')
        : await runtime.legacy.callVisionModel(provider,id,'fixture','method','caption',[image])
      assert.equal(result,'visible',id)
      const {url,body} = calls.at(-1)!
      if (provider === 'gemini') {
        assert.ok(url.includes('/models/'+id+':generateContent'))
        assert.equal(body.generationConfig?.temperature,undefined)
        assert.ok(body.contents[0].parts.some((p:any)=>role==='main' ? p.text : p.inlineData))
      } else {
        assert.equal(body.model,id)
        assert.ok(url.endsWith(provider==='openai' ? '/responses' : provider==='anthropic' ? '/messages' : '/chat/completions'))
        if (role==='vision') assert.match(JSON.stringify(body),/input_image|image_url|"type":"image"/)
      }
    }
    assert.equal(calls.length,roles.length,id)
  }
})
