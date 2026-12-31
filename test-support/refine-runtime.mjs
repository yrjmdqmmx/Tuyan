// Real gateway and Core composition; only infrastructure and paid providers are replaced.
// Also usable for local browser acceptance: node --import tsx test-support/refine-runtime.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { memoryDb } from './memory-db.mjs';
import { tokenDanceCatalogResponse } from './tokendance-catalog.mjs';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createTokenDanceService } from '../apps/paperbanana-api/src/tokendance-service.ts';
import { createProviderWorkflow } from '../apps/paperbanana-api/src/provider-workflow.ts';
import { createApp as createCoreApp } from '../apps/paperbanana-api/src/server.ts';
import { createApp } from '../apps/auth-gateway/src/app.js';
const require = createRequire(new URL('../apps/paperbanana-api/package.json', import.meta.url));
const { build } = require('esbuild');
const sharp = require('sharp');
const express = require('express');

// Match the workflow instruction, leaving retrieval and image-tool fixtures on their own paths.
function workflowTextResponse(body) {
  const prompt = typeof body === 'string' ? body : JSON.stringify(body);
  if (prompt.includes('PNG visual review AFTER generation')) {
    const wire=typeof body==='string'?JSON.parse(body):body;
    const text=typeof wire.input==='string'?wire.input:[...(Array.isArray(wire.input)?wire.input:[]),...(wire.messages || [])].filter(m=>m.role==='user').flatMap(m=>typeof m.content==='string'?[m.content]:m.content.filter(p=>p.type==='input_text'||p.type==='text').map(p=>p.text)).join('\n');
    const context=JSON.parse(text);
    return JSON.stringify({version:context.version,pngHash:context.pngHash,visual:{status:'passed',findings:[]},uncertainties:[],revised_description:'No changes needed.'});
  }
  if (prompt.includes('SVG visual AND code review')) {
    const wire=typeof body==='string'?JSON.parse(body):body;
    const text=typeof wire.input==='string'?wire.input:[...(wire.input || []),...(wire.messages || [])].filter(m=>m.role==='user').flatMap(m=>typeof m.content==='string'?[m.content]:m.content.filter(p=>p.type==='input_text'||p.type==='text').map(p=>p.text)).join('\n');
    const context=JSON.parse(text);
    return JSON.stringify({version:context.version,svgHash:context.svgHash,visual:{status:'passed',findings:[]},code:{status:'passed',findings:[]},uncertainties:[],revised_description:'No changes needed.'});
  }
  if(prompt.includes('SVG Diagram Agent')) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>Local SVG fixture</title><rect width="512" height="512" fill="white"/><text x="50" y="100" font-size="24">Input → Output</text></svg>';
  if (prompt.includes('Return strict JSON') && prompt.includes('revised_description')) return JSON.stringify({critic_suggestions:'Labels and connections are preserved.',revised_description:'No changes needed.'});
  if (prompt.includes('visual observer')) return JSON.stringify({content:'Labeled scientific workflow nodes',actual_text:['Input','Output'],layout:'left to right',connections:['Input → Output'],problems:[],suggestions:[],uncertainties:[]});
  return 'Create a clear scientific workflow diagram with readable labels and directional arrows. Preserve all reference labels, values, colors and connections.';
}

