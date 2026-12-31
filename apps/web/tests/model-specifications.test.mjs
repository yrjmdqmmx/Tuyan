import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { formatContextLimit } from '../src/lib/modelPresentation.js'
import { modelSpecificationSummary } from '../src/lib/modelSpecifications.js'
import { modelCardName, modelCardSpecifications, safeOfficialSources } from '../src/lib/modelCardSpecifications.js'
import { ModelSpecifications } from '../src/components/ModelSpecifications.jsx'
import { STATIC_MODEL_REGISTRY } from '../src/lib/staticModelCatalog.js'
import { modalityIconStates } from '../src/lib/modelModalityIcons.js'
import { ModelBrandLogo } from '../src/components/ModelBrandLogo.jsx'
import logos from '../src/data/model-brand-logos.json' with { type: 'json' }
import { MODEL_CHANNEL_LABELS, presentRegistryModel } from '../src/lib/modelPresentation.js'
import { december31Projection } from '../../../test-support/retirement-projections.mjs'
import fs from 'node:fs'
afterEach(cleanup)

test('Novita shows confirmed text-to-image facts offline and after conflicting catalog refresh', () => {
  assert.equal(STATIC_MODEL_REGISTRY.novita.models.some(m => m.id === 'ming-image-0.1-design'), false)
  const historical = december31Projection('catalog', 'novita/ming-image-0.1-design').before
  for (const specifications of [undefined, {
    version: 1, officialInputModalities: ['text', 'image', 'audio', 'video'],
    officialOutputModalities: ['text', 'image', 'audio', 'video'], contextWindowTokens: 0,
    sourceUrls: ['https://api.novita.ai/v3/openai/models'],
  }]) {
    const model = { ...historical, specifications }, before = structuredClone(model)
    const card = modelCardSpecifications('novita', model)
    assert.match(card.input, /^文本/)
    assert.match(card.output, /^图像/)
    assert.equal(card.context, '不适用')
    assert.deepEqual(modalityIconStates(card.input,card.inputFact).map(x => x.state), ['supported', 'unknown', 'unknown', 'unknown'])
    assert.deepEqual(modalityIconStates(card.output,card.outputFact).map(x => x.state), ['unknown', 'supported', 'unknown', 'unknown'])
    assert.ok(card.sources.includes('https://docs.novita.ai/api-reference/model-apis-ming-image-txt2img'))
    const view = render(React.createElement(ModelSpecifications, { provider: 'novita', model }))
    assert.equal(view.container.querySelectorAll('.is-unknown').length,6)
    assert.equal(screen.getByRole('link').title, '')
    assert.deepEqual(model, before, 'display correction never expands runtime capabilities or changes history')
    view.unmount()
  }
  assert.equal(modelCardSpecifications('custom', { id: historical.id }).input, '未知')
})

test('documented specifications never change adapted capabilities or request limits', () => {
  const model = STATIC_MODEL_REGISTRY.gemini.models.find(m=>m.id==='gemini-nano-banana-2.1')
  const before = structuredClone(model)
  const summary = modelSpecificationSummary(model)
  assert.equal(summary.input.video,'unsupported')
  assert.equal(summary.output.text,'unsupported')
  assert.equal(summary.contextWindowTokens,undefined)
  assert.equal(summary.maxInputTokens,131072)
  const card=modelCardSpecifications('gemini',model)
  assert.match(card.input,/视频/)
  assert.equal(card.context,'未公布');assert.equal(card.maxOutput,'≈ 33K tokens')
  render(React.createElement(ModelSpecifications,{provider:'gemini',model}))
  assert.ok(screen.getByText('上下文窗口'));assert.ok(screen.getByText('最大输出'))
  assert.equal(screen.queryByText('131.072K tokens'),null)
  assert.equal(screen.queryByText('32.768K tokens'),null)
  assert.deepEqual(model,before)
})

test('official cards separate context and output with verification and source links',()=>{
  const model=STATIC_MODEL_REGISTRY.openai.models.find(m=>m.id==='gpt-6.1-sol')
  const {container}=render(React.createElement(ModelSpecifications,{provider:'openai',model}))
  assert.equal(container.querySelectorAll('dt').length,4)
  assert.ok(screen.getByText('上下文窗口'));assert.ok(screen.getByText('最大输出'))
  assert.equal(container.querySelector('details'),null)
  assert.doesNotMatch(container.textContent,/思考规则|图研输出格式|已适配|复制 ID|发布日期|权益/)
  assert.ok(screen.getAllByRole('link').length)
  for(const link of screen.getAllByRole('link')) {
    assert.match(link.href,/^https:/);assert.equal(link.target,'_blank');assert.ok(link.rel.includes('noopener'))
  }
})

