import { PLUS_MODEL_POOL } from '../packages/api/src/plus.mjs'
import { MODEL_AUDIT_DATA } from '../apps/web/src/lib/modelAudit.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import batch from '../test-support/fixtures/catalog-20261221.json' with {type:'json'}
import removed from '../config/removed-models.json' with {type:'json'}
import sizes from '../config/image-size-contracts.json' with {type:'json'}
import presentation from '../config/model-presentation.json' with {type:'json'}
import approved from '../config/tokendance/catalog.json' with {type:'json'}
import { loadCard } from './lib/model-card-audit.mjs'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'

const find = (provider,id,catalog=registry) => catalog[provider].models.find(m=>m.id===id)
const identity = key => [key.split('/')[0],key.slice(key.indexOf('/')+1)]

test('December 21 published card facts, channel evidence and developer names match on Web', async ()=>{
  const card = await loadCard(fileURLToPath(new URL('../',import.meta.url)))
  assert.equal(batch.models.length,37)
  assert.equal(batch.updated.length,5)
  for(const [i,row] of [...batch.models,...batch.updated].entries()){
    const {provider,id,label,input,output,context,maxOutput,source} = row
    const model = find(provider,id)
    assert.equal(model.label,label,id)
    assert.equal(model.selectable,true,id)
    if(i<batch.models.length) {
      assert.equal(model.vendorId,row.vendor,id)
      const vendor = presentation.vendors[row.vendor]
      assert.equal(model.vendor,vendor.labelZh || vendor.label,id)
      assert.notEqual(model.vendor,'开发方待确认')
    }
    const {fields,sources}=card(provider,model)
    const publicSource = provider==='iflytek'?'https://www.xfyun.cn/doc/spark/HTTP调用文档.html'
      :provider==='tokendance'?'https://tokendance.space/docs/changelog'
      :provider==='together'?'https://docs.together.ai/docs/serverless/models':source
    assert.ok(sources.includes(publicSource),id)
    assert.deepEqual(fields.inputModalities.value,input,id)
    assert.deepEqual(fields.outputModalities.value,output,id)
    for(const [key,value] of [['totalContextTokens',context],['maxOutputTokens',maxOutput]]){
      assert.equal(fields[key].value,value,id+'/'+key)
      assert.equal(fields[key].state,value!==null?'known':output.includes('image')?'not-applicable':'unknown',id+'/'+key)
      assert.equal(fields[key].sourceUrl,source,id+'/'+key)
    }
  }
})

test('December 21 removals and replacements are scoped to one channel',async()=>{
  assert.equal(batch.removed.length,34)
  for (const {key,date,source,replacement} of batch.removed) {
    const [provider,id]=identity(key)
    assert.equal(find(provider,id),undefined,key)
    const row=removed[key]
    assert.deepEqual([row.stopDate,row.sourceUrl,row.replacementApiId],[date,source,replacement],key)
    assert.ok(row.displayName,key)
    if(replacement){
      const next=find(provider,replacement)
      assert.equal(next.selectable,true,key)
      assert.equal(row.replacementDisplayName,next.label,key)
    } else assert.equal(row.replacementDisplayName,null,key)
  }
  const all = Object.values(registry).flatMap(entry=>entry.models)
  assert.equal(all.length,1009)
  assert.equal(all.filter(model=>model.selectable).length,1001)
  assert.equal(Object.keys(removed).length,246)
  assert.equal(Object.keys(MODEL_AUDIT_DATA.notices).length,70)
  const gone = new Set(batch.removed.map(row=>row.key))
  assert.equal(gone.size,34)
  for(const [channel,entry] of Object.entries(registry)) for(const id of Object.values(entry.defaults)){
    if(id)assert.ok(!removed[channel+'/'+id],channel+'/'+id)
  }
  assert.equal(registry.together.defaults.image,'')
  for(const pool of Object.values(PLUS_MODEL_POOL))for(const {provider,modelId} of Object.values(pool)){
    assert.ok(!gone.has(provider+'/'+modelId),provider+'/'+modelId)
  }
  for(const key of gone)assert.ok(!Object.hasOwn(sizes.routes,key),key)
  assert.equal(find('tokenhub','hy-image-v3.5-preview').selectable,true)
  assert.equal(find('tokendance','seed-2.2-turbo'),undefined)
  assert.equal(approved.models.some(m=>m.id==='seed-2.2-turbo' && m.roles.length),false)
  assert.equal(find('deepseek','deepseek-flash').specifications.resolvedModel.modelId,'deepseek-v4.1-flash-1214')
})