export async function createRefineRuntime({ decemberTransportReplay = false, octoberTransportReplay = false, port = 0, startServer = true, providerDelay = 0, tokenDance = false, tokenDanceCatalogMode = process.env.TUYAN_PREVIEW_TOKENDANCE_CATALOG || 'snapshot', retrievalResponse = null, frontendOrigin = 'http://127.0.0.1:5173', database, authStores = {}, secondFrontendOrigin, secondaryAuthStores = {} } = {}) {
  if (!['snapshot', 'empty', 'timeout'].includes(tokenDanceCatalogMode)) throw new Error('Invalid TUYAN_PREVIEW_TOKENDANCE_CATALOG mode');
  if (!startServer && (tokenDance || secondFrontendOrigin)) throw new Error('HTTP fixture features require startServer');
  const db = database || memoryDb();
  const objects = new Map();
  const prepared = new Map();
  const providerCalls = [];
  const catalogCalls = [];
  let baseUrl;
  const bucket = {
    async getUploadUrl(key, _ttl, metadata) { prepared.set(key, metadata); return baseUrl + '/objects/' + key; },
    async getDownloadUrl(key) { return baseUrl + '/objects/' + key; },
    async writeFile(key, bytes, metadata) { objects.set(key, { bytes: Buffer.from(bytes), mimeType: metadata.ContentType }); },
    async readFile(key, maxBytes) {
      const object = objects.get(key);
      if (!object || object.bytes.length > maxBytes) throw new Error('Object missing or exceeds byte limit');
      return object.bytes;
    },
    async headFile(key) { const object = objects.get(key); if (!object) throw new Error('Object missing'); return { size: object.bytes.length, mimeType: object.mimeType }; },
    async deleteFile(key) { objects.delete(key); },
    async listFiles() { return { Contents: [], IsTruncated: false }; },
  };
  globalThis.__refineTestCloud = { mongo: { db }, storage: { bucket: () => bucket } };
  globalThis.__refineTestSharp = sharp;
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../apps/paperbanana-api/src/core-entry.mjs', import.meta.url))],
    bundle: true, format: 'cjs', platform: 'node', write: false,
    define: { 'import.meta.url': JSON.stringify('data:text/javascript,isolated-test-runtime') },
    nodePaths: [fileURLToPath(new URL('../apps/paperbanana-api/node_modules', import.meta.url))],
    plugins: [{ name: 'local-infrastructure', async setup(builder) {
      // Replay only the prior Qianfan console adapters in the historical fixture.
      if (decemberTransportReplay) {
        const { december31Projection } = await import('./retirement-projections.mjs')
        const { contracts } = JSON.parse(readFileSync(new URL('./fixtures/catalog-history-20261231.json', import.meta.url)))
        const keys = Object.keys(contracts).filter(key => key.startsWith('qianfan/'))
        const rows = keys.map(key => [key, december31Projection('catalog', key).before, contracts[key]])
        builder.onLoad({filter: /runtime\/handler\.ts$/}, args => ({
          loader:'ts', contents:readFileSync(args.path,'utf8') + `
            for (const [key, model, contract] of ${JSON.stringify(rows)}) {
              delete MODEL_AUDIT_DATA.removed[key]
              staticModelRegistry.qianfan.models.push(model)
              AUDITED_CHANNEL_CONTRACTS[key] = contract
            }
          `,
        }))
      }
      // Opt-in October transport regressions use the exact pre-retirement inputs.
      // The server and all normal runtime fixtures continue to reject these IDs.
      if (octoberTransportReplay) {
        const history = JSON.parse(readFileSync(new URL('./fixtures/october-transports-e13f73f5.json', import.meta.url)))
        builder.onLoad({filter: /runtime\/handler\.ts$/}, args => ({
          loader:'ts', contents:readFileSync(args.path,'utf8') + `
            const history = ${JSON.stringify(history)}
            for (const [key, model] of Object.entries(history.models)) {
              delete MODEL_AUDIT_DATA.removed[key]
              staticModelRegistry[key.split('/')[0]].models.push(model)
            }
            Object.assign(MODEL_AUDIT_DATA.notices, history.MODEL_AUDIT_DATA)
            Object.assign(AUDITED_CHANNEL_CONTRACTS, history.AUDITED_CHANNEL_CONTRACTS)
          `,
        }))
      }
      // Diagnostics stay inside the isolated fixture bundle, never production logging.
      if (process.env.TUYAN_QA_DIAGNOSTICS === '1') builder.onLoad({ filter: /execution-errors\.ts$/ }, args => ({
        loader: 'ts', contents: readFileSync(args.path, 'utf8').replace(
          'export function publicExecutionFailure(error: any, completedCalls = 0, hasUnknownCall = false) {',
          'export function publicExecutionFailure(error: any, completedCalls = 0, hasUnknownCall = false) { console.error("fixture failure detail", String(error?.stack || error).slice(0, 2500));',
        ),
      }));
      builder.onResolve({ filter: /(?:core-services\.(?:js|ts)|^sharp)$/ }, args => ({ path: args.path, namespace: 'local-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'local-test' }, args => ({
        loader: 'js', contents: args.path === 'sharp' ? 'export default globalThis.__refineTestSharp' : 'export const database=globalThis.__refineTestCloud.mongo.db; export const objectStorage=globalThis.__refineTestCloud.storage;',
      }));
    } }],
  });
  // A fresh CommonJS scope isolates lifecycle state without retaining each large
  // bundle forever in Node's ESM URL cache. It becomes collectible after close.
  const fixtureModule = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(fixtureModule, fixtureModule.exports, require);
  const legacy = fixtureModule.exports;
  const image = await sharp({ create: { width: 120, height: 80, channels: 4, background: '#89a78a' } }).png().toBuffer();
  const output = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#b1c5ae' } }).png().toBuffer();
  let providerFailure = false, channelFailure = '';
  const channelTasks = new Map();
  let tdFailure = '', tdPaid = false, tdSession = null;
  const tokenDanceCalls = [];
  const localFetch = async (input, options = {}) => {
    const url = String(input);
    if (url.startsWith(baseUrl + '/objects/')) {
      const object = objects.get(decodeURIComponent(url.slice((baseUrl + '/objects/').length)));
      return new Response(object?.bytes || '', { status: object ? 200 : 404, headers: { 'Content-Type': object?.mimeType || 'text/plain' } });
    }
    if (url === 'https://openrouter.ai/api/v1/models') return Response.json({ data: [] });
    if (url === 'https://tokendance.space/gateway/v1/models') return tokenDanceCatalogResponse(tokenDanceCatalogMode);
    if (tokenDance && url.startsWith('https://tokendance.space/')) {
      tokenDanceCalls.push({ url, options });
      if (url.endsWith('/auth/keys')) return Response.json({ key: 'fixture-tokendance-user-key' });
      if (url.endsWith('/user/balance')) return Response.json({ balance: { credits: tdPaid ? 10000000 : 0, credits_used: 0, balance: tdPaid ? 10000000 : 0 } });
      if (url.includes('/payment/sessions')) {
        if (options.method === 'POST') tdSession = { id: 'fixture-payment-'+Date.now(), amount: JSON.parse(options.body).amount, status: 'pending', payment_url: 'https://pay.example.com/fixture-only', alipay_url: 'alipays://platformapi/startapp?appId=fixture-only', expired_at: Math.floor(Date.now()/1000)+600, created_at: Math.floor(Date.now()/1000) };
        return Response.json({ session: { ...tdSession, status_url: 'https://tokendance.space/portal/api/v1/payment/sessions/'+tdSession.id, status: tdPaid ? 'paid' : 'pending', ...(tdPaid ? { paid_at: Math.floor(Date.now()/1000) } : {}) } });
      }
      if (url.endsWith('/chat/completions')) {
        if (providerDelay) await new Promise(resolve => setTimeout(resolve, providerDelay));
        const body = JSON.parse(options.body);
        if (retrievalResponse && String(body.messages?.[0]?.content).includes('Retrieval Agent')) return Response.json({model:body.model,id:'fixture-retrieval',choices:[{message:{content:JSON.stringify(retrievalResponse)}}]});
        return new Response('data: '+JSON.stringify({model:body.model,id:'fixture-text-call',choices:[{delta:{content:workflowTextResponse(body)}}]})+'\n\ndata: [DONE]\n\n', { headers: {'Content-Type':'text/event-stream'} });
      }
      if (url.endsWith('/images/generations')) {
        if (tdFailure) return Response.json({error:{message:'fixture failure'}},{status:tdFailure==='rate_limit'?429:402,headers:{'TokenDance-Recovery-Action':tdFailure,'Retry-After':'1'}});
        if (providerDelay) await new Promise(resolve => setTimeout(resolve, providerDelay));
        return Response.json({model:JSON.parse(options.body).model,data:[{b64_json:output.toString('base64')}]},{headers:{'x-request-id':'fixture-image-call'}});
      }
      throw new Error('Unexpected TokenDance fixture URL');
    }
    // v33+ availability discovery is metadata, not a paid provider invocation.
    // Simulate an unavailable public catalog without declaring models absent.
    const catalogUrl = new URL(url);
    if ((options.method || 'GET') === 'GET' && [
      'https://api.fal.ai/v1/models',
      'https://runware.ai/docs/models/index.json',
      'https://api.novita.ai/v3/openai/models',
    ].includes(catalogUrl.origin + catalogUrl.pathname)) {
      catalogCalls.push({ url, options });
      return Response.json({ error: 'Public catalog unavailable in this offline workflow fixture' }, { status: 503 });
    }
    providerCalls.push({ url, options });
    if (providerDelay) await new Promise(resolve => setTimeout(resolve, providerDelay));
    if (providerFailure) return Response.json({ error: { message: 'Local provider failure fixture' } }, { status: 400 });
    if (url === 'https://fixture-assets.example.org/image.png') {
      if (channelFailure === 'download') return new Response('temporary fixture error',{status:503});
      return new Response(output,{headers:{'Content-Type':'image/png'}});
    }
    if (/^https:\/\/(token.sensenova.cn|api.stepfun.com|qianfan.baidubce.com|maas-api.cn-huabei-1.xf-yun.com|api.longcat.chat|api.ant-ling.com|api.novita.ai)\//.test(url)) {
      if (channelFailure === 'lost-submit') throw new Error('fixture lost official acknowledgment');
      if (url.includes('/images/')) return Response.json({id:'fixture-official-image',data:[{url:'https://fixture-assets.example.org/image.png'}],usage:{total_tokens:10}});
      if (url.includes('/messages')) return Response.json({id:'fixture-official-text',stop_reason:'end_turn',content:[{type:'text',text:workflowTextResponse(options.body)}],usage:{input_tokens:8,output_tokens:10}});
      return Response.json({id:'fixture-official-text',choices:[{finish_reason:'stop',message:{content:workflowTextResponse(options.body)}}],usage:{prompt_tokens:8,completion_tokens:10}});
    }
    if (url === 'https://api.x.ai/v1/responses') return Response.json({id:'fixture-xai',status:'completed',output_text:workflowTextResponse(options.body),usage:{cost_in_usd_ticks:10000}});
    if (url.startsWith('https://api.x.ai/v1/images/')) return Response.json({id:'fixture-xai-image',data:[{b64_json:output.toString('base64')}],usage:{cost_in_usd_ticks:100000000}});
    if (url === 'https://api.runware.ai/v1') {
      const task=JSON.parse(options.body)[0];
      if (['imageInference','textInference','caption'].includes(task.taskType)) {
        channelTasks.set(task.taskUUID,task);
        if (channelFailure === 'lost-submit') throw new Error('fixture lost acknowledgment');
        return Response.json({data:[{taskType:'imageInference',taskUUID:task.taskUUID,status:'processing'}]});
      }
      if (!channelTasks.has(task.taskUUID)) return Response.json({errors:[{taskUUID:task.taskUUID,code:'taskNotFound'}]});
      if (['textInference','caption'].includes(channelTasks.get(task.taskUUID).taskType)) return Response.json({data:[{taskType:'textInference',taskUUID:task.taskUUID,text:workflowTextResponse(channelTasks.get(task.taskUUID)),finishReason:'stop',cost:.00003,usage:{promptTokens:12,completionTokens:8,totalTokens:20}}]});
      return Response.json({data:[{taskType:'imageInference',taskUUID:task.taskUUID,status:'success',imageURL:'https://fixture-assets.example.org/image.png',cost:.012,seed:42}]});
    }
    if (['https://tokenhub.tencentmaas.com/v1/chat/completions','https://api.xiaomimimo.com/v1/chat/completions'].includes(url)) {
      if (channelFailure === 'lost-submit') throw new Error('fixture lost text acknowledgment');
      return Response.json({id:'fixture-text',choices:[{finish_reason:'stop',message:{content:workflowTextResponse(options.body)}}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}});
    }
    if(url.includes('/vidu-image/')||url.includes('/vega-images/')) {
      if(options.method==='POST') {if(channelFailure==='lost-submit')throw new Error('fixture lost async acknowledgment');return Response.json({task_id:'fixture-tokenhub-task'});}
      if(channelFailure==='pending')return Response.json({state:'processing',status:'in_progress'});
      return Response.json({state:'success',status:'completed',creations:[{url:'https://fixture-assets.example.org/image.png'}],data:[{url:'https://fixture-assets.example.org/image.png'}],tokenhub_usage:{total_tokens:18000}});
    }
    if (url.includes('/v35-generation')) {
      if (channelFailure === 'lost-submit') throw new Error('fixture lost synchronous result');
      return Response.json({choices:[{delta:{image:{url:'https://fixture-assets.example.org/image.png'}}}],tokenhub_usage:{total_tokens:12345}});
    }
    if (url.startsWith('https://tokenhub.tencentmaas.com/')) {
      if (channelFailure === 'lost-submit') throw new Error('fixture lost synchronous result');
      return Response.json({id:'fixture-tokenhub-image',request_id:'fixture-tokenhub-request',tokenhub_usage:{total_tokens:4000},data:[{url:'https://fixture-assets.example.org/image.png'}]});
    }
    if (url.startsWith('https://queue.fal.run/')) {
      if (options.method === 'POST') { if (channelFailure === 'lost-submit') throw new Error('fixture lost fal acknowledgment'); return Response.json({request_id:'fixture-edit-task'}); }
      if (url.endsWith('/status')) return Response.json({status:'COMPLETED'});
      return Response.json({image:{url:'https://fixture-assets.example.org/image.png'},structured_instruction:{short_description:'fixture structured output',objects:[{description:'node',relationship:'kept'}]}});
    }
    if (url.startsWith('https://api.replicate.com/')) {
      if (options.method === 'POST') return Response.json({id:'fixture-replicate',status:'starting',urls:{get:'https://api.replicate.com/v1/predictions/fixture-replicate'}});
      return Response.json({status:'succeeded',version:'fixture-exact-version',output:['https://fixture-assets.example.org/image.png'],metrics:{predict_time:.5}});
    }
    if (url === 'https://api.openai.com/v1/responses') return Response.json({output_text: workflowTextResponse(options.body)});
    if (url.includes('/chat/completions')) return Response.json({ choices: [{ message: { content: workflowTextResponse(options.body) } }] });
    if (['https://api.openai.com/v1/images/edits', 'https://api.openai.com/v1/images/generations'].includes(url)) return Response.json({ data: [{ b64_json: output.toString('base64') }] });
    if (url.includes('multimodal-generation/generation')) {
      objects.set('fixture-output.png', { bytes: output, mimeType: 'image/png' });
      return Response.json({ output: { choices: [{ message: { content: [{ image: baseUrl + '/objects/fixture-output.png' }] } }] } });
    }
    throw new Error('Unexpected external request: ' + url);
  };
  legacy.configureRuntimeFetch(localFetch);
  const oldGateway = process.env.PAPERBANANA_GATEWAY_TOKEN;
  process.env.PAPERBANANA_GATEWAY_TOKEN = 'local-refine-gateway';
  const invoke = body => legacy.default({ body: { ...body, gatewayToken: 'local-refine-gateway' }, request: { method: 'POST' }, headers: {}, response: { setHeader() {}, status() {} } });
  const backend = { mode: 'node', async call(body, _context, options = {}) { if (tokenDance) { const response = await fetch(baseUrl+'/core/paperbanana-api', {method:'POST',headers:{'content-type':'application/json','x-paperbanana-gateway-token':'local-refine-gateway',...(_context?.clientIp?{'x-paperbanana-client-ip':_context.clientIp}:{}),...(options.authUserId?{'x-paperbanana-auth-user-id':options.authUserId}:{})},body:JSON.stringify(body)}); const data=await response.json(); if (body.action==='tokenDanceAuthorize' && data.authorizationUrl) data.authorizationUrl=baseUrl+'/fixture/authorize?target='+encodeURIComponent(new URL(data.authorizationUrl).searchParams.get('callback_url')); return {status:response.status,data}; } const data = await invoke(body); return { status: data.code >= 400 ? data.code : 200, data }; }, cachedStatus: () => ({ mode: 'node', ok: true }), ready: async () => ({ ok: true }) };
  const app = express();
  let tokenDanceService, workflow;
  if (tokenDance) {
    tokenDanceService = createTokenDanceService({db,fetcher:localFetch,secret:randomBytes(32).toString('base64'),callbackUrl:'http://127.0.0.1:5173/'});
    workflow = createProviderWorkflow({db,service:tokenDanceService});
    legacy.configureProviderWorkflow(workflow);
    app.use('/core',createCoreApp({handler:legacy.default,readinessProbe:async()=>({ready:true}),healthSnapshot:()=>({ready:true}),config:{gatewayToken:'local-refine-gateway',serviceName:'fixture-core',version:'test'},logger:{info(){},warn(){},error(){}},tokenDance:tokenDanceService,providerWorkflow:workflow,resumeTokenDanceJob:legacy.resumeTokenDanceJob,requiresTokenDanceCredential:legacy.requiresTokenDanceCredential,requiresCustomCredential:legacy.requiresCustomCredential}));
    app.get('/fixture/authorize',(req,res)=>res.type('html').send('<!doctype html><title>TokenDance 模拟授权</title><h1>本地授权测试桩</h1><p>不会连接真实 TokenDance，不会产生消费。</p><a href="'+String(req.query.target).replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'&amp;code=fixture-code">确认模拟授权</a>'));
    app.post('/fixture/paid',(_req,res)=>{tdPaid=true;tdFailure='';res.json({fixture:true,paid:true})});
    app.post('/fixture/balance-failure',(_req,res)=>{tdPaid=false;tdFailure='top_up_balance';res.json({fixture:true,paid:false})});
  }
  app.post('/fixture/channel-failure',express.json(),(req,res)=>{channelFailure=String(req.body.scenario || '');res.json({fixture:true,scenario:channelFailure});});
  app.use('/objects', (req, res, next) => {
    res.set('Access-Control-Allow-Origin', frontendOrigin);
    res.set('Access-Control-Allow-Methods', 'GET,PUT,OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.put('/objects/*key', express.raw({ type: '*/*', limit: '21mb' }), (req, res) => {
    const key = req.params.key.join('/');
    if (!prepared.has(key)) return res.sendStatus(403);
    objects.set(key, { bytes: req.body, mimeType: req.get('content-type') });
    res.sendStatus(200);
  });
  app.get('/objects/*key', (req, res) => {
    const object = objects.get(req.params.key.join('/'));
    if (!object) return res.sendStatus(404);
    res.type(object.mimeType).send(object.bytes);
  });
  const config = {
    production: false, trustProxy: 1, frontendOrigins: [frontendOrigin], adminUserIds: new Set(), adminToken: 'local-test-admin',
    guestCookie: { name: 'refine-local-guest', secret: 'local-only-guest-secret-thirty-two-characters', ttlSeconds: 3600, secure: false },
    backend: { mode: 'node' }, maintenance: { retryAfterSeconds: 120 },
    oss: { bucket: 'paperbanana-hk', publicEndpoint: 'https://oss-cn-hongkong.aliyuncs.com', allowLegacyExternalRefineUrl: false },
  };
  const auth = {
    // Integration workflows exercise the full feature set. Explicit store fixtures can override it.
    resolveUserTier: async userId => userId ? 'pro' : 'free',
    ...authStores,
    async optionalSession(req) { if (req.get('x-test-user')==='anonymous') return null; return { user: { id: req.get('x-test-user') || 'refine-owner', email: 'local@example.invalid', emailVerified: true } }; },
    handler(_req, res) { res.json({ user: { id: 'refine-owner', email: 'local@example.invalid', emailVerified: true }, session: { id: 'local' } }); },
    async webHandler() { return Response.json({ user: { id: 'refine-owner', email: 'local@example.invalid', emailVerified: true }, session: { id: 'local' } }); },
    cachedStatus: () => ({ ok: true }), ready: async () => ({ ok: true }),
  };
  app.use(createApp({ config, auth, backend, isMaintenance: () => false, logger: { info() {}, warn() {}, error() {} } }));
  const server = startServer ? app.listen(port, '127.0.0.1') : null;
  if (server) await once(server, 'listening');
  baseUrl = server ? 'http://127.0.0.1:' + server.address().port : 'http://fixture.invalid';
  let secondServer, secondaryBaseUrl;
  if (secondFrontendOrigin) {
    secondServer = createApp({ config: { ...config, frontendOrigins: [secondFrontendOrigin] }, auth: { ...auth, ...secondaryAuthStores }, backend, isMaintenance: () => false, logger: { info() {}, warn() {}, error() {} } }).listen(0, '127.0.0.1');
    await once(secondServer, 'listening');
    secondaryBaseUrl = 'http://127.0.0.1:' + secondServer.address().port;
  }
  return {
    baseUrl, secondaryBaseUrl, db, objects, providerCalls, catalogCalls, image, output, legacy, invoke, tokenDanceService, workflow, tokenDanceCalls,
    setTokenDanceFailure(action) { tdFailure = action; }, payTokenDance() { tdPaid = true; tdFailure = ''; },
    failProvider(value) { providerFailure = value; },
    setChannelFailure(value) { channelFailure = value; },
    async post(body, user = 'refine-owner', headers = {}, targetBaseUrl = baseUrl) {
      const response = await fetch(targetBaseUrl + '/paperbanana-api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': user, ...headers }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    },
    async close() {
      await legacy.drainJobAdmission(); await legacy.closeSvgReviewPool(); legacy.configureRuntimeFetch();
      if (secondServer) await new Promise(resolve => { secondServer.close(resolve); secondServer.closeAllConnections(); });
      if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
      if (oldGateway === undefined) delete process.env.PAPERBANANA_GATEWAY_TOKEN;
      else process.env.PAPERBANANA_GATEWAY_TOKEN = oldGateway;
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runtime = await createRefineRuntime({ port: 8791, providerDelay: 700, tokenDance: process.argv.includes('--tokendance') });
  const { writeFile } = await import('node:fs/promises');
  await writeFile('/tmp/tuyan-refine-original.png', runtime.image);
  console.log('Local acceptance runtime:', runtime.baseUrl, '(providers are fixtures)');
}
