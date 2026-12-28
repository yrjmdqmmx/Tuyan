import assert from 'node:assert/strict';
import {afterEach, test} from 'node:test';
import React from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {DownloadConfirmation, originalFile} from '../src/components/DownloadConfirmation.jsx';
import {STATIC_MODEL_REGISTRY} from '../src/lib/staticModelCatalog.js';
import {siteRegistry, siteLibrary, preserveHidden, siteProvider} from '../src/lib/siteModels.js';
import {catalogTierOrder,poolEntries} from '../src/plus/plusCatalog.js';
import {PLUS_MODEL_POOL,SUBSCRIPTION_TIER_ORDER} from '../../../packages/api/src/plus.mjs';

afterEach(cleanup);

test('CN modal requires an affirmative checkbox and supports cancellation',()=>{
  const decisions=[];
  render(React.createElement(DownloadConfirmation,{onDecision:accepted=>decisions.push(accepted)}));
  assert.ok(screen.getByRole('dialog',{name:'无显式水印原图下载确认'}));
  assert.ok(screen.getByText(/下载日志不少于 6 个月/));
  const button=screen.getByRole('button',{name:'确认下载原图'});
  assert.equal(button.disabled,true);
  fireEvent.click(button);
  assert.deepEqual(decisions,[]);
  fireEvent.click(screen.getByRole('button',{name:'取消'}));
  fireEvent.click(screen.getByRole('checkbox',{name:/我已知悉并承诺遵守/}));
  assert.equal(button.disabled,false);
  fireEvent.click(button);
  assert.deepEqual(decisions,[false,true]);
});

test('confirmed original uses the account-bound export API and propagates an audit failure',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push({url,...init});
    return Response.json({error:'DOWNLOAD_AUDIT_UNAVAILABLE'},{status:503});
  });
  await assert.rejects(originalFile('/api/',{jobId:'job',candidateId:0},'account'),/DOWNLOAD_AUDIT_UNAVAILABLE/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'/api/paperbanana-api');
  assert.equal(calls[0].headers['X-Workspace-Account'],'account');
  assert.equal(calls[0].credentials,'include');
  assert.deepEqual(JSON.parse(calls[0].body),{jobId:'job',candidateId:0,format:'original',confirmedNoWatermark:true,action:'exportFigure'});
});

test('CN restricts BYOK selection while preserving hidden international connections on edits',()=>{
  const allowed=['ark','bailian','deepseek','kimi','zhipu','siliconflow','minimax','stepfun','qianfan',
    'tokenhub','xiaomi','sensenova','iflytek','longcat','antling','tokendance'];
  const blocked=['openai','anthropic','gemini','xai','openrouter','mistral','together','fireworks',
    'fal','bfl','stability','ideogram','recraft','replicate','runware','novita','custom'];
  const registry={providers:{...STATIC_MODEL_REGISTRY,custom:{},openrouter:{}},catalogHealth:{openai:{},deepseek:{}}};
  const scoped=siteRegistry(registry);
  assert.deepEqual(Object.keys(scoped.providers).sort(),[...allowed].sort());
  assert.deepEqual(Object.keys(scoped.catalogHealth),['deepseek']);
  assert.equal(scoped.providers.minimax.models.length,7);
  assert.ok(scoped.providers.minimax.models.every(m=>m.regions.includes('cn')));
  assert.ok(registry.providers.minimax.models.some(m=>!m.regions.includes('cn')));
  assert.equal(siteProvider('tokendance',true),false);
  assert.ok(blocked.every(id=>!siteProvider(id,false) && siteProvider(id,true)));
  const connections=allowed.map(provider=>({id:provider,provider,region:provider==='minimax'?'cn':'global'}));
  connections.push(...blocked.map(provider=>({id:provider,provider})),
    {id:'sg',provider:'bailian',bailian:{region:'ap-southeast-1'}},
    {id:'us',provider:'bailian',bailian:{region:'us-east-1'}},
    {id:'mm',provider:'minimax',region:'global'}, {id:'legacy-mm',provider:'minimax'});
  const library={connections,models:connections.map(({id})=>({id,connectionId:id}))};
  const visible=siteLibrary(library);
  assert.deepEqual(visible.models.map(m=>m.id),allowed);
  assert.deepEqual(preserveHidden(library,visible,visible),library);
  const next={...visible,connections:[...visible.connections,{id:'mm',provider:'minimax',region:'cn'}]};
  assert.deepEqual(preserveHidden(library,visible,next),library);
  assert.equal(siteLibrary(library,true),library);
  assert.equal(siteRegistry(registry,true),registry);
});

test('CN ignores stale overseas plans and filters all five hosted models by exact identity',()=>{
  const legacy={tierOrder:SUBSCRIPTION_TIER_ORDER,modelPool:PLUS_MODEL_POOL};
  assert.deepEqual(catalogTierOrder(legacy),['free','plus','pro','max']);
  assert.deepEqual(['text','image'].flatMap(role=>poolEntries(legacy,role).map(m=>m.key)),[
    'bailian:qwen4-max','bailian:qwen3.8-flash','ark:doubao-seedream-5-5-261028',
    'bailian:qwen-image-3.0-pro','bailian:wan2.7-image-pro',
  ]);
});
