import test from 'node:test'
import assert from 'node:assert/strict'
import {removedModel,auditedModelSpecs,auditedModelLifecycle} from '../src/model-audit.js'
import {cardLifecycle} from '../../../packages/api/src/card-presentation.mjs'
import {verifiedRetirement} from '../../../scripts/lib/model-evidence-r26.mjs'
test('R26 I6 Gateway corrects the 397b display citation without changing the execution notice',()=>{
 const audit=auditedModelSpecs('bailian','qwen3.5-397b-a17b'),execution=auditedModelLifecycle('bailian','qwen3.5-397b-a17b',Date.parse('2026-11-10')),display=cardLifecycle(execution,audit)
 assert.equal(execution.sourceUrl,'https://www.aliyun.com/notice/118728');assert.equal(execution.stopDate,'2027-01-19T10:00:00+08:00')
 assert.equal(display.sourceUrl,'https://www.aliyun.com/notice/118728');verifiedRetirement('bailian/qwen3.5-397b-a17b',display.sourceUrl,display.stopDate)
 assert.equal(auditedModelLifecycle('qianfan','qwen3.5-397b-a17b'),null)
 const qianfan = removedModel('qianfan','qwen3.5-397b-a17b')
 assert.equal(qianfan.stopDate,'2026-12-31')
 assert.equal(qianfan.sourceUrl,'https://cloud.baidu.com/doc/qianfan/s/zmh4stou3')
})
