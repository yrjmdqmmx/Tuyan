import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'
import { MODEL_AUDIT_DATA, auditedModelLifecycle, removedModel, removedModelHint } from '../apps/web/src/lib/modelAudit.js'
import { modelDeveloper } from '../apps/web/src/lib/modelPresentation.js'
import { PLUS_MODEL_POOL } from '../packages/api/src/plus.mjs'
import batch from '../test-support/fixtures/catalog-20261231.json' with {type:'json'}
import specs from '../config/model-specifications.json' with {type:'json'}
import routes from '../config/image-channel-routes.json' with {type:'json'}
import sizes from '../config/image-size-contracts.json' with {type:'json'}
import runware from '../config/channel-audit/runware-contracts.json' with {type:'json'}
import controls from '../config/channel-audit/catalog-20261231-refine-controls.json' with {type:'json'}
import approved from '../config/tokendance/catalog.json' with {type:'json'}
import review from '../config/tokendance/drift-review.json' with {type:'json'}
import { buildTokenDanceDriftReport, tokenDanceDriftExitCode } from './check-tokendance-catalog.mjs'
import { loadCard } from './lib/model-card-audit.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const find = (provider,id) => registry[provider].models.find(model => model.id === id)
const split = key => [key.slice(0,key.indexOf('/')),key.slice(key.indexOf('/')+1)]

test('December 31 channel facts and displays preserve all 17 exact identities and channel-specific limits', async () => {
  const card = await loadCard(root)
  const models = Object.values(registry).flatMap(entry => entry.models)
  assert.deepEqual([models.length,models.filter(model => model.selectable).length], [1021,1013])
  assert.equal(Object.keys(MODEL_AUDIT_DATA.removed).length,255)
  assert.equal(Object.keys(MODEL_AUDIT_DATA.notices).length,70)
  assert.equal(new Set(batch.models.map(m=>m.provider+'/'+m.id)).size,17)
  assert.equal(batch.models.filter(m=>m.output.includes('image')).length,5)
  const managed = Object.values(PLUS_MODEL_POOL).flatMap(pool => Object.values(pool))
  for (const {provider,id,label,vendor,protocol,input,output,source,context,maxOutput} of batch.models) {
    const key = provider + '/' + id, model = find(provider,id)
    assert.deepEqual([model.label,model.vendorId,model.protocol,model.selectable],[label,vendor,protocol,true],key)
    assert.equal(modelDeveloper(provider,model).id,vendor,key)
    assert.notEqual(model.vendor,'开发方待确认',key)
    assert.equal(managed.some(row=>row.provider === provider && row.modelId === id),false,key)
    assert.deepEqual(model.inputModalities,input,key)
    assert.deepEqual(model.outputModalities,output,key)
    const image = output.includes('image')
    assert.deepEqual(model.roles,image ? ['image'] : input.includes('image') ? ['main','vision'] : ['main'],key)
    const entries = specs.models.filter(row=>row.provider === provider && row.modelId === id)
    assert.equal(entries.length,1,key)
    const spec = entries[0].specifications
    assert.deepEqual([spec.checkedAt,spec.sourceUrls[0],entries[0].protocol],['2026-12-31',source,protocol],key)
    assert.deepEqual([spec.officialInputModalities,spec.officialOutputModalities],[input,output],key)
    assert.deepEqual([spec.contextWindowTokens,spec.maxOutputTokens],[context ?? undefined,maxOutput ?? undefined],key)
    const data = card(provider,model)
    assert.ok(data.sources.length,key)
    const evidence = provider === 'tokendance' ? 'https://tokendance.space/portal/api/models/' + id : source
    for (const [name,value] of Object.entries({inputModalities:input,outputModalities:output,totalContextTokens:context,maxOutputTokens:maxOutput})) {
      const field = data.fields[name]
      assert.deepEqual(field.value,value,key+'/'+name)
      assert.equal(field.state,value !== null ? 'known' : image ? 'not-applicable' : 'unknown',key+'/'+name)
      assert.equal(field.sourceUrl,evidence,key+'/'+name)
    }
    if (!image && maxOutput === null) assert.equal(data.maxOutput,'未公布')
  }
  assert.equal(find('runware','amazon:ergo@0').vendor,'Amazon')
  assert.equal(find('bailian','qwen-image-3.0-pro').selectable,true)
  for (const key of ['fireworks/accounts/fireworks/models/ultramarine-1p5-flash','siliconflow/moonshotai/Kimi-K2.6',
    'tokendance/seed-2.2-turbo','tokenhub/hy-decision-v0.1-flash','ark/coze-2-2-turbo-261215',
    'runware/ideogram:4.6@layerize','runware/google:gemini@3.6-flash']) assert.equal(find(...split(key)),undefined,key)
})

