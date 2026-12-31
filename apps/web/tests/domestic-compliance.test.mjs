import assert from 'node:assert/strict';
import {afterEach, test} from 'node:test';
import React from 'react';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import ResultFigure from '../src/components/ResultFigure.jsx';
import PublicationExportDialog from '../src/components/PublicationExportDialog.jsx';
import {DownloadConfirmation, originalFile} from '../src/components/DownloadConfirmation.jsx';
import {parseSvg} from '../src/lib/svgDocument.js';
import {STATIC_MODEL_REGISTRY} from '../src/lib/staticModelCatalog.js';
import {siteRegistry, siteLibrary, preserveHidden, siteProvider} from '../src/lib/siteModels.js';
import HostedModels from '../src/plus/HostedModels.jsx';
import {resolveManagedModels,catalogPricingVersion,catalogTierOrder,poolEntries} from '../src/plus/plusCatalog.js';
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

test('CN ignores stale overseas plans and filters all eight hosted models by exact identity',()=>{
  const legacy={tierOrder:SUBSCRIPTION_TIER_ORDER,modelPool:PLUS_MODEL_POOL};
  assert.deepEqual(catalogTierOrder(legacy),['free','plus','pro','max']);
  assert.deepEqual(['text','image'].flatMap(role=>poolEntries(legacy,role).map(m=>m.key)),[
    'bailian:qwen4-max','bailian:qwen3.8-flash','bailian:deepseek-v4.1-flash',
    'ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215','ark:doubao-seedream-5-5-261028',
    'bailian:qwen-image-3.5','bailian:wan2.7-image-pro',
  ]);
  assert.equal(catalogPricingVersion(legacy),'plus-cn-20261231-v8');
  const view=render(React.createElement(HostedModels,{catalog:legacy}));
  assert.equal(view.container.querySelectorAll('dd span').length,8);
  assert.ok(screen.getByText('Qwen Image 3.5'));
  assert.ok(screen.getByText('Seedream 5.5'));
  assert.ok(screen.getByText('Wan 2.7 Image Pro'));
  for(const tier of ['plus','pro','max'])for(const mode of ['fast','balanced','extreme']){
    assert.equal(resolveManagedModels({catalog:legacy,tier,mode}).image.key,'bailian:qwen-image-3.5');
  }
  const image={...PLUS_MODEL_POOL.image};
  delete image['bailian:qwen-image-3.5'];
  for(const pricingVersion of [undefined,'plus-cn-20261225-v7']){
    const catalog={pricingVersion,modelPool:{text:PLUS_MODEL_POOL.text,image}};
    assert.equal(catalogPricingVersion(catalog),'plus-cn-20261225-v7');
    for(const tier of ['plus','pro','max'])for(const mode of ['fast','balanced','extreme']){
      assert.equal(resolveManagedModels({catalog,tier,mode}).image.key,'ark:doubao-seedream-5-5-261028');
    }
    view.rerender(React.createElement(HostedModels,{catalog}));
    assert.equal(view.container.querySelectorAll('dd span').length,5);
    assert.equal(screen.queryByText('Qwen Image 3.5'),null);
    assert.ok(screen.getByText(PLUS_MODEL_POOL.image['bailian:qwen-image-3.0-pro'].label));
    assert.deepEqual(['text','image'].flatMap(role=>poolEntries(catalog,role).map(m=>m.key)),[
      'bailian:qwen4-max','bailian:qwen3.8-flash','ark:doubao-seedream-5-5-261028',
      'bailian:qwen-image-3.0-pro','bailian:wan2.7-image-pro',
    ]);
  }
});

test('editor round-trip keeps namespaced AIGC metadata inert and intact',()=>{
  const ns='https://tuyansci.cn/metadata/';
  const source='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 50"><metadata><tuyan:AIGC xmlns:tuyan="'+ns+'">{"ProduceID":"a&amp;b"}</tuyan:AIGC></metadata><rect width="10" height="20"/></svg>';
  const {root}=parseSvg(parseSvg(source).svg);
  const labels=root.getElementsByTagNameNS(ns,'AIGC');
  assert.equal(labels.length,1);
  assert.equal(JSON.parse(labels[0].textContent).ProduceID,'a&b');
  assert.throws(()=>parseSvg(source.replace('{"ProduceID":"a&amp;b"}','<script/>')));
});

test('CN result SVG has two downloads: explicit immediately, clean only after consent',async t=>{
  const calls=[],downloads=[];
  t.mock.method(globalThis,'fetch',async(_,init)=>{
    calls.push(JSON.parse(init.body));
    return Response.json({file:{mimeType:'image/svg+xml',base64:'PHN2Zy8+'}});
  });
  t.mock.method(window.HTMLAnchorElement.prototype,'click',function(){downloads.push(this.download);});
  render(React.createElement(ResultFigure,{image:{url:'https://fixture.invalid/image.svg',mime_type:'image/svg+xml'},
    apiBase:'',jobId:'job'}));
  assert.ok(screen.getByText('AI 生成'));
  fireEvent.click(screen.getByText('带 AI 标识下载'));
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'无显式水印原图'}).disabled,false));
  assert.equal(downloads.length,1);
  assert.deepEqual(calls,[{jobId:'job',candidateId:0,format:'original',watermarkMode:'explicit',action:'exportFigure'}]);
  assert.equal(screen.queryByRole('dialog'),null);
  fireEvent.click(screen.getByRole('button',{name:'无显式水印原图'}));
  const confirm=await screen.findByRole('button',{name:'确认下载原图'});
  assert.equal(confirm.disabled,true);
  assert.equal(calls.length,1);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  await waitFor(()=>assert.equal(downloads.length,2));
  assert.deepEqual(calls[1],{jobId:'job',candidateId:0,format:'original',watermarkMode:'none',confirmedNoWatermark:true,action:'exportFigure'});
});

test('CN publication image formats select explicit without a dialog; cancelling a clean export sends nothing',async()=>{
  const calls=[];
  const resultId='a'.repeat(64);
  for(const format of ['png','tiff','svg']){
    render(React.createElement(PublicationExportDialog,{tier:'pro',target:{version:{format:'png',resultId}},initialFormat:format,
      base:'',userId:'account',onClose(){},download(){},request:async (_,payload)=>{
        calls.push(payload);
        return {file:{filename:'test.'+format}};
      }}));
    await act(async()=>fireEvent.click(screen.getByText('带 AI 标识下载')));
    assert.equal(calls.at(-1).format,format);
    assert.equal(calls.at(-1).watermarkMode,'explicit');
    assert.equal(calls.at(-1).confirmedNoWatermark,undefined);
    fireEvent.click(screen.getByRole('button',{name:'无显式水印原图'}));
    fireEvent.click(await screen.findByRole('button',{name:'取消'}));
    await waitFor(()=>assert.equal(screen.getByRole('button',{name:'无显式水印原图'}).disabled,false));
    cleanup();
  }
  assert.equal(calls.length,3);
});
