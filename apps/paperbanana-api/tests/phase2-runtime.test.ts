import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'
import { createServer } from '../src/server.js'
import { jobChanged } from '../src/job-stream.js'

test('smart-v2 through the actual job entry retains DSL source and the compiled SVG', async () => {
  const r = await createRefineRuntime()
  try {
    const dot = 'digraph G { A -> B [label="input"]; }'
    r.legacy.configureRuntimeFetch(async (url: any) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      throw Error('Direct DOT compilation must not call a provider')
    })
    const created = await r.post({
      action: 'createJob',
      provider: 'openai',
      apiKeys: { openai: 'fixture' },
      mainModelName: 'gpt-5.6-sol',
      // An inactive image-model draft must not block direct DOT compilation.
      imageModelName: 'recraft-v3-vector',
      referenceVisionModelName: 'gpt-5.6-sol',
      visionMode: 'none',
      requirements: dot,
      caption: 'Topology test',
      generationPath: 'smart-v2',
      vectorEngine: 'auto',
      outputFormat: 'svg',
      pipelineMode: 'vanilla',
      retrievalSetting: 'none',
      maxCriticRounds: 0,
      numCandidates: 1,
      imageSize: '1K',
      aspectRatio: '16:9'
    })
    assert.equal(created.data.code, 0, JSON.stringify(created.data))
    await r.legacy.drainJobAdmission()
    const job = (await r.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'succeeded', job.error)
    assert.equal(job.vectorEngineUsed, 'graphviz')
    assert.equal(job.sourceCode.content, dot)
    assert.equal(job.resultImages[0].sourceCode.filename, 'figure.dot')
  } finally {
    await r.close()
  }
})
test('internal stream authorizes before headers, updates on writes, closes with done', async () => {
  let status = 'running',
    stages: any[] = []
  const server = createServer({
    config: { gatewayToken: 'fixture', serviceName: 'test', version: 'test' },
    logger: { info() {}, warn() {}, error() {} },
    healthSnapshot: () => ({ ready: true }),
    readinessProbe: () => ({ ready: true }),
    handler: async (ctx) => {
      ctx.response.setHeader('X-Read', '1')
      return ctx.jobReadPrincipal?.userId === 'owner'
        ? { code: 0, job: { id: 'job1', status, stages } }
        : { code: 403, error: 'denied' }
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/internal/jobs/job1/stream'
  try {
    assert.equal((await fetch(url)).status, 401)
    assert.equal(
      (
        await fetch(url, {
          headers: { 'x-paperbanana-gateway-token': 'fixture', 'x-paperbanana-auth-user-id': 'other' }
        })
      ).status,
      403
    )
    const response = await fetch(url, {
      headers: { 'x-paperbanana-gateway-token': 'fixture', 'x-paperbanana-auth-user-id': 'owner' },
      signal: AbortSignal.timeout(8000)
    })
    assert.match(response.headers.get('content-type')!, /event-stream/)
    const reader = response.body!.getReader()
    const read = async () => new TextDecoder().decode((await reader.read()).value)
    assert.match(await read(), /event: snapshot/)
    stages = [{ type: 'render' }]
    jobChanged('job1')
    assert.match(await read(), /event: stage/)
    status = 'succeeded'
    jobChanged('job1')
    let terminal = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      terminal += new TextDecoder().decode(value)
    }
    assert.match(terminal, /event: done/)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('CSV attachment at createJob reaches plot-worker and retains executable source', async () => {
  const runtime = await createRefineRuntime()
  const previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = 'http://plot-fixture.invalid'
  const table = 'group,value\nA,1\nB,3'
  const python = "import matplotlib.pyplot as plt\nplt.bar(['A','B'], [1,3])"
  let submittedCode = ''
  let renders = 0,
    receivedSummary = false
  try {
    runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      const wire = JSON.parse(String(init.body))
      if (String(url) === 'http://plot-fixture.invalid/render') {
        const { renderPlot } = await import('./helpers/plot-worker.js')
        assert.equal(wire.vector_output, true)
        assert.ok(wire.code.includes(python))
        assert.match(wire.code,/^# Tuyan publication theme/)
        submittedCode = wire.code
        renders++
        return Response.json(await renderPlot(wire))
      }
      assert.ok(String(url).startsWith('https://api.openai.com/'))
      const prompt = JSON.stringify(wire)
      receivedSummary ||= prompt.includes('sampleStdDev') && prompt.includes('1.414213')
      const content = prompt.includes('Use python matplotlib') ? python : 'Plot A=1 and B=3 as bars.'
      return Response.json({ output_text: content, choices: [{ message: { content } }] })
    })
    const source = {
      id: 'observations',
      filename: 'observations.csv',
      format: 'csv',
      size: table.length,
      text: table,
      status: 'ready',
      warnings: [],
      sha256: 'a'.repeat(64)
    }
    const created = await runtime.post({
      action: 'createJob',
      provider: 'openai',
      apiKeys: { openai: 'fixture' },
      mainModelName: 'gpt-5.6-sol',
      imageModelName: 'gpt-image-2',
      referenceVisionModelName: 'gpt-5.6-sol',
      generationPath: 'smart-v2',
      sourceMaterials: [source],
      requirements: 'Plot the two supplied observations.',
      outputFormat: 'svg',
      visionMode: 'none',
      pipelineMode: 'vanilla',
      retrievalSetting: 'none',
      maxCriticRounds: 0,
      numCandidates: 1,
      imageSize: '1K',
      aspectRatio: '16:9'
    })
    assert.equal(created.data.code, 0, JSON.stringify(created.data))
    await runtime.legacy.drainJobAdmission()
    const job = (await runtime.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'succeeded', job.error)
    assert.equal(job.vectorEngineUsed, 'plot')
    assert.deepEqual(job.sourceCode, { language: 'python', content: submittedCode, filename: 'figure.py' })
    const stored = runtime.objects.get(job.resultImages[0].objectKey)
    assert.ok(stored)
    assert.match(stored.bytes.toString(), /data-tuyan-layer=/)
    assert.equal(renders, 1)
    assert.equal(receivedSummary, true)
  } finally {
    if (previous === undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL = previous
    await runtime.close()
  }
})

test('owned layering and SVG patch pass through Gateway and Core with BYOK only', async () => {
  const runtime = await createRefineRuntime({ tokenDance: true })
  const svg = '<svg viewBox="0 0 20 20"><text data-tuyan-id="a">A</text><!-- keep --></svg>'
  const mainRoute = { accessProvider: 'openai', modelId: 'gpt-5.6-sol' }
  async function ownedPost(payload: unknown) {
    const response = await fetch(runtime.baseUrl + '/paperbanana-api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tuyan-Figure-Export': '1',
        'x-test-user': 'refine-owner'
      },
      body: JSON.stringify(payload)
    })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  let calls = 0
  try {
    runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      assert.ok(String(url).startsWith('https://api.openai.com/'))
      const ocr = String(init.body).includes('Extract editable labels')
      const answer = JSON.stringify(
        ocr
          ? { labels: [] }
          : { replacements: { a: '<text data-tuyan-id="a">B</text>' }, summary: 'Updated A' }
      )
      calls++
      return Response.json({ output_text: answer, choices: [{ message: { content: answer } }] })
    })
    const patch = {
      action: 'patchSvgElements',
      svg,
      targetIds: ['a'],
      instruction: 'Change A to B',
      mainRoute
    }
    const missing = await ownedPost(patch)
    assert.notEqual(missing.code, 0)
    assert.equal(calls, 0)
    const result = await ownedPost({ ...patch, apiKeys: { openai: 'fixture' } })
    assert.equal(result.code, 0, JSON.stringify(result))
    assert.equal(result.svg, svg.replace('>A<', '>B<'))
    const base = { action: 'decomposeImageLayers', pngBase64: runtime.image.toString('base64'), mainRoute }
    const layers = await ownedPost({ ...base, mode: 'text-extract', apiKeys: { openai: 'fixture' } })
    assert.equal(layers.code, 0, JSON.stringify(layers))
    assert.deepEqual(
      layers.layeredDocument.layers.map((layer: any) => layer.kind),
      ['raster', 'text']
    )
    assert.equal(calls, 2)
    const fal = await ownedPost({ ...base, mode: 'ai-rgba-layers' })
    assert.equal(fal.businessCode, 'FAL_CREDENTIAL_REQUIRED')
    assert.equal(calls, 2)
    const neighborSummaries = [{id:'nearby',tag:'text',text:'Keep this label',bbox:{x:2,y:3,width:12,height:6}}]
    const vision = { ...patch, apiKeys:{openai:'fixture'}, neighborSummaries, previewPngBase64:base.pngBase64 }
    runtime.legacy.configureRuntimeFetch(async (url:string,init:RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({data:[]})
      calls++
      assert.ok(String(url).startsWith('https://api.openai.com/'))
      const wire=String(init.body)
      assert.match(wire,/data:image\/png;base64,/)
      assert.match(wire,/Keep this label/)
      const answer=JSON.stringify({operations:[{op:'setText',targetId:'a',text:'C'}],summary:'Corrected label'})
      return Response.json({output_text:answer,choices:[{message:{content:answer}}]})
    })
    const invalidPreview=await ownedPost({...vision,previewPngBase64:'invalid'})
    assert.equal(invalidPreview.code,400)
    assert.equal(calls,2)
    const visual=await ownedPost(vision)
    assert.equal(visual.code,0,visual.error)
    assert.equal(visual.mode,'operations')
    assert.match(visual.svg,/>C<\/text>/)
    assert.equal(calls,3)
  } finally {
    await runtime.close()
  }
})