test('nine tombstones and eight new notices preserve dates, exact replacements and same-channel guidance', () => {
  assert.deepEqual([batch.removed.length,batch.lifecycle.length],[9,8])
  for (const {key,date,source,replacement} of batch.removed) {
    const [provider,id] = split(key)
    assert.equal(find(provider,id),undefined,key)
    assert.equal(auditedModelLifecycle(provider,id),null,key)
    const row = removedModel(provider,id)
    assert.deepEqual([row.stopDate,row.sourceUrl,row.replacementApiId],[date,source,replacement],key)
    assert.match(removedModelHint(provider,id),/原型号已不可用，请重新选择/)
    if (replacement) assert.equal(find(provider,replacement).selectable,true)
  }
  for (const {key,date,source,replacement} of batch.lifecycle) {
    const [provider,id] = split(key), cutoff = Date.parse(date)
    const model = find(provider,id), notice = auditedModelLifecycle(provider,id,cutoff-1)
    assert.equal(model.selectable,true,key)
    assert.deepEqual([notice.stopDate,notice.sourceUrl,notice.replacement],[date,source,replacement],key)
    assert.equal(removedModel(provider,id,cutoff-1),null)
    assert.equal(removedModel(provider,id,cutoff).replacementApiId,replacement)
    if (replacement) assert.equal(notice.replacementDisplayName,find(provider,replacement).label)
  }
})

test('five image routes pin the admitted operations, references, dimensions and official Runware schemas', () => {
  for (const {provider,id} of batch.models.slice(12)) {
    const key = provider+'/'+id, route = sizes.routes[key], caps = find(provider,id).capabilities
    const editOnly = id.endsWith('/edit'), textOnly = id.endsWith('/text-to-image')
    assert.equal(route.reviewedAt,'2026-12-31')
    assert.deepEqual([caps.imageGeneration,caps.imageEditing,caps.requiresSourceImage,caps.imageEditMode],
      [!editOnly,!textOnly,editOnly,textOnly?'analyze-redraw':'direct-edit'],key)
    assert.equal(caps.providerMaxReferenceImages,textOnly ? 0 : id.startsWith('tencent:') ? 5 : 10)
    if (provider !== 'runware') {
      assert.deepEqual([route.generation,route.editing],[editOnly ? null : 'qwen','qwen'])
      const p = sizes.profiles.qwen
      assert.deepEqual([p.minPixels,p.maxPixels,p.maxRatio,p.separator,Object.keys(p.tiers)],[262144,4194304,8,'*',['1K','2K']])
      if (provider !== 'fal') continue
      const operation = editOnly ? 'editing' : 'generation'
      assert.deepEqual(routes[key],{[operation]:{endpoint:id,promptField:'prompt',sizeMode:'object',sizeField:'image_size',
        constants:{output_format:'png',num_images:1},maxPromptLength:5000,...(editOnly ? {sourceField:'image_urls',sourceArray:true} : {})}})
      if (editOnly) assert.deepEqual([controls[key].minImages,controls[key].maxImages,controls[key].mask],[1,10,false])
      else assert.equal(caps.maxReferenceImages,0)
      continue
    }
    const qwen = id.startsWith('alibaba:'), contract = runware[key], p = sizes.profiles[route.generation]
    assert.equal(route.generation,route.editing)
    assert.equal(contract.schemaSha256,qwen ? '824ad77b22b38acbd24820221376d04c3aef313fb339899448580553253c741e'
      : '6302e8e55f147e17ca57231f27a38961ab0901a7fd5393a5255deb9a6b2e21d0')
    assert.deepEqual([contract.taskType,contract.sourceField,contract.minImages,contract.maxImages],
      ['imageInference','referenceImages',1,qwen ? 10 : 5])
    assert.deepEqual([p.minSide,p.maxSide,p.alignment,p.minPixels,p.maxPixels,p.maxRatio],
      qwen ? [182,7240,1,262144,6553600,8] : [256,4096,16,65536,4194304,4])
    assert.deepEqual(Object.keys(p.tiers),['512','1K','1.5K','2K','auto'])
    for (const operation of ['generation','editing']) assert.equal(routes[key][operation].maxPromptLength,qwen ? 7500 : 10000)
  }
})

test('approved Kimi leaves the new list and both TokenDance quarantines remain intact', () => {
  const id = 'kimi-k3.2-flash', row = approved.models.find(m=>m.id===id)
  assert.deepEqual([row.vendorId,row.context_length,row.selectedProtocol,row.roles],
    ['moonshot',1000000,'openai:chat-completions',['main','optimize','vision']])
  assert.deepEqual(row.supported_protocols,['anthropic:messages','openai:chat-completions','openai:responses'])
  const data = approved.models.filter(m=>m.id!=='seed-2.0-code')
  data.push({id:'seed-2.2-turbo',supported_protocols:null})
  const reports = [buildTokenDanceDriftReport(approved,{data},review)]
  if (process.env.TUYAN_TOKENDANCE_SNAPSHOT_20261231) {
    const replay = JSON.parse(execFileSync(process.execPath, ['scripts/check-tokendance-catalog.mjs',
      '--file',process.env.TUYAN_TOKENDANCE_SNAPSHOT_20261231], {cwd:root,encoding:'utf8'}))
    assert.equal(replay.liveCount,155)
    reports.push(replay)
  }
  for (const report of reports) {
    assert.equal(tokenDanceDriftExitCode(report),0)
    assert.equal(report.status,'review')
    assert.deepEqual(report.critical,{newMissingModels:[],selectedProtocolMissing:[],contextReductions:[]})
    assert.ok(report.knownMissingModels.includes('seed-2.0-code'))
    assert.deepEqual(report.quarantinedInvalidModels,[{id:'seed-2.2-turbo',field:'supported_protocols',reason:'missing'}])
    assert.ok(!report.newModels.includes(id) && !report.missingModels.includes(id))
  }
})
