import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';

const credential = randomBytes(32).toString('hex');
const key = {
  id: 'principal-A',
  sha256: createHash('sha256').update(credential).digest('hex'),
  tier: 'research'
};
const workflow = {
  operation: 'create',
  visualCategory: 'method_framework',
  outputFormat: 'png',
  locale: 'zh-CN',
  knowledgeMajor: 1
};
const fixtures = {
  'tuyan.validate_svg': { svg: '<svg>private-sample</svg>' },
  'tuyan.compile_dsl': { engine: 'graphviz', content: 'digraph { A -> B }' },
  'tuyan.compile_topology': { nodes: [{ id: 'a', label: 'A' }], edges: [] },
  'tuyan.render_plot': {
    figureTypeId: 'bar',
    data: { source: 'experiment', units: { value: 'mg' }, rows: [{ label: 'private row', value: 1 }] }
  },
  'tuyan.preflight_figure': { svg: '<svg/>' },
  'tuyan.export_figure': { svg: '<svg/>', format: 'pdf' }
};
async function withGateway(fn, { keys, verify } = {}) {
  const previous = process.env.MCP_TOOLS_API_KEYS;
  if (keys === undefined) delete process.env.MCP_TOOLS_API_KEYS;
  else process.env.MCP_TOOLS_API_KEYS = JSON.stringify(keys);
  const logs = [],
    calls = [];
  let now = 1000,
    server;
  try {
    const app = createApp({
      config: { frontendOrigins: [], trustProxy: false, guestCookie: {} },
      auth: {
        webHandler: () => {
          throw Error('Unexpected auth request');
        }
      },
      backend: {
        async call(...args) {
          calls.push(args);
          return { status: 200, data: { code: 0, tool: args[0].tool } };
        }
      },
      verifyMcpCredential: verify,
      isMaintenance: () => false,
      logger: { info: (_message, fields) => logs.push(fields) },
      nowSeconds: () => now
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    async function rpc(method, params = {}, token = credential, path = '/mcp/tools') {
      const response = await fetch(url + path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(token ? { authorization: 'Bearer ' + token } : {})
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method, params })
      });
      const raw = await response.text();
      const line = raw.split('\n').find((s) => s.startsWith('data: '));
      return { response, body: JSON.parse(line ? line.slice(6) : raw) };
    }
    await fn({
      rpc,
      url,
      logs,
      calls,
      time: (t) => {
        now = t;
      }
    });
  } finally {
    if (previous === undefined) delete process.env.MCP_TOOLS_API_KEYS;
    else process.env.MCP_TOOLS_API_KEYS = previous;
    if (server) await new Promise((resolve) => server.close(resolve));
  }
}
test('absent and malformed key configurations fail closed; anonymous knowledge remains accessible', async () => {
  for (const keys of [undefined, [{ ...key, sha256: 'invalid' }]])
    await withGateway(
      async ({ rpc }) => {
        const r = await rpc('tools/list');
        assert.equal(r.response.status, 503);
        assert.equal(r.body.error.code, -32001);
        const publicList = await rpc('tools/list', {}, null, '/mcp');
        assert.deepEqual(
          publicList.body.result.tools.map((t) => t.name),
          ['tuyan.get_workflow_bundle']
        );
      },
      { keys }
    );
});
test('key auth, CORS, no-store, closed schemas, public resources and seven tool calls', async () => {
  await withGateway(
    async ({ rpc, url, logs, calls }) => {
      for (const token of [null, 'invalid']) {
        const r = await rpc('tools/list', {}, token);
        assert.equal(r.response.status, 401);
        assert.equal(r.body.error.code, -32001);
        assert.equal(r.response.headers.get('cache-control'), 'no-store');
        assert.equal(r.response.headers.get('www-authenticate'), 'Bearer');
      }
      const cors = await fetch(url + '/mcp/tools', { method: 'OPTIONS' });
      assert.match(cors.headers.get('access-control-allow-headers'), /Authorization/);
      const listed = (await rpc('tools/list')).body.result.tools;
      assert.deepEqual(
        listed.map((t) => t.name).sort(),
        ['tuyan.get_workflow_bundle', ...Object.keys(fixtures)].sort()
      );
      assert.ok(listed.every((t) => t.inputSchema.additionalProperties === false));
      assert.ok((await rpc('resources/list')).body.result.resources.length);
      const publicResult = await rpc('tools/call', {
        name: 'tuyan.get_workflow_bundle',
        arguments: workflow
      });
      assert.ok(publicResult.body.result.structuredContent.workflow);
      for (const [name, args] of Object.entries(fixtures)) {
        const r = await rpc('tools/call', { name, arguments: args });
        assert.equal(r.body.result?.structuredContent?.tool, name, JSON.stringify(r.body));
        const [payload, ctx, options] = calls.at(-1);
        assert.deepEqual(payload, { action: 'mcpExecuteTool', tool: name, arguments: args });
        assert.deepEqual(ctx, {});
        assert.match(options.mcpPrincipal, /^[a-f0-9]{64}$/);
        assert.equal(options.authUserId, undefined);
      }
      const denied = await rpc('tools/call', {
        name: 'tuyan.export_figure',
        arguments: { format: 'svg', jobId: 'job', candidateId: 1 }
      });
      assert.ok(denied.body.error || denied.body.result?.isError);
      assert.equal(calls.length, 6);
      const tooBig = await rpc('tools/call', {
        name: 'tuyan.validate_svg',
        arguments: { svg: 'x'.repeat(2 * 1024 * 1024) }
      });
      assert.equal(tooBig.response.status, 413);
      assert.ok(logs.some((row) => row.tool === 'tuyan.render_plot' && row.tier === 'research'));
      for (const row of logs)
        assert.deepEqual(
          Object.keys(row).sort(),
          ['method', 'tool', 'principalHash', 'tier', 'status', 'durationMs'].sort()
        );
      for (const secret of [credential, key.sha256, key.id, 'private row', 'private-sample', 'digraph'])
        assert.ok(!JSON.stringify(logs).includes(secret));
    },
    { keys: [key] }
  );
});
test('injected verifier, per-tool scopes and sliding window per principal', async () => {
  const observed = [];
  await withGateway(
    async ({ rpc, time }) => {
      time(1000);
      assert.equal((await rpc('ping')).response.status, 200);
      time(1040);
      assert.equal((await rpc('ping')).response.status, 200);
      time(1059);
      const limited = await rpc('ping');
      assert.equal(limited.response.status, 429);
      assert.equal(limited.response.headers.get('retry-after'), '1');
      const other = await rpc(
        'tools/call',
        { name: 'tuyan.export_figure', arguments: fixtures['tuyan.export_figure'] },
        'other'
      );
      assert.equal(other.response.status, 403);
      time(1060);
      assert.equal((await rpc('ping')).response.status, 200);
      assert.equal((await rpc('ping')).response.status, 429);
      assert.equal(observed.length, 6);
    },
    {
      verify: (token, request) => {
        observed.push(request.method);
        return {
          id: token === credential ? 'p1' : 'p2',
          tier: 'test',
          scopes: ['tuyan.validate_svg'],
          rateLimitPerMinute: 2
        };
      }
    }
  );
});

test('compile_dsl advertises compatible syntax and rejects retired TikZ before Core', async () => {
  await withGateway(async ({ rpc, calls }) => {
    const list = await rpc('tools/list');
    const tool = list.body.result.tools.find(({ name }) => name === 'tuyan.compile_dsl');
    assert.deepEqual(tool.inputSchema.properties.engine.enum, ['graphviz', 'mermaid', 'smiles', 'elk-json']);
    assert.match(tool.description, /Mermaid.*ELK/);
    const { body, response } = await rpc('tools/call', {
      name: tool.name, arguments: { engine: 'tikz', content: 'example' }
    });
    assert.equal(response.status, 400);
    assert.equal(body.error.code, -32602);
    assert.match(body.error.message, /TikZ.*ELK/);
    assert.equal(calls.length, 0);
  }, { keys: [key] });
});
