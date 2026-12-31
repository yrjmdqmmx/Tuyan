import { replayDecember28Notices } from '../test-support/catalog-history-20261231.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import batch from '../test-support/fixtures/catalog-20261208.json' with {type:'json'}
import removed from '../config/removed-models.json' with {type:'json'}
import sizes from '../config/image-size-contracts.json' with {type:'json'}
import { loadCard } from './lib/model-card-audit.mjs'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'

const find = (provider,id) => registry[provider].models.find(model => model.id === id)
test('December 8 model cards retain each channel’s published identity and token limits', async t=>{
  replayDecember28Notices(t, 'qianfan')
  const card = await loadCard(fileURLToPath(new URL('../',import.meta.url)))
  assert.equal(batch.models.length,13)
  for(const row of [...batch.models,...batch.updated]){
    const model=find(row.provider,row.id)
    assert.equal(model.label,row.label)
    assert.equal(model.selectable,true)
    const {fields,sources}=card(row.provider,model)
    assert.deepEqual(fields.inputModalities.value,row.input)
    assert.deepEqual(fields.outputModalities.value,row.output)
    assert.ok(sources.includes(row.source),row.id)
    for(const [field,expected] of [['totalContextTokens',row.provider==='antling'?'1M':row.context],['maxOutputTokens',row.maxOutput]]){
      const fact=fields[field]
      assert.equal(fact.value,expected,row.id+'/'+field)
      assert.equal(fact.state,expected!==null?'known':row.output.includes('image')?'not-applicable':'unknown',row.id+'/'+field)
      assert.equal(fact.sourceUrl,row.source)
    }
  }
  const retired='tencent/Hy4-preview'
  assert.equal(find('siliconflow',retired),undefined)
  assert.deepEqual(removed['siliconflow/'+retired],{stopDate:'2026-12-07',sourceUrl:'https://docs.siliconflow.cn/cn/release-notes/overview',
    displayName:'Hy4-preview',replacementApiId:null,replacementDisplayName:null})
  for(const id of ['glm-5.1','glm-5.2']){
    const model=find('qianfan',id)
    assert.equal(model.expirationDate,'2026-12-31')
    assert.equal(model.lifecycleSourceUrl,'https://cloud.baidu.com/doc/qianfan/s/zmh4stou3')
    assert.equal(model.replacementModelId,'glm-5.4')
  }
  assert.equal(find('bailian','kimi/kimi-k3.1-pro'),undefined)
})

test('Bailian image size contracts cover both operations and enforce channel limits',()=>{
  const profiles = Object.fromEntries(batch.models.filter(r=>r.output.includes('image')).map(({id})=>{
    const route=sizes.routes['bailian/'+id]
    assert.equal(route.generation,route.editing)
    return [id,sizes.profiles[route.generation]]
  }))
  for(const variant of ['fos','solis']){
    const p=profiles['vidu/vidu-i2.5-'+variant+'_reference2image']
    assert.deepEqual([p.mode,p.auto,p.alignment,p.minPixels,p.maxPixels,p.maxSide,p.maxRatio,p.separator],
      ['pixels','omit',16,655360,8294400,3840,3,'*'])
  }
  const standard=profiles['kling/kling-v4-image-generation']
  assert.deepEqual(Object.keys(standard.tiers),['2K','4K','8K'])
  assert.deepEqual(standard.ratios,['9:16','2:3','3:4','1:1','4:3','3:2','16:9','21:9'])
  const long=profiles['kling/kling-v4-long-image-generation']
  assert.deepEqual(Object.keys(long.tiers),['1K','2K'])
  assert.equal(long.mode,'inherit')
})