test('exact dates preserve different Seed 2.1 Pro context windows',()=>{
  assert.equal(modelCardSpecifications('ark',{id:'doubao-seed-2-1-pro-260628'}).context,'256K tokens')
  assert.equal(modelCardSpecifications('ark',{id:'doubao-seed-2-1-pro-260915'}).context,'1024K tokens')
  assert.equal(modelCardSpecifications('tokendance',{id:'seed-2.1-pro'}).context,'256K tokens')
})

test('missing native window can use this exact channel with distinct provenance',()=>{
  const data=modelCardSpecifications('tokendance',{id:'seed-2.1-pro',specifications:{version:1,contextWindowTokens:262144,sourceUrls:['https://tokendance.space/models/seed-2.1-pro']}})
  assert.equal(data.inputScope,'渠道');assert.deepEqual(data.fields.inputModalities.value,['text','image','video']);assert.equal(data.fields.inputModalities.sourceUrl,'https://tokendance.space/models/seed-2.1-pro');assert.equal(data.context,'256K tokens');assert.equal(data.contextScope,'渠道')
  assert.equal(data.sources[0], 'https://tokendance.space/models/seed-2.1-pro')
  assert.ok(!data.sources.includes('https://tokendance.space/gateway/v1/models'))
  assert.equal(data.fields.totalContextTokens.sourceUrl, 'https://tokendance.space/gateway/v1/models', 'API evidence stays in the full facts, separate from visible links')
})

test('similar names and unconfirmed manufacturer references cannot supply facts',()=>{
  const data=modelCardSpecifications('custom',{id:'unknown',label:'GPT-5 Pro',specifications:{version:1,manufacturer:{identity:'reference-only',contextWindowTokens:400000,officialInputModalities:['text','image'],sourceUrls:['https://developers.openai.com/api/docs/models/gpt-5-pro']}}})
  assert.equal(data.context,'未公布');assert.equal(data.input,'未知');assert.equal(data.output,'未知')
})

test('malformed links and invalid context values remain unknown',()=>{
  assert.deepEqual(safeOfficialSources(['https://','javascript:alert(1)','http://example.com','https://a:b@example.com']),[])
  for (const contextWindowTokens of [Infinity,NaN,-1,0,'1M']) {
    assert.equal(modelCardSpecifications('custom',{id:'unknown',specifications:{version:1,contextWindowTokens,sourceUrls:['https://example.com/docs']}}).context,'未公布')
  }
  render(React.createElement(ModelSpecifications,{provider:'custom',model:{id:'missing',releaseSourceUrl:'javascript:alert(1)'}}))
  assert.equal(screen.queryByRole('link'),null)
  const fallback = screen.getByText('官方文档待确认')
  assert.equal(fallback.closest('[title]'), null)
  assert.equal(fallback.querySelector('[title]'), null)
})

test('product-required image input has its own provenance without inventing official outputs or tokens',()=>{
  const model={id:'unknown-image',roles:['image'],capabilities:{imageGeneration:true,referenceImages:true,outputFormats:['png']}}
  const data=modelCardSpecifications('custom',model)
  assert.equal(data.input,'图像');assert.equal(data.inputScope,'图研输入要求');assert.equal(data.output,'未知')
  assert.equal(modelSpecificationSummary(model).output.image,'supported')
})

test('official alias migration never changes the same ID at another provider',()=>{
  const model={id:'deepseek-v4-flash-vision-exp',label:'DeepSeek V4 Flash Vision Exp'}
  assert.equal(modelCardName('deepseek',model),'DeepSeek V4.1 Flash 1017')
  assert.equal(modelCardName('tokendance',model),model.label)
  assert.equal(modelCardSpecifications('deepseek',model).context,'1M tokens')
  assert.equal(modelCardSpecifications('tokendance',model).context,'1M tokens')
  assert.equal(model.id,'deepseek-v4-flash-vision-exp')
})

test('service-specific quantization and Prime specs do not leak to unrelated providers',()=>{
  const model={id:'glm-5.2-fast-preview'}
  assert.equal(modelCardSpecifications('bailian',model).context,'1M tokens')
  assert.equal(modelCardSpecifications('bailian',model).contextScope,'渠道')
  assert.equal(modelCardSpecifications('custom',model).context,'未公布')
})

test('channel-only windows keep native modality provenance and do not cross providers',()=>{
  const model={id:'deepseek-v4.1-flash-1017'}
  const qianfan=modelCardSpecifications('qianfan',model)
  assert.equal(qianfan.inputScope,'图研既有核实');assert.equal(qianfan.contextScope,'图研既有核实')
  assert.equal(qianfan.context,'≈ 1M tokens')
  assert.ok(qianfan.sources.includes('https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j'))
  assert.equal(modelCardSpecifications('custom',model).context,'未公布')
  assert.equal(modelCardSpecifications('bailian',{id:'qwen3-omni-flash'}).context,'≈ 66K tokens')
  assert.equal(modelCardSpecifications('bailian',{id:'qwen3-omni-flash-2025-09-15'}).context,'未公布')
})

