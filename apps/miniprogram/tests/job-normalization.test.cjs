const assert = require('node:assert/strict')

global.wx = { env: { USER_DATA_PATH: '/tmp' } }
const { normalizeJob, toLocalJobSummary, toRecordJobSummary } = require('../miniprogram/utils/jobs.js')

const job = normalizeJob({
  id: 'job-1', status: 'failed', clientPlatform: 'miniprogram', routingMode: 'mixed', modelRoutingSource: 'explicit',
  modelRoutes: {
    main: { accessProvider: 'openai', modelId: 'main' },
    image: { accessProvider: 'ark', modelId: 'image' },
    vision: { accessProvider: 'gemini', modelId: 'vision' },
  },
  negativePrompt: '避免小字', methodContent: '完整方法输入', caption: '图 1', aspectRatio: '4:1',
  businessCode: 'ASPECT_RATIO_UNSUPPORTED', error: 'failed',
  resultImages: [{ url: 'https://signed.example/result.png?token=one', objectKey: 'jobs/job-1/result.png', mimeType: 'image/png' }],
})

assert.equal(job.client_platform, 'miniprogram')
assert.equal(job.routing_mode, 'mixed')
assert.equal(job.model_routing_source, 'explicit')
assert.equal(job.negative_prompt, '避免小字')
assert.equal(job.model_routes.image.accessProvider, 'ark')
assert.equal(job.result_images[0].object_key, 'jobs/job-1/result.png')
assert.equal(job.business_code, 'ASPECT_RATIO_UNSUPPORTED')
assert.equal(job.method_content, '完整方法输入')
assert.equal(job.aspect_ratio, '4:1')

const localSummary = toLocalJobSummary(job)
assert.equal(localSummary.result_images.length, 1)
assert.equal(localSummary.result_images[0].object_key, 'jobs/job-1/result.png')
assert.equal(localSummary.method_content, '')
assert.equal(localSummary.stages.length, 0)

const recordSummary = toRecordJobSummary(job)
assert.equal(recordSummary.method_content, '完整方法输入')

console.log('job-normalization.test.cjs passed')

const failureJob = normalizeJob({ id: 'failure', status: 'failed', error: '图示规划失败：图片超过模型限制。', failure: { stageLabel: '图示规划', billingMessage: '此前费用以渠道账单为准。' }, referenceSelection: { selectedCount: 2, imageCount: 3, mode: 'images' } })
assert.equal(failureJob.failure.stageLabel, '图示规划')
assert.match(failureJob.failure.billingMessage, /账单/)
assert.equal(failureJob.referenceSelection.imageCount, 3)

// Web-created settings remain attached to records. Resume submits the existing ID.
const thinkingConfig = {version: 1, roles: {main: {provider:'openai',modelId:'gpt-6-astra',protocol:'openai-responses',options:{effort:'low'}}}}
const thinkingSnapshot = {version: 1, roles: {main: {...thinkingConfig.roles.main,wire:{reasoning:{effort:'low'}},clearFields:['reasoning.effort']}}}
const thinkingJob = normalizeJob({id:'thinking',thinkingConfig,thinkingSnapshot})
for (const record of [thinkingJob,toLocalJobSummary(thinkingJob),toRecordJobSummary(thinkingJob)]) {
  assert.deepEqual(record.thinkingConfig,thinkingConfig)
  assert.deepEqual(record.thinkingSnapshot,thinkingSnapshot)
}
assert.equal('thinkingConfig' in job,false)

require('node:test').test('journal names survive summary hydration without storing publisher rules or changing cleared selections', async () => {
  const { JOURNAL_NAMES } = await import('../../../packages/api/src/journal-constants.js')
  for (const [journalId, name] of Object.entries(JOURNAL_NAMES)) {
    const raw = { journalSelection: { journalId }, generationContext: { journalProfile: { name: 'Older profile' } } }
    const summary = toLocalJobSummary(normalizeJob(raw))
    assert.equal(summary.journal_name, name)
    assert.equal(normalizeJob(summary).journal_name, name)
    assert.equal(toRecordJobSummary(summary).journal_name, name)
  }
  const journalProfile = { name: '历史刊名', selection: { journalId: 'nature' }, rules: ['excluded'] }
  const historical = normalizeJob({ journalProfile })
  assert.equal(historical.journal_name, '历史刊名')
  assert.ok(!JSON.stringify(historical).includes('excluded'))
  assert.equal(normalizeJob({ generationContext: { journalProfile } }).journal_name, '历史刊名')
  assert.equal(normalizeJob({ journalSelection: null, journalProfile: null, generationContext: { journalProfile } }).journal_name, '')
  assert.equal(normalizeJob({ journalSelection: { journalId: 'future-journal' } }).journal_name, 'future-journal')
  assert.equal(normalizeJob({}).journal_name, '')
  for (const page of ['records', 'job-detail']) {
    const template = require('node:fs').readFileSync(require('node:path').join(__dirname, '../miniprogram/pages', page, page + '.wxml'), 'utf8')
    assert.match(template, /wx:if="{{(?:item|job)\.journal_name}}".*完整检查与导出请前往网页端/)
  }
})
