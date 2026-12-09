import assert from 'node:assert/strict'
import test from 'node:test'
import { decomposeImageLayersRequest, patchSvgElementsRequest } from './figure-layering.js'

test('figure SDK sends credential references with the account-bound request', async t => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/paperbanana-api')
    assert.equal(init.credentials, 'include')
    assert.equal(init.headers['X-Workspace-Account'], 'owner')
    assert.equal(init.headers['X-Tuyan-Figure-Export'], '1')
    sent.push(JSON.parse(init.body))
    return Response.json({ code: 0 })
  })
  const main = { libraryModelId: 'model', connectionId: 'writer', accessProvider: 'openai', modelId: 'example' }
  const patch = { svg: '<svg/>', targetIds: ['label'], instruction: 'Edit label', credentialSource: { libraryRevision: 3, main } }
  const layers = { pngBase64: 'cG5n', mode: 'ai-rgba-layers', credentialSource: { libraryRevision: 3, falConnectionId: 'layers' } }
  await patchSvgElementsRequest('', patch, { accountId: 'owner' })
  await decomposeImageLayersRequest('', layers, { accountId: 'owner' })
  assert.deepEqual(sent, [{ ...patch, action: 'patchSvgElements' }, { ...layers, action: 'decomposeImageLayers' }])
})
