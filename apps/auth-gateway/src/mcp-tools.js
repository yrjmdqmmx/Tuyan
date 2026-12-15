import { TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { fromJsonSchema, McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import {
  KNOWLEDGE_VERSION,
  WORKFLOW_INPUT_SCHEMA,
  getWorkflowBundle,
  validateWorkflowInput,
  listResources,
  readResource
} from '@paperbanana/tuyan-knowledge';
import { MCP_TOOL_SCHEMAS, validateMcpTool } from '../../../packages/api/src/mcp-tool-contract.mjs';

const digest = (value) => createHash('sha256').update(value).digest();
const publicTool = 'tuyan.get_workflow_bundle';
const descriptions = {
  'tuyan.validate_svg':
    'Validate an inline SVG and return its dimensions, geometry count and semantic layers.',
  'tuyan.compile_dsl':
    'Compile offline Graphviz DOT, SMILES or ELK JSON. Mermaid is a compatible input subset rendered by ELK.',
  'tuyan.compile_topology':
    'Lay out labeled nodes and directed edges as SVG. Optional groups contain nodeIds.',
  'tuyan.render_plot':
    'Render a deterministic figure from figureTypeId and data or figureData with source, units and rows. Requested files are returned as base64 keyed by format.',
  'tuyan.preflight_figure':
    'Audit one inline SVG, PNG or layered document at its final publication width. Optionally apply deterministic vector fixes.',
  'tuyan.export_figure': 'Export one inline SVG, PNG or layered document to a publication file.'
};
const methods = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'tools/call',
  'tools/list'
]);
const knownTool = (name) =>
  typeof name === 'string' && (name === publicTool || Object.hasOwn(MCP_TOOL_SCHEMAS, name));
const validPrincipal = (p) =>
  p &&
  typeof p.id === 'string' &&
  p.id.length > 0 &&
  p.id.length <= 256 &&
  typeof p.tier === 'string' &&
  /^[a-zA-Z0-9_-]{1,40}$/.test(p.tier) &&
  (p.scopes === undefined || (Array.isArray(p.scopes) && p.scopes.every((s) => typeof s === 'string'))) &&
  (p.rateLimitPerMinute === undefined ||
    (Number.isSafeInteger(p.rateLimitPerMinute) && p.rateLimitPerMinute >= 1));

function envVerifier(raw) {
  try {
    const keys = JSON.parse(raw);
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      !keys.every(
        (p) => validPrincipal(p) && typeof p.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(p.sha256)
      )
    )
      return;
    const rows = keys.map(({ sha256, ...principal }) => ({ hash: Buffer.from(sha256, 'hex'), principal }));
    if (new Set(rows.map((r) => r.hash.toString('hex'))).size !== rows.length) return;
    return (token) => {
      const received = digest(token);
      let match = null;
      for (const row of rows) if (timingSafeEqual(received, row.hash)) match = row.principal;
      return match;
    };
  } catch {
    return;
  }
}

