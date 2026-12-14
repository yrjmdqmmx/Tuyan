import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import batch from '../test-support/fixtures/catalog-20261214.json' with {type:'json'}
import removed from '../config/removed-models.json' with {type:'json'}
import sizes from '../config/image-size-contracts.json' with {type:'json'}
import schemas from '../config/model-channel-schemas.json' with {type:'json'}
import contracts from '../config/channel-audit/catalog-20261214-contracts.json' with {type:'json'}
import presentation from '../config/model-presentation.json' with {type:'json'}
import approved from '../config/tokendance/catalog.json' with {type:'json'}
import review from '../config/tokendance/drift-review.json' with {type:'json'}
import { buildTokenDanceDriftReport } from './check-tokendance-catalog.mjs'
import { loadCard } from './lib/model-card-audit.mjs'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'
import miniAudit from '../apps/miniprogram/miniprogram/utils/model-audit.js'
import mini from '../apps/miniprogram/miniprogram/utils/static-model-catalog.js'

const find = (provider,id,catalog=registry) => catalog[provider].models.find(m=>m.id===id)
const identity = key => [key.split('/')[0],key.slice(key.indexOf('/')+1)]

test('December 14 published card facts, channel evidence and developer names match on both clients', async ()=>{
  const card = await loadCard(fileURLToPath(new URL('../',import.meta.url)))
  assert.equal(batch.models.length,14)
  assert.equal(batch.updated.length,4)
  const developers = ['openai','openai','ant','deepseek','deepseek','zhipu','minimax','moonshot','thinkingmachines','deepseek','google','google','google','google']
  for(const [i,row] of [...batch.models,...batch.updated].entries()){
    const {provider,id,label,input,output,context,maxOutput,source} = row
    const model = find(provider,id)
    assert.equal(model.label,label,id)
    assert.equal(model.selectable,true,id)
    if(i<developers.length) for(const entry of [model,find(provider,id,mini.STATIC_MODEL_REGISTRY)]){
      assert.equal(entry.vendorId,developers[i],id)
      const vendor = presentation.vendors[developers[i]]
      assert.equal(entry.vendor,vendor.labelZh || vendor.label,id)
      assert.notEqual(entry.vendor,'开发方待确认')
    }
    const {fields,sources}=card(provider,model)
    const publicSource = provider==='iflytek'?'https://www.xfyun.cn/doc/spark/HTTP调用文档.html'
      :provider==='together'?'https://docs.together.ai/docs/serverless/models':source
    assert.ok(sources.includes(publicSource),id)
    assert.deepEqual(fields.inputModalities.value,input,id)
    assert.deepEqual(fields.outputModalities.value,output,id)
    for(const [key,value] of [['totalContextTokens',context],['maxOutputTokens',maxOutput]]){
      // Google publishes Nano Banana 3's token output limit but no total window, so the window is unpublished rather than not applicable.
      const unpublished = provider==='gemini' && key==='totalContextTokens'
      assert.equal(fields[key].value,value,id+'/'+key)
      assert.equal(fields[key].state,value!==null?'known':unpublished?'unknown':output.includes('image')?'not-applicable':'unknown',id+'/'+key)
      assert.equal(fields[key].sourceUrl,source,id+'/'+key)
    }
  }
})

test('December 14 removals and replacements are scoped to one channel and the four OpenAI aliases remain active',async()=>{
  const card = await loadCard(fileURLToPath(new URL('../',import.meta.url)))
  assert.equal(batch.removed.length,19)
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
  for (const id of ['gpt-4o','gpt-4o-mini','gpt-4.1','gpt-4.1-mini']) {
    const model=find('openai',id)
    assert.equal(model.selectable,true,id)
    assert.equal(model.expirationDate,'2027-01-14')
    assert.equal(model.lifecycleSourceUrl,'https://developers.openai.com/api/docs/deprecations.md')
    assert.equal(model.replacementModelId,'gpt-6-luna')
    const display = 'https://developers.openai.com/api/docs/deprecations'
    assert.deepEqual(card('openai',model).lifecycleSources,[display])
    assert.deepEqual(miniAudit.auditedModelSpecs('openai',id).retirementSources,[display])
  }
})

