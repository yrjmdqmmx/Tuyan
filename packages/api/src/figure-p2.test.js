import assert from 'node:assert/strict'
import test from 'node:test'

test('P2 features are separate from the shell and send the account-bound component payloads', async t => {
  const shell = await import('@paperbanana/api')
  const p2 = await import('@paperbanana/api/figure-p2')
  const sent = []
  const signal = new AbortController().signal
  t.mock.method(globalThis,'fetch', async (url,init) => {
    assert.equal(init.credentials,'include')
    assert.equal(init.method,'POST')
    assert.equal(init.signal,signal)
    assert.equal(init.cache,'no-store')
    assert.equal(init.headers['X-Workspace-Account'],'owner')
    assert.equal(init.headers['X-Tuyan-Figure-Export'], url === '/api/plus/patch' ? undefined : '1')
    sent.push([url,JSON.parse(init.body)])
    return Response.json({code:0,svg:'<svg/>'})
  })
  const options = {accountId:'owner',signal}
  for (const [action,payload] of Object.entries({
    composeFigurePanels:{layout:'1+2',widthMm:175,panels:[{resultId:'a'.repeat(64)},{jobId:'job',candidateId:1},{svg:'<svg/>'}]},
    compileVectorDsl:{engine:'dot',content:'digraph { x -> y }'},
    renderMappedPlot:{mapping:{figureTypeId:'bar',xColumn:'x',yColumn:'y'},materialFileId:'file'},
    patchSvgElements:{svg:'<svg/>',operations:[{op:'setFill',targetId:'node',value:'red'}]}
  })) {
    if(action !== 'patchSvgElements') assert.equal(shell[action], undefined)
    assert.equal(p2[action],p2[action+'Request'])
    const response = await p2[action]('/api/paperbanana-api/',{...payload,action:'createJob'},options)
    assert.equal(response.code,0)
    assert.deepEqual(sent.pop(),['/api/paperbanana-api',{...payload,action}])
  }
  assert.equal(shell.patchSvgElements,p2.patchSvgElements)
  assert.equal(shell.patchSvgElementsPlus,undefined)
  assert.equal(p2.patchSvgElementsPlus,p2.patchSvgElementsPlusRequest)
  const patch={key:'key',svg:'<svg/>',targetIds:['x'],instruction:'move'}
  await assert.rejects(p2.patchSvgElementsPlus('/api',patch),/账号/)
  assert.equal(sent.length,0)
  await p2.patchSvgElementsPlus('/api/',patch,options)
  assert.deepEqual(sent.pop(),['/api/plus/patch',patch])
})
test('DSL errors keep the line and business code for the recompile panel',async t=>{
  const {compileVectorDsl}=await import('@paperbanana/api/figure-p2')
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:400,businessCode:'VECTOR_DSL_INVALID',line:3,error:'DOT syntax'},{status:400}))
  await assert.rejects(compileVectorDsl('/api',{engine:'dot',content:'bad'}),
    {status:400,message:'DOT syntax',details:{code:400,businessCode:'VECTOR_DSL_INVALID',line:3,error:'DOT syntax'}})
})