import {december21Projection} from '../../../test-support/retirement-projections.mjs'
test('existing channel and manufacturer runtime limit semantics are preserved',()=>{
  const kimi=STATIC_MODEL_REGISTRY.tokendance.models.find(m=>m.id==='kimi-k3')
  assert.equal(modelSpecificationSummary(kimi).tokenSummary.value,1048576)
  assert.equal(STATIC_MODEL_REGISTRY.replicate.models.find(m=>m.id==='google/gemini-3.5-flash'),undefined)
  const model=december21Projection('catalog','replicate/google/gemini-3.5-flash').before
  const summary=modelSpecificationSummary(model)
  assert.equal(summary.contextWindowTokens,undefined);assert.equal(summary.maxInputTokens,undefined)
  assert.equal(summary.input.audio,'unsupported');assert.equal(summary.input.video,'unsupported')
  assert.deepEqual(summary.tokenSummary,{kind:'input',value:1048576,origin:'manufacturer',approximate:false})
})

test('non-thinking declarations cannot invent a channel control or output limit',()=>{
  const summary=modelSpecificationSummary(STATIC_MODEL_REGISTRY.replicate.models.find(m=>m.id==='qwen/qwen3-235b-a22b-instruct-2507'))
  assert.equal(summary.reasoning,'unknown');assert.equal(summary.manufacturer.reasoning,'unsupported');assert.equal(summary.manufacturer.maxOutputTokens,undefined)
})

test('default generation and configuration capacity do not become runtime maxima',()=>{
  assert.equal(STATIC_MODEL_REGISTRY.kimi.models.find(m=>m.id==='kimi-k2.6').specifications.maxOutputTokens,undefined)
  const deepseek=STATIC_MODEL_REGISTRY.replicate.models.find(m=>m.id==='deepseek-ai/deepseek-v3.1')
  assert.equal(deepseek.specifications.manufacturer.contextWindowTokens,128000)
  assert.equal(deepseek.specifications.manufacturer.contextWindowApproximate,true)
  assert.equal(deepseek.specifications.maxOutputTokens,undefined)
})

test('modality icons distinguish known, missing and conditional published capabilities',()=>{
  assert.deepEqual(modalityIconStates('未知').map(x=>x.state),['unknown','unknown','unknown','unknown'])
  const states=modalityIconStates('文本、图像、视频、文件（PDF）；音频（有限支持）')
  assert.equal(states.find(x=>x.id==='audio').state,'conditional')
  assert.deepEqual(states.map(x=>x.id),['text','image','video','audio'])
  assert.equal(modalityIconStates('文本')[1].state,'unlisted')
  const {container}=render(React.createElement(ModelSpecifications,{provider:'custom',model:{id:'unknown'}}))
  assert.equal(container.querySelectorAll('.is-unknown').length,8)
  assert.equal(screen.getAllByRole('img', {name:/^官方资料未说明是否支持(文本|图像|视频|音频)(输入|输出)$/}).length,8)
  assert.doesNotMatch(container.textContent,/（原厂）|（渠道）/)
})

test('new official specifications remain bound to exact IDs and channels',()=>{
  assert.equal(modelCardSpecifications('zhipu',{id:'glm-4v-flash'}).context,'16K tokens')
  assert.equal(modelCardSpecifications('zhipu',{id:'glm-4.1v-thinking-flash'}).context,'64K tokens')
  assert.equal(modelCardSpecifications('siliconflow',{id:'XingChenAGI/Xing4.0-29B'}).context,'256K tokens')
  assert.equal(modelCardSpecifications('runware',{id:'google:gemini@3.1-pro'}).context,'1M tokens')
  assert.equal(modelCardSpecifications('runware',{id:'google:gemini@3.1-pro'}).contextScope,'图研既有核实')
  assert.equal(modelCardSpecifications('custom',{id:'google:gemini@3.1-pro'}).context,'未公布')
  assert.equal(modelCardName('deepseek',{id:'deepseek-v4-pro'}),'DeepSeek V4 Pro')
  assert.equal(modelCardName('tokendance',{id:'deepseek-v4-pro',label:'Preview'}),'Preview')
  assert.equal(modelCardSpecifications('sensenova',{id:'sensenova-6.8-flash-lite'}).context,'未公布')
})