test('TokenDance retirement changes the default without suppressing newly missing active routes',()=>{
  const retired = 'seedream-5.0-lite', active = 'seedream-5.0-pro'
  assert.equal(registry.tokendance.defaults.image,active)
  assert.ok(!approved.models.some(m=>m.id===retired))
  assert.ok(!review.missingModels.some(m=>m.id===retired))
  const data=approved.models.filter(m=>!review.missingModels.some(r=>r.id===m.id))
  assert.deepEqual(buildTokenDanceDriftReport(approved,{data},review).critical.newMissingModels,[])
  assert.deepEqual(buildTokenDanceDriftReport(approved,{data:data.filter(m=>m.id!==active)},review).critical.newMissingModels,[active])
})

// Independent transcriptions of the Gemini table and Runware dimensions, by tier.
const dimensions = {
  '1:1': ['1024x1024', '2048x2048', '4096x4096', '8192x8192'],
  '1:4': ['512x2048', '1024x4096', '2048x8192', '4096x16384'],
  '1:8': ['352x2816', '704x5632', '1408x11264', '2816x22528'],
  '2:3': ['832x1248', '1664x2496', '3328x4992', '6656x9984'],
  '3:2': ['1248x832', '2496x1664', '4992x3328', '9984x6656'],
  '3:4': ['864x1152', '1752x2336', '3504x4672', '7008x9344'],
  '4:1': ['2048x512', '4096x1024', '8192x2048', '16384x4096'],
  '4:3': ['1152x864', '2336x1752', '4672x3504', '9344x7008'],
  '4:5': ['895x1120', '1817x2272', '3634x4544', '7268x9088'],
  '5:4': ['1120x895', '2272x1817', '4544x3634', '9088x7268'],
  '8:1': ['2816x352', '5632x704', '11264x1408', '22528x2816'],
  '9:16': ['756x1344', '1530x2720', '3060x5440', '6120x10880'],
  '16:9': ['1344x756', '2720x1530', '5440x3060', '10880x6120'],
  '21:9': ['1493x640', '3061x1312', '6122x2624', '12244x5248'],
}
test('Nano Banana 3 generation and editing preserve exact channel ratios, tiers and all 56 dimension pairs',()=>{
  const tiers=['1K','2K','4K','8K']
  for(const {provider,id} of batch.models.filter(r=>r.output.includes('image'))){
    const key=provider+'/'+id, route=sizes.routes[key]
    assert.equal(route.generation,route.editing)
    const profile=sizes.profiles[route.generation]
    assert.deepEqual(Object.keys(profile.tiers),tiers,key)
    if(provider==='runware'||provider==='gemini'){
      for(const [index,tier] of tiers.entries()){
        const expected=Object.fromEntries(Object.entries(dimensions).map(([ratio,pairs])=>[ratio,pairs[index]]))
        assert.deepEqual(profile.tiers[tier].sizes,expected,key+'/'+tier)
      }
    } else {
      const fal = provider==='fal'
      const ratios = fal ? Object.keys(dimensions) : ['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9']
      assert.deepEqual([...profile.ratios].sort(),[...ratios].sort())
      for(const endpoint of fal?[key,key+'/edit']:[key]){
        const props=schemas[endpoint].input.properties
        const allowed=fal?props.aspect_ratio.anyOf[0].enum:props.aspect_ratio.enum
        assert.deepEqual([...allowed].sort(),[fal?'auto':'match_input_image',...ratios].sort())
        assert.deepEqual(props.resolution.enum,tiers)
      }
    }
  }
  const schema=contracts['runware/google:gemini-nano-banana@3'].schema
  assert.deepEqual(schema.properties.resolution.enum,tiers)
  const pairs=schema.oneOf[1].oneOf.map(({properties:p})=>p.width.const+'x'+p.height.const)
  assert.deepEqual(pairs.sort(),Object.values(dimensions).flat().sort())
})
