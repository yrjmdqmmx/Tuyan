import assert from 'node:assert/strict';
import {afterEach, test} from 'node:test';
import React from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {DownloadConfirmation, originalFile} from '../src/components/DownloadConfirmation.jsx';
import {siteRegistry, siteLibrary, preserveHidden} from '../src/lib/siteModels.js';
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
  const registry={providers:{bailian:{},ark:{},google:{},openai:{},custom:{},tokendance:{}}};
  const connections=Object.keys(registry.providers).map(provider=>({id:provider,provider}));
  connections.push({id:'sg',provider:'bailian',bailian:{region:'ap-southeast-1'}});
  const library={connections,models:connections.map(({id})=>({id,connectionId:id}))};
  const visible=siteLibrary(library);
  assert.deepEqual(Object.keys(siteRegistry(registry).providers),['bailian','ark']);
  assert.deepEqual(visible.models.map(m=>m.id),['bailian','ark']);
  assert.deepEqual(preserveHidden(library,visible,visible),library);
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