test('brand assets exist locally and model branding follows the vendor rather than aggregator',()=>{
  for(const entry of Object.values(logos)) {
    assert.match(entry.src,/^\/brand\/catalog\/[a-z0-9-]+\.(svg|png|jpeg|jpg|ico|webp)$/)
    assert.ok(fs.existsSync(new URL('../public'+entry.src,import.meta.url)))
    assert.match(entry.source,/^https:\/\//)
  }
  for(const id of Object.keys(MODEL_CHANNEL_LABELS)) assert.ok(logos[{kimi:'moonshot',gemini:'google',xai:'spacexai'}[id]||id],id)
  for(const [provider,entry] of Object.entries(STATIC_MODEL_REGISTRY)) for(const model of entry.models) {
    const {vendorId}=presentRegistryModel(provider,model)
    if(vendorId!=='unconfirmed') assert.ok(logos[vendorId],vendorId)
  }
  const model=presentRegistryModel('tokendance',STATIC_MODEL_REGISTRY.tokendance.models.find(x=>x.id==='seedream-5.0-pro'))
  const {container}=render(React.createElement(ModelBrandLogo,{brand:model.vendorId}))
  assert.equal(container.querySelector('img').getAttribute('src'),logos.bytedance.src)
  assert.equal(container.querySelector('img').getAttribute('alt'),'')
})

test('image prompt limits remain in evidence without substituting for token windows',()=>{
  const model={id:'specific-image',roles:['image'],specifications:{version:1,contextWindowTokens:128000,sourceUrls:['https://example.com/model'],promptLimits:[{kind:'editing',max:4096,unit:'bytes',sourceUrls:['https://example.com/model']}]}}
  const before=structuredClone(model), data=modelCardSpecifications('custom',model)
  assert.deepEqual(data.limitRows,[{label:'上下文窗口',value:'128K tokens'},{label:'最大输出',value:'未公布'}])
  const {container}=render(React.createElement(ModelSpecifications,{provider:'custom',model}))
  assert.match(container.textContent,/128K tokens/);assert.equal(screen.getByText('128K tokens').title,'128,000 tokens');assert.doesNotMatch(container.textContent,/4096/);assert.deepEqual(model,before)
})

test('verified catalog limits retain exact integers; similar names do not supply facts',()=>{
  for(const max of [1,800,1000,4096,262144,999999,1000000,1000001,1048576,1500000,10000000]) {
    const model={id:'decimal-text',specifications:{version:1,contextWindowTokens:max,maxOutputTokens:max,sourceUrls:['https://example.com/model']}}
    const before=structuredClone(model), data=modelCardSpecifications('custom',model)
    assert.equal(data.context,`${formatContextLimit(max)} tokens`);assert.equal(data.maxOutput,`${formatContextLimit(max)} tokens`);assert.equal(data.fields.totalContextTokens.value,max);assert.equal(data.fields.maxOutputTokens.value,max);assert.equal(data.contextScope,'图研既有核实');assert.deepEqual(model,before)
  }
  for(const [id,expected] of [['xqwen14bchat','≈ 131K tokens（需 YaRN）'],['THUDM/GLM-4-9B-0414','128K tokens（需 YaRN；原生 32K）'],['xsparkx2','192K tokens']]) assert.equal(modelCardSpecifications('custom',{id}).context,expected)
  assert.equal(modelCardSpecifications('custom',{id:'unlisted-similar-GLM-4'}).context,'未公布')
})

test('specific catalog pages supply modalities and served context when audit is missing',()=>{
  const model={id:'exact-model',specificModelSpecifications:{officialInputModalities:['text','image'],contextWindowTokens:512000,sourceUrls:['https://provider.example/model/exact-model']},specifications:{version:1,contextWindowTokens:1048576,sourceUrls:['https://provider.example/catalog']}}
  const card=modelCardSpecifications('fireworks',model)
  assert.equal(card.context,'≈ 1M tokens');assert.equal(card.input,'文本、图像');assert.equal(card.output,'未知');assert.equal(card.contextScope,'图研既有核实')
  assert.ok(card.sources.includes('https://provider.example/model/exact-model'))
})

test('verified alias display keeps the stored request identity',()=>{
  const model={id:'mimo-v2.5',label:'MiMo V2.5',specificModelSpecifications:{resolvedModel:{modelId:'mimo-v2.6-flash',displayName:'MiMo V2.6 Flash（mimo-v2.5 别名）',sourceUrls:['https://mimo.mi.com/docs/en-US/updates/deprecate']}}}
  assert.match(modelCardName('xiaomi',model),/V2.6 Flash/);assert.equal(model.id,'mimo-v2.5')
})

test('context and max output retain independent exact integers and per-value provenance',()=>{
  const data=modelCardSpecifications('tokendance',{id:'deepseek-v4-pro'})
  assert.equal(data.context,'≈ 1M tokens');assert.equal(data.maxOutput,'384K tokens')
  assert.equal(data.contextScope,'渠道');assert.equal(data.maxOutputScope,'原厂')
  const {container}=render(React.createElement(ModelSpecifications,{provider:'tokendance',model:{id:'deepseek-v4-pro'}}))
  assert.equal(screen.getByRole('link').title, '');assert.ok(screen.getAllByText('源自原厂').length)
})
