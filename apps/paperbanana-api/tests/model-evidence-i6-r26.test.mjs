import removed from '../../../config/removed-models.json' with {type:'json'}
import {modalityIconStates} from '../../../packages/api/src/modality-presentation.mjs'
import {evidenceStatusLines,numericStatus} from '../../../packages/api/src/card-presentation.mjs'
import {assertDialogDates,assertUnknownIconDates} from '../../../test-support/dialog-dates-r26.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {phase2Registry} from '../../../test-support/phase2-modality.mjs'
import {verifiedRetirement} from '../../../scripts/lib/model-evidence-r26.mjs'
test('R26 I6 Core projects the model-specific 397b retirement citation and excludes the generic page',async()=>{
 const registry=await phase2Registry(),card=registry.providers.bailian.models.find(m=>m.id==='qwen3.5-397b-a17b').cardSpecifications
 assert.equal(card.lifecycleSourceUrl,'https://www.aliyun.com/notice/118728')
 assert.ok([card.sourceUrl,...card.retirementSources].includes('https://www.aliyun.com/notice/118728'))
 assert.equal(card.specificationSourceUrl, 'https://huggingface.co/Qwen/Qwen3.5-397B-A17B')
 assert.equal(card.verifiedAt,'2026-11-09')
 assert.ok(card.excludedSources.includes('https://help.aliyun.com/zh/model-studio/model-depreciation'))
 verifiedRetirement('bailian/qwen3.5-397b-a17b',card.lifecycleSourceUrl,'2027-01-19')
 // The later Qianfan retirement has its own channel-specific notice.
 assert.equal(registry.providers.qianfan.models.find(m=>m.id==='qwen3.5-397b-a17b'),undefined)
 assert.equal(removed['qianfan/qwen3.5-397b-a17b'].sourceUrl,'https://cloud.baidu.com/doc/qianfan/s/zmh4stou3')
 let cards=0
 for(const [provider,entry]of Object.entries(registry.providers))for(const model of entry.models){
  const key=provider+'/'+model.id,audit=model.cardSpecifications
  const icons=['input','output'].flatMap(direction=>modalityIconStates('',audit.fields[direction+'Modalities'],provider,model.id,direction))
  const message=evidenceStatusLines(icons,audit.fields,['totalContextTokens','maxOutputTokens'].map(field=>numericStatus(audit.fields[field].state)))
  assertDialogDates(message,audit.fields,audit.verifiedAt,key)
  assertUnknownIconDates(icons,key)
  assert.doesNotMatch(message,/图研之前记录|核实日期|渠道公布/,key)
  cards++
 }
 assert.equal(cards,1018)
})