function toolsServer() {
  const server = new McpServer(
    { name: 'tuyan-scientific-figure-tools', version: KNOWLEDGE_VERSION },
    {
      instructions: 'Authenticated deterministic scientific figure tools and public workflow resources.'
    }
  );
  server.registerTool(
    publicTool,
    {
      description: 'Get public workflow rules, schemas and version metadata for a scientific figure.',
      inputSchema: fromJsonSchema(WORKFLOW_INPUT_SCHEMA),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (input) => {
      const bundle = getWorkflowBundle(validateWorkflowInput(input));
      return {
        structuredContent: bundle,
        content: [{ type: 'text', text: JSON.stringify(bundle, null, 2) }]
      };
    }
  );
  const read = async (uri) => ({
    contents: [
      { uri: uri.href, mimeType: 'application/json', text: JSON.stringify(readResource(uri.href), null, 2) }
    ]
  });
  for (const { name, uri } of listResources())
    server.registerResource(name, uri, { title: name, mimeType: 'application/json' }, read);
  const template = new ResourceTemplate('tuyan://workflows/v1/{locale}/{operation}/{category}/{format}', {
    list: undefined
  });
  server.registerResource(
    'Tuyan workflow bundle v1',
    template,
    { title: 'Tuyan workflow bundle v1', mimeType: 'application/json' },
    read
  );
  return server;
}

function rpc(response, status, code, message, id = null) {
  return response.status(status).json({ jsonrpc: '2.0', error: { code, message }, id });
}
export function createTuyanMcpToolsRouter({
  backend,
  verifyMcpCredential,
  logger = console,
  nowMs = Date.now
} = {}) {
  const router = express.Router();
  const verify = verifyMcpCredential ?? envVerifier(process.env.MCP_TOOLS_API_KEYS);
  const windows = new Map();
  let sweepAt = 0;
  router.use((request, response, next) => {
    response.set({
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Last-Event-ID'
    });
    if (request.method === 'OPTIONS') return response.sendStatus(204);
    if (request.method !== 'POST') return rpc(response, 405, -32600, 'POST required');
    const start = nowMs();
    response.on('finish', () => {
      const name = request.body?.params?.name;
      logger.info?.('mcp tools request', {
        method: methods.has(request.body?.method) ? request.body.method : 'unknown',
        tool: knownTool(name) ? name : null,
        principalHash: response.locals.principalHash ?? null,
        tier: response.locals.tier ?? null,
        status: response.statusCode,
        durationMs: Math.max(0, nowMs() - start)
      });
    });
    next();
  });
  router.use(express.json({ limit: '2mb' }));
  router.post('/', async (request, response) => {
    const rawId = request.body?.id,
      id = ['string', 'number'].includes(typeof rawId) ? rawId : null;
    if (!verify) return rpc(response, 503, -32001, 'Credential service unavailable', id);
    const bearer = /^Bearer ([^\s,]+)$/i.exec(request.get('authorization') || '');
    let principal;
    if (bearer && bearer[1].length <= 4096) {
      try {
        principal = await verify(bearer[1], request);
      } catch {
        return rpc(response, 503, -32001, 'Credential service unavailable', id);
      }
    }
    if (!validPrincipal(principal)) {
      response.set('WWW-Authenticate', 'Bearer');
      return rpc(response, 401, -32001, 'Valid bearer credential required', id);
    }
    const key = digest(principal.id).toString('hex'),
      now = nowMs();
    response.locals.principalHash = key;
    response.locals.tier = principal.tier;
    if (now >= sweepAt) {
      for (const [k, times] of windows) if (times.at(-1) <= now - 60000) windows.delete(k);
      sweepAt = now + 60000;
    }
    const times = (windows.get(key) || []).filter((t) => t > now - 60000);
    if (times.length >= (principal.rateLimitPerMinute ?? 30)) {
      response.set('Retry-After', String(Math.ceil((times[0] + 60000 - now) / 1000)));
      return rpc(response, 429, -32000, 'MCP rate limit exceeded', id);
    }
    times.push(now);
    windows.set(key, times);
    // Batch requests cannot bypass per-call scope or rate checks.
    if (Array.isArray(request.body)) return rpc(response, 400, -32600, 'Expected one JSON-RPC message', id);
    const tool = request.body?.params?.name;
    if (
      request.body?.method === 'tools/call' &&
      principal.scopes &&
      !principal.scopes.includes('*') &&
      !principal.scopes.includes(tool)
    )
      return rpc(response, 403, -32001, 'Tool scope required', id);
    if (request.body?.method === 'tools/call' && tool === 'tuyan.compile_dsl' && request.body.params.arguments?.engine === 'tikz')
      return rpc(response, 400, -32602, TIKZ_UNAVAILABLE, id);
    const server = toolsServer();
    for (const [name, schema] of Object.entries(MCP_TOOL_SCHEMAS)) {
      server.registerTool(
        name,
        {
          description: descriptions[name],
          inputSchema: fromJsonSchema(schema),
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false
          }
        },
        async (args) => {
          validateMcpTool(name, args);
          const result = await backend.call(
            { action: 'mcpExecuteTool', tool: name, arguments: args },
            {},
            { mcpPrincipal: key, timeoutMs: 115000 }
          );
          if (result.status >= 400 || result.data?.code)
            return {
              isError: true,
              content: [{ type: 'text', text: 'Scientific tool could not complete the request.' }]
            };
          return {
            structuredContent: result.data,
            content: [{ type: 'text', text: JSON.stringify(result.data) }]
          };
        }
      );
    }
    try {
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true
      });
      response.once('close', () => {
        void server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch {
      if (!response.headersSent) return rpc(response, 500, -32603, 'Internal MCP error', id);
    }
  });
  router.use((error, _request, response, _next) => {
    const large = error?.type === 'entity.too.large';
    return rpc(
      response,
      large ? 413 : 400,
      large ? -32600 : -32700,
      large ? 'MCP request exceeds 2 MiB' : 'Invalid JSON'
    );
  });
  return router;
}
