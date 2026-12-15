import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { executeMcpTool } from '../src/mcp-tools.js'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'
// @ts-expect-error the Gateway entry points are executable ESM.
import { createApp } from '../../auth-gateway/src/app.js'
// @ts-expect-error the Gateway transport is executable ESM.
import { createBackendClient } from '../../auth-gateway/src/backend-client.js'

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><text data-tuyan-layer="labels" x="4" y="30">Sample</text></svg>'
const graph = {
  nodes: [
    { id: 'a', label: 'Input' },
    { id: 'b', label: 'Output' }
  ],
  edges: [{ source: 'a', target: 'b' }],
  groups: [{ id: 'stage', label: 'Group', nodeIds: ['a'] }],
  layout: { direction: 'DOWN' }
}
const plot = {
  figureTypeId: 'bar',
  data: {
    rows: [
      { label: 'A', value: 3 },
      { label: 'B', value: 6 }
    ],
    source: 'test fixture',
    units: { value: 'mg' }
  },
  options: { showGrid: true, widthMm: 85, dpi: 150 },
  exportFormats: ['svg', 'png', 'pdf', 'eps']
}
const unavailable = async () => {
  throw Error('Unexpected plot call')
}
test('MCP preserves SVG byte limits and distinguishes worker capacity from bad plot input', async () => {
  await assert.rejects(executeMcpTool('tuyan.validate_svg', {svg:'测'.repeat(1_800_000)}, unavailable), /5 MiB.*5242880/)
  await assert.rejects(executeMcpTool('tuyan.render_plot', plot, async () => ({
    base64:'', error:'render capacity exceeded'
  })), {status:503, message:/PLOT_WORKER_BUSY/})
})
test('Core rejects account references, extra executable fields and unsupported input before rendering', async () => {
  for (const name of ['tuyan.export_figure', 'tuyan.preflight_figure']) {
    for (const source of [
      { jobId: 'job', candidateId: 0 },
      { resultId: 'a'.repeat(64) },
      { source: { kind: 'svg', svg, jobId: 'job' } }
    ])
      await assert.rejects(
        executeMcpTool(
          name,
          { ...(name.endsWith('export_figure') ? { format: 'svg' } : {}), ...source },
          unavailable
        )
      )
  }
  await assert.rejects(executeMcpTool('tuyan.render_plot', { ...plot, code: 'print(1)' }, unavailable))
  await assert.rejects(
    executeMcpTool(
      'tuyan.render_plot',
      { ...plot, data: { ...plot.data, options: { python: 'print(1)' } } },
      unavailable
    )
  )
  await assert.rejects(
    executeMcpTool('tuyan.validate_svg', { svg: svg.replaceAll('text', 'foreignObject') }, unavailable)
  )
  await assert.rejects(
    executeMcpTool('tuyan.compile_dsl', { engine: 'tikz', content: 'example' }, unavailable), /TikZ.*ELK/
  )
  await assert.rejects(
    executeMcpTool('tuyan.compile_dsl', { engine: 'python', content: 'print(1)' }, unavailable)
  )
  await assert.rejects(
    executeMcpTool(
      'tuyan.compile_topology',
      { ...graph, edges: [{ source: 'a', target: 'absent' }] },
      unavailable
    )
  )
})
test('all executable tools cross authenticated Gateway and internal Core, render real local plot files', async () => {
  const runtime = await createRefineRuntime({ tokenDance: true }),
    previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = 'http://mcp-plot-worker.invalid'
  const principalKey = randomBytes(32).toString('hex')
  const backend = createBackendClient({
    mode: 'node',
    url: runtime.baseUrl + '/core/paperbanana-api',
    gatewayToken: 'local-refine-gateway',
    timeoutMs: 30000
  })
  const gateway = createApp({
    config: { trustProxy: false, frontendOrigins: [], guestCookie: {}, backend: {} },
    auth: {
      webHandler: () => {
        throw Error('Unexpected auth request')
      }
    },
    isMaintenance: () => false,
    backend,
    logger: { info() {} },
    verifyMcpCredential: (token: string) =>
      token === principalKey ? { id: 'test-principal', tier: 'test' } : null
  })
  const server = gateway.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  let renders = 0
  runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://mcp-plot-worker.invalid/render')
    const wire = JSON.parse(String(init.body))
    assert.match(wire.code, /^# Tuyan deterministic figure renderer/)
    assert.deepEqual(wire.export_formats, plot.exportFormats)
    assert.equal(wire.width_mm, 85)
    const python = process.env.TUYAN_QA_PYTHON || 'python3'
    const bridge =
      'import json,sys;from render_worker import run_render;b=json.load(sys.stdin);print(json.dumps(run_render(b.pop("code"),**b)))'
    const { token: _, ...args } = wire
    const bytes = execFileSync(python, ['-c', bridge], {
      cwd: fileURLToPath(new URL('../../plot-worker/', import.meta.url)),
      input: JSON.stringify(args),
      maxBuffer: 16 * 1024 * 1024
    })
    renders++
    return Response.json(JSON.parse(bytes.toString()))
  })
  async function call(name: string, args: unknown) {
    const response = await fetch(base + '/mcp/tools', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + principalKey,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'tuyan.' + name, arguments: args }
      })
    })
    const rpc = await response.json()
    assert.ok(rpc.result?.structuredContent, JSON.stringify(rpc).slice(0, 400))
    return rpc.result.structuredContent
  }
  try {
    const validation = await call('validate_svg', { svg })
    assert.equal(validation.width, 120)
    assert.deepEqual(validation.geometry, { text: 1 })
    assert.deepEqual(validation.layers, ['labels'])
    for (const [engine, content] of [
      ['graphviz', 'digraph { A -> B }'],
      ['mermaid', 'flowchart LR\nA --> B'],
      ['smiles', 'CCO'],
      ['elk-json', JSON.stringify({ children: [{ id: 'a' }], edges: [] })]
    ]) {
      const out = await call('compile_dsl', { engine, content })
      assert.match(out.svg, /data-tuyan-layer=/)
      if (engine === 'mermaid') {
        assert.equal(out.vectorEngineUsed, 'elk')
        assert.equal(out.vectorInputSyntax, 'mermaid')
        assert.equal(out.sourceCode.language, 'mermaid')
      }
    }
    assert.match((await call('compile_topology', graph)).svg, /Output/)
    const files = (await call('render_plot', plot)).files
    assert.deepEqual(Object.keys(files), plot.exportFormats)
    assert.equal(Buffer.from(files.pdf, 'base64').subarray(0, 5).toString(), '%PDF-')
    assert.equal(Buffer.from(files.eps, 'base64').subarray(0, 4).toString(), '%!PS')
    assert.equal(renders, 1)
    assert.equal((await call('preflight_figure', { svg })).typography.textCount, 1)
    assert.equal((await call('export_figure', { svg, format: 'svg' })).file.mimeType, 'image/svg+xml')
    const denied = await backend.call({
      action: 'mcpExecuteTool',
      tool: 'tuyan.validate_svg',
      arguments: { svg }
    })
    assert.equal(denied.status, 403)
    const unauthenticated = await fetch(runtime.baseUrl + '/core/paperbanana-api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-paperbanana-mcp-principal': 'a'.repeat(64) },
      body: JSON.stringify({ action: 'mcpExecuteTool', tool: 'tuyan.validate_svg', arguments: { svg } })
    })
    assert.equal(unauthenticated.status, 401)
    const external = await fetch(base + '/paperbanana-api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'mcpExecuteTool', tool: 'tuyan.validate_svg', arguments: { svg } })
    })
    assert.equal(external.status, 403)
  } finally {
    if (previous === undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL = previous
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
  }
})
