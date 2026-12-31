import assert from 'node:assert/strict';
import test from 'node:test';
import {createPlusService} from '../src/plus-service.js';
import {loadPlusConfig} from '../src/plus-config.js';
import {plusPreparedQuote} from '../src/plus-pricing.js';
import {domesticRouteAllowed} from '../src/domestic-routes.js';
import {createDownloadAudit} from '../src/download-audit.js';
import {WORKSPACE_ACCOUNT_COLLECTIONS} from '../src/workspace-lifecycle.js';

test('domestic default and explicit CN sell only Plus, Pro, Max for 30 days with eight eligible models',()=>{
  const models=['bailian:qwen4-max','bailian:qwen3.8-flash','bailian:deepseek-v4.1-flash',
    'ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215','ark:doubao-seedream-5-5-261028','bailian:qwen-image-3.5','bailian:wan2.7-image-pro'];
  for(const SITE_EDITION of [undefined,'cn']) {
    const config=loadPlusConfig({SITE_EDITION,PLUS_ENABLED:'true',PLUS_EXECUTION_MODE:'managed',
      PLUS_MODEL_EXECUTION_ENABLED:'true',PLUS_NEW_TASKS_ENABLED:'true',PLUS_BAILIAN_API_KEY:'fixture',PLUS_ARK_API_KEY:'fixture',
      PLUS_ZENMUX_API_KEY:'unused',PLUS_RUNWARE_API_KEY:'unused'});
    const catalog=createPlusService({config}).catalog();
    assert.equal(catalog.pricingVersion,'plus-cn-20261231-v8');
    assert.equal(catalog.termsVersion,'membership-20261227-v3');
    assert.deepEqual(catalog.tierOrder,['free','plus','pro','max']);
    assert.equal(catalog.plans.ultra,undefined);
    assert.deepEqual([...Object.keys(catalog.modelPool.text),...Object.keys(catalog.modelPool.image)],models);
    assert.equal(config.providerApiKeys.zenmux+config.providerApiKeys.runware,'');
    for(const [tier,price,grant,limit] of [['plus',2900,2000,1],['pro',7900,6000,2],['max',19900,16000,4]]){
      const plan=catalog.plans[tier];
      assert.deepEqual([plan.priceFen,plan.credits,plan.maxConcurrent,plan.periodDays,plan.autoRenew,plan.sellable],
        [price,grant,limit,30,false,true]);
      for(const mode of ['fast','balanced','extreme']) {
        const quote=plusPreparedQuote({tier,mode},config.pricing);
        assert.ok(models.includes(quote.mainModel)&&models.includes(quote.imageModel));
      }
    }
    assert.throws(()=>plusPreparedQuote({tier:'max',mainModel:'zenmux:anthropic/claude-opus-5.6'},config.pricing),/NOT_AVAILABLE/);
  }
});

test('domestic route policy also checks restored library routes and workspace regions',()=>{
  for (const provider of ['bailian','ark','deepseek','kimi','zhipu','siliconflow','minimax','stepfun',
    'qianfan','tokenhub','xiaomi','sensenova','iflytek','longcat','antling','tokendance']) {
    const region = provider === 'minimax' ? {providerRegions:{minimax:'cn'}} : {};
    const route = {accessProvider:provider};
    for (const action of ['createJob','refineImage','optimizeInputs','patchSvgElements','decomposeImageLayers']) {
      assert.ok(domesticRouteAllowed({action,mainRoute:route,modelRoutes:{main:route},apiKeys:{[provider]:'fixture'},...region}),provider);
    }
  }
  for (const provider of ['custom','google','zenmux','openai','anthropic','gemini','xai','openrouter','mistral','together',
    'fireworks','fal','bfl','stability','ideogram','recraft','replicate','runware','novita','unknown']) {
    for (const route of [{provider},{modelRoutes:{main:{accessProvider:provider}}},{mainRoute:{accessProvider:provider}},{apiKeys:{[provider]:'fixture'}}])
      assert.equal(domesticRouteAllowed({action:'createJob',provider:'deepseek',...route}),false,provider);
  }
  assert.equal(domesticRouteAllowed({action:'universalApiCheck'}),false);
  assert.equal(domesticRouteAllowed({action:'tokenDanceAuthorize'}),true);
  assert.equal(domesticRouteAllowed({action:'tokenDanceResume',jobId:'old',apiKeys:{custom:'fixture'}}),false);
  assert.equal(domesticRouteAllowed({action:'decomposeImageLayers',mode:'ai-rgba-layers'}),false);
  for (const region of ['cn-beijing','ap-southeast-1','us-east-1','global','cn','']) {
    const accepted = region === 'cn-beijing';
    assert.equal(domesticRouteAllowed({action:'optimizeInputs',mainRoute:{accessProvider:'bailian',bailian:{region}}}),accepted);
    assert.equal(domesticRouteAllowed({action:'providerAccountCatalog',provider:'bailian',region}),accepted);
    assert.equal(domesticRouteAllowed({action:'createJob',provider:'bailian',bailianWorkspace:{region}}),accepted);
    assert.equal(domesticRouteAllowed({action:'createJob',provider:'bailian',providerRegions:{bailian:region}}),accepted);
  }
});

test('MiniMax uses the explicit mainland region on the field Core reads for each action',()=>{
  for (const region of ['cn','global','api.minimax.io',null,undefined]) {
    const providerRegions={minimax:region};
    const route={accessProvider:'minimax'};
    const accepted=region==='cn';
    assert.equal(domesticRouteAllowed({action:'providerAccountCatalog',provider:'minimax',region,providerRegions:{minimax:'cn'}}),accepted);
    assert.equal(domesticRouteAllowed({action:'createJob',provider:'minimax',region:'cn',providerRegions}),accepted);
    assert.equal(domesticRouteAllowed({action:'refineImage',provider:'ark',modelRoutes:{image:route},providerRegions}),accepted);
    assert.equal(domesticRouteAllowed({action:'patchSvgElements',mainRoute:route,providerRegions}),accepted);
    assert.equal(domesticRouteAllowed({action:'optimizeInputs',mainRoute:route,providerRegions}),accepted);
  }
  assert.equal(domesticRouteAllowed({action:'createJob',provider:'minimax',region:'global',providerRegions:{minimax:'cn'}}),false);
  assert.equal(domesticRouteAllowed({action:'createJob',provider:'ark',apiKeys:{minimax:'fixture'}}),false);
});

test('download audit is append only, independently retained beyond six months and excluded from erasure',async()=>{
  const indexes=[],rows=[];
  const log=await createDownloadAudit({collection(name){
    assert.equal(name,'downloadAuditLogs');
    assert.equal(WORKSPACE_ACCOUNT_COLLECTIONS.includes(name),false);
    return {createIndex:(keys,opts)=>indexes.push([keys,opts]),insertOne:row=>rows.push(row)};
  }});
  await log({userId:'owner',jobId:'job',produceId:'job/1',ip:'192.0.2.3'});
  assert.deepEqual(indexes.map(([keys])=>keys),[{createdAt:1},{userId:1}]);
  assert.equal(indexes[0][1].expireAfterSeconds,186*86400);
  assert.equal(rows[0].timestamp,rows[0].createdAt);
  assert.ok(rows[0].timestamp instanceof Date);
});
